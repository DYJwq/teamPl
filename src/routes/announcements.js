/**
 * 团队公告路由：列表 / 详情公开可见，发布 / 编辑 / 删除 / 置顶需管理员权限。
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

/** 公告列表页（公开，支持按标签筛选）。 */
router.get('/announcements', (req, res) => {
  const tagId = req.query.tag ? parseInt(req.query.tag, 10) || null : null;
  const announcements = tagId
    ? db.all(
        `SELECT a.*, u.username, u.nickname
           FROM announcements a JOIN users u ON u.id = a.author_id
          WHERE EXISTS (
            SELECT 1 FROM tag_links l
             WHERE l.target_type = 'announcement' AND l.target_id = a.id AND l.tag_id = ?
          )
          ORDER BY a.pinned DESC, a.id DESC`,
        tagId
      )
    : db.all(
        `SELECT a.*, u.username, u.nickname
           FROM announcements a JOIN users u ON u.id = a.author_id
          ORDER BY a.pinned DESC, a.id DESC`
      );
  const isAdmin = auth.isAdmin(res.locals.currentUser);
  announcements.forEach((a) => { a.isAdmin = isAdmin; });
  tagging.attachTags(announcements, tagging.TYPE_ANNOUNCEMENT);
  const allTags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('announcements', { announcements, allTags, tagId });
});

/** 发布公告页（管理员）。 */
router.get('/announcements/new', auth.requireAdmin, (req, res) => {
  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('announcement_new', { tags });
});

/** 创建公告（管理员）。 */
router.post('/announcements', auth.requireAdmin, (req, res) => {
  const title = String(req.body.title || '').trim();
  const content = String(req.body.content || '').trim();
  const pinned = req.body.pinned ? 1 : 0;
  if (!title || !content) {
    return utils.sendResult(req, res, { success: false, message: '标题和内容不能为空', redirect: '/announcements/new' });
  }
  const info = db.run(
    'INSERT INTO announcements (author_id, title, content, pinned) VALUES (?, ?, ?, ?)',
    res.locals.currentUser.id,
    title,
    content,
    pinned
  );
  tagging.setTags(tagging.TYPE_ANNOUNCEMENT, info.lastInsertRowid, tagging.readTagIds(req.body));
  audit.log(res.locals.currentUser.id, 'announcement.create', 'announcement', info.lastInsertRowid, title);
  notify.notifyMentions({
    text: content,
    actorId: res.locals.currentUser.id,
    link: `/announcements/${info.lastInsertRowid}`,
  });
  // 广播：给全体成员发送新公告通知
  const members = db.all('SELECT id FROM users WHERE kicked = 0');
  members.forEach((u) => {
    if (Number(u.id) === res.locals.currentUser.id) return;
    notify.create(u.id, notify.TYPES.ANNOUNCEMENT, {
      actorId: res.locals.currentUser.id,
      text: `发布了新公告《${title.slice(0, 60)}》`,
      link: `/announcements/${info.lastInsertRowid}`,
    });
  });
  return utils.sendResult(req, res, { success: true, message: '公告发布成功', redirect: `/announcements/${info.lastInsertRowid}` });
});

/** 公告详情（公开）。 */
router.get('/announcements/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const a = db.get(
    `SELECT a.*, u.username, u.nickname, u.role AS author_role
       FROM announcements a JOIN users u ON u.id = a.author_id WHERE a.id = ?`,
    id
  );
  if (!a) return res.status(404).render('404');
  a.contentHtml = markdown.renderMarkdown(a.content, { mentionResolver: notify.mentionResolver() });
  a.isAdmin = auth.isAdmin(res.locals.currentUser);
  a.tags = tagging.getTags(tagging.TYPE_ANNOUNCEMENT, a.id);
  res.render('announcement_detail', { a });
});

/** 编辑公告页（管理员）。 */
router.get('/announcements/:id/edit', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const a = db.get('SELECT * FROM announcements WHERE id = ?', id);
  if (!a) return res.status(404).render('404');
  a.tags = tagging.getTags(tagging.TYPE_ANNOUNCEMENT, a.id);
  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('announcement_edit', { a, tags });
});

/** 更新公告（管理员）。 */
router.post('/announcements/:id/edit', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const title = String(req.body.title || '').trim();
  const content = String(req.body.content || '').trim();
  const pinned = req.body.pinned ? 1 : 0;
  const a = db.get('SELECT id FROM announcements WHERE id = ?', id);
  if (!a) return res.status(404).render('404');
  if (!title || !content) {
    return utils.sendResult(req, res, { success: false, message: '标题和内容不能为空', redirect: `/announcements/${id}/edit` });
  }
  db.run(
    "UPDATE announcements SET title = ?, content = ?, pinned = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    title,
    content,
    pinned,
    id
  );
  tagging.setTags(tagging.TYPE_ANNOUNCEMENT, id, tagging.readTagIds(req.body));
  audit.log(res.locals.currentUser.id, 'announcement.edit', 'announcement', id, title);
  return utils.sendResult(req, res, { success: true, message: '公告已更新', redirect: `/announcements/${id}` });
});

/** 删除公告（管理员）。 */
router.post('/announcements/:id/delete', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const a = db.get('SELECT id, title FROM announcements WHERE id = ?', id);
  if (!a) return utils.sendResult(req, res, { success: false, message: '公告不存在', redirect: '/announcements' });
  db.run('DELETE FROM announcements WHERE id = ?', id);
  tagging.removeAll(tagging.TYPE_ANNOUNCEMENT, id);
  audit.log(res.locals.currentUser.id, 'announcement.delete', 'announcement', id, a.title);
  return utils.sendResult(req, res, { success: true, message: '公告已删除', redirect: '/announcements' });
});

/** 置顶 / 取消置顶（管理员）。 */
router.post('/announcements/:id/pin', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const a = db.get('SELECT pinned, title FROM announcements WHERE id = ?', id);
  if (!a) return utils.sendResult(req, res, { success: false, message: '公告不存在', redirect: '/announcements' });
  db.run('UPDATE announcements SET pinned = ? WHERE id = ?', a.pinned ? 0 : 1, id);
  audit.log(res.locals.currentUser.id, a.pinned ? 'announcement.unpin' : 'announcement.pin', 'announcement', id, a.title);
  return utils.sendResult(req, res, { success: true, message: a.pinned ? '已取消置顶' : '已置顶', redirect: '/announcements' });
});

module.exports = router;
