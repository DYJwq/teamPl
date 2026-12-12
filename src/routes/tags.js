/**
 * 标签路由：标签浏览页 + 管理员标签管理（支持颜色与分组）。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const tagging = require('../tagging');
const audit = require('../audit');

/** 标签列表（含各类内容使用量，公开浏览，按分组展示）。 */
router.get('/tags', (req, res) => {
  const tags = db.all('SELECT * FROM tags ORDER BY group_name ASC, name ASC');
  tagging.attachUsage(tags);
  const groups = [];
  const map = new Map();
  tags.forEach((t) => {
    const key = String(t.group_name || '').trim() || '未分组';
    let g = map.get(key);
    if (!g) {
      g = { name: key, tags: [] };
      map.set(key, g);
      groups.push(g);
    }
    g.tags.push(t);
  });
  res.render('tags', { tags, groups });
});

/** 新增标签（仅超级管理员；可设置颜色与分组）。 */
router.post('/admin/tags', auth.requireSuperAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  const groupName = String(req.body.group_name || '').trim().slice(0, 20);
  const color = utils.sanitizeColor(req.body.color);
  if (!name) {
    return utils.sendResult(req, res, { success: false, message: '标签名不能为空', redirect: '/admin?tab=tags' });
  }
  if (name.length > 20) {
    return utils.sendResult(req, res, { success: false, message: '标签名过长（最多 20 字）', redirect: '/admin?tab=tags' });
  }
  const exists = db.get('SELECT id FROM tags WHERE name = ?', name);
  if (exists) {
    return utils.sendResult(req, res, { success: false, message: '标签已存在', redirect: '/admin?tab=tags' });
  }
  db.run('INSERT INTO tags (name, color, group_name) VALUES (?, ?, ?)', name, color, groupName);
  audit.log(res.locals.currentUser.id, 'tag.add', 'tag', 0, `${name}（${groupName || '未分组'}）`);
  return utils.sendResult(req, res, { success: true, message: '标签已添加', redirect: '/admin?tab=tags' });
});

/** 编辑标签颜色 / 分组（仅超级管理员）。 */
router.post('/admin/tags/:id/edit', auth.requireSuperAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const tag = db.get('SELECT id, name FROM tags WHERE id = ?', id);
  if (!tag) return utils.sendResult(req, res, { success: false, message: '标签不存在', redirect: '/admin?tab=tags' });
  const groupName = String(req.body.group_name || '').trim().slice(0, 20);
  const color = utils.sanitizeColor(req.body.color);
  db.run('UPDATE tags SET color = ?, group_name = ? WHERE id = ?', color, groupName, id);
  audit.log(res.locals.currentUser.id, 'tag.edit', 'tag', id, tag.name);
  return utils.sendResult(req, res, { success: true, message: '标签已更新', redirect: '/admin?tab=tags' });
});

/** 删除标签（仅超级管理员）。 */
router.post('/admin/tags/:id/delete', auth.requireSuperAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const tag = db.get('SELECT id, name FROM tags WHERE id = ?', id);
  if (!tag) return utils.sendResult(req, res, { success: false, message: '标签不存在', redirect: '/admin?tab=tags' });
  // 解除帖子与该标签的关联后删除
  db.run('UPDATE posts SET tag_id = NULL WHERE tag_id = ?', id);
  db.run('DELETE FROM tag_links WHERE tag_id = ?', id);
  db.run('DELETE FROM tags WHERE id = ?', id);
  audit.log(res.locals.currentUser.id, 'tag.delete', 'tag', id, tag.name);
  return utils.sendResult(req, res, { success: true, message: '标签已删除', redirect: '/admin?tab=tags' });
});

module.exports = router;
