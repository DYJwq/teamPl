/**
 * 管理后台路由：用户/帖子/回复/工单/标签/举报/审计日志管理。
 * 权限：admin 可进入并协助管理内容；__admin__ 额外拥有踢人、任命/撤销管理员、标签管理。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const tagging = require('../tagging');
const audit = require('../audit');
const notify = require('../notify');
const reportsModule = require('./reports');

const REPORT_STATUS = { open: '待处理', resolved: '已处理', dismissed: '已驳回' };

/** 管理后台首页。 */
router.get('/admin', auth.requireAdmin, (req, res) => {
  const tab = String(req.query.tab || 'users');
  const users = db.all(
    `SELECT id, username, role, nickname, email, kicked, created_at,
            (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count
       FROM users u ORDER BY u.id ASC`
  );
  const posts = db.all(
    `SELECT p.id, p.title, p.created_at, u.username, u.role AS author_role
       FROM posts p JOIN users u ON u.id = p.author_id ORDER BY p.id DESC`
  );
  const replies = db.all(
    `SELECT r.id, r.content, r.created_at, r.post_id, u.username, u.role AS author_role
       FROM replies r JOIN users u ON u.id = r.author_id ORDER BY r.id DESC`
  );
  const tickets = db.all(
    `SELECT t.id, t.title, t.type, t.status, t.priority, t.created_at, u.username, u.role AS submitter_role
       FROM tickets t JOIN users u ON u.id = t.submitter_id ORDER BY t.id DESC`
  );
  const tags = db.all(`SELECT * FROM tags ORDER BY name ASC`);
  tagging.attachUsage(tags);

  const reports = db.all(
    `SELECT r.*, u.username AS reporter_username, u.nickname AS reporter_nickname
       FROM reports r JOIN users u ON u.id = r.reporter_id
      ORDER BY r.id DESC LIMIT 300`
  );
  reports.forEach((rp) => {
    rp.target = reportsModule.resolveTarget(rp.target_type, rp.target_id);
    rp.typeLabel = reportsModule.TARGET_TYPE_LABEL[rp.target_type] || rp.target_type;
    rp.statusLabel = REPORT_STATUS[rp.status] || rp.status;
  });

  const logs = audit.recent(300);

  res.render('admin', {
    tab,
    users,
    posts,
    replies,
    tickets,
    tags,
    reports,
    logs,
    REPORT_STATUS,
    currentUser: res.locals.currentUser,
  });
});

/** 踢出用户（仅超级管理员；不可踢出 __admin__）。 */
router.post('/admin/users/:id/kick', auth.requireSuperAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const user = db.get('SELECT id, username, role FROM users WHERE id = ?', id);
  if (!user) return utils.sendResult(req, res, { success: false, message: '用户不存在', redirect: '/admin' });
  if (user.role === auth.ROLE_SUPER_ADMIN) {
    return utils.sendResult(req, res, { success: false, message: '不能移出超级管理员', status: 403, redirect: '/admin' });
  }
  db.run('UPDATE users SET kicked = 1 WHERE id = ?', id);
  audit.log(res.locals.currentUser.id, 'user.kick', 'user', id, user.username);
  return utils.sendResult(req, res, { success: true, message: `已将 ${user.username} 移出团队`, redirect: '/admin?tab=users' });
});

/** 恢复被踢出用户（仅超级管理员）。 */
router.post('/admin/users/:id/unkick', auth.requireSuperAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const user = db.get('SELECT id, username FROM users WHERE id = ?', id);
  if (!user) return utils.sendResult(req, res, { success: false, message: '用户不存在', redirect: '/admin' });
  db.run('UPDATE users SET kicked = 0 WHERE id = ?', id);
  audit.log(res.locals.currentUser.id, 'user.unkick', 'user', id, user.username);
  return utils.sendResult(req, res, { success: true, message: `已恢复 ${user.username} 的团队资格`, redirect: '/admin?tab=users' });
});

/** 任命/撤销管理员（仅超级管理员；不可操作 __admin__）。 */
router.post('/admin/users/:id/role', auth.requireSuperAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const role = String(req.body.role || '');
  if (role !== 'admin' && role !== 'user') {
    return utils.sendResult(req, res, { success: false, message: '角色不合法', redirect: '/admin?tab=users' });
  }
  const user = db.get('SELECT id, username, role FROM users WHERE id = ?', id);
  if (!user) return utils.sendResult(req, res, { success: false, message: '用户不存在', redirect: '/admin' });
  if (user.role === auth.ROLE_SUPER_ADMIN) {
    return utils.sendResult(req, res, { success: false, message: '不能修改超级管理员角色', status: 403, redirect: '/admin' });
  }
  db.run('UPDATE users SET role = ? WHERE id = ?', role, id);
  audit.log(res.locals.currentUser.id, role === 'admin' ? 'user.promote' : 'user.demote', 'user', id, user.username);
  const label = role === 'admin' ? '任命为管理员' : '撤销管理员权限';
  return utils.sendResult(req, res, { success: true, message: `已${label}：${user.username}`, redirect: '/admin?tab=users' });
});

