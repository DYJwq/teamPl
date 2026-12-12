/**
 * 工单路由。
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

const TICKET_TYPES = ['问题反馈', '功能建议', '标签申请', '其他'];
const TICKET_STATUS = {
  open: '待处理',
  processing: '处理中',
  closed: '已关闭',
};
const STATUS_FLOW = ['open', 'processing', 'closed'];

/** 工单优先级：低 / 普通 / 高 / 紧急。 */
const TICKET_PRIORITY = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急',
};
const PRIORITY_FLOW = ['low', 'normal', 'high', 'urgent'];

/** 工单列表：普通用户看自己的，管理员看全部；支持按标签筛选。 */
router.get('/tickets', auth.requireLogin, (req, res) => {
  const currentUser = res.locals.currentUser;
  const tagId = req.query.tag ? parseInt(req.query.tag, 10) || null : null;
  const params = [];
  const where = [];

  if (!auth.isAdmin(currentUser)) {
    where.push('t.submitter_id = ?');
    params.push(currentUser.id);
  }
  if (tagId) {
    where.push(
      `EXISTS (SELECT 1 FROM tag_links l WHERE l.target_type = 'ticket' AND l.target_id = t.id AND l.tag_id = ?)`
    );
    params.push(tagId);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.all(
    `SELECT t.*, u.username, u.nickname
       FROM tickets t JOIN users u ON u.id = t.submitter_id
       ${whereSql}
      ORDER BY t.id DESC`,
    ...params
  );
  tagging.attachTags(rows, tagging.TYPE_TICKET);
  const allTags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('tickets', { tickets: rows, TICKET_STATUS, TICKET_PRIORITY, allTags, tagId });
});

/** 新建工单页。 */
router.get('/tickets/new', auth.requireLogin, (req, res) => {
  const tags = db.all('SELECT * FROM tags ORDER BY name ASC');
  res.render('ticket_new', { TICKET_TYPES, TICKET_PRIORITY, tags });
});

/** 提交工单。 */
router.post('/tickets', auth.requireLogin, (req, res) => {
  const title = String(req.body.title || '').trim();
  const description = String(req.body.description || '').trim();
  const type = String(req.body.type || '');
  const priority = PRIORITY_FLOW.includes(String(req.body.priority)) ? String(req.body.priority) : 'normal';
  if (!title || !description) {
    return utils.sendResult(req, res, { success: false, message: '标题和描述不能为空', redirect: '/tickets/new' });
  }
  if (!TICKET_TYPES.includes(type)) {
    return utils.sendResult(req, res, { success: false, message: '工单类型不合法', redirect: '/tickets/new' });
  }
  const info = db.run(
    'INSERT INTO tickets (submitter_id, title, description, type, priority) VALUES (?, ?, ?, ?, ?)',
    res.locals.currentUser.id,
    title,
    description,
    type,
    priority
  );
  tagging.setTags(tagging.TYPE_TICKET, info.lastInsertRowid, tagging.readTagIds(req.body));
  notify.notifyMentions({
    text: description,
    actorId: res.locals.currentUser.id,
    link: `/tickets/${info.lastInsertRowid}`,
  });
  // 通知管理员收到新工单
  notify.notifyAdmins({
    actorId: res.locals.currentUser.id,
    text: `提交了新工单《${title.slice(0, 60)}》`,
    link: `/tickets/${info.lastInsertRowid}`,
  });
  return utils.sendResult(req, res, { success: true, message: '工单提交成功', redirect: `/tickets/${info.lastInsertRowid}` });
});

/** 工单详情。 */
router.get('/tickets/:id', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const ticket = db.get(
    `SELECT t.*, u.username, u.nickname, u.role AS submitter_role
       FROM tickets t JOIN users u ON u.id = t.submitter_id WHERE t.id = ?`,
    id
  );
  if (!ticket) return res.status(404).render('404');

  const currentUser = res.locals.currentUser;
  const isAdmin = auth.isAdmin(currentUser);
  // 非管理员只能查看自己的工单
  if (!isAdmin && ticket.submitter_id !== currentUser.id) {
    return utils.sendResult(req, res, { success: false, message: '无权限查看该工单', status: 403, redirect: '/tickets' });
  }

  const replies = db.all(
    `SELECT r.*, u.username, u.nickname, u.role AS author_role
       FROM ticket_replies r JOIN users u ON u.id = r.author_id
      WHERE r.ticket_id = ? ORDER BY r.id ASC`,
    id
  );
  const resolver = notify.mentionResolver();
  ticket.descriptionHtml = markdown.renderMarkdown(ticket.description, { mentionResolver: resolver });
  replies.forEach((r) => { r.contentHtml = markdown.renderMarkdown(r.content, { mentionResolver: resolver }); });
  ticket.canManage = auth.canManageContent(currentUser, ticket.submitter_id, ticket.submitter_role);
  ticket.tags = tagging.getTags(tagging.TYPE_TICKET, ticket.id);
  const allTags = db.all('SELECT * FROM tags ORDER BY name ASC');

  res.render('ticket_detail', {
    ticket,
    replies,
    TICKET_STATUS,
    STATUS_FLOW,
    TICKET_PRIORITY,
    PRIORITY_FLOW,
    isAdmin,
    allTags,
  });
});

/** 更新工单标签（提交人本人或管理员）。 */
router.post('/tickets/:id/tags', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const ticket = db.get(
    `SELECT t.*, u.role AS submitter_role
       FROM tickets t JOIN users u ON u.id = t.submitter_id WHERE t.id = ?`,
    id
  );
  if (!ticket) return utils.sendResult(req, res, { success: false, message: '工单不存在', redirect: '/tickets' });
  if (!auth.canManageContent(res.locals.currentUser, ticket.submitter_id, ticket.submitter_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限修改该工单的标签', status: 403, redirect: `/tickets/${id}` });
  }
  tagging.setTags(tagging.TYPE_TICKET, id, tagging.readTagIds(req.body));
  return utils.sendResult(req, res, { success: true, message: '工单标签已更新', redirect: `/tickets/${id}` });
});

