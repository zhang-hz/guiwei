#!/usr/bin/env bash
# 归位 GUIWEI 镜像构建脚本（P8 构建流程；本阶段只允许 --check 静态校验，不实际构建/推送产品镜像）
#
# 职责：
# - --check：对 infra/docker 下的 api/worker Dockerfile 执行 `docker build --check`（BuildKit 静态检查）；
# - --build：本地构建 api/worker 镜像（tag 默认 git sha）；
# - --push：构建后推送到指定 registry（需要 --registry 与已登录的 docker 凭据，凭据不进入本脚本）。
#
# 约束：
# - 构建上下文固定为仓库根目录（pnpm 工作区）；.dockerignore 位于 infra/docker/Dockerfile.*.dockerignore；
# - 本脚本不读取/不打印任何密钥；镜像运行期配置由 Compose env_file 注入；
# - P8-PREP 阶段只执行 --check；实构建需等 apps/api、apps/worker 就绪（P2/P8）。
#
# 用法：
#   build-images.sh --check                       # 静态校验（默认推荐）
#   build-images.sh --build                       # 本地构建（tag=git sha）
#   build-images.sh --build --tag v1.2.3          # 指定 tag
#   build-images.sh --build --build-arg NPM_REGISTRY=https://registry.npmjs.org
#   build-images.sh --build --push --registry registry.example.com/team
#   build-images.sh --help
#
# 超时：每个镜像的 docker build 默认限制 600 秒（IMAGE_BUILD_TIMEOUT 覆盖），超时返回非零，
#       由调用方按构建失败处理，不会无界挂起。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
DOCKER_DIR="$REPO_ROOT/infra/docker"
CONTEXT="${BUILD_CONTEXT:-$REPO_ROOT}"
ACTION=""
PUSH=0
REGISTRY="${IMAGE_REGISTRY:-}"
TAG="${IMAGE_TAG:-}"
PLATFORM=""
BUILD_ARGS=()

usage() {
	sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'
}

log() { printf '[build-images] %s\n' "$*" >&2; }
fail() {
	printf '[build-images ERROR] %s\n' "$*" >&2
	exit 1
}

while [ $# -gt 0 ]; do
	case "$1" in
	--check) ACTION="check" ;;
	--build) ACTION="build" ;;
	--push) PUSH=1 ;;
	--tag) TAG="${2:?}"; shift ;;
	--registry) REGISTRY="${2:?}"; shift ;;
	--context) CONTEXT="${2:?}"; shift ;;
	--platform) PLATFORM="${2:?}"; shift ;;
--build-arg)
	if [[ "${2:?}" != *=* ]]; then
		fail "--build-arg 需要 KEY=VALUE：${2}"
	fi
	BUILD_ARGS+=(--build-arg "$2")
	shift
	;;
	-h | --help) usage; exit 0 ;;
	*) fail "未知参数：$1（--help 查看用法）" ;;
	esac
	shift
done

[ -n "$ACTION" ] || fail "必须指定 --check 或 --build（--help 查看用法）"
[ -d "$CONTEXT" ] || fail "构建上下文不存在：$CONTEXT"
[ -f "$CONTEXT/package.json" ] && [ -f "$CONTEXT/pnpm-lock.yaml" ] \
	|| fail "构建上下文必须是仓库根（缺少 package.json / pnpm-lock.yaml）：$CONTEXT"
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"

if [ -z "$TAG" ]; then
	if command -v git >/dev/null 2>&1 && git -C "$REPO_ROOT" rev-parse --verify HEAD >/dev/null 2>&1; then
		TAG="$(git -C "$REPO_ROOT" rev-parse --short=12 HEAD)"
	else
		TAG="manual"
	fi
fi

API_IMAGE="${REGISTRY:+$REGISTRY/}guiwei/api:$TAG"
WORKER_IMAGE="${REGISTRY:+$REGISTRY/}guiwei/worker:$TAG"
API_DOCKERFILE="$DOCKER_DIR/Dockerfile.api"
WORKER_DOCKERFILE="$DOCKER_DIR/Dockerfile.worker"

[ -f "$API_DOCKERFILE" ] || fail "缺少 $API_DOCKERFILE"
[ -f "$WORKER_DOCKERFILE" ] || fail "缺少 $WORKER_DOCKERFILE"

check_one() {
	local name="$1" file="$2"
	log "docker build --check：$name（$file）"
	docker build --check -f "$file" "$CONTEXT"
	log "$name 静态校验通过"
}

build_one() {
	local name="$1" file="$2" image="$3"
	local build_timeout="${IMAGE_BUILD_TIMEOUT:-600}"
	local args=(-f "$file" -t "$image")
	if [ -n "$PLATFORM" ]; then args+=(--platform "$PLATFORM"); fi
	log "docker build：$name → $image（超时 ${build_timeout}s）"
	timeout --kill-after=10s "$build_timeout" docker build "${args[@]}" ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"} "$CONTEXT"
}

if [ "$ACTION" = "check" ]; then
	check_one api "$API_DOCKERFILE"
	check_one worker "$WORKER_DOCKERFILE"
	printf 'BUILD_CHECK_OK api=%s worker=%s\n' "$API_DOCKERFILE" "$WORKER_DOCKERFILE"
	exit 0
fi

build_one api "$API_DOCKERFILE" "$API_IMAGE"
build_one worker "$WORKER_DOCKERFILE" "$WORKER_IMAGE"

# 构建后记录 digest（发布记录必须使用 digest，而不是可移动 tag）
for image in "$API_IMAGE" "$WORKER_IMAGE"; do
	digest="$(docker image inspect "$image" --format '{{json .RepoDigests}}' 2>/dev/null || echo '[]')"
	log "镜像 $image 的 RepoDigests：$digest（未 push 时可能为空，以本地 image id 记录）"
done
printf 'BUILD_OK api=%s worker=%s tag=%s\n' "$API_IMAGE" "$WORKER_IMAGE" "$TAG"

if [ "$PUSH" -eq 1 ]; then
	[ -n "$REGISTRY" ] || fail "--push 需要 --registry（例如 registry.example.com/team）"
	docker push "$API_IMAGE"
	docker push "$WORKER_IMAGE"
	for image in "$API_IMAGE" "$WORKER_IMAGE"; do
		log "推送后 digest：$(docker image inspect "$image" --format '{{json .RepoDigests}}')"
	done
	printf 'PUSH_OK api=%s worker=%s\n' "$API_IMAGE" "$WORKER_IMAGE"
fi
