/**
 * JSON API（统一返回结构 { success, message, data }）。
 * 用于程序化访问核心能力，是第 9 节“接口统一返回结构”建议的落地。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const config = require('../config').config;
const markdown = require('../markdown');
const tagging = require('../tagging');
const notify = require('../notify');

router.get('/health', (_req, res) => {
  res.json({ success: true, message: 'ok', data: { name: 'TeamPl', time: new Date().toISOString() } });
});

// —— 认证 ——
router.post('/auth/register', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const invite = String(req.body.invite || '').trim();
  if (!username || !password || !invite) {
    return res.status(400).json({ success: false, message: '账号名、密码、邀请码均为必填项' });
  }
  if (password.length < 6) {
    return res.status(400).json({ success: false, message: '密码长度至少 6 位' });
  }
  if (invite !== config.invite.code) {
    return res.status(400).json({ success: false, message: '邀请码错误' });
  }
  if (db.get('SELECT id FROM users WHERE username = ?', username)) {
    return res.status(400).json({ success: false, message: '账号名已存在' });
  }
  db.run('INSERT INTO users (username, password_hash, role, nickname) VALUES (?, ?, ?, ?)', username, utils.md5(password), 'user', username);
  const user = db.get('SELECT id, username, role, nickname FROM users WHERE username = ?', username);
  req.session.userId = user.id;
  res.json({ success: true, message: '注册成功', data: user });
});

router.post('/auth/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const user = db.get('SELECT * FROM users WHERE username = ?', username);
  if (!user || user.password_hash !== utils.md5(password)) {
    return res.status(401).json({ success: false, message: '账号或密码错误' });
  }
  if (user.kicked) {
    return res.status(403).json({ success: false, message: '该账号已被移出团队' });
  }
  req.session.userId = user.id;
  res.json({ success: true, message: '登录成功', data: { id: user.id, username: user.username, role: user.role } });
});

router.post('/auth/logout', auth.requireLogin, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('teampl.sid');
    res.json({ success: true, message: '已退出登录' });
  });
});

router.post('/auth/password', auth.requireLogin, (req, res) => {
  const currentPassword = String(req.body.current_password || req.body.old_password || '');
  const newPassword = String(req.body.new_password || '');
  const userId = res.locals.currentUser.id;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ success: false, message: '请提供原密码与新密码' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ success: false, message: '新密码长度至少 6 位' });
  }
  const row = db.get('SELECT password_hash FROM users WHERE id = ?', userId);
  if (!row || row.password_hash !== utils.md5(currentPassword)) {
    return res.status(400).json({ success: false, message: '原密码不正确' });
  }
  db.run('UPDATE users SET password_hash = ? WHERE id = ?', utils.md5(newPassword), userId);
  res.json({ success: true, message: '密码已更新' });
});

// —— 查询类 ——
router.get('/posts', (_req, res) => {
  const posts = db.all(
    `SELECT p.id, p.title, p.created_at, u.username, t.name AS tag_name
       FROM posts p JOIN users u ON u.id = p.author_id LEFT JOIN tags t ON t.id = p.tag_id
      ORDER BY p.id DESC LIMIT 50`
  );
  tagging.attachTags(posts, tagging.TYPE_POST);
  res.json({ success: true, message: 'ok', data: posts });
});

router.get('/posts/:id', (req, res) => {
  const post = db.get(
    `SELECT p.*, u.username, u.nickname, t.name AS tag_name
       FROM posts p JOIN users u ON u.id = p.author_id LEFT JOIN tags t ON t.id = p.tag_id WHERE p.id = ?`,
    parseInt(req.params.id, 10)
  );
  if (!post) return res.status(404).json({ success: false, message: '帖子不存在' });
  post.content_html = markdown.renderMarkdown(post.content, { mentionResolver: notify.mentionResolver() });
  post.tags = tagging.getTags(tagging.TYPE_POST, post.id);
  res.json({ success: true, message: 'ok', data: post });
});

router.get('/tags', (_req, res) => {
  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  tagging.attachUsage(tags);
  res.json({ success: true, message: 'ok', data: tags });
});

router.get('/files', auth.requireLogin, (_req, res) => {
  const files = db.all(
    `SELECT f.id, f.original_name, f.size, f.mime_type, f.download_count, f.created_at, u.username
       FROM files f JOIN users u ON u.id = f.uploader_id ORDER BY f.id DESC`
  );
  res.json({ success: true, message: 'ok', data: files });
});

router.get('/tickets', auth.requireLogin, (req, res) => {
  const currentUser = res.locals.currentUser;
  const rows = auth.isAdmin(currentUser)
    ? db.all(`SELECT t.*, u.username FROM tickets t JOIN users u ON u.id = t.submitter_id ORDER BY t.id DESC`)
    : db.all(`SELECT t.*, u.username FROM tickets t JOIN users u ON u.id = t.submitter_id WHERE t.submitter_id = ? ORDER BY t.id DESC`, currentUser.id);
  res.json({ success: true, message: 'ok', data: rows });
});

// —— 编辑区实时预览 ——
// 服务端渲染 Markdown + LaTeX + 代码高亮，保证预览与最终展示完全一致。
router.post('/markdown/preview', auth.requireLogin, (req, res) => {
  const content = String(req.body.content || '');
  if (content.length > 200000) {
    return res.status(400).json({ success: false, message: '内容过长，无法预览' });
  }
  res.json({
    success: true,
    message: 'ok',
    data: { html: markdown.renderMarkdown(content, { mentionResolver: notify.mentionResolver() }) },
  });
});

module.exports = router;