/** 回复工单（提交人本人或管理员）。 */
router.post('/tickets/:id/reply', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const content = String(req.body.content || '').trim();
  if (!content) {
    return utils.sendResult(req, res, { success: false, message: '回复内容不能为空', redirect: `/tickets/${id}` });
  }
  const ticket = db.get('SELECT * FROM tickets WHERE id = ?', id);
  if (!ticket) return res.status(404).render('404');
  const currentUser = res.locals.currentUser;
  if (!auth.isAdmin(currentUser) && ticket.submitter_id !== currentUser.id) {
    return utils.sendResult(req, res, { success: false, message: '无权限回复该工单', status: 403, redirect: '/tickets' });
  }
  db.run('INSERT INTO ticket_replies (ticket_id, author_id, content) VALUES (?, ?, ?)', id, currentUser.id, content);
  // 通知工单提交人（自己回复自己除外），并处理 @提及
  if (ticket.submitter_id !== currentUser.id) {
    notify.create(ticket.submitter_id, notify.TYPES.TICKET_REPLY, {
      actorId: currentUser.id,
      text: `回复了你的工单《${String(ticket.title).slice(0, 60)}》`,
      link: `/tickets/${id}`,
    });
  }
  notify.notifyMentions({
    text: content,
    actorId: currentUser.id,
    link: `/tickets/${id}`,
    excludeIds: [ticket.submitter_id],
  });
  return utils.sendResult(req, res, { success: true, message: '回复成功', redirect: `/tickets/${id}` });
});

/** 变更工单优先级（管理员）。 */
router.post('/tickets/:id/priority', auth.requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const priority = String(req.body.priority || '');
  if (!PRIORITY_FLOW.includes(priority)) {
    return utils.sendResult(req, res, { success: false, message: '优先级不合法', redirect: `/tickets/${id}` });
  }
  const ticket = db.get('SELECT * FROM tickets WHERE id = ?', id);
  if (!ticket) return res.status(404).render('404');
  db.run('UPDATE tickets SET priority = ? WHERE id = ?', priority, id);
  audit.log(res.locals.currentUser.id, 'ticket.priority', 'ticket', id, `${ticket.priority} → ${priority}`);
  if (ticket.submitter_id !== res.locals.currentUser.id) {
    notify.create(ticket.submitter_id, notify.TYPES.TICKET_STATUS, {
      actorId: res.locals.currentUser.id,
      text: `将你的工单《${String(ticket.title).slice(0, 60)}》优先级调整为「${TICKET_PRIORITY[priority]}」`,
      link: `/tickets/${id}`,
    });
  }
  return utils.sendResult(req, res, { success: true, message: '工单优先级已更新', redirect: `/tickets/${id}` });
});

/** 变更工单状态（管理员；提交人可关闭自己的工单）。 */
router.post('/tickets/:id/status', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const status = String(req.body.status || '');
  if (!STATUS_FLOW.includes(status)) {
    return utils.sendResult(req, res, { success: false, message: '状态不合法', redirect: `/tickets/${id}` });
  }
  const ticket = db.get('SELECT * FROM tickets WHERE id = ?', id);
  if (!ticket) return res.status(404).render('404');
  const currentUser = res.locals.currentUser;
  const isAdmin = auth.isAdmin(currentUser);
  const isOwn = ticket.submitter_id === currentUser.id;
  // 提交人仅可关闭自己的工单；管理员可任意流转
  if (!isAdmin && !(isOwn && status === 'closed')) {
    return utils.sendResult(req, res, { success: false, message: '无权限变更该工单状态', status: 403, redirect: `/tickets/${id}` });
  }
  db.run('UPDATE tickets SET status = ? WHERE id = ?', status, id);
  // 通知提交人工单状态变更（本人操作不通知）
  if (ticket.submitter_id !== currentUser.id) {
    notify.create(ticket.submitter_id, notify.TYPES.TICKET_STATUS, {
      actorId: currentUser.id,
      text: `将你的工单《${String(ticket.title).slice(0, 60)}》状态更新为「${TICKET_STATUS[status]}」`,
      link: `/tickets/${id}`,
    });
  }
  if (isAdmin) {
    audit.log(currentUser.id, 'ticket.status', 'ticket', id, `${ticket.status} → ${status}`);
  }
  return utils.sendResult(req, res, { success: true, message: '工单状态已更新', redirect: `/tickets/${id}` });
});

/** 删除工单（提交人本人或管理员）。 */
router.post('/tickets/:id/delete', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const ticket = db.get(
    `SELECT t.*, u.role AS submitter_role
       FROM tickets t JOIN users u ON u.id = t.submitter_id WHERE t.id = ?`,
    id
  );
  if (!ticket) return utils.sendResult(req, res, { success: false, message: '工单不存在', redirect: '/tickets' });
  if (!auth.canManageContent(res.locals.currentUser, ticket.submitter_id, ticket.submitter_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该工单', status: 403, redirect: '/tickets' });
  }
  db.run('DELETE FROM ticket_replies WHERE ticket_id = ?', id);
  db.run('DELETE FROM tickets WHERE id = ?', id);
  tagging.removeAll(tagging.TYPE_TICKET, id);
  audit.log(res.locals.currentUser.id, 'ticket.delete', 'ticket', id, ticket.title);
  return utils.sendResult(req, res, { success: true, message: '工单已删除', redirect: '/tickets' });
});

module.exports = router;
