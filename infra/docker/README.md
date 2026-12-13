# 容器镜像构建方案（infra/docker）

P8 生产镜像的 Dockerfile 骨架与构建策略。**本阶段只做静态校验（`docker build --check`），不实际构建/推送
产品镜像**：apps/api 的 HTTP 外壳与 apps/worker 的任务宿主由 P2 落地，未就绪。

## 文件

| 文件 | 作用 |
|------|------|
| `Dockerfile.api` | api 多阶段构建：base → fetch（pnpm fetch 依赖预取）→ build（tsc 构建 + `pnpm deploy --prod`）→ runtime（node 用户、HEALTHCHECK） |
| `Dockerfile.worker` | worker 多阶段构建；无监听端口/健康端点，健康由任务指标与日志判断 |
| `Dockerfile.api.dockerignore` / `Dockerfile.worker.dockerignore` | 构建上下文裁剪（与 Dockerfile 同目录同名，BuildKit 优先于仓库根 `.dockerignore`） |
| `../scripts/build-images.sh` | 构建脚本：`--check` 静态校验 / `--build` 本地构建 / `--push` 推送（需 registry） |

构建上下文固定为**仓库根目录**（monorepo 依赖 pnpm 工作区锁文件）；pipeline：

```bash
# 只做静态校验（本阶段允许；不产生产品镜像）
bash infra/scripts/build-images.sh --check

# P8 实构建（API/Worker 就绪后；产物 tag 为 git sha）
bash infra/scripts/build-images.sh --build
```

## 镜像源与下载超时

镜像构建按环境显式选择依赖来源，不依赖“能否访问”隐式回退：

| 下载项 | 本地 / `.51` 默认 | GitHub Actions | 实现 |
|---|---|---|---|
| npm / pnpm | `https://registry.npmmirror.com` | `https://registry.npmjs.org` | 根 `.npmrc`；workflow 的 `npm_config_registry` 与 `NPM_REGISTRY` build-arg 覆盖 |
| Debian apt（renderer runtime） | `mirrors.aliyun.com`（`/debian`、`/debian-security` 路径不变） | `deb.debian.org` | `APT_MIRROR` build-arg + `sed` 重写 deb822 与一行式 sources |
| Playwright WebKit | 先 `https://cdn.npmmirror.com/binaries/playwright`，缺失时显式回退官方 | `https://cdn.playwright.dev` | `PLAYWRIGHT_DOWNLOAD_HOST` + `PLAYWRIGHT_FALLBACK_HOST` |
| pip | 无 Python 依赖 | 无 Python 依赖 | 当前 Dockerfile 不执行 pip |

- build-arg 由 `release-artifacts.mjs` 从同名环境变量读取并透传；未设置时使用 Dockerfile 默认（国内源）。
  GitHub Actions 在 workflow env 设置 `NPM_REGISTRY`/`APT_MIRROR`/`PLAYWRIGHT_DOWNLOAD_HOST`，因此
  仓库 `.npmrc` 的国内 registry 不影响 Runner。
- `npm_config_registry` 通过 `ENV` 写入镜像，优先级高于镜像内 `.npmrc`，使 `pnpm fetch/install/deploy`
  三个阶段使用同一来源；`npm_config_fetch_timeout=60000`、重试 2 次、退避上限 60s 作为客户端侧约束
  （`pnpm 12` 对连接挂起的元数据请求不保证按该值中断，硬保证仍是下一条的 `timeout`）。
- 每个下载/安装 `RUN` 都用 `timeout` 包裹：apt 300s/600s、`pnpm fetch/install/build` 900s、
  `pnpm deploy` 600s、Playwright 每次尝试 300s（共两次）；Playwright 连接超时 120s。超时返回非零，Dockerfile 构建立即失败。
- npmmirror 目前没有 Playwright 1.65 的 `webkit-debian-13.zip`（Debian 13 基础镜像使用该变体），
  因此 WebKit 安装先试国内镜像、失败打印 WARN 后显式回退官方 CDN；两次都失败才构建失败。
- 宿主侧 `ops ci` 另有步骤超时与 bundle 总预算（默认 1800s，`OPS_BUNDLE_BUDGET_MS` 可调），超时终止
  整个进程组并输出步骤/命令/超时值/耗时/日志尾部；`build-images.sh` 对每个镜像的 `docker build` 默认 600s
  （`IMAGE_BUILD_TIMEOUT` 覆盖）。

生产环境不构建、不下载依赖包：镜像与站点来自已校验 bundle，不需要镜像源；未来若引入下载步骤，
按同一“环境显式来源 + 硬超时”口径接入。

## 关键设计

- **基础镜像按 digest 固定**：`node:24-trixie-slim@sha256:af02d57b…`（Debian 13 / glibc 2.41，与开发机、生产 PG
  镜像同一基线）。升级 Node/基础镜像时按 §「digest 更新流程」操作。
