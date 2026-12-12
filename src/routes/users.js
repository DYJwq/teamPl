/**
 * 用户资料与头像路由。
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const config = require('../config').config;

const AVATAR_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

utils.ensureDir(config.server.avatarDir);

const avatarStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.server.avatarDir),
  filename: (_req, file, cb) => cb(null, utils.randomToken(16) + utils.extOf(utils.decodeFilename(file.originalname))),
});

const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: config.server.maxAvatarSizeMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (AVATAR_EXT.has(utils.extOf(utils.decodeFilename(file.originalname)))) return cb(null, true);
    cb(new Error('头像仅支持 jpg/jpeg/png/gif/webp 图片'));
  },
});

/** 个人中心（查看/编辑自己的资料）。 */
router.get('/profile', auth.requireLogin, (req, res) => {
  const user = db.get(
    'SELECT id, username, role, nickname, email, bio, avatar, kicked, created_at FROM users WHERE id = ?',
    res.locals.currentUser.id
  );
  user.tags = db.all('SELECT * FROM user_tags WHERE user_id = ? ORDER BY id ASC', user.id);
  res.render('profile', { user, maxAvatarSizeMb: config.server.maxAvatarSizeMb });
});

/** 更新个人资料。 */
router.post('/profile', auth.requireLogin, (req, res) => {
  const nickname = String(req.body.nickname || '').trim();
  const email = String(req.body.email || '').trim();
  const bio = String(req.body.bio || '').trim();
  if (nickname.length > 32) {
    return utils.sendResult(req, res, { success: false, message: '昵称过长', redirect: '/profile' });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return utils.sendResult(req, res, { success: false, message: '邮箱格式不正确', redirect: '/profile' });
  }
  db.run(
    'UPDATE users SET nickname = ?, email = ?, bio = ? WHERE id = ?',
    nickname,
    email,
    bio,
    res.locals.currentUser.id
  );
  return utils.sendResult(req, res, { success: true, message: '资料已更新', redirect: '/profile' });
});

/** 上传头像。 */
router.post('/profile/avatar', auth.requireLogin, (req, res) => {
  avatarUpload.single('avatar')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? '头像过大，超过大小限制' : err.message || '上传失败';
      return utils.sendResult(req, res, { success: false, message: '头像上传失败：' + msg, redirect: '/profile' });
    }
    if (!req.file) {
      return utils.sendResult(req, res, { success: false, message: '请选择要上传的头像', redirect: '/profile' });
    }
    // 删除旧头像文件
    const old = db.get('SELECT avatar FROM users WHERE id = ?', res.locals.currentUser.id);
    if (old && old.avatar) {
      const oldAbs = path.resolve(config.server.avatarDir, old.avatar);
      if (path.dirname(oldAbs) === path.resolve(config.server.avatarDir)) {
        try { fs.unlinkSync(oldAbs); } catch (_e) { /* ignore */ }
      }
    }
    db.run('UPDATE users SET avatar = ? WHERE id = ?', req.file.filename, res.locals.currentUser.id);
    return utils.sendResult(req, res, { success: true, message: '头像更新成功', redirect: '/profile' });
  });
});

/** 修改密码（校验原密码；新密码至少 6 位且两次输入一致）。 */
router.post('/profile/password', auth.requireLogin, (req, res) => {
  const currentPassword = String(req.body.current_password || '');
  const newPassword = String(req.body.new_password || '');
  const confirmPassword = String(req.body.confirm_password || '');
  const userId = res.locals.currentUser.id;
  const fail = (message) =>
    utils.sendResult(req, res, { success: false, message, redirect: '/profile' });

  if (!currentPassword || !newPassword || !confirmPassword) {
    return fail('请填写原密码、新密码和确认密码');
  }
  if (newPassword.length < 6) {
    return fail('新密码长度至少 6 位');
  }
  if (newPassword.length > 128) {
    return fail('新密码过长（最多 128 位）');
  }
  if (newPassword !== confirmPassword) {
    return fail('两次输入的新密码不一致');
  }
  if (newPassword === currentPassword) {
    return fail('新密码不能与原密码相同');
  }

  const row = db.get('SELECT password_hash FROM users WHERE id = ?', userId);
  if (!row || row.password_hash !== utils.md5(currentPassword)) {
    return fail('原密码不正确');
  }

  db.run('UPDATE users SET password_hash = ? WHERE id = ?', utils.md5(newPassword), userId);
  return utils.sendResult(req, res, { success: true, message: '密码已更新，请使用新密码登录', redirect: '/profile' });
});

/** 查看他人主页。 */
router.get('/users/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const user = db.get(
    'SELECT id, username, role, nickname, email, bio, avatar, created_at FROM users WHERE id = ? AND kicked = 0',
    id
  );
  if (!user) return res.status(404).render('404');
  const posts = db.all(
    `SELECT id, title, created_at FROM posts WHERE author_id = ? ORDER BY id DESC LIMIT 20`,
    id
  );
  user.tags = db.all('SELECT * FROM user_tags WHERE user_id = ? ORDER BY id ASC', id);

  const stats = {
    postCount: Number(db.get('SELECT COUNT(*) AS c FROM posts WHERE author_id = ?', id).c),
    replyCount: Number(db.get('SELECT COUNT(*) AS c FROM replies WHERE author_id = ?', id).c),
    fileCount: Number(db.get('SELECT COUNT(*) AS c FROM files WHERE uploader_id = ?', id).c),
    ticketCount: Number(db.get('SELECT COUNT(*) AS c FROM tickets WHERE submitter_id = ?', id).c),
    likeCount: Number(
      db.get(
        `SELECT COUNT(*) AS c FROM likes l
          JOIN posts p ON p.id = l.target_id AND l.target_type = 'post'
         WHERE p.author_id = ?`,
        id
      ).c
    ),
  };

  res.render('user_view', { user, posts, stats });
});

module.exports = router;
