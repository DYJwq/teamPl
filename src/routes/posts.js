/**
 * 帖子与回复路由。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const markdown = require('../markdown');
const tagging = require('../tagging');
const notify = require('../notify');
const audit = require('../audit');

const PER_PAGE = 10;

/** 首页允许的排序方式。 */
const SORTS = {
  latest: '最新发布',
  hot: '热门（点赞+回复+浏览）',
  replies: '最多回复',
};

/* ==================== 投票 / 点赞 / 收藏辅助函数 ==================== */

/** 从请求体解析投票选项 id（单选或多选），返回合法正整数数组。 */
function parseVoteIds(body, multiple) {
  const raw = multiple ? body.option_ids : body.option_id;
  let list = raw;
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) list = [list];
  return Array.from(
    new Set(
      list.map((v) => parseInt(v, 10)).filter((v) => Number.isInteger(v) && v > 0)
    )
  );
}

/** 读取某帖子的投票（含选项票数与当前用户已选项）。 */
function loadPoll(postId, userId) {
  const poll = db.get('SELECT * FROM polls WHERE post_id = ?', postId);
  if (!poll) return null;
  const options = db.all(
    `SELECT o.id, o.label, o.sort,
            (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id = o.id) AS vote_count
       FROM poll_options o
      WHERE o.poll_id = ?
      ORDER BY o.sort ASC, o.id ASC`,
    poll.id
  );
  const total = options.reduce((s, o) => s + Number(o.vote_count || 0), 0);
  poll.options = options;
  poll.total_votes = total;
  poll.user_voted = new Set();
  if (userId) {
    const voted = db.all(
      `SELECT v.option_id FROM poll_votes v
        JOIN poll_options o ON o.id = v.option_id
       WHERE o.poll_id = ? AND v.user_id = ?`,
      poll.id,
      userId
    );
    poll.user_voted = new Set(voted.map((r) => Number(r.option_id)));
  }
  return poll;
}

/** 解析投票表单并同步到数据库：无有效投票则删除投票。 */
function syncPoll(postId, body) {
  const question = String(body.poll_question || '').trim();
  const multiple = body.poll_multiple ? 1 : 0;
  let labels = body.poll_options;
  if (labels === undefined || labels === null) labels = [];
  if (!Array.isArray(labels)) labels = [labels];
  labels = labels.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 20);
  const existingIds = body.poll_option_ids || [];
  const idsArr = Array.isArray(existingIds) ? existingIds : [existingIds];
  const ids = idsArr.map((v) => parseInt(v, 10)).filter((v) => Number.isInteger(v) && v > 0);

  const poll = db.get('SELECT id FROM polls WHERE post_id = ?', postId);
  if (!question || labels.length < 2) {
    if (poll) db.run('DELETE FROM polls WHERE id = ?', poll.id); // 级联删除选项与投票
    return null;
  }

  let pollId;
  if (poll) {
    db.run('UPDATE polls SET question = ?, multiple = ? WHERE id = ?', question, multiple, poll.id);
    pollId = poll.id;
  } else {
    pollId = Number(db.run('INSERT INTO polls (post_id, question, multiple) VALUES (?, ?, ?)', postId, question, multiple).lastInsertRowid);
  }

  const existing = db.all('SELECT id FROM poll_options WHERE poll_id = ?', pollId);
  const existingSet = new Set(existing.map((r) => Number(r.id)));
  const kept = new Set();
  labels.forEach((label, i) => {
    const oid = ids[i];
    if (oid && existingSet.has(oid)) {
      db.run('UPDATE poll_options SET label = ?, sort = ? WHERE id = ?', label, i, oid);
      kept.add(oid);
    } else {
      db.run('INSERT INTO poll_options (poll_id, label, sort) VALUES (?, ?, ?)', pollId, label, i);
    }
  });
  existing.forEach((opt) => {
    if (!kept.has(Number(opt.id))) db.run('DELETE FROM poll_options WHERE id = ?', opt.id);
  });
  return pollId;
}

