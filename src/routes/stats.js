/**
 * 站点统计页（公开）：总览数据、近 14 天发帖趋势、活跃成员与热门内容。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');

const DAYS = 14;

function count(sql, ...params) {
  const row = db.get(sql, ...params);
  return Number(row ? row.c : 0);
}

/** 近 14 天逐日数据（补全缺失日期）。 */
function dailySeries(table) {
  const rows = db.all(
    `SELECT date(created_at) AS d, COUNT(*) AS c
       FROM ${table}
      WHERE created_at >= datetime('now', 'localtime', '-${DAYS - 1} days')
      GROUP BY d ORDER BY d ASC`
  );
  const map = new Map(rows.map((r) => [r.d, Number(r.c)]));
  const out = [];
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = db.get(`SELECT date('now', 'localtime', '-${i} days') AS d`).d;
    out.push({ date: String(d).slice(5), count: map.get(d) || 0 });
  }
  return out;
}

router.get('/stats', (_req, res) => {
  const stats = {
    users: count('SELECT COUNT(*) AS c FROM users WHERE kicked = 0'),
    posts: count('SELECT COUNT(*) AS c FROM posts'),
    replies: count('SELECT COUNT(*) AS c FROM replies'),
    files: count('SELECT COUNT(*) AS c FROM files'),
    tickets: count('SELECT COUNT(*) AS c FROM tickets'),
    announcements: count('SELECT COUNT(*) AS c FROM announcements'),
    tags: count('SELECT COUNT(*) AS c FROM tags'),
    likes: count('SELECT COUNT(*) AS c FROM likes'),
    views: Number(db.get('SELECT COALESCE(SUM(views), 0) AS s FROM posts').s),
    downloads: Number(db.get('SELECT COALESCE(SUM(download_count), 0) AS s FROM files').s),
  };

  const postDaily = dailySeries('posts');
  const postMax = Math.max(1, ...postDaily.map((d) => d.count));

  const ticketDaily = dailySeries('tickets');
  const ticketMax = Math.max(1, ...ticketDaily.map((d) => d.count));

  const topPosters = db.all(
    `SELECT u.id, u.username, u.nickname, u.avatar,
            COUNT(p.id) AS post_count,
            (SELECT COUNT(*) FROM replies r JOIN posts rp ON rp.id = r.post_id WHERE rp.author_id = u.id) AS reply_count
       FROM users u LEFT JOIN posts p ON p.author_id = u.id
      WHERE u.kicked = 0
      GROUP BY u.id
      ORDER BY post_count DESC, u.id ASC
      LIMIT 10`
  );

  const hotPosts = db.all(
    `SELECT p.id, p.title, p.views, p.created_at,
            (SELECT COUNT(*) FROM likes l WHERE l.target_type = 'post' AND l.target_id = p.id) AS like_count,
            (SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) AS reply_count
       FROM posts p
      ORDER BY like_count DESC, reply_count DESC, p.id DESC
      LIMIT 10`
  );

  const topFiles = db.all(
    `SELECT id, original_name, size, download_count, mime_type
       FROM files ORDER BY download_count DESC, id DESC LIMIT 10`
  );

  const ticketStatus = db.all(
    `SELECT status, COUNT(*) AS c FROM tickets GROUP BY status ORDER BY c DESC`
  );

  res.render('stats', { stats, postDaily, postMax, ticketDaily, ticketMax, topPosters, hotPosts, topFiles, ticketStatus });
});

module.exports = router;