- **依赖预取**：`pnpm fetch` 只用 `pnpm-lock.yaml` 下载到独立 store，源码变更不会触发依赖层重建；随后
  `pnpm install --offline --frozen-lockfile` 保证构建可复现。
- **只构建所需工作区**：`pnpm --filter "@guiwei/api..." run build` 只构建 api 与它的工作区依赖，不构建前端/CLI。
- **生产依赖隔离**：`pnpm deploy --prod /out` 生成只含生产依赖的运行时目录；Compose 的 api/worker 镜像因此不携带
  devDependencies 与源码之外的构建产物。
- **非 root**：运行时 `USER node`（uid/gid 1000）。选择 1000 而不是随机高 uid，是为了与主机部署用户 `gmw(1000)`
  一致，使 MediaStore 宿主目录（`/srv/example/data/files`，属主 gmw）可直接写入，避免容器内 root 生成 root 属主文件。
  若 P8 改为独立部署用户（非 1000），需同步调整镜像 uid 或宿主目录属主。
- **只读根可选**：镜像自身可写点只有 `/tmp` 与挂载的媒体目录；P8 可在 Compose 增加 `read_only: true` + tmpfs
  （需验证 worker 渲染临时目录与 Node 缓存路径）。
- **HEALTHCHECK**：api 使用 Node 内建 fetch 探测 `/healthz`（依赖镜像内 Node，无需 curl）；worker 不声明探针。
- **无凭据入镜像**：构建参数只有基础镜像/registry/pnpm 版本；`.env*`、secrets 目录均被构建上下文裁剪排除，
  运行时环境变量与密钥由 Compose `env_file` 注入。

## 本地构建 vs 远程 registry

| 方案 | 优点 | 缺点 | 适用 |
|------|------|------|------|
| 主机本地构建（`.51` 上 `docker compose build`/build 脚本） | 无需 registry；构建产物不外传 | 主机资源（4C/7.2G）与构建缓存占用；无法复现 CI 环境；构建含源码的上下文留在主机 | 单人临时验证 |
| CI 构建并推送 registry（推荐） | 可复现、可审计、按 digest 部署、可回滚、主机只拉取 | 需要内部 registry 或私网 CI 凭据；需维护镜像仓库 | P8 正式发布 |

推荐：**CI 构建 → registry 按 digest 固定 → 主机只拉取**（运维设计 §5.4）。P8 需确认 registry 选型
（私有 registry / GitHub Container Registry / 国内镜像仓库）与凭据存放方式（主机 docker login 凭据放 600 文件）。

## tag / digest 与回滚

- 构建 tag：`guiwei/api:<git-sha>`、`guiwei/worker:<git-sha>`（脚本默认取 `git rev-parse --short=12`）。
- 部署固定：发布记录写入 **镜像 digest**（`docker image inspect --format '{{index .RepoDigests 0}}'`），
  Compose/部署脚本按 digest 部署，避免 tag 移动造成不可复现。
- 回滚：用上一版本 digest 重新 `up -d`（api/worker），静态前端切回上一版本目录；数据库不做向下迁移
  （见运维设计 §5.4 与 deploy-prep（私有进度记录） §回滚路径）。

## digest 更新流程（基础镜像 / PG）

1. 在 `.51`（或 CI runner）拉取目标镜像：`docker pull <image>:<tag>`。
2. 读取 digest：`docker image inspect <image>:<tag> --format '{{index .RepoDigests 0}}'`。
3. 更新对应文件并评审：
   - 基础镜像 → `infra/docker/Dockerfile.{api,worker}` 与 `apps/renderer/Dockerfile` 的 `ARG NODE_IMAGE`；
   - PG → `infra/prod/docker-compose.yml` 的 `image:`；
   - 记录到发布记录（tag → digest、变更原因、验证命令）。
4. 重新运行静态校验：`docker compose config --quiet`、`docker build --check`。
5. 不直接改动浮动 tag 的生产部署；回滚即恢复上一版 digest。

## P8 首次实构建时必须验证的项

1. `pnpm fetch` + `--offline` 在干净 builder 中可用（store 复制路径正确）。
2. `pnpm deploy --prod /out` 在 pnpm v12 的语义（若不可用，回退到构建后按 `pnpm ls --prod` 裁剪，或改用
   `--filter <pkg>...` 起 runtime 阶段重新 `pnpm install --prod`）。
3. api 实际监听端口与 `PORT`/`/healthz` 路径（当前假设 3000，以 P2 API 外壳为准）。
4. worker 渲染子进程所需系统依赖（P5 模型渲染）与只读根/tmpfs 组合。
5. 镜像大小、启动时间与内存占用纳入发布记录。

## 安全约束

- 不在 Dockerfile/构建参数中写入任何密钥或部署配置；secrets 只在运行时注入。
- 构建上下文裁剪避免 `.env*`、`secrets/`、`docs/`、截图进入镜像层。
- 基础镜像与运行时依赖升级需走 §digest 更新流程并重新跑质量门禁。
