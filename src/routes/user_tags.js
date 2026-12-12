/**
 * 用户标签路由：管理员给成员添加 / 移除自定义标签（不可操作 __admin__）。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');

/** 给用户添加标签（管理员）。 */
router.post('/users/:id/tags', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const tag = String(req.body.tag || '').trim();
  const user = db.get('SELECT id, username, role FROM users WHERE id = ?', id);
  if (!user) return utils.sendResult(req, res, { success: false, message: '用户不存在', redirect: '/admin?tab=users' });
  if (user.role === auth.ROLE_SUPER_ADMIN) {
    return utils.sendResult(req, res, { success: false, message: '不能给超级管理员打标签', status: 403, redirect: `/users/${id}` });
  }
  if (!tag) {
    return utils.sendResult(req, res, { success: false, message: '标签不能为空', redirect: `/users/${id}` });
  }
  if (tag.length > 16) {
    return utils.sendResult(req, res, { success: false, message: '标签过长（最多 16 字）', redirect: `/users/${id}` });
  }
  const exists = db.get('SELECT id FROM user_tags WHERE user_id = ? AND tag = ?', id, tag);
  if (exists) {
    return utils.sendResult(req, res, { success: false, message: '该用户已有此标签', redirect: `/users/${id}` });
  }
  db.run('INSERT INTO user_tags (user_id, tag) VALUES (?, ?)', id, tag);
  return utils.sendResult(req, res, { success: true, message: '标签已添加', redirect: `/users/${id}` });
});

/** 移除用户标签（管理员）。 */
router.post('/user-tags/:tagId/delete', auth.requireAdmin, (req, res) => {
  const tagId = parseInt(req.params.tagId, 10);
  const row = db.get('SELECT id, user_id FROM user_tags WHERE id = ?', tagId);
  if (!row) return utils.sendResult(req, res, { success: false, message: '标签不存在', redirect: '/admin?tab=users' });
  db.run('DELETE FROM user_tags WHERE id = ?', tagId);
  return utils.sendResult(req, res, { success: true, message: '标签已移除', redirect: `/users/${row.user_id}` });
});

module.exports = router;
