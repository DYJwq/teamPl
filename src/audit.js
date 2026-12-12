/**
 * 操作审计日志模块：记录管理员与关键写操作，供管理后台「审计日志」标签页查看。
 */
const db = require('./db');

/**
 * 写入一条审计日志。
 * @param {number} actorId 操作者用户 id
 * @param {string} action 动作名（如 kick / role / post.delete / tag.add）
 * @param {string} targetType 目标类型（user/post/ticket/...）
 * @param {number} targetId 目标 id
 * @param {string} detail 附加说明
 */
function log(actorId, action, targetType = '', targetId = 0, detail = '') {
  if (!actorId) return null;
  const info = db.run(
    'INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail) VALUES (?, ?, ?, ?, ?)',
    Number(actorId),
    String(action || '').slice(0, 40),
    String(targetType || '').slice(0, 20),
    Number(targetId) || 0,
    String(detail || '').slice(0, 300)
  );
  return Number(info.lastInsertRowid);
}

/** 最近 n 条日志（含操作者信息）。 */
function recent(limit = 200) {
  return db.all(
    `SELECT l.*, u.username, u.nickname
       FROM audit_logs l
       JOIN users u ON u.id = l.actor_id
      ORDER BY l.id DESC
      LIMIT ?`,
    Math.max(1, Math.min(1000, Number(limit) || 200))
  );
}

module.exports = { log, recent };
