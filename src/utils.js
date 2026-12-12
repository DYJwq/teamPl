/**
 * 通用工具函数：MD5、随机文件名、分页、Flash 消息、统一响应等。
 */
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

/** MD5 哈希（本项目按需求使用 MD5 存储密码摘要）。 */
function md5(str) {
  return crypto.createHash('md5').update(String(str)).digest('hex');
}

/** 随机十六进制令牌，用于生成随机文件名等。 */
function randomToken(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * 还原 multipart/form-data 中的文件名编码。
 *
 * 浏览器会把中文等非 ASCII 文件名按 UTF-8 字节发送，而 multer/busboy 默认
 * 按 latin1 解码每个字节，于是「测试.txt」会变成「æµ‹è¯•.txt」。
 * 这里把 latin1 字符串重新按 UTF-8 解码：只有能无损还原时才替换，
 * 真正的 latin1 文件名（非法 UTF-8 字节序列）保持原样。
 * 该函数是幂等的，可安全重复调用。
 */
function decodeFilename(name) {
  const raw = String(name == null ? '' : name);
  if (!raw) return raw;
  // 含 latin1 范围之外的字符，说明已经是正确解码后的 Unicode 文件名。
  if (/[^\u0000-\u00ff]/.test(raw)) return raw;
  const decoded = Buffer.from(raw, 'latin1').toString('utf8');
  // 出现替换字符说明原始字节不是合法的 UTF-8，按 latin1 原样保留。
  if (decoded.includes('\uFFFD')) return raw;
  return decoded;
}

/** 取出文件名中的纯文件名部分，防止路径穿越；同时修复中文文件名乱码。 */
function safeOriginalName(name) {
  const base = path.basename(decodeFilename(name || 'file'));
  return base || 'file';
}

/** 小写扩展名（含点），例如 ".jpg"。 */
function extOf(filename) {
  return path.extname(String(filename || '')).toLowerCase();
}

/** 标签颜色合法化：仅接受 #rrggbb 形式，否则返回空串。 */
function sanitizeColor(color) {
  const s = String(color || '').trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : '';
}

/** 生成彩色标签的内联样式（无颜色时返回空串）。 */
function tagStyle(tag) {
  const c = tag ? sanitizeColor(tag.color) : '';
  return c ? `background:${c};border-color:${c};color:#fff;` : '';
}

/** 确保目录存在。 */
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** 文件大小格式化。 */
function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

/** 分页计算。 */
function paginate(total, page, perPage) {
  const totalN = Math.max(0, Number(total) || 0);
  const perPageN = Math.max(1, Number(perPage) || 10);
  const pages = Math.max(1, Math.ceil(totalN / perPageN));
  const pageN = Math.min(Math.max(1, Number(page) || 1), pages);
  return {
    page: pageN,
    perPage: perPageN,
    total: totalN,
    pages,
    offset: (pageN - 1) * perPageN,
    hasPrev: pageN > 1,
    hasNext: pageN < pages,
  };
}

/** 写入一次性 Flash 消息（存于 session）。 */
function flash(req, type, message) {
  if (req && req.session) req.session._flash = { type, message };
}

/** 取出并清空 Flash 消息。 */
function takeFlash(req) {
  if (!req || !req.session || !req.session._flash) return null;
  const f = req.session._flash;
  req.session._flash = null;
  return f;
}

/**
 * 统一响应出口：
 *  - 请求 /api/* 或 Accept: application/json 或 XHR 时返回 JSON：{ success, message, data }
 *  - 否则写入 Flash 并重定向（服务端模板流程）。
 */
function sendResult(req, res, opts = {}) {
  const success = opts.success !== false;
  const message = opts.message || '';
  const data = opts.data === undefined ? null : opts.data;
  const status = opts.status || (success ? 200 : 400);
  const redirect = opts.redirect || null;

  const pathOnly = (req.originalUrl || req.url || '').split('?')[0];
  const accept = (req.headers.accept || '');
  const wantsJson =
    pathOnly.startsWith('/api') ||
    accept.includes('application/json') ||
    req.xhr ||
    (req.query && req.query.format === 'json');

  if (wantsJson) {
    return res.status(status).json({ success, message, data });
  }

  if (message) flash(req, success ? 'success' : 'error', message);
  if (redirect) return res.redirect(redirect);
  return res.redirect(pathOnly || '/');
}

module.exports = {
  md5,
  randomToken,
  decodeFilename,
  safeOriginalName,
  extOf,
  sanitizeColor,
  tagStyle,
  ensureDir,
  formatSize,
  paginate,
  flash,
  takeFlash,
  sendResult,
};
