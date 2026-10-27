#!/usr/bin/env bash
# EasySpeak — 首次服务器初始化（只需运行一次；DNS 生效后再跑一次 --cert 签 HTTPS）
#
#   ./deploy/setup-server.sh          # 初始化：密钥、后端容器、静态文件、nginx 配置
#   ./deploy/setup-server.sh --cert   # DNS 生效后补跑：certbot 签发 HTTPS 证书
#
# 需要 sudo 的两步（nginx 配置安装 / certbot）会提示输入服务器密码，其余全部免 sudo。
set -euo pipefail
cd "$(dirname "$0")/.."

SERVER="${EASYSPEAK_SERVER:-aliyun}"
REMOTE="apps/easyspeak"
DOMAIN="easyspeak.amazingzz.xyz"
CERT=0
[[ "${1:-}" == "--cert" ]] && CERT=1

# 目录同步：本地 tar 打包 → 远端清空（保留 .env / .well-known）→ 解包
push_dir() { # push_dir <本地目录/> <远端目录> [tar --exclude ...]
  local src="$1" dst="$2"; shift 2
  COPYFILE_DISABLE=1 tar czf - --no-xattrs -C "$src" "$@" . | ssh "$SERVER" \
    "mkdir -p '$dst' && find '$dst' -mindepth 1 ! -name '.env' ! -name '.well-known' -exec rm -rf {} + 2>/dev/null; tar xzf - -C '$dst'"
}

echo "▶ [1/6] 初始化 ${SERVER}:~/${REMOTE} 目录"
ssh "$SERVER" "mkdir -p ${REMOTE}/backend ${REMOTE}/deploy ${REMOTE}/web"

if ! ssh "$SERVER" "test -f ${REMOTE}/backend/.env"; then
  ACCESS_CODE="es-$(openssl rand -hex 3)"
  PGPASS="$(openssl rand -hex 12)"
  echo "▶ [2/6] 生成服务端密钥（仅此一次）"
  ssh "$SERVER" "cat > ${REMOTE}/backend/.env" <<EOF
DATABASE_URL=placeholder
JWT_SECRET_KEY=$(openssl rand -hex 32)
ADMIN_API_KEY=$(openssl rand -hex 16)
WEB_ACCESS_CODE=${ACCESS_CODE}
WEB_USER_OPENID=web_owner
DEBUG=false
EOF
  ssh "$SERVER" "cat > ${REMOTE}/deploy/.env" <<EOF
POSTGRES_PASSWORD=${PGPASS}
EOF
  echo ""
  echo "  ★★★ Web 访问码：${ACCESS_CODE} ★★★（请立刻保存，之后不再显示）"
  echo ""
else
  echo "▶ [2/6] 服务端密钥已存在，跳过"
fi

echo "▶ [3/6] 同步后端代码 + compose 配置"
push_dir backend/ "$REMOTE/backend/" \
  --exclude='.venv' --exclude='__pycache__' --exclude='*.pyc' \
  --exclude='.pytest_cache' --exclude='.hypothesis' --exclude='.env'
scp -q deploy/docker-compose.yml "$SERVER:$REMOTE/deploy/docker-compose.yml"

echo "▶ [4/6] 本地构建前端并同步"
(cd web && npm install --no-audit --no-fund --silent && npm run build >/dev/null)
push_dir web/dist/ "$REMOTE/web/"

echo "▶ [5/6] 启动后端容器（postgres + api，首次需拉镜像构建，约 1-2 分钟）"
ssh "$SERVER" "cd ${REMOTE}/deploy && docker compose up -d --build"
sleep 3
if ssh "$SERVER" "curl -sf -o /dev/null http://127.0.0.1:8000/api/v1/daily/categories"; then
  echo "  ✓ 后端容器健康（127.0.0.1:8000）"
else
  echo "  ✗ 后端未就绪，查看日志：ssh $SERVER 'cd ${REMOTE}/deploy && docker compose logs api --tail 50'"
fi

if [[ $CERT -eq 0 ]]; then
  echo "▶ [6/6] 安装 nginx 配置（需要输入 ${SERVER} 的 sudo 密码）"
  scp -q deploy/nginx-easyspeak.conf "$SERVER:/tmp/easyspeak.conf"
  ssh -t "$SERVER" "sudo cp /tmp/easyspeak.conf /etc/nginx/conf.d/easyspeak.conf && sudo nginx -t && sudo systemctl reload nginx && echo '  ✓ nginx 已加载'"
  echo ""
  echo "════════════════════════════════════════════════════"
  echo " 初始化完成。还差最后两步："
  echo " 1. 到 amazingzz.xyz 的 DNS 控制台添加 A 记录："
  echo "      easyspeak.amazingzz.xyz  →  120.76.218.177"
  echo " 2. DNS 生效后（dig +short ${DOMAIN} 能查到 IP）执行："
  echo "      ./deploy/setup-server.sh --cert"
  echo " 之后日常更新只需：./deploy.sh （前端）或 ./deploy.sh --backend （含后端）"
  echo "════════════════════════════════════════════════════"
else
  echo "▶ [6/6] certbot 签发 HTTPS 证书（需要 sudo 密码）"
  ssh -t "$SERVER" "sudo certbot --nginx -d ${DOMAIN} --non-interactive --agree-tos --register-unsafely-without-email"
  echo ""
  echo " ✔ 全部完成：https://${DOMAIN}"
fi
