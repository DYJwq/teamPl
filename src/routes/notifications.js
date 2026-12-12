/**
 * 通知中心路由：列表、已读、全部已读、清空。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');

const PER_PAGE = 20;

/** 通知类型 → 图标与描述。 */
const TYPE_META = {
  reply: { icon: '💬', label: '回复' },
  ticket_reply: { icon: '🎫', label: '工单回复' },
  ticket_status: { icon: '🔄', label: '工单状态' },
  mention: { icon: '📣', label: '提及' },
  announcement: { icon: '📢', label: '公告' },
  report: { icon: '🛡️', label: '举报处理' },
  system: { icon: '🔔', label: '系统' },
};

function decorate(n) {
  const meta = TYPE_META[n.type] || TYPE_META.system;
  n.icon = meta.icon;
  n.typeLabel = meta.label;
  return n;
}

/** 通知列表。 */
router.get('/notifications', auth.requireLogin, (req, res) => {
  const currentUser = res.locals.currentUser;
  const page = parseInt(req.query.page, 10) || 1;
  const total = Number(
    db.get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?', currentUser.id).c
  );
  const pg = utils.paginate(total, page, PER_PAGE);
  const items = db.all(
    `SELECT n.*, u.username AS actor_username, u.nickname AS actor_nickname, u.avatar AS actor_avatar
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
      WHERE n.user_id = ?
      ORDER BY n.id DESC
      LIMIT ? OFFSET ?`,
    currentUser.id,
    pg.perPage,
    pg.offset
  );
  items.forEach(decorate);
  res.render('notifications', { items, pg });
});

/** 单条标记已读。 */
router.post('/notifications/:id/read', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', id, res.locals.currentUser.id);
  return utils.sendResult(req, res, { success: true, message: '已标记为已读', redirect: '/notifications' });
});

/** 全部标记已读。 */
router.post('/notifications/read-all', auth.requireLogin, (req, res) => {
  db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', res.locals.currentUser.id);
  return utils.sendResult(req, res, { success: true, message: '已全部标记为已读', redirect: '/notifications' });
});

/** 清空已读通知。 */
router.post('/notifications/clear', auth.requireLogin, (req, res) => {
  db.run('DELETE FROM notifications WHERE user_id = ? AND is_read = 1', res.locals.currentUser.id);
  return utils.sendResult(req, res, { success: true, message: '已清空已读通知', redirect: '/notifications' });
});

module.exports = router;
