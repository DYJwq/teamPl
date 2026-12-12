/**
 * 文件上传与下载路由。
 * 安全点：限制大小、文件名随机化、下载按数据库记录定位并做路径防御。
 * 说明：按需求不限制上传文件后缀名，下载统一以附件形式返回。
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const tagging = require('../tagging');
const config = require('../config').config;

utils.ensureDir(config.server.uploadDir);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.server.uploadDir),
  filename: (_req, file, cb) => {
    // 保留原扩展名便于识别文件类型；过长的异常扩展名直接忽略，避免超出文件名长度限制。
    // 先还原 UTF-8 文件名，避免中文文件名按 latin1 解码后乱码。
    const ext = utils.extOf(utils.decodeFilename(file.originalname));
    const safeExt = ext.length <= 20 ? ext : '';
    cb(null, utils.randomToken(16) + safeExt);
  },
});

// 不限制文件后缀名，仅保留大小限制（大小由 config.ini 的 max_file_size_mb 配置）。
const upload = multer({
  storage,
  limits: { fileSize: config.server.maxFileSizeMb * 1024 * 1024 },
});

/** 文件列表页（支持按标签筛选）。 */
router.get('/files', auth.requireLogin, (req, res) => {
  const tagId = req.query.tag ? parseInt(req.query.tag, 10) || null : null;
  const baseSql = `SELECT f.*, u.username, u.nickname, u.role AS uploader_role
        FROM files f JOIN users u ON u.id = f.uploader_id`;
  const files = tagId
    ? db.all(
        `${baseSql}
          WHERE EXISTS (
            SELECT 1 FROM tag_links l
             WHERE l.target_type = 'file' AND l.target_id = f.id AND l.tag_id = ?
          )
          ORDER BY f.id DESC`,
        tagId
      )
    : db.all(`${baseSql} ORDER BY f.id DESC`);

  const currentUser = res.locals.currentUser;
  files.forEach((f) => {
    f.canManage = auth.canManageContent(currentUser, f.uploader_id, f.uploader_role);
  });
  tagging.attachTags(files, tagging.TYPE_FILE);
  const allTags = db.all('SELECT * FROM tags ORDER BY name ASC');

  res.render('files', {
    files,
    allTags,
    tagId,
    maxFileSizeMb: config.server.maxFileSizeMb,
  });
});

/** 上传文件。 */
router.post('/files/upload', auth.requireLogin, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? '文件过大，超过大小限制' : err.message || '上传失败';
      return utils.sendResult(req, res, { success: false, message: '上传失败：' + msg, redirect: '/files' });
    }
    if (!req.file) {
      return utils.sendResult(req, res, { success: false, message: '请选择要上传的文件', redirect: '/files' });
    }
    const info = db.run(
      'INSERT INTO files (uploader_id, original_name, stored_name, size, mime_type) VALUES (?, ?, ?, ?, ?)',
      res.locals.currentUser.id,
      utils.safeOriginalName(req.file.originalname),
      req.file.filename,
      req.file.size,
      req.file.mimetype || ''
    );
    tagging.setTags(tagging.TYPE_FILE, info.lastInsertRowid, tagging.readTagIds(req.body));
    return utils.sendResult(req, res, { success: true, message: '文件上传成功', redirect: '/files' });
  });
});

/** 更新文件标签（上传者本人或管理员）。 */
router.post('/files/:id/tags', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const file = db.get(
    `SELECT f.*, u.role AS uploader_role
       FROM files f JOIN users u ON u.id = f.uploader_id WHERE f.id = ?`,
    id
  );
  if (!file) return utils.sendResult(req, res, { success: false, message: '文件不存在', redirect: '/files' });
  if (!auth.canManageContent(res.locals.currentUser, file.uploader_id, file.uploader_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限修改该文件的标签', status: 403, redirect: '/files' });
  }
  tagging.setTags(tagging.TYPE_FILE, id, tagging.readTagIds(req.body));
  return utils.sendResult(req, res, { success: true, message: '文件标签已更新', redirect: '/files' });
});

/** 下载文件（需登录鉴权，按数据库记录定位，杜绝路径穿越）。 */
router.get('/files/:id/download', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const file = db.get('SELECT * FROM files WHERE id = ?', id);
  if (!file) return res.status(404).render('404');

  const uploadDir = path.resolve(config.server.uploadDir);
  const absPath = path.resolve(uploadDir, file.stored_name);
  // 防御：确保最终路径仍位于上传目录内
  if (path.dirname(absPath) !== uploadDir || !fs.existsSync(absPath)) {
    return utils.sendResult(req, res, { success: false, message: '文件不存在或已被移除', status: 404, redirect: '/files' });
  }

  db.run('UPDATE files SET download_count = download_count + 1 WHERE id = ?', id);
  res.download(absPath, file.original_name);
});

/**
 * 图片在线预览（仅限图片类文件，浏览器内直接展示）。
 * 用于文件列表缩略图与新窗口查看原图。
 */
router.get('/files/:id/raw', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const file = db.get('SELECT * FROM files WHERE id = ?', id);
  if (!file) return res.status(404).render('404');
  if (!String(file.mime_type || '').startsWith('image/')) {
    return utils.sendResult(req, res, { success: false, message: '该文件不是图片，无法预览', status: 404, redirect: '/files' });
  }
  const uploadDir = path.resolve(config.server.uploadDir);
  const absPath = path.resolve(uploadDir, file.stored_name);
  if (path.dirname(absPath) !== uploadDir || !fs.existsSync(absPath)) {
    return utils.sendResult(req, res, { success: false, message: '文件不存在或已被移除', status: 404, redirect: '/files' });
  }
  res.setHeader('Content-Type', file.mime_type);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=300');
  fs.createReadStream(absPath).pipe(res);
});

/** 删除文件（上传者本人或管理员）。 */
router.post('/files/:id/delete', auth.requireLogin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const file = db.get(
    `SELECT f.*, u.role AS uploader_role
       FROM files f JOIN users u ON u.id = f.uploader_id WHERE f.id = ?`,
    id
  );
  if (!file) return utils.sendResult(req, res, { success: false, message: '文件不存在', redirect: '/files' });
  if (!auth.canManageContent(res.locals.currentUser, file.uploader_id, file.uploader_role)) {
    return utils.sendResult(req, res, { success: false, message: '无权限删除该文件', status: 403, redirect: '/files' });
  }
  const absPath = path.resolve(config.server.uploadDir, file.stored_name);
  if (path.dirname(absPath) === path.resolve(config.server.uploadDir)) {
    try { fs.unlinkSync(absPath); } catch (_e) { /* 磁盘文件可能已不存在 */ }
  }
  db.run('DELETE FROM files WHERE id = ?', id);
  tagging.removeAll(tagging.TYPE_FILE, id);
  return utils.sendResult(req, res, { success: true, message: '文件已删除', redirect: '/files' });
});

module.exports = router;
