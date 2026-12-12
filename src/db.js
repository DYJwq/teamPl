/**
 * 数据库模块：使用 Node.js 内置 node:sqlite（SQLite），无需额外原生编译依赖。
 * 所有读写均通过参数化查询（prepare + ? 占位符），防止 SQL 注入。
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const utils = require('./utils');

const DEFAULT_ADMIN_USER = '__admin__';
// 默认管理员登录密码 = SHA256("__admin__")，登录时输入该 64 位字符串。
const DEFAULT_ADMIN_PASSWORD =
  '544ee891e67b2ab0f33077f8de9d0aead4df7fba111bcdfe0aa75aa75d3a1d90';

let db = null;

function initDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate();
  repairFileNameEncoding();
  seedAdmin();
  return db;
}

/**
 * 修复历史数据：早期上传时 multer 按 latin1 解码文件名，导致中文名乱码。
 * 这里只转换能无损按 UTF-8 还原的记录，正常文件名与真正的 latin1 文件名不受影响。
 */
function repairFileNameEncoding() {
  const rows = all('SELECT id, original_name FROM files');
  for (const row of rows) {
    const fixed = utils.decodeFilename(row.original_name);
    if (fixed !== row.original_name) {
      run('UPDATE files SET original_name = ? WHERE id = ?', fixed, row.id);
    }
  }
}

function getDb() {
  return db;
}

/** 判断表是否已有某列（用于增量迁移）。 */
function hasColumn(table, column) {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return rows.some((r) => r.name === column);
}