/** 批量读取点赞状态与数量，返回 Map<targetId, {count, liked}>。 */
function loadLikes(targetType, targetIds, userId) {
  const map = new Map();
  const ids = Array.from(new Set((targetIds || []).map((v) => Number(v)).filter(Boolean)));
  ids.forEach((id) => map.set(id, { count: 0, liked: false }));
  if (ids.length === 0) return map;
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.all(
    `SELECT target_id, COUNT(*) AS c FROM likes WHERE target_type = ? AND target_id IN (${placeholders}) GROUP BY target_id`,
    targetType,
    ...ids
  );
  rows.forEach((r) => {
    const item = map.get(Number(r.target_id));
    if (item) item.count = Number(r.c) || 0;
  });
  if (userId) {
    const liked = db.all(
      `SELECT target_id FROM likes WHERE target_type = ? AND target_id IN (${placeholders}) AND user_id = ?`,
      targetType,
      ...ids,
      userId
    );
    liked.forEach((r) => {
      const item = map.get(Number(r.target_id));
      if (item) item.liked = true;
    });
  }
  return map;
}

/** 删除内容关联的点赞（支持单个 id 或 id 数组）。 */
function removeLikes(targetType, targetIds) {
  const ids = Array.isArray(targetIds) ? targetIds : [targetIds];
  const clean = Array.from(new Set(ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0)));
  if (clean.length === 0) return;
  const placeholders = clean.map(() => '?').join(',');
  db.run(
    `DELETE FROM likes WHERE target_type = ? AND target_id IN (${placeholders})`,
    targetType,
    ...clean
  );
}

