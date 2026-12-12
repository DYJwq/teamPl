/**
 * 内容举报路由：登录用户可举报帖子 / 回复 / 公告 / 工单 / 文件。
 * 管理员在后台「举报」标签页处理。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const notify = require('../notify');
const audit = require('../audit');

const TARGET_TYPES = ['post', 'reply', 'announcement', 'ticket', 'file'];

/** 定位举报目标：返回 { ownerId, link } 或 null。 */
function resolveTarget(targetType, targetId) {
  const id = Number(targetId);
  if (!Number.isInteger(id) || id <= 0) return null;
  switch (targetType) {
    case 'post': {
      const row = db.get('SELECT id, author_id FROM posts WHERE id = ?', id);
      return row ? { ownerId: Number(row.author_id), link: `/posts/${id}` } : null;
    }
    case 'reply': {
      const row = db.get('SELECT id, author_id, post_id FROM replies WHERE id = ?', id);
      return row ? { ownerId: Number(row.author_id), link: `/posts/${row.post_id}` } : null;
    }
    case 'announcement': {
      const row = db.get('SELECT id, author_id FROM announcements WHERE id = ?', id);
      return row ? { ownerId: Number(row.author_id), link: `/announcements/${id}` } : null;
    }
    case 'ticket': {
      const row = db.get('SELECT id, submitter_id FROM tickets WHERE id = ?', id);
      return row ? { ownerId: Number(row.submitter_id), link: `/tickets/${id}` } : null;
    }
    case 'file': {
      const row = db.get('SELECT id, uploader_id FROM files WHERE id = ?', id);
      return row ? { ownerId: Number(row.uploader_id), link: '/files' } : null;
    }
    default:
      return null;
  }
}

/** 提交举报。 */
router.post('/reports', auth.requireLogin, (req, res) => {
  const currentUser = res.locals.currentUser;
  const targetType = String(req.body.target_type || '');
  const targetId = parseInt(req.body.target_id, 10);
  const reason = String(req.body.reason || '').trim().slice(0, 300);
  const back = String(req.body.back || '/');

  if (!TARGET_TYPES.includes(targetType)) {
    return utils.sendResult(req, res, { success: false, message: '举报目标类型不合法', redirect: back });
  }
  const target = resolveTarget(targetType, targetId);
  if (!target) {
    return utils.sendResult(req, res, { success: false, message: '举报目标不存在', redirect: back });
  }
  if (target.ownerId === currentUser.id) {
    return utils.sendResult(req, res, { success: false, message: '不能举报自己的内容', redirect: back });
  }
  if (!reason) {
    return utils.sendResult(req, res, { success: false, message: '请填写举报理由', redirect: back });
  }

  const info = db.run(
    'INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)',
    currentUser.id,
    targetType,
    targetId,
    reason
  );
  audit.log(currentUser.id, 'report.create', targetType, targetId, reason);
  notify.notifyAdmins({
    actorId: currentUser.id,
    text: `提交了新的${TARGET_TYPE_LABEL[targetType]}举报`,
    link: '/admin?tab=reports',
  });
  return utils.sendResult(req, res, { success: true, message: '举报已提交，管理员会尽快处理', redirect: target.link });
});

const TARGET_TYPE_LABEL = { post: '帖子', reply: '回复', announcement: '公告', ticket: '工单', file: '文件' };

module.exports = router;
module.exports.TARGET_TYPES = TARGET_TYPES;
module.exports.TARGET_TYPE_LABEL = TARGET_TYPE_LABEL;
module.exports.resolveTarget = resolveTarget;
