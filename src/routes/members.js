/**
 * 成员列表路由：展示团队成员（公开浏览，支持搜索），按角色分组。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');

/** 成员列表页（公开）：未被移出的用户，含内容统计与用户标签。 */
router.get('/members', (req, res) => {
  const q = String(req.query.q || '').trim();
  const params = [];
  const where = ['u.kicked = 0'];
  if (q) {
    where.push('(u.username LIKE ? OR u.nickname LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const users = db.all(
    `SELECT u.id, u.username, u.nickname, u.avatar, u.role, u.bio, u.created_at,
            (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count,
            (SELECT COUNT(*) FROM replies r WHERE r.author_id = u.id) AS reply_count,
            (SELECT COUNT(*) FROM files f WHERE f.uploader_id = u.id) AS file_count,
            (SELECT COUNT(*) FROM tickets t WHERE t.submitter_id = u.id) AS ticket_count
       FROM users u
      WHERE ${where.join(' AND ')}
      ORDER BY u.id ASC`,
    ...params
  );
  users.forEach((u) => {
    u.tags = db.all('SELECT tag FROM user_tags WHERE user_id = ? ORDER BY id ASC', u.id);
  });

  const groups = [
    { key: '__admin__', label: '超级管理员', icon: '👑', list: users.filter((u) => u.role === '__admin__') },
    { key: 'admin', label: '管理员', icon: '🛡️', list: users.filter((u) => u.role === 'admin') },
    { key: 'user', label: '成员', icon: '👤', list: users.filter((u) => u.role === 'user') },
  ].filter((g) => g.list.length);

  res.render('members', { groups, q, total: users.length });
});

module.exports = router;