/** 首页：帖子列表（分页 + 标签筛选 + 关键词搜索 + 排序 + 置顶）。 */
router.get('/', (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const tagId = req.query.tag ? parseInt(req.query.tag, 10) || null : null;
  const q = String(req.query.q || '').trim();
  const sort = SORTS[req.query.sort] ? String(req.query.sort) : 'latest';

  const where = [];
  const params = [];
  if (tagId) {
    // 兼容主标签字段与通用标签关联表
    where.push(
      `(p.tag_id = ? OR EXISTS (
         SELECT 1 FROM tag_links l
          WHERE l.target_type = 'post' AND l.target_id = p.id AND l.tag_id = ?
       ))`
    );
    params.push(tagId, tagId);
  }
  if (q) {
    where.push('(p.title LIKE ? OR p.content LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = Number(
    db.get(`SELECT COUNT(*) AS c FROM posts p ${whereSql}`, ...params).c
  );
  const pg = utils.paginate(total, page, PER_PAGE);

  const orderSql =
    sort === 'replies'
      ? `(SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) DESC, p.id DESC`
      : sort === 'hot'
        ? `( (SELECT COUNT(*) FROM likes l WHERE l.target_type = 'post' AND l.target_id = p.id) * 3
           + (SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) * 2
           + p.views / 10 ) DESC, p.id DESC`
        : 'p.id DESC';

  const posts = db.all(
    `SELECT p.id, p.title, p.content, p.tag_id, p.created_at, p.views, p.pinned,
            u.username, u.nickname, u.avatar, t.name AS tag_name,
            (SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) AS reply_count,
            (SELECT COUNT(*) FROM likes l WHERE l.target_type = 'post' AND l.target_id = p.id) AS like_count
       FROM posts p
       JOIN users u ON u.id = p.author_id
       LEFT JOIN tags t ON t.id = p.tag_id
       ${whereSql}
      ORDER BY p.pinned DESC, ${orderSql}
      LIMIT ? OFFSET ?`,
    ...params,
    pg.perPage,
    pg.offset
  );
  posts.forEach((p) => {
    p.excerpt = stripMarkdown(p.content).slice(0, 120);
  });
  tagging.attachTags(posts, tagging.TYPE_POST);

  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  const announcements = db.all(
    `SELECT a.id, a.title, a.content, a.pinned, a.created_at, u.username, u.nickname
       FROM announcements a
       JOIN users u ON u.id = a.author_id
      ORDER BY a.pinned DESC, a.id DESC
      LIMIT 5`
  );
  announcements.forEach((a) => {
    a.excerpt = stripMarkdown(a.content).slice(0, 80);
  });
  res.render('index', { posts, tags, pg, tagId, q, announcements, sort, SORTS });
});

/** 发帖页。 */
router.get('/posts/new', auth.requireLogin, (req, res) => {
  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('post_new', { tags });
});

/** 创建帖子。 */
router.post('/posts', auth.requireLogin, (req, res) => {
  const title = String(req.body.title || '').trim();
  const content = String(req.body.content || '').trim();
  const tagIds = tagging.readTagIds(req.body);
  const primaryTagId = tagIds.length ? tagIds[0] : null;

  if (!title || !content) {
    return utils.sendResult(req, res, { success: false, message: '标题和正文不能为空', redirect: '/posts/new' });
  }

  const info = db.run(
    'INSERT INTO posts (author_id, title, content, tag_id) VALUES (?, ?, ?, ?)',
    res.locals.currentUser.id,
    title,
    content,
    primaryTagId
  );
  tagging.setTags(tagging.TYPE_POST, info.lastInsertRowid, tagIds);
  syncPoll(info.lastInsertRowid, req.body);
  notify.notifyMentions({
    text: content,
    actorId: res.locals.currentUser.id,
    link: `/posts/${info.lastInsertRowid}`,
  });
  return utils.sendResult(req, res, {
    success: true,
    message: '帖子发布成功',
    redirect: `/posts/${info.lastInsertRowid}`,
  });
});

/** 帖子详情 + 回复。 */
router.get('/posts/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const post = db.get(
    `SELECT p.*, u.username, u.nickname, u.avatar, u.role AS author_role,
            t.name AS tag_name
       FROM posts p
       JOIN users u ON u.id = p.author_id
       LEFT JOIN tags t ON t.id = p.tag_id
      WHERE p.id = ?`,
    id
  );
  if (!post) return res.status(404).render('404');

  // 浏览量：同一会话内每个帖子只计一次
  if (req.session) {
    req.session.postViews = req.session.postViews || [];
    if (!req.session.postViews.includes(id)) {
      req.session.postViews.push(id);
      if (req.session.postViews.length > 200) req.session.postViews.shift();
      db.run('UPDATE posts SET views = views + 1 WHERE id = ?', id);
      post.views = Number(post.views) + 1;
    }
  }

  const replies = db.all(
    `SELECT r.*, u.username, u.nickname, u.avatar, u.role AS author_role
       FROM replies r
       JOIN users u ON u.id = r.author_id
      WHERE r.post_id = ?
      ORDER BY r.id ASC`,
    id
  );

  const currentUser = res.locals.currentUser;
  const userId = currentUser ? currentUser.id : null;
  const resolver = notify.mentionResolver();
  post.contentHtml = markdown.renderMarkdown(post.content, { mentionResolver: resolver });
  post.canManage = auth.canManageContent(currentUser, post.author_id, post.author_role);
  post.tags = tagging.getTags(tagging.TYPE_POST, post.id);
  post.poll = loadPoll(post.id, userId);
  post.likes = loadLikes('post', [post.id], userId).get(post.id) || { count: 0, liked: false };
  post.favorited = userId
    ? !!db.get('SELECT id FROM favorites WHERE user_id = ? AND post_id = ?', userId, post.id)
    : false;
  const replyLikes = loadLikes('reply', replies.map((r) => r.id), userId);
  replies.forEach((r) => {
    r.contentHtml = markdown.renderMarkdown(r.content, { mentionResolver: resolver });
    r.canManage = auth.canManageContent(currentUser, r.author_id, r.author_role);
    r.likes = replyLikes.get(r.id) || { count: 0, liked: false };
  });

  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('post_detail', { post, replies, tags, canPin: auth.isSuperAdmin(currentUser) });
});