function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT    NOT NULL UNIQUE,
      password_hash TEXT    NOT NULL,
      role          TEXT    NOT NULL DEFAULT 'user',
      nickname      TEXT    NOT NULL DEFAULT '',
      email         TEXT    NOT NULL DEFAULT '',
      bio           TEXT    NOT NULL DEFAULT '',
      avatar        TEXT    NOT NULL DEFAULT '',
      kicked        INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS files (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      uploader_id    INTEGER NOT NULL,
      original_name  TEXT    NOT NULL,
      stored_name    TEXT    NOT NULL,
      size           INTEGER NOT NULL DEFAULT 0,
      mime_type      TEXT    NOT NULL DEFAULT '',
      download_count INTEGER NOT NULL DEFAULT 0,
      created_at     TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (uploader_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS tags (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS posts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id  INTEGER NOT NULL,
      title      TEXT    NOT NULL,
      content    TEXT    NOT NULL,
      tag_id     INTEGER,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (author_id) REFERENCES users(id),
      FOREIGN KEY (tag_id) REFERENCES tags(id)
    );

    CREATE TABLE IF NOT EXISTS replies (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id    INTEGER NOT NULL,
      author_id  INTEGER NOT NULL,
      content    TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (post_id) REFERENCES posts(id),
      FOREIGN KEY (author_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      submitter_id INTEGER NOT NULL,
      title        TEXT    NOT NULL,
      description  TEXT    NOT NULL,
      type         TEXT    NOT NULL DEFAULT '其他',
      status       TEXT    NOT NULL DEFAULT 'open',
      created_at   TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (submitter_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS ticket_replies (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id  INTEGER NOT NULL,
      author_id  INTEGER NOT NULL,
      content    TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (ticket_id) REFERENCES tickets(id),
      FOREIGN KEY (author_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id  INTEGER NOT NULL,
      title      TEXT    NOT NULL,
      content    TEXT    NOT NULL,
      pinned     INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT,
      FOREIGN KEY (author_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS user_tags (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      tag        TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (user_id, tag),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    -- 通用标签关联：任意实体（post/file/ticket/announcement）都可以挂多个标签。
    CREATE TABLE IF NOT EXISTS tag_links (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      tag_id      INTEGER NOT NULL,
      target_type TEXT    NOT NULL,
      target_id   INTEGER NOT NULL,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (tag_id, target_type, target_id),
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );

    -- 投票：每个帖子最多一个投票，选项与用户投票分开存储。
    CREATE TABLE IF NOT EXISTS polls (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id    INTEGER NOT NULL UNIQUE,
      question   TEXT    NOT NULL DEFAULT '',
      multiple   INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS poll_options (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      label   TEXT    NOT NULL,
      sort    INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS poll_votes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      option_id  INTEGER NOT NULL,
      user_id    INTEGER NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (option_id, user_id),
      FOREIGN KEY (option_id) REFERENCES poll_options(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    -- 站内通知：回复、提及、工单、公告等事件提醒。
    CREATE TABLE IF NOT EXISTS notifications (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      type       TEXT    NOT NULL DEFAULT 'system',
      actor_id   INTEGER,
      text       TEXT    NOT NULL DEFAULT '',
      link       TEXT    NOT NULL DEFAULT '',
      is_read    INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    -- 站内私信（两两会话，扁平存储）。
    CREATE TABLE IF NOT EXISTS messages (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id    INTEGER NOT NULL,
      recipient_id INTEGER NOT NULL,
      content      TEXT    NOT NULL,
      is_read      INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (sender_id) REFERENCES users(id),
      FOREIGN KEY (recipient_id) REFERENCES users(id)
    );

    -- 内容举报。
    CREATE TABLE IF NOT EXISTS reports (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id INTEGER NOT NULL,
      target_type TEXT    NOT NULL,
      target_id   INTEGER NOT NULL,
      reason      TEXT    NOT NULL DEFAULT '',
      status      TEXT    NOT NULL DEFAULT 'open',
      handled_by  INTEGER,
      handled_at  TEXT,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (reporter_id) REFERENCES users(id)
    );

    -- 操作审计日志（管理员与关键操作）。
    CREATE TABLE IF NOT EXISTS audit_logs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id    INTEGER NOT NULL,
      action      TEXT    NOT NULL,
      target_type TEXT    NOT NULL DEFAULT '',
      target_id   INTEGER NOT NULL DEFAULT 0,
      detail      TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (actor_id) REFERENCES users(id)
    );

    -- 点赞（帖子与回复共用）与收藏（帖子）。
    CREATE TABLE IF NOT EXISTS likes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      target_type TEXT    NOT NULL,
      target_id   INTEGER NOT NULL,
      user_id     INTEGER NOT NULL,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (target_type, target_id, user_id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS favorites (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      post_id    INTEGER NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_posts_created    ON posts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_announcements_pinned ON announcements(pinned, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_user_tags_user    ON user_tags(user_id);
    CREATE INDEX IF NOT EXISTS idx_replies_post     ON replies(post_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_submitter ON tickets(submitter_id);
    CREATE INDEX IF NOT EXISTS idx_tag_links_target  ON tag_links(target_type, target_id);
    CREATE INDEX IF NOT EXISTS idx_tag_links_tag     ON tag_links(tag_id);
    CREATE INDEX IF NOT EXISTS idx_poll_options_poll ON poll_options(poll_id);
    CREATE INDEX IF NOT EXISTS idx_poll_votes_option ON poll_votes(option_id);
    CREATE INDEX IF NOT EXISTS idx_likes_target      ON likes(target_type, target_id);
    CREATE INDEX IF NOT EXISTS idx_favorites_user    ON favorites(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_messages_pair     ON messages(sender_id, recipient_id);
    CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_reports_status    ON reports(status);
    CREATE INDEX IF NOT EXISTS idx_audit_created     ON audit_logs(created_at DESC);
  `);

  // 标签颜色与分组：为旧库补充列（SQLite 的 CREATE TABLE IF NOT EXISTS 不会加列）。
  if (!hasColumn('tags', 'color')) {
    db.exec("ALTER TABLE tags ADD COLUMN color TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn('tags', 'group_name')) {
    db.exec("ALTER TABLE tags ADD COLUMN group_name TEXT NOT NULL DEFAULT ''");
  }

  // 帖子浏览量与置顶：为旧库补充列。
  if (!hasColumn('posts', 'views')) {
    db.exec('ALTER TABLE posts ADD COLUMN views INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('posts', 'pinned')) {
    db.exec('ALTER TABLE posts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }

  // 工单优先级：为旧库补充列。
  if (!hasColumn('tickets', 'priority')) {
    db.exec("ALTER TABLE tickets ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'");
  }

  // 兼容旧数据：历史帖子只有 posts.tag_id，这里回填到通用关联表。
  db.exec(`
    INSERT OR IGNORE INTO tag_links (tag_id, target_type, target_id)
    SELECT tag_id, 'post', id FROM posts WHERE tag_id IS NOT NULL;
  `);
}

/** 首次启动自动创建超级管理员 __admin__。数据库中存储的是该密码字符串的 MD5。 */
function seedAdmin() {
  const existing = get('SELECT id FROM users WHERE username = ?', DEFAULT_ADMIN_USER);
  if (!existing) {
    run(
      'INSERT INTO users (username, password_hash, role, nickname) VALUES (?, ?, ?, ?)',
      DEFAULT_ADMIN_USER,
      utils.md5(DEFAULT_ADMIN_PASSWORD),
      '__admin__',
      '超级管理员'
    );
    console.log(`[TeamPl] 已创建默认超级管理员账号：${DEFAULT_ADMIN_USER}`);
  }
}

/** 参数化执行写操作，返回 { changes, lastInsertRowid }。 */
function run(sql, ...params) {
  const stmt = db.prepare(sql);
  const info = stmt.run(...params);
  return {
    changes: Number(info.changes),
    lastInsertRowid: Number(info.lastInsertRowid),
  };
}

/** 参数化查询单行。 */
function get(sql, ...params) {
  return db.prepare(sql).get(...params);
}

/** 参数化查询多行。 */
function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}

/** 读取站点设置项（key-value）。 */
function getSetting(key, fallback = '') {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}

/** 写入站点设置项（key-value，存在则更新）。 */
function setSetting(key, value) {
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    String(value)
  );
}

module.exports = {
  initDatabase,
  getDb,
  run,
  get,
  all,
  getSetting,
  setSetting,
  DEFAULT_ADMIN_USER,
  DEFAULT_ADMIN_PASSWORD,
};
