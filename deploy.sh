#!/usr/bin/env bash
# EasySpeak — 日常一键部署（本地构建，产物经 tar/ssh 推到服务器，全程免 sudo）
#
#   ./deploy.sh              # 仅前端：本地 build → 同步静态产物
#   ./deploy.sh --backend    # 前端 + 后端：同步后端代码并重建容器
#
# 可用环境变量覆盖：EASYSPEAK_SERVER（默认 aliyun，见 ~/.ssh/config）
set -euo pipefail
cd "$(dirname "$0")"

SERVER="${EASYSPEAK_SERVER:-aliyun}"
REMOTE="apps/easyspeak"
BACKEND=0
[[ "${1:-}" == "--backend" || "${1:-}" == "-b" ]] && BACKEND=1

# 目录同步：本地 tar 打包 → 远端清空（保留 .env / .well-known）→ 解包
push_dir() { # push_dir <本地目录/> <远端目录> [tar --exclude ...]
  local src="$1" dst="$2"; shift 2
  COPYFILE_DISABLE=1 tar czf - --no-xattrs -C "$src" "$@" . | ssh "$SERVER" \
    "mkdir -p '$dst' && find '$dst' -mindepth 1 ! -name '.env' ! -name '.well-known' -exec rm -rf {} + 2>/dev/null; tar xzf - -C '$dst'"
}

echo "▶ [1/3] 本地构建 web"
(cd web && npm install --no-audit --no-fund --silent && npm run build >/dev/null)

echo "▶ [2/3] 同步静态产物 → ${SERVER}:~/${REMOTE}/web"
push_dir web/dist/ "$REMOTE/web/"

if [[ $BACKEND -eq 1 ]]; then
  echo "▶ [3/3] 同步后端并重建容器"
  push_dir backend/ "$REMOTE/backend/" \
    --exclude='.venv' --exclude='__pycache__' --exclude='*.pyc' \
    --exclude='.pytest_cache' --exclude='.hypothesis' --exclude='.env'
  ssh "$SERVER" "cd ${REMOTE}/deploy && docker compose up -d --build"
  sleep 3
  ssh "$SERVER" "curl -sf -o /dev/null http://127.0.0.1:8000/api/v1/daily/categories" \
    && echo "  ✓ 后端已更新且健康" \
    || echo "  ✗ 后端未就绪：ssh $SERVER 'cd ${REMOTE}/deploy && docker compose logs api --tail 50'"
else
  echo "▶ [3/3] 跳过后端（--backend 可一并更新）"
fi

echo "✔ 部署完成：https://easyspeak.amazingzz.xyz"