/** 删除帖子（管理员；__admin__ 可删任意，admin 不可删 __admin__ 的）。 */
router.post('/admin/posts/:id/delete', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const post = db.get(
    `SELECT p.*, u.role AS author_role FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
    id
  );
  if (!post) return utils.sendResult(req, res, { success: false, message: '帖子不存在', redirect: '/admin' });
  if (!auth.canManageContent(res.locals.currentUser, post.author_id, post.author_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该帖子', status: 403, redirect: '/admin' });
  }
  const replyIds = db.all('SELECT id FROM replies WHERE post_id = ?', id).map((r) => r.id);
  db.run('DELETE FROM replies WHERE post_id = ?', id);
  db.run('DELETE FROM posts WHERE id = ?', id);
  tagging.removeAll(tagging.TYPE_POST, id);
  const placeholders = replyIds.length ? replyIds.map(() => '?').join(',') : '';
  db.run('DELETE FROM likes WHERE target_type = ? AND target_id = ?', 'post', id);
  if (placeholders) db.run(`DELETE FROM likes WHERE target_type = ? AND target_id IN (${placeholders})`, 'reply', ...replyIds);
  db.run('DELETE FROM favorites WHERE post_id = ?', id);
  db.run('DELETE FROM polls WHERE post_id = ?', id);
  audit.log(res.locals.currentUser.id, 'post.delete', 'post', id, post.title);
  return utils.sendResult(req, res, { success: true, message: '帖子已删除', redirect: '/admin?tab=posts' });
});

/** 删除回复（管理员）。 */
router.post('/admin/replies/:id/delete', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const reply = db.get(
    `SELECT r.*, u.role AS author_role FROM replies r JOIN users u ON u.id = r.author_id WHERE r.id = ?`,
    id
  );
  if (!reply) return utils.sendResult(req, res, { success: false, message: '回复不存在', redirect: '/admin' });
  if (!auth.canManageContent(res.locals.currentUser, reply.author_id, reply.author_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该回复', status: 403, redirect: '/admin' });
  }
  db.run('DELETE FROM replies WHERE id = ?', id);
  db.run('DELETE FROM likes WHERE target_type = ? AND target_id = ?', 'reply', id);
  audit.log(res.locals.currentUser.id, 'reply.delete', 'reply', id, String(reply.content).slice(0, 60));
  return utils.sendResult(req, res, { success: true, message: '回复已删除', redirect: '/admin?tab=replies' });
});

/** 删除工单（管理员）。 */
router.post('/admin/tickets/:id/delete', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const ticket = db.get(
    `SELECT t.*, u.role AS submitter_role FROM tickets t JOIN users u ON u.id = t.submitter_id WHERE t.id = ?`,
    id
  );
  if (!ticket) return utils.sendResult(req, res, { success: false, message: '工单不存在', redirect: '/admin' });
  if (!auth.canManageContent(res.locals.currentUser, ticket.submitter_id, ticket.submitter_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该工单', status: 403, redirect: '/admin' });
  }
  db.run('DELETE FROM ticket_replies WHERE ticket_id = ?', id);
  db.run('DELETE FROM tickets WHERE id = ?', id);
  tagging.removeAll(tagging.TYPE_TICKET, id);
  audit.log(res.locals.currentUser.id, 'ticket.delete', 'ticket', id, ticket.title);
  return utils.sendResult(req, res, { success: true, message: '工单已删除', redirect: '/admin?tab=tickets' });
});

/** 处理举报：标记为已处理并通知举报人。 */
router.post('/admin/reports/:id/resolve', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const report = db.get('SELECT * FROM reports WHERE id = ?', id);
  if (!report) return utils.sendResult(req, res, { success: false, message: '举报不存在', redirect: '/admin?tab=reports' });
  db.run(
    "UPDATE reports SET status = 'resolved', handled_by = ?, handled_at = datetime('now','localtime') WHERE id = ?",
    res.locals.currentUser.id,
    id
  );
  audit.log(res.locals.currentUser.id, 'report.resolve', report.target_type, report.target_id);
  const resolved = reportsModule.resolveTarget(report.target_type, report.target_id);
  notify.create(report.reporter_id, notify.TYPES.REPORT, {
    actorId: res.locals.currentUser.id,
    text: '你提交的举报已被处理',
    link: resolved ? resolved.link : '/',
  });
  return utils.sendResult(req, res, { success: true, message: '举报已标记为已处理', redirect: '/admin?tab=reports' });
});

/** 驳回举报。 */
router.post('/admin/reports/:id/dismiss', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const report = db.get('SELECT * FROM reports WHERE id = ?', id);
  if (!report) return utils.sendResult(req, res, { success: false, message: '举报不存在', redirect: '/admin?tab=reports' });
  db.run(
    "UPDATE reports SET status = 'dismissed', handled_by = ?, handled_at = datetime('now','localtime') WHERE id = ?",
    res.locals.currentUser.id,
    id
  );
  audit.log(res.locals.currentUser.id, 'report.dismiss', report.target_type, report.target_id);
  const dismissed = reportsModule.resolveTarget(report.target_type, report.target_id);
  notify.create(report.reporter_id, notify.TYPES.REPORT, {
    actorId: res.locals.currentUser.id,
    text: '你提交的举报经核实未被采纳',
    link: dismissed ? dismissed.link : '/',
  });
  return utils.sendResult(req, res, { success: true, message: '举报已驳回', redirect: '/admin?tab=reports' });
});

module.exports = router;
