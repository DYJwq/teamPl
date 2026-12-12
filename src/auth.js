/**
 * 认证与权限模块：会话用户加载、鉴权中间件、内容管理权限判断。
 */
const db = require('./db');
const utils = require('./utils');

const ROLE_SUPER_ADMIN = '__admin__';
const ROLE_ADMIN = 'admin';
const ROLE_USER = 'user';

/** 每个请求加载当前登录用户到 res.locals.currentUser（被踢出用户即时失效）。 */
function loadCurrentUser(req, res, next) {
  res.locals.currentUser = null;
  if (req.session && req.session.userId) {
    const user = db.get(
      `SELECT id, username, role, nickname, email, bio, avatar, kicked, created_at
         FROM users WHERE id = ?`,
      req.session.userId
    );
    if (user && !user.kicked) {
      res.locals.currentUser = user;
    } else {
      req.session.userId = null;
    }
  }
  next();
}

function isAdmin(user) {
  return !!user && (user.role === ROLE_ADMIN || user.role === ROLE_SUPER_ADMIN);
}

function isSuperAdmin(user) {
  return !!user && user.role === ROLE_SUPER_ADMIN;
}

function requireLogin(req, res, next) {
  if (res.locals.currentUser) return next();
  return utils.sendResult(req, res, {
    success: false,
    message: '请先登录后再操作',
    status: 401,
    redirect: '/login',
  });
}

function requireAdmin(req, res, next) {
  if (isAdmin(res.locals.currentUser)) return next();
  return utils.sendResult(req, res, {
    success: false,
    message: '无权限：该操作需要管理员权限',
    status: 403,
    redirect: '/',
  });
}

function requireSuperAdmin(req, res, next) {
  if (isSuperAdmin(res.locals.currentUser)) return next();
  return utils.sendResult(req, res, {
    success: false,
    message: '无权限：该操作仅超级管理员可执行',
    status: 403,
    redirect: '/',
  });
}

/**
 * 判断操作者能否管理（修改/删除）某条内容：
 *  - 内容作者本人
 *  - 超级管理员（任何内容）
 *  - 普通管理员（但不能管理 __admin__ 的内容）
 */
function canManageContent(actor, ownerId, ownerRole) {
  if (!actor) return false;
  if (actor.id === Number(ownerId)) return true;
  if (actor.role === ROLE_SUPER_ADMIN) return true;
  if (actor.role === ROLE_ADMIN && ownerRole !== ROLE_SUPER_ADMIN) return true;
  return false;
}

module.exports = {
  ROLE_SUPER_ADMIN,
  ROLE_ADMIN,
  ROLE_USER,
  loadCurrentUser,
  isAdmin,
  isSuperAdmin,
  requireLogin,
  requireAdmin,
  requireSuperAdmin,
  canManageContent,
};
