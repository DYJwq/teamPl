/**
 * 通用标签服务：让帖子、文件、工单、公告等实体共用同一套标签体系。
 *
 * 存储：
 *   - tags        标签定义（名称唯一）
 *   - tag_links   多对多关联，target_type + target_id 指向任意实体
 *
 * 兼容：posts.tag_id 仍保留为「主标签」，旧逻辑（首页筛选等）继续可用。
 */
const db = require('./db');

const TYPE_POST = 'post';
const TYPE_FILE = 'file';
const TYPE_TICKET = 'ticket';
const TYPE_ANNOUNCEMENT = 'announcement';

const TYPES = [TYPE_POST, TYPE_FILE, TYPE_TICKET, TYPE_ANNOUNCEMENT];
const TYPE_LABELS = {
  post: '帖子',
  file: '文件',
  ticket: '工单',
  announcement: '公告',
};

function isValidType(type) {
  return TYPES.includes(type);
}

/** 把表单里的 tag_ids（字符串或数组）解析为去重后的正整数数组。 */
function parseTagIds(input) {
  let raw = input;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) raw = [raw];
  const ids = raw
    .map((v) => parseInt(v, 10))
    .filter((v) => Number.isInteger(v) && v > 0);
  return Array.from(new Set(ids));
}

/** 从请求体中读取 tag_ids。 */
function readTagIds(body) {
  return parseTagIds(body && body.tag_ids);
}

/** 查询某个实体上的标签。 */
function getTags(targetType, targetId) {
  if (!isValidType(targetType)) return [];
  return db.all(
    `SELECT t.id, t.name
       FROM tag_links l JOIN tags t ON t.id = l.tag_id
      WHERE l.target_type = ? AND l.target_id = ?
      ORDER BY t.name ASC`,
    targetType,
    targetId
  );
}

/** 批量查询实体标签，返回 Map<targetId, Array<{id,name}>>。 */
function getTagsMap(targetType, targetIds) {
  const map = new Map();
  const ids = Array.from(new Set((targetIds || []).map((v) => Number(v)).filter(Boolean)));
  ids.forEach((id) => map.set(id, []));
  if (ids.length === 0 || !isValidType(targetType)) return map;

  const placeholders = ids.map(() => '?').join(',');
  const rows = db.all(
    `SELECT l.target_id, t.id, t.name
       FROM tag_links l JOIN tags t ON t.id = l.tag_id
      WHERE l.target_type = ? AND l.target_id IN (${placeholders})
      ORDER BY t.name ASC`,
    targetType,
    ...ids
  );
  rows.forEach((row) => {
    const list = map.get(row.target_id);
    if (list) list.push({ id: row.id, name: row.name });
  });
  return map;
}

/** 给一批记录挂上 tags 属性（原地修改并返回）。 */
function attachTags(rows, targetType, idKey = 'id') {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const map = getTagsMap(targetType, rows.map((r) => r[idKey]));
  rows.forEach((row) => {
    row.tags = map.get(Number(row[idKey])) || [];
  });
  return rows;
}

/** 校验标签 id 是否都存在，返回合法 id 列表。 */
function filterExistingTagIds(tagIds) {
  const ids = parseTagIds(tagIds);
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.all(`SELECT id FROM tags WHERE id IN (${placeholders})`, ...ids);
  const valid = new Set(rows.map((r) => Number(r.id)));
  return ids.filter((id) => valid.has(id));
}

/**
 * 重设某个实体的标签集合。
 * @returns {number[]} 实际写入的标签 id
 */
function setTags(targetType, targetId, tagIds) {
  if (!isValidType(targetType)) return [];
  const id = Number(targetId);
  if (!Number.isInteger(id) || id <= 0) return [];
  const valid = filterExistingTagIds(tagIds);

  db.run('DELETE FROM tag_links WHERE target_type = ? AND target_id = ?', targetType, id);
  valid.forEach((tagId) => {
    db.run(
      'INSERT OR IGNORE INTO tag_links (tag_id, target_type, target_id) VALUES (?, ?, ?)',
      tagId,
      targetType,
      id
    );
  });
  return valid;
}

/** 追加一个标签（已存在则忽略）。 */
function addTag(targetType, targetId, tagId) {
  if (!isValidType(targetType)) return false;
  const tid = Number(tagId);
  const id = Number(targetId);
  if (!Number.isInteger(tid) || !Number.isInteger(id)) return false;
  if (!db.get('SELECT id FROM tags WHERE id = ?', tid)) return false;
  db.run(
    'INSERT OR IGNORE INTO tag_links (tag_id, target_type, target_id) VALUES (?, ?, ?)',
    tid,
    targetType,
    id
  );
  return true;
}

/** 移除某个实体的全部标签关联（删除实体时调用）。 */
function removeAll(targetType, targetId) {
  if (!isValidType(targetType)) return;
  db.run('DELETE FROM tag_links WHERE target_type = ? AND target_id = ?', targetType, Number(targetId));
}

/** 统计每个标签在各类型实体上的使用次数，返回 Map<tagId, counts>。 */
function usageCounts() {
  const map = new Map();
  const rows = db.all(
    `SELECT tag_id, target_type, COUNT(*) AS c FROM tag_links GROUP BY tag_id, target_type`
  );
  rows.forEach((row) => {
    let item = map.get(row.tag_id);
    if (!item) {
      item = { post: 0, file: 0, ticket: 0, announcement: 0, total: 0 };
      map.set(row.tag_id, item);
    }
    if (Object.prototype.hasOwnProperty.call(item, row.target_type)) {
      item[row.target_type] = Number(row.c) || 0;
      item.total += Number(row.c) || 0;
    }
  });
  return map;
}

/** 给标签列表补上各类型计数（原地修改并返回）。 */
function attachUsage(tags) {
  const counts = usageCounts();
  (tags || []).forEach((tag) => {
    const c = counts.get(tag.id) || { post: 0, file: 0, ticket: 0, announcement: 0, total: 0 };
    tag.post_count = c.post;
    tag.file_count = c.file;
    tag.ticket_count = c.ticket;
    tag.announcement_count = c.announcement;
    tag.usage_count = c.total;
  });
  return tags;
}

module.exports = {
  TYPE_POST,
  TYPE_FILE,
  TYPE_TICKET,
  TYPE_ANNOUNCEMENT,
  TYPES,
  TYPE_LABELS,
  parseTagIds,
  readTagIds,
  getTags,
  getTagsMap,
  attachTags,
  setTags,
  addTag,
  removeAll,
  usageCounts,
  attachUsage,
};
