/**
 * 配置加载模块：读取 config.ini 并做类型转换与路径解析。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/**
 * 解析简易 INI 文件为嵌套对象。
 * 支持 [section]、key=value、# / ; 注释、引号包裹的值。
 */
function parseIni(text) {
  const result = {};
  let section = null;
  const lines = String(text).split(/\r?\n/);
  for (let raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim();
      if (!result[section]) result[section] = {};
      continue;
    }
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (section) result[section][key] = value;
  }
  return result;
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  return String(v).trim().toLowerCase() === 'true';
}

function toInt(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function resolvePath(p) {
  return path.isAbsolute(p) ? p : path.resolve(ROOT, p);
}

function loadConfig(configPath) {
  const file = configPath || path.join(ROOT, 'config.ini');
  const text = fs.readFileSync(file, 'utf8');
  const ini = parseIni(text);

  const db = ini.database || {};
  const invite = ini.invite || {};
  const server = ini.server || {};
  const ngrok = ini.ngrok || {};

  const port = toInt(server.port, 3000);

  const config = {
    configFile: file,
    database: {
      path: resolvePath(db.path || './data/teamPl.db'),
    },
    invite: {
      code: invite.code || 'CHANGE_ME',
    },
    server: {
      title: server.title || 'TeamPl',
      host: server.host || '0.0.0.0',
      port,
      uploadDir: resolvePath(server.upload_dir || './uploads'),
      avatarDir: resolvePath(server.avatar_dir || './avatars'),
      sessionSecret: server.session_secret || 'teampl-insecure-secret',
      baseUrl: server.base_url || `http://localhost:${port}`,
      maxFileSizeMb: toInt(server.max_file_size_mb, 20),
      maxAvatarSizeMb: toInt(server.max_avatar_size_mb, 2),
    },
    ngrok: {
      enabled: toBool(ngrok.enabled),
      authtoken: ngrok.authtoken || '',
    },
  };

  return config;
}

module.exports = {
  ROOT,
  parseIni,
  loadConfig,
  config: loadConfig(),
};