/** 回复帖子。 */
router.post('/posts/:id/reply', auth.requireLogin, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const content = String(req.body.content || '').trim();
  if (!content) {
    return utils.sendResult(req, res, { success: false, message: '回复内容不能为空', redirect: `/posts/${postId}` });
  }
  const post = db.get('SELECT id, title, author_id FROM posts WHERE id = ?', postId);
  if (!post) return res.status(404).render('404');

  const me = res.locals.currentUser;
  db.run(
    'INSERT INTO replies (post_id, author_id, content) VALUES (?, ?, ?)',
    postId,
    me.id,
    content
  );
  // 通知帖子作者（自己回复自己除外）；同时处理 @提及
  if (post.author_id !== me.id) {
    notify.create(post.author_id, notify.TYPES.REPLY, {
      actorId: me.id,
      text: `回复了你的帖子《${String(post.title).slice(0, 60)}》`,
      link: `/posts/${postId}`,
    });
  }
  notify.notifyMentions({
    text: content,
    actorId: me.id,
    link: `/posts/${postId}`,
    excludeIds: [post.author_id],
  });
  return utils.sendResult(req, res, { success: true, message: '回复成功', redirect: `/posts/${postId}` });
});

/** 编辑帖子页（作者本人或管理员）。 */
router.get('/posts/:id/edit', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const post = db.get(
    `SELECT p.*, u.role AS author_role
       FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
    id
  );
  if (!post) return res.status(404).render('404');
  if (!auth.canManageContent(res.locals.currentUser, post.author_id, post.author_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限编辑该帖子', status: 403, redirect: `/posts/${id}` });
  }
  post.tags = tagging.getTags(tagging.TYPE_POST, post.id);
  post.poll = loadPoll(id, null);
  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('post_edit', { post, tags });
});

/** 更新帖子。 */
router.post('/posts/:id/edit', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const title = String(req.body.title || '').trim();
  const content = String(req.body.content || '').trim();
  const tagIds = tagging.readTagIds(req.body);
  const primaryTagId = tagIds.length ? tagIds[0] : null;

  const post = db.get(
    `SELECT p.*, u.role AS author_role
       FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
    id
  );
  if (!post) return res.status(404).render('404');
  if (!auth.canManageContent(res.locals.currentUser, post.author_id, post.author_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限编辑该帖子', status: 403, redirect: `/posts/${id}` });
  }
  if (!title || !content) {
    return utils.sendResult(req, res, { success: false, message: '标题和正文不能为空', redirect: `/posts/${id}/edit` });
  }

  db.run('UPDATE posts SET title = ?, content = ?, tag_id = ? WHERE id = ?', title, content, primaryTagId, id);
  tagging.setTags(tagging.TYPE_POST, id, tagIds);
  syncPoll(id, req.body);
  notify.notifyMentions({
    text: content,
    actorId: res.locals.currentUser.id,
    link: `/posts/${id}`,
  });
  return utils.sendResult(req, res, { success: true, message: '帖子已更新', redirect: `/posts/${id}` });
});

/** 置顶 / 取消置顶帖子（仅超级管理员）。 */
router.post('/posts/:id/pin', auth.requireSuperAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const post = db.get('SELECT id, title, pinned FROM posts WHERE id = ?', id);
  if (!post) return utils.sendResult(req, res, { success: false, message: '帖子不存在', redirect: '/' });
  const next = post.pinned ? 0 : 1;
  db.run('UPDATE posts SET pinned = ? WHERE id = ?', next, id);
  audit.log(res.locals.currentUser.id, next ? 'post.pin' : 'post.unpin', 'post', id, post.title);
  return utils.sendResult(req, res, {
    success: true,
    message: next ? '帖子已置顶' : '已取消置顶',
    redirect: `/posts/${id}`,
  });
});

