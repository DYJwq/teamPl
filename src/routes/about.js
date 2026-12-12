/**
 * 团队介绍路由：/about 公开展示，管理员可编辑（内容存于 settings 表）。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const utils = require('../utils');
const auth = require('../auth');
const markdown = require('../markdown');
const notify = require('../notify');
const audit = require('../audit');

const INTRO_KEY = 'team_intro';

/** 团队介绍页（公开）。 */
router.get('/about', (req, res) => {
  const raw = db.getSetting(INTRO_KEY, '');
  const introHtml = markdown.renderMarkdown(raw, { mentionResolver: notify.mentionResolver() });
  res.render('about', { raw, introHtml });
});

/** 编辑团队介绍页（管理员）。 */
router.get('/about/edit', auth.requireAdmin, (req, res) => {
  const raw = db.getSetting(INTRO_KEY, '');
  res.render('about_edit', { raw });
});

/** 保存团队介绍（管理员）。 */
router.post('/about', auth.requireAdmin, (req, res) => {
  const content = String(req.body.content || '').trim();
  db.setSetting(INTRO_KEY, content);
  audit.log(res.locals.currentUser.id, 'about.edit', 'setting', 0, '团队介绍已更新');
  return utils.sendResult(req, res, { success: true, message: '团队介绍已更新', redirect: '/about' });
});

module.exports = router;
