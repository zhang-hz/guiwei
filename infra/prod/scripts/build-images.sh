#!/usr/bin/env bash
# 在开发机构建生产镜像（api/worker/renderer），生成 tar 供传输到 VPS。
#
# 用法（开发机仓库根目录）：
#   bash infra/prod/scripts/build-images.sh [--sha <commit>] [--tag prod-<sha12>] [--out-dir /tmp] [--from-worktree]
# 说明：生产 VPS 内存仅 1.7G 且 npm registry 不稳定，镜像在开发机构建后传输；本脚本不打印 secrets。
# `--from-worktree` 用于未提交工作区验证构建（镜像 tag 需显式给，不使用 git SHA）。
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
cd "$REPO_ROOT"
SHA="$(git rev-parse HEAD 2>/dev/null || echo worktree)"
TAG=""
OUT_DIR="/tmp"
FROM_WORKTREE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --sha) SHA="${2:?}"; shift 2 ;;
    --tag) TAG="${2:?}"; shift 2 ;;
    --out-dir) OUT_DIR="${2:?}"; shift 2 ;;
    --from-worktree) FROM_WORKTREE=1; shift ;;
    -h|--help) echo "用法：bash build-images.sh [--sha <commit>] [--tag <tag>] [--out-dir <目录>] [--from-worktree]"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done
if [ "$FROM_WORKTREE" -eq 1 ]; then
  SHA12="worktree-$(date -u +%Y%m%dT%H%M%SZ)"
  [ -n "$TAG" ] || TAG="prod-$SHA12"
else
  SHA12=$(git rev-parse --short=12 "$SHA")
  [ -n "$TAG" ] || TAG="prod-$SHA12"
fi
BUILD_DIR=$(mktemp -d /tmp/example-prod-build.XXXXXX)
trap 'rm -rf "$BUILD_DIR"' EXIT
mkdir -p "$BUILD_DIR/src"
if [ "$FROM_WORKTREE" -eq 1 ]; then
  echo "==> archive worktree（排除 node_modules/.git/dist）"
  tar -czf "$BUILD_DIR/app.tgz" \
    --exclude='./node_modules' --exclude='*/node_modules' \
    --exclude='./.git' --exclude='./.dsh-stratch' \
    --exclude='*/dist' --exclude='./apps/web/dist' \
    --exclude='./docs/progress/shots' --exclude='./.tmp-*' \
    -C "$REPO_ROOT" .
else
  echo "==> archive $SHA → $BUILD_DIR"
  git -c core.autocrlf=false -c core.eol=lf archive --format=tar.gz -o "$BUILD_DIR/app.tgz" "$SHA" -- \
    . ':(exclude)tests' ':(exclude)apps/web/dist' ':(exclude)apps/web/perf-logs' ':(exclude)docs/.vitepress/dist'
fi
tar -xzf "$BUILD_DIR/app.tgz" -C "$BUILD_DIR/src"
( cd "$BUILD_DIR/src" && find . -type f \( -name '*.sh' -o -name 'Dockerfile*' \) -exec sed -i 's/\r$//' {} + )
echo "==> build api/worker images tag=$TAG"
( cd "$BUILD_DIR/src" && bash infra/scripts/build-images.sh --build --tag "$TAG" )
echo "==> build renderer image tag=$TAG"
( cd "$BUILD_DIR/src" && docker build -f apps/renderer/Dockerfile -t "guiwei/renderer:$TAG" . )
API_ID=$(docker image inspect "guiwei/api:$TAG" --format '{{.Id}}')
WORKER_ID=$(docker image inspect "guiwei/worker:$TAG" --format '{{.Id}}')
RENDERER_ID=$(docker image inspect "guiwei/renderer:$TAG" --format '{{.Id}}')
mkdir -p "$OUT_DIR"
SOURCE_TGZ="$OUT_DIR/example-prod-src-$SHA12.tgz"
IMAGE_TGZ="$OUT_DIR/example-prod-images-$TAG.tgz"
cp "$BUILD_DIR/app.tgz" "$SOURCE_TGZ"
docker save "guiwei/api:$TAG" "guiwei/worker:$TAG" "guiwei/renderer:$TAG" | gzip -1 > "$IMAGE_TGZ"
echo "TAG=$TAG"
echo "API_ID=$API_ID"
echo "WORKER_ID=$WORKER_ID"
echo "RENDERER_ID=$RENDERER_ID"
echo "SOURCE_TGZ=$SOURCE_TGZ"
echo "IMAGE_TGZ=$IMAGE_TGZ"
