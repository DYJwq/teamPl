/**
 * TeamPl 团队协作与文件共享平台 —— 主入口。
 * 启动：node server.js
 */
const path = require('path');
const express = require('express');
const session = require('express-session');

const { config } = require('./src/config');
const db = require('./src/db');
const utils = require('./src/utils');
const auth = require('./src/auth');
const notify = require('./src/notify');

// 初始化数据库与目录
db.initDatabase(config.database.path);
utils.ensureDir(config.server.uploadDir);
utils.ensureDir(config.server.avatarDir);

const app = express();

// 视图引擎
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// 请求体解析
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// 会话
app.use(
  session({
    name: 'teampl.sid',
    secret: config.server.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

// 静态资源、KaTeX 样式（本地化，离线可用）与头像
app.use(express.static(path.join(__dirname, 'public')));
app.use('/katex', express.static(path.join(__dirname, 'node_modules', 'katex', 'dist')));
app.use('/avatars', express.static(config.server.avatarDir, { maxAge: '1d' }));

// 加载当前用户 + 注入模板公共变量
app.use(auth.loadCurrentUser);
app.use((req, res, next) => {
  res.locals.flash = utils.takeFlash(req);
  res.locals.config = config;
  res.locals.utils = utils;
  res.locals.auth = auth;
  res.locals.unreadNotifications = 0;
  res.locals.unreadMessages = 0;
  if (res.locals.currentUser) {
    res.locals.unreadNotifications = notify.unreadCount(res.locals.currentUser.id);
    res.locals.unreadMessages = notify.unreadMessageCount(res.locals.currentUser.id);
  }
  next();
});

// 路由
app.use('/', require('./src/routes/auth'));
app.use('/', require('./src/routes/posts'));
app.use('/', require('./src/routes/files'));
app.use('/', require('./src/routes/users'));
app.use('/', require('./src/routes/tickets'));
app.use('/', require('./src/routes/tags'));
app.use('/', require('./src/routes/admin'));
app.use('/', require('./src/routes/announcements'));
app.use('/', require('./src/routes/about'));
app.use('/', require('./src/routes/user_tags'));
app.use('/', require('./src/routes/notifications'));
app.use('/', require('./src/routes/messages'));
app.use('/', require('./src/routes/reports'));
app.use('/', require('./src/routes/stats'));
app.use('/', require('./src/routes/members'));
app.use('/api', require('./src/routes/api'));

// 404
app.use((req, res) => {
  if (req.originalUrl.startsWith('/api')) {
    return res.status(404).json({ success: false, message: '接口不存在' });
  }
  res.status(404).render('404');
});

// 统一错误处理
app.use((err, req, res, _next) => {
  console.error('[TeamPl] 服务器错误：', err);
  if (req.originalUrl.startsWith('/api')) {
    return res.status(500).json({ success: false, message: '服务器内部错误' });
  }
  res.status(500).render('error', { message: '服务器内部错误' });
});

app.listen(config.server.port, config.server.host, () => {
  console.log('==============================================');
  console.log('  TeamPl 团队协作与文件共享平台');
  console.log(`  本地地址:  http://localhost:${config.server.port}`);
  console.log(`  站点地址:  ${config.server.baseUrl}`);
  console.log(`  默认管理员账号: ${db.DEFAULT_ADMIN_USER}`);
  console.log(`  默认管理员密码: ${db.DEFAULT_ADMIN_PASSWORD}`);
  console.log('  （该密码为字符串 "__admin__" 的 SHA256 值，登录时输入完整 64 位字符串）');
  console.log('==============================================');
  setupNgrok();
});

/** 可选 ngrok 外网穿透：优先使用 @ngrok/ngrok 包，其次尝试本机 ngrok CLI。 */
async function setupNgrok() {
  if (!config.ngrok.enabled) return;
  console.log('[TeamPl] ngrok 已启用，正在建立外网穿透...');
  try {
    const ngrok = require('@ngrok/ngrok');
    const opts = { addr: config.server.port };
    if (config.ngrok.authtoken) opts.authtoken = config.ngrok.authtoken;
    const listener = await ngrok.forward(opts);
    console.log('[TeamPl] ngrok 公网地址: ' + listener.url());
    return;
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') {
      console.log('[TeamPl] 未安装 @ngrok/ngrok，尝试使用本机 ngrok 命令行...');
    } else {
      console.log('[TeamPl] @ngrok/ngrok 启动失败：' + (e && e.message ? e.message : e));
      return;
    }
  }
  try {
    const { spawn } = require('child_process');
    const child = spawn('ngrok', ['http', String(config.server.port)], { stdio: 'inherit', shell: true });
    child.on('error', () => {
      console.log('[TeamPl] 未找到 ngrok 命令，跳过外网穿透。可执行 npm i @ngrok/ngrok 或安装 ngrok CLI。');
    });
  } catch (e) {
    console.log('[TeamPl] ngrok 启动失败：' + (e && e.message ? e.message : e));
  }
}

module.exports = app;
