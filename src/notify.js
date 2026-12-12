/**
 * 站内通知与 @提及 模块。
 *  - create() 为用户创建一条通知（导航栏角标实时显示未读数）
 *  - mentionResolver() 提供 @用户名 → 用户 的解析（供 Markdown 渲染链接化）
 *  - notifyMentions() 解析文本中的 @提及 并为对应用户创建通知
 */
const db = require('./db');

const TYPES = {
  REPLY: 'reply',               // 有人回复了你的帖子
  TICKET_REPLY: 'ticket_reply', // 有人回复了你的工单
  TICKET_STATUS: 'ticket_status', // 工单状态变更
  MENTION: 'mention',           // 有人 @ 了你
  ANNOUNCEMENT: 'announcement', // 新公告
  REPORT: 'report',             // 举报处理结果
  SYSTEM: 'system',
};

const MENTION_RE = /@([A-Za-z0-9_\-\u4e00-\u9fa5]{2,32})/g;

/** 创建一条通知，返回通知 id（userId 无效时返回 null）。 */
function create(userId, type, opts = {}) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return null;
  const info = db.run(
    'INSERT INTO notifications (user_id, type, actor_id, text, link) VALUES (?, ?, ?, ?, ?)',
    uid,
    String(type || TYPES.SYSTEM),
    opts.actorId ? Number(opts.actorId) : null,
    String(opts.text || '').slice(0, 200),
    String(opts.link || '').slice(0, 300)
  );
  return Number(info.lastInsertRowid);
}

/** 某用户未读通知数。 */
function unreadCount(userId) {
  if (!userId) return 0;
  const row = db.get(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0',
    Number(userId)
  );
  return Number(row ? row.c : 0);
}

/** 某用户未读私信数。 */
function unreadMessageCount(userId) {
  if (!userId) return 0;
  const row = db.get(
    'SELECT COUNT(*) AS c FROM messages WHERE recipient_id = ? AND is_read = 0',
    Number(userId)
  );
  return Number(row ? row.c : 0);
}

/** 提取文本中出现的 @用户名（去重）。 */
function mentionNames(text) {
  const out = [];
  const re = new RegExp(MENTION_RE.source, 'g');
  let m;
  while ((m = re.exec(String(text || '')))) out.push(m[1]);
  return Array.from(new Set(out));
}

/**
 * 生成一个 @提及 解析器（带缓存），供 Markdown 渲染时把 @用户名 链接到用户主页。
 * 解析不到的用户返回 null（保持原文）。
 */
function mentionResolver() {
  const cache = new Map();
  return (name) => {
    if (cache.has(name)) return cache.get(name);
    const u = db.get('SELECT id, username FROM users WHERE username = ? AND kicked = 0', name);
    const result = u ? { id: Number(u.id), username: u.username } : null;
    cache.set(name, result);
    return result;
  };
}

/**
 * 解析文本中的 @提及，并为被提及用户创建通知。
 * @param {object} opts { text, actorId, link, excludeIds }
 * @returns {number} 实际创建的通知数
 */
function notifyMentions({ text, actorId, link, excludeIds = [] }) {
  const names = mentionNames(text);
  if (!names.length) return 0;
  const resolver = mentionResolver();
  const exclude = new Set((excludeIds || []).map((v) => Number(v)));
  let count = 0;
  names.forEach((name) => {
    const u = resolver(name);
    if (!u) return;
    if (u.id === Number(actorId)) return;
    if (exclude.has(u.id)) return;
    create(u.id, TYPES.MENTION, {
      actorId,
      text: '有人在内容中提到了你',
      link: link || `/users/${u.id}`,
    });
    count += 1;
  });
  return count;
}

/** 给全部管理员（不含操作者）发送通知，例如“收到新举报”。 */
function notifyAdmins({ actorId, text, link }) {
  const admins = db.all(
    "SELECT id FROM users WHERE role IN ('admin', '__admin__') AND kicked = 0"
  );
  let count = 0;
  admins.forEach((a) => {
    if (Number(a.id) === Number(actorId)) return;
    create(a.id, TYPES.SYSTEM, { actorId, text, link });
    count += 1;
  });
  return count;
}

module.exports = {
  TYPES,
  create,
  unreadCount,
  unreadMessageCount,
  mentionNames,
  mentionResolver,
  notifyMentions,
  notifyAdmins,
};
