# 预览环境与预览 CI

本文回答“开发环境的预览站点如何构建、部署、播种与清理，以及它与生产发布链的边界”；它位于运维层的开发环境专题，向上承接[公网环境运维架构](./README.md)的环境隔离约束，向下引用[CI 测试体系](./ci-test-strategy.md)的 `preview` profile、[站点版本管理](./static-asset-versioning.md)的版本目录与清单语义、[宿主控制面](./control-plane-design.md)的命令面，以及[宿主 ops 实现](../implementation/host-ops.md)的脚本分派。生产发布链与公网部署仍以[部署设计](./deployment-design.md)与[CI 与发布](./ci-release-design.md)为准。

## 1. 定位与隔离边界

预览环境是开发环境（`.51`）上的**站点预览部署**：用开发分支当前前端产物替换 `.51` 的站点版本，供登录后点击验交互与视觉。它不构建镜像、不执行数据库迁移、不安装控制面、不触碰生产。

- 环境：只允许 `ops --env dev`；`production` 标识或生产主机上一律拒绝。
- 主机与入口：开发主机 `192.0.2.51`；入口优先 `https://192.0.2.51`（内部 CA 的 IP SAN 证书），`https://ab.invalid` 保持可用。设备需信任开发内部 CA 根证书。
- 数据：只使用开发数据库；固定预览账号与演示数据只存在于预览家庭，使用真实 API 创建，不复制生产/开发真实用户数据，不写系统种子。
- 凭据：预览账号密码只写入 `.51` 的 `secrets`（`0600 root:root`）与受控证据，不进入仓库文档、构建产物或日志；`ops preview status` 只显示登录 ID、家庭名与数据计数。

预览站点是**开发联调面**，不承担发布验收：通过预览门禁只证明站点可构建与可部署，不证明 `ci`/`db`/`render`/`e2e`/发布门禁通过。

## 2. 与生产发布链的差异

| 维度 | 预览部署（dev） | 生产发布链（production） |
|---|---|---|
| 构建产物 | 站点 tar 包、`build-info.json`、`SHA256SUMS`、预览门禁报告 | 镜像、站点、迁移包、seed、控制面归档、`SHA256SUMS`、`build-info.json`、`release.json` |
| 版本标识 | `preview-<HEAD8>-<UTC时间>`，禁止 `-cdn` | 发布 tag 或 `local-<短提交>`（构建来源决定） |
| 资源基址 | 同源，`VITE_ASSET_BASE_URL` 不设置 | 生产启用 CDN 时显式提供 CDN 基址 |
| 运行面变更 | 只替换站点 `current`/`previous` | 站点 + 镜像单槽替换 + 前向迁移 + 控制面安装 |
| 回滚 | 切回上一站点版本（不涉及镜像/schema） | 镜像 tag + 站点版本 + 备份；schema 不回退 |
| 质量门禁 | `preview` profile（typecheck/lint/site，局部结果） | `ci`/`release` profile 全量门禁 |

预览部署不改变 `GUIWEI_IMAGE_TAG`，因此 `.51` 的 api/worker/renderer 可以继续运行既有镜像；预览站点与运行中 API 的契约差异由 `preview` 构建时的全仓类型检查与站点构建兜底，接口不兼容导致的运行错误属于预览环境预期发现项。

## 3. 版本、产物与回滚点

- **不可变版本目录**：每次预览构建生成 `preview-<HEAD8>-<UTC时间>`；同一版本目录只安装一次，禁止覆盖或手工改文件。站点目录、`current`/`previous` 指针与 `releases.json` 清单的写入只经官方站点原语（安装用 `publish-site.sh`，切换用 `rollback-site.sh`）。
- **bundle 目录**：预览 bundle 暂存在 `releases/<release-id>/`（站点 tar、`build-info.json`、`SHA256SUMS`、门禁报告）。安装完成后 bundle 目录保留：`current` 的 bundle 是宿主自检的回滚点/审计链检查项，也是同一版本重装（幂等复用）的来源。
- **同源约束**：bundle 元数据必须声明 `assetBase: null` 且 `sameOrigin: true`；入口 `index.html` 不得出现 CDN 主机标记或绝对 URL 资源引用，`manifest.webmanifest` 的 `start_url` 必须是同源根路径。安装前校验归档与 `build-info.json` 的入口摘要/文件数；安装后、切换前再次校验已安装版本的入口摘要与同源约束；切换后校验实际服务入口摘要与 `/healthz`、`/readyz`。
- **失败恢复**：安装阶段失败不切换 `current`；切换后任一门禁失败自动切回上一 `current` 并保留失败现场。`ops preview deploy --dry-run` 只做校验与计划，不改运行面。
- **previous 语义**：切换由 `rollback-site.sh` 完成，`releases.json` 的 `previous` 指向切换前的站点版本；`site/previous-<current-version>` 作为诊断与人工回滚指针保留。回滚目标必须是已安装且入口摘要匹配的版本。

## 4. 构建与门禁

预览构建入口为 `ops preview build`（构建机执行），内部通过唯一测试入口执行 `ops test --profile preview`：

| 适配器 | 覆盖 | 说明 |
|---|---|---|
| `typecheck` | 全仓 TypeScript 项目引用构建与测试配置类型检查 | 与 `ci` 同口径 |
| `lint` | 根 oxlint 全仓检查 | Web 源文件由 `site` 的构建内类型检查覆盖 |
| `site` | `pnpm --filter web build` 与字体产物门禁 | 构建期不设置资源基址，保持同源 |

