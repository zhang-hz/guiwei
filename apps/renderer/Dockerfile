# 归位 GUIWEI · Clay 渲染服务镜像（apps/renderer）
#
# 定位（docs/architecture/implementation/clay-model-system/04-render-and-client.md）：
# - 独立部署、仅 compose 内网可达（expose 3210，不挂 Caddy 路由）；
# - 固化 Playwright WebKit（软件 WebGL）+ sharp，页面运行来自 @guiwei/clay-render 预构建 IIFE；
# - 无状态：不写 DB/文件，只返回 WebP 二进制帧；资源 2C/2G。
#
# 构建（仓库根）：docker build -f apps/renderer/Dockerfile -t guiwei/renderer:dev .
# 说明：Playwright 浏览器在 builder 阶段安装到 /ms-playwright，runtime 阶段复制并安装系统依赖，
#       因此 runtime 不需要网络。
# 构建要求 BuildKit（docker buildx；`docker build` 默认使用它）：apt/pnpm 通过 cache mount
# 复用下载缓存；cache mount 不写入镜像层，运行镜像内容与未启用缓存时一致。

ARG NODE_IMAGE=node:24-trixie-slim@sha256:af02d57b57719b9657a45199a79264a9437940cd55b3c7b3fc99615654f124a0
ARG PNPM_VERSION=12.31.0
# 本地/.51 默认国内镜像；GitHub Actions 由 release 构建入口透传国际源与官方 CDN（见 infra/docker/README.md）。
ARG NPM_REGISTRY=https://registry.npmmirror.com
ARG APT_MIRROR=mirrors.aliyun.com
ARG PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright
ARG PLAYWRIGHT_FALLBACK_HOST=https://cdn.playwright.dev

FROM ${NODE_IMAGE} AS base
ARG NPM_REGISTRY
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
# npm_config_* 优先于仓库 .npmrc；同一构建参数约束 fetch/install/deploy，下载时限避免无界等待。
ENV npm_config_registry=${NPM_REGISTRY} \
	npm_config_fetch_timeout=60000 \
	npm_config_fetch_retries=2 \
	npm_config_fetch_retry_maxtimeout=60000
RUN --mount=type=cache,target=/root/.npm \
    timeout --kill-after=10s 300 npm install --global "pnpm@${PNPM_VERSION}" --registry "${NPM_REGISTRY}"
WORKDIR /repo

FROM base AS build
ARG NPM_REGISTRY
ARG PLAYWRIGHT_DOWNLOAD_HOST
ARG PLAYWRIGHT_FALLBACK_HOST
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,target=/pnpm/store,sharing=locked \
    timeout --kill-after=10s 900 pnpm fetch --store-dir /pnpm/store --registry "${NPM_REGISTRY}" && mkdir -p /pnpm/cache
COPY . .
RUN --mount=type=cache,target=/pnpm/store,sharing=locked \
    timeout --kill-after=10s 900 pnpm install --prefer-offline --frozen-lockfile --store-dir /pnpm/store --registry "${NPM_REGISTRY}"
# 只构建渲染服务及其工作区依赖（clay-kit/clay-render/...）
RUN timeout --kill-after=10s 900 pnpm --filter "@guiwei/renderer..." run build
# 生产依赖 + 渲染页产物；pnpm deploy 会请求 registry metadata，限制 600s。
# store 走 cache mount：构建层不固化下载缓存，重试时无需重新下载全部 tarball。
RUN --mount=type=cache,target=/pnpm/store,sharing=locked \
    timeout --kill-after=10s 600 pnpm --filter @guiwei/renderer deploy --prod /out
# Playwright WebKit（渲染服务唯一的重依赖）。优先国内二进制镜像；npmmirror 当前未同步
# Playwright 1.65 在 Debian 13 上使用的 webkit-debian-13.zip（只有 debian-12/ubuntu 变体），
# 因此保留一次显式的官方 CDN 重试：先国内、失败打印 WARN 后走官方，两次都失败才让构建失败。
# 每次尝试限 300s、连接超时 120s，总时长不超过本步骤 600s；不使用无界重试。
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PLAYWRIGHT_DOWNLOAD_HOST=${PLAYWRIGHT_DOWNLOAD_HOST}
ENV PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT=120000
RUN set -x; \
    timeout --kill-after=10s 300 pnpm --filter @guiwei/renderer exec playwright install webkit \
    || { \
      echo "WARN Playwright WebKit 国内镜像 ${PLAYWRIGHT_DOWNLOAD_HOST} 不可用，改用官方 CDN ${PLAYWRIGHT_FALLBACK_HOST}"; \
      PLAYWRIGHT_DOWNLOAD_HOST=${PLAYWRIGHT_FALLBACK_HOST} \
        timeout --kill-after=10s 300 pnpm --filter @guiwei/renderer exec playwright install webkit; \
    }

FROM ${NODE_IMAGE} AS runtime
ARG APT_MIRROR
ENV NODE_ENV=production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
# Debian trixie 使用 deb822（sources.list.d/debian.sources），bookworm 及更早使用一行式 sources.list；
# 两种格式都只替换主机名、保留 /debian 与 /debian-security 路径，故 aliyun/tuna/deb.debian.org 通用。
# apt.conf 的全局超时同样覆盖 playwright install-deps 内部调用的 apt-get。
RUN set -eux; \
    test -n "${APT_MIRROR}"; \
    for source in /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources; do \
      [ -s "$source" ] || continue; \
      sed -i "s|deb.debian.org|${APT_MIRROR}|g" "$source"; \
      grep -q "${APT_MIRROR}" "$source"; \
    done; \
    printf 'Acquire::http::Timeout "30";\nAcquire::https::Timeout "30";\nAcquire::Retries "2";\n' \
      > /etc/apt/apt.conf.d/99guiwei-network
# WebKit 运行时系统依赖（libnss3/libgbm/libasound2 等）；超时返回非零即让 RUN 失败。
# apt 缓存挂到 cache mount：镜像层不包含 apt lists/archives，重试时复用已下载的索引与 .deb。
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    timeout --kill-after=10s 300 apt-get update \
 && timeout --kill-after=10s 900 apt-get install -y --no-install-recommends \
    libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
    libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 \
    libcairo2 libatspi2.0-0 libx11-6 libxcb1 libxext6 libxi6 libxtst6 fonts-noto-cjk
COPY --from=build --chown=node:node /out/ ./
COPY --from=build --chown=node:node /ms-playwright /ms-playwright
# WebKit 完整系统依赖：以 playwright 自带的 install-deps 为准（避免手工列表漏库）。
# 该步骤在 Debian 13 上需下载/安装 200+ 个包，历史实测接近乃至超过 600s；预算提高到 1800s，
# 配合 apt cache mount 让超时后的重试不再重复下载已完成的包。
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    cd /app && timeout --kill-after=10s 1800 node node_modules/playwright/cli.js install-deps webkit
USER node
EXPOSE 3210
# 健康检查用 Node 内置 fetch（不引入 curl）
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3210/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