/** 导出帖子为 Markdown 文件（登录用户）。 */
router.get('/posts/:id/export', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const post = db.get(
    `SELECT p.*, u.username, u.nickname FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
    id
  );
  if (!post) return res.status(404).render('404');
  const tags = tagging.getTags(tagging.TYPE_POST, id).map((t) => t.name);

  const slug = String(post.title)
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  const filename = `post-${post.id}${slug ? '-' + slug : ''}.md`;
  const md = [
    `# ${post.title}`,
    '',
    `- 作者：${post.nickname || post.username}`,
    `- 发布时间：${post.created_at}`,
    `- 浏览量：${post.views}`,
    tags.length ? `- 标签：${tags.join('、')}` : '',
    '',
    '---',
    '',
    post.content,
    '',
  ]
    .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
    .join('\n');

  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.attachment(filename);
  res.send(md);
});

/** 删除帖子。 */
router.post('/posts/:id/delete', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const post = db.get(
    `SELECT p.*, u.role AS author_role
       FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
    id
  );
  if (!post) return utils.sendResult(req, res, { success: false, message: '帖子不存在', redirect: '/' });
  if (!auth.canManageContent(res.locals.currentUser, post.author_id, post.author_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该帖子', status: 403, redirect: `/posts/${id}` });
  }
  const replyIds = db.all('SELECT id FROM replies WHERE post_id = ?', id).map((r) => r.id);
  db.run('DELETE FROM replies WHERE post_id = ?', id);
  db.run('DELETE FROM posts WHERE id = ?', id);
  tagging.removeAll(tagging.TYPE_POST, id);
  removeLikes('post', id);
  removeLikes('reply', replyIds);
  db.run('DELETE FROM favorites WHERE post_id = ?', id);
  db.run('DELETE FROM polls WHERE post_id = ?', id);
  audit.log(res.locals.currentUser.id, 'post.delete', 'post', id, post.title);
  return utils.sendResult(req, res, { success: true, message: '帖子已删除', redirect: '/' });
});

/** 删除回复。 */
router.post('/replies/:id/delete', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const reply = db.get(
    `SELECT r.*, u.role AS author_role
       FROM replies r JOIN users u ON u.id = r.author_id WHERE r.id = ?`,
    id
  );
  if (!reply) return utils.sendResult(req, res, { success: false, message: '回复不存在', redirect: '/' });
  if (!auth.canManageContent(res.locals.currentUser, reply.author_id, reply.author_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该回复', status: 403, redirect: `/posts/${reply.post_id}` });
  }
  db.run('DELETE FROM replies WHERE id = ?', id);
  removeLikes('reply', id);
  return utils.sendResult(req, res, { success: true, message: '回复已删除', redirect: `/posts/${reply.post_id}` });
});

/* ==================== 投票 / 点赞 / 收藏 交互路由 ==================== */

/** 投票（单选：更换选项；多选：整体替换勾选集合）。 */
router.post('/posts/:id/vote', auth.requireLogin, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const poll = db.get('SELECT * FROM polls WHERE post_id = ?', postId);
  if (!poll) return utils.sendResult(req, res, { success: false, message: '该帖子没有投票', redirect: `/posts/${postId}` });

  const optionIds = db.all('SELECT id FROM poll_options WHERE poll_id = ?', poll.id).map((r) => Number(r.id));
  const valid = new Set(optionIds);
  const selected = parseVoteIds(req.body, !!poll.multiple).filter((v) => valid.has(v));
  if (selected.length === 0) {
    return utils.sendResult(req, res, { success: false, message: '请选择至少一个选项', redirect: `/posts/${postId}` });
  }

  const userId = res.locals.currentUser.id;
  db.run(
    'DELETE FROM poll_votes WHERE user_id = ? AND option_id IN (SELECT id FROM poll_options WHERE poll_id = ?)',
    userId,
    poll.id
  );
  selected.forEach((oid) => {
    db.run('INSERT OR IGNORE INTO poll_votes (option_id, user_id) VALUES (?, ?)', oid, userId);
  });
  return utils.sendResult(req, res, { success: true, message: '投票成功', redirect: `/posts/${postId}` });
});

/** 点赞 / 取消点赞（帖子）。 */
router.post('/posts/:id/like', auth.requireLogin, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM posts WHERE id = ?', postId)) {
    return utils.sendResult(req, res, { success: false, message: '帖子不存在', redirect: '/' });
  }
  const userId = res.locals.currentUser.id;
  const existing = db.get(
    'SELECT id FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?',
    'post',
    postId,
    userId
  );
  if (existing) {
    db.run('DELETE FROM likes WHERE id = ?', existing.id);
    return utils.sendResult(req, res, { success: true, message: '已取消点赞', redirect: `/posts/${postId}` });
  }
  db.run('INSERT INTO likes (target_type, target_id, user_id) VALUES (?, ?, ?)', 'post', postId, userId);
  return utils.sendResult(req, res, { success: true, message: '点赞成功', redirect: `/posts/${postId}` });
});

/** 点赞 / 取消点赞（回复）。 */
router.post('/replies/:id/like', auth.requireLogin, (req, res) => {
  const replyId = parseInt(req.params.id, 10);
  const reply = db.get('SELECT id, post_id FROM replies WHERE id = ?', replyId);
  if (!reply) return utils.sendResult(req, res, { success: false, message: '回复不存在', redirect: '/' });
  const userId = res.locals.currentUser.id;
  const existing = db.get(
    'SELECT id FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?',
    'reply',
    replyId,
    userId
  );
  if (existing) {
    db.run('DELETE FROM likes WHERE id = ?', existing.id);
    return utils.sendResult(req, res, { success: true, message: '已取消点赞', redirect: `/posts/${reply.post_id}` });
  }
  db.run('INSERT INTO likes (target_type, target_id, user_id) VALUES (?, ?, ?)', 'reply', replyId, userId);
  return utils.sendResult(req, res, { success: true, message: '点赞成功', redirect: `/posts/${reply.post_id}` });
});

/** 收藏 / 取消收藏。 */
router.post('/posts/:id/favorite', auth.requireLogin, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM posts WHERE id = ?', postId)) {
    return utils.sendResult(req, res, { success: false, message: '帖子不存在', redirect: '/' });
  }
  const userId = res.locals.currentUser.id;
  const existing = db.get('SELECT id FROM favorites WHERE user_id = ? AND post_id = ?', userId, postId);
  if (existing) {
    db.run('DELETE FROM favorites WHERE id = ?', existing.id);
    return utils.sendResult(req, res, { success: true, message: '已取消收藏', redirect: req.body.back === '/favorites' ? '/favorites' : `/posts/${postId}` });
  }
  db.run('INSERT INTO favorites (user_id, post_id) VALUES (?, ?)', userId, postId);
  return utils.sendResult(req, res, { success: true, message: '收藏成功', redirect: `/posts/${postId}` });
});

/** 我的收藏页。 */
router.get('/favorites', auth.requireLogin, (req, res) => {
  const currentUser = res.locals.currentUser;
  const rows = db.all(
    `SELECT p.id, p.title, p.content, p.created_at, f.created_at AS favorited_at,
            u.username, u.nickname,
            (SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) AS reply_count,
            (SELECT COUNT(*) FROM likes l WHERE l.target_type = 'post' AND l.target_id = p.id) AS like_count
       FROM favorites f
       JOIN posts p ON p.id = f.post_id
       JOIN users u ON u.id = p.author_id
      WHERE f.user_id = ?
      ORDER BY f.id DESC`,
    currentUser.id
  );
  rows.forEach((p) => {
    p.excerpt = stripMarkdown(p.content).slice(0, 120);
  });
  tagging.attachTags(rows, tagging.TYPE_POST);
  res.render('favorites', { favorites: rows });
});

/** 简单去除 Markdown 语法用于列表摘要。 */
function stripMarkdown(s) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-`|]/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = router;
