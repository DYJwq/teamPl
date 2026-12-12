/**
 * 站内私信路由：会话列表、会话详情、发送、删除自己的消息。
 * 会话以「对方用户」为单位（两两会话，扁平消息表）。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const markdown = require('../markdown');
const notify = require('../notify');

const MAX_LEN = 5000;

/** 我的会话列表：按最近一条消息排序，带未读数。 */
router.get('/messages', auth.requireLogin, (req, res) => {
  const me = res.locals.currentUser;
  const rows = db.all(
    `SELECT * FROM messages WHERE sender_id = ? OR recipient_id = ?
     ORDER BY id DESC`,
    me.id,
    me.id
  );

  // 以对方 id 为键聚合会话
  const convMap = new Map();
  rows.forEach((m) => {
    const otherId = Number(m.sender_id) === me.id ? Number(m.recipient_id) : Number(m.sender_id);
    let conv = convMap.get(otherId);
    if (!conv) {
      conv = { otherId, latest: null, unread: 0 };
      convMap.set(otherId, conv);
    }
    if (!conv.latest) conv.latest = m;
    if (Number(m.recipient_id) === me.id && !m.is_read) conv.unread += 1;
  });

  const conversations = [];
  convMap.forEach((conv) => {
    const other = db.get(
      'SELECT id, username, nickname, avatar, role FROM users WHERE id = ? AND kicked = 0',
      conv.otherId
    );
    if (!other) return;
    conversations.push({
      other,
      latest: conv.latest,
      unread: conv.unread,
      latestHtml: markdown.renderMarkdown(conv.latest.content, { mentionResolver: notify.mentionResolver() }),
      excerpt: String(conv.latest.content || '').replace(/\s+/g, ' ').slice(0, 80),
    });
  });
  // 按最近一条消息时间倒序（rows 本身倒序取第一条即最新）
  conversations.sort((a, b) => Number(b.latest.id) - Number(a.latest.id));

  res.render('messages', { conversations });
});

/** 与某用户（按用户名定位）的会话详情：进入即把对方发来的消息标记为已读。 */
router.get('/messages/:username', auth.requireLogin, (req, res) => {
  const me = res.locals.currentUser;
  const other = db.get(
    'SELECT id, username, nickname, avatar, role FROM users WHERE username = ? AND kicked = 0',
    String(req.params.username || '').trim()
  );
  if (!other) return res.status(404).render('404');
  if (other.id === me.id) {
    return utils.sendResult(req, res, { success: false, message: '不能给自己发私信', redirect: '/messages' });
  }

  const rows = db.all(
    `SELECT * FROM messages
      WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
      ORDER BY id ASC`,
    me.id,
    other.id,
    other.id,
    me.id
  );
  // 进入会话即把对方发来的未读消息标记为已读
  db.run('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND recipient_id = ? AND is_read = 0', other.id, me.id);

  const resolver = notify.mentionResolver();
  rows.forEach((m) => {
    m.mine = Number(m.sender_id) === me.id;
    m.contentHtml = markdown.renderMarkdown(m.content, { mentionResolver: resolver });
  });

  res.render('message_thread', { other, rows });
});

/** 发送私信。 */
router.post('/messages/:username', auth.requireLogin, (req, res) => {
  const me = res.locals.currentUser;
  const username = String(req.params.username || '').trim();
  const content = String(req.body.content || '').trim();
  if (!content) {
    return utils.sendResult(req, res, { success: false, message: '消息内容不能为空', redirect: `/messages/${encodeURIComponent(username)}` });
  }
  if (content.length > MAX_LEN) {
    return utils.sendResult(req, res, { success: false, message: `消息过长（最多 ${MAX_LEN} 字）`, redirect: `/messages/${encodeURIComponent(username)}` });
  }
  const other = db.get('SELECT id FROM users WHERE username = ? AND kicked = 0', username);
  if (!other) return res.status(404).render('404');
  if (other.id === me.id) {
    return utils.sendResult(req, res, { success: false, message: '不能给自己发私信', redirect: '/messages' });
  }

  db.run(
    'INSERT INTO messages (sender_id, recipient_id, content) VALUES (?, ?, ?)',
    me.id,
    other.id,
    content
  );
  return utils.sendResult(req, res, { success: true, message: '私信已发送', redirect: `/messages/${encodeURIComponent(username)}` });
});

/** 删除自己发出的某条消息。 */
router.post('/messages/:id/delete', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const me = res.locals.currentUser;
  const m = db.get('SELECT id, sender_id, recipient_id FROM messages WHERE id = ?', id);
  if (!m) return utils.sendResult(req, res, { success: false, message: '消息不存在', redirect: '/messages' });
  if (Number(m.sender_id) !== me.id) {
    return utils.sendResult(req, res, { success: false, message: '只能删除自己发出的消息', status: 403, redirect: '/messages' });
  }
  db.run('DELETE FROM messages WHERE id = ?', id);
  const other = db.get('SELECT username FROM users WHERE id = ?', m.recipient_id);
  return utils.sendResult(req, res, {
    success: true,
    message: '消息已删除',
    redirect: other ? `/messages/${encodeURIComponent(other.username)}` : '/messages',
  });
});

module.exports = router;