`preview` profile 是**局部结果**（`partial: true`）：它不执行 unit/db/render/e2e/docs/secrets，不替代合并或发布门禁；预算目标为分钟级快速反馈。预览构建在干净工作树前提下运行；`--allow-dirty` 只允许构建并在 `build-info.json` 记录 `dirty=true`，不得作为可发布来源。

构建成功后的产物写入 `.artifacts/preview/<release-id>/`；构建机只打包与校验，不部署、不推送 registry/GitHub、不读取目标环境 secrets。

## 5. 预览部署

宿主入口为 `ops preview deploy --release <preview-id>`（`.51` 上以 root 执行），只接受 `preview-*` 且不含 `-cdn` 的版本标识，与 `deploy`/`rollback` 共用变更锁。执行步骤：

1. 校验 bundle 目录、`SHA256SUMS`、`build-info.json`（release-id、`kind=preview-site`、同源声明、入口摘要、文件数）与归档内容；解包到过程目录后重复同源与摘要校验。
2. 记录部署前 `current`/`previous`；以 `--no-switch` 安装不可变版本目录（已存在且摘要一致时幂等复用），不改 `current`。
3. 校验已安装版本入口摘要、清单记录（`cdnBase` 必须为空串）与同源约束，通过后用 `rollback-site.sh` 原子切换 `current`/`previous`。
4. 终检入口 200、服务入口摘要、`/healthz`、`/readyz`；IP 入口不可达只告警（网络侧修复不属于预览部署）。失败自动切回旧 `current`。
5. 原子写 `ops/preview-deploy.json`（版本、previous、入口摘要、bundle 摘要、入口状态）并写审计；解包过程目录在退出路径清理。

`current` 已等于待部署版本时，通过入口摘要判定是否需要重装；已安装但摘要不一致视为不可变版本冲突，拒绝静默覆盖。

## 6. 测试账号与演示数据

预览环境自带固定测试账号与演示数据，登录即可浏览列表、详情与编辑页：

- 凭据文件：`.51` 的 `secrets/preview-account.env`（`0600 root:root`），登录 ID、随机密码与家庭名首次生成后固定复用；密码不打印、不写仓库、不进入审计摘要。
- 身份链：幂等 upsert `users`、`families`、`family_members`、`password_credentials`；密码摘要算法与参数与 API 登录校验一致，凭据形状和测试夹具同源。
- 业务数据：以真实 API（密码登录会话 + `Idempotency-Key`）创建房间、柜体、收纳盒与物品，名称作为幂等键；重复执行只复用不重复创建。数据固定在预览家庭内，不修改其他家庭、系统分类或种子数据。
- 校验：播种结束前以密码登录并确认物品列表包含全部演示物品；失败保留已写入数据并返回非 0，不删除既有行。
- 数据边界：演示数据不包含真实用户内容、照片与媒体；需要照片/模型示例时由后续独立交付单元补充，不以手工 SQL 写入。

## 7. 清理与保留

预览链路人为产生的过程对象必须在确认 `current`/`previous` 与演示数据可用后清理：

- 保留：`current` 站点版本、`previous` 站点版本及其回滚指针、`current` 的 bundle 目录、预览账号 secrets、预览播种状态、必要备份。
- 清理：安装/解包残留的 `.staging-*` 与 `/tmp` 过程目录、旧站点版本与失效的 `previous-*` 指针、旧 release bundle 与未使用的 release 镜像、事务日志与手动调试残留等；入口配置属于服务器 ops，预览部署不产生也不清理入口配置。
- 保留策略类清理优先使用 `ops gc`（站点版本按清单保留策略、bundle/镜像按保留窗口、过程目录与归档），使删除受保护集合约束；`current`/`previous` 永远不因清理被删除。手工清理必须逐项列出路径与前后证据，且不得遍历带尾斜杠的 `site/current/`、`site/previous-*` 符号链接目录（尾斜杠会跟随链接删到目标版本内容），只处理 `site/releases/` 下的真实目录。
- 清理前后必须记录磁盘占用、站点版本列表、bundle 列表、镜像列表与 `/tmp` 内容；不得删除数据库、媒体、secrets、证书与必要备份。

## 8. 命令面

| 命令 | 执行位置 | 作用 | 边界 |
|---|---|---|---|
| `ops test --profile preview` | 构建机 | 预览快速门禁 | 局部结果，不替代 `ci`/`release` |
| `ops preview build [--release-id ID] [--allow-dirty]` | 构建机 | 运行预览门禁并打包同源站点 bundle | 不部署、不推送 |
| `ops preview deploy --release ID [--bundle DIR] [--dry-run]` | dev 宿主（root） | 安装并切换预览站点，失败自动恢复 | 不碰镜像/schema/控制面/宿主入口 |
| `ops preview seed [--dry-run]` | dev 宿主（root） | 幂等播种预览账号与演示数据 | 需要 `current` 为预览版本 |
| `ops preview status` | dev 宿主（root） | 只读汇总 current/previous、入口与账号/数据计数 | 不修改状态 |

预览命令只出现在 `ops` 的受控补充命令面，不新增第二套测试或部署入口；`build` 复用 `ops test --profile preview`，`deploy`/`seed` 复用官方站点原语与真实 API。
