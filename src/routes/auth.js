/**
 * 认证路由：注册、登录、退出。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const config = require('../config').config;

const USERNAME_RE = /^[A-Za-z0-9_\-\u4e00-\u9fa5]{2,32}$/;

router.get('/register', (req, res) => {
  if (res.locals.currentUser) return res.redirect('/');
  res.render('register');
});

router.post('/register', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const invite = String(req.body.invite || '').trim();

  if (!username || !password || !invite) {
    return utils.sendResult(req, res, { success: false, message: '账号名、密码、邀请码均为必填项', redirect: '/register' });
  }
  if (!USERNAME_RE.test(username)) {
    return utils.sendResult(req, res, { success: false, message: '账号名需为 2-32 位字母、数字、下划线、连字符或中文', redirect: '/register' });
  }
  if (password.length < 6) {
    return utils.sendResult(req, res, { success: false, message: '密码长度至少 6 位', redirect: '/register' });
  }
  if (invite !== config.invite.code) {
    return utils.sendResult(req, res, { success: false, message: '邀请码错误，注册失败', redirect: '/register' });
  }

  const exists = db.get('SELECT id FROM users WHERE username = ?', username);
  if (exists) {
    return utils.sendResult(req, res, { success: false, message: '账号名已存在', redirect: '/register' });
  }

  // 密码 MD5 哈希后入库，不存明文
  db.run(
    'INSERT INTO users (username, password_hash, role, nickname) VALUES (?, ?, ?, ?)',
    username,
    utils.md5(password),
    'user',
    username
  );

  const user = db.get('SELECT id FROM users WHERE username = ?', username);
  req.session.userId = user.id;
  return utils.sendResult(req, res, { success: true, message: '注册成功，已自动登录', redirect: '/' });
});

router.get('/login', (req, res) => {
  if (res.locals.currentUser) return res.redirect('/');
  res.render('login');
});

router.post('/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!username || !password) {
    return utils.sendResult(req, res, { success: false, message: '请输入账号名和密码', redirect: '/login' });
  }

  const user = db.get('SELECT * FROM users WHERE username = ?', username);
  // 统一提示，不泄露账号是否存在等敏感信息
  if (!user || user.password_hash !== utils.md5(password)) {
    return utils.sendResult(req, res, { success: false, message: '账号或密码错误', redirect: '/login' });
  }
  if (user.kicked) {
    return utils.sendResult(req, res, { success: false, message: '该账号已被移出团队，无法登录', redirect: '/login' });
  }

  req.session.userId = user.id;
  return utils.sendResult(req, res, { success: true, message: '登录成功', redirect: '/' });
});

router.get('/logout', auth.requireLogin, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('teampl.sid');
    res.redirect('/login');
  });
});

router.post('/logout', auth.requireLogin, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('teampl.sid');
    res.redirect('/login');
  });
});

module.exports = router;
