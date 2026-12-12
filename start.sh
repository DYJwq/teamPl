#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "=============================================="
echo "  TeamPl 团队协作与文件共享平台 一键启动"
echo "=============================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 Node.js v22.5 及以上版本。"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[信息] 首次运行，正在安装依赖..."
  npm install
fi

# 读取端口（默认 3000）
PORT=$(grep -E '^port=' config.ini | head -n1 | cut -d= -f2 | tr -d ' ')
PORT=${PORT:-3000}

# 可选 ngrok 外网穿透
if grep -q '^enabled=true' config.ini; then
  if command -v ngrok >/dev/null 2>&1; then
    echo "[信息] 检测到 ngrok，启动外网穿透到端口 $PORT ..."
    ngrok http "$PORT" &
  else
    echo "[信息] config.ini 已启用 ngrok，但未找到 ngrok 命令，已跳过。"
  fi
fi

echo "[信息] 正在启动服务（端口 $PORT）..."
node --disable-warning=ExperimentalWarning server.js
