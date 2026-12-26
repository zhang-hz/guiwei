# 发布与信任

本文回答“什么是发布单元、发布产物包含什么、公网如何确认它可部署、回退依据什么”；它位于交付面与部署之间，是[CI 与发布构建](./ci-release-design.md)与[部署设计](./deployment-design.md)的共同契约。相邻文档：测试门禁见[CI 测试体系](./ci-test-strategy.md)，站点版本见[static-asset-versioning.md](./static-asset-versioning.md)，备份恢复见[backup-restore.md](./backup-restore.md)。

## 1. 边界与不变式

1. **发布单元是 tag 或本地 release-id**：发布单元由语义化 tag `vX.Y.Z`（GitHub Release 链启用时）或本地 release-id `local-<短提交>`（同一 release-id 可由 `-cdn` 等标识区分构建变体）、对应提交与 bundle 中的产物集合唯一确定；release 不等于分支、镜像 tag 或部署目录。
2. **不可变**：已发布的 tag、Release 资产与本地 bundle 不覆盖、不移动；修复产生新 tag 或新 release-id。
3. **公开可下载**：仓库与 Release 公开，公网下载不需要 token；产物中不含凭据与用户数据。
4. **可部署产物只构建一次**：GitHub Release 链启用时由 Actions 在 tag 上构建；未启用时由开发/构建机 `ops ci` 构建并经受控通道暂存。门禁运行目录不作为部署输入；部署不重新构建，也不接受近似替代。
5. **校验后部署**：公网部署前必须完成 `SHA256SUMS`、`build-info.json`、tag 或 release-id 与 commit 绑定、上一版本回退点的校验；任一失败即拒绝部署。
6. **不引入密钥签名**：信任由公开仓库、Actions 运行记录、不可变 Release、SHA256 校验清单与 commit/tag 绑定构成；不保存或分发长期签名私钥，不引入构建证明链（非当前设计）。
7. **入口不在发布单元**：发布单元只覆盖应用栈、站点、迁移、控制面与 CDN；服务器 ops 的宿主 Caddy、入口证书、ACME 与其它宿主站点不进入发布产物、校验清单或回滚点。

## 2. 发布单元与产物

| 产物 | 内容 | 用途 |
|---|---|---|
| app 镜像 tar | API 与 Worker 的运行镜像 | 单槽替换 api/worker 容器 |
| renderer 镜像 tar | 隔离渲染镜像 | 启用 renderer override 时单槽替换 renderer 容器 |
| 站点 tar | 前端构建产物、入口、资源清单与构建元数据 | 安装为不可变站点版本 |
| 迁移包 | 有序迁移脚本与版本元数据 | 前向兼容数据库迁移 |
| 控制面归档 | 宿主 `ops` 脚本、systemd 单元、compose 文件、非密钥 env 模板、SQL 与安装清单；不含入口 Caddy 配置或证书 | 安装/回滚宿主控制面 |
| `SHA256SUMS` | 上述全部可部署资产的 SHA-256 | 下载完整性校验 |
| `build-info.json` | release-id/tag、commit、构建来源、工作树状态、构建时间、Node/pnpm/Docker、镜像、控制面与文件摘要；不含站点资源基址 | 来源与工具链核对 |
| `release.json` | bundle 清单、manifest 摘要与独立校验结果；不含站点资源基址 | 部署侧读取与审计 |
| `fetch.json`（可选） | 下载/分发来源（GitHub Release 或镜像）、来源尝试与降级事实、资产摘要与元数据摘要 | 部署侧标注分发来源；缺失时按本地暂存处理 |
| 公共镜像（GHCR） | 与 Release 同一批 API/Worker/Renderer 镜像，按 `<tag>` 推送 | 供外部构建与自托管引用；不参与部署校验 |

发布标识规则：

- GitHub Release 的 tag 必须是 `vX.Y.Z` 形式的语义化版本，且指向 master 历史中的提交；tag 创建前要求工作树干净、提交已在 master。
- 本地构建兜底使用描述性 release-id：`local-<HEAD 短提交>`，脏树构建追加 `-dirty` 并记录 `dirty=true`；脏树产物不得作为正式发布来源。
- `build-info.json` 的 commit 与 tag/release-id 必须与实际构建事实一致；`SHA256SUMS` 必须覆盖全部可部署资产；控制面归档与 minimal seed 包在受支持的新 bundle 中必须存在，既有四/五资产 bundle 只作为兼容输入并在部署证据中标记降级；`--fresh-db` 拒绝缺席 seed 包的 bundle。
- **站点资源基址不是公开构建元数据**：`build-info.json` 与 `release.json` 不记录该字段，Release 正文与 Actions step summary 不展示其值；站点入口仍以绝对 URL 引用资源，部署预检从已通过入口摘要校验的站点入口推导 `site.assetBaseUrl`，入口包含多个不同基址时拒绝部署。旧 bundle 的 `build-info` 顶层或 `site` 段 `assetBaseUrl` 继续按原有类型、格式与一致性规则读取。
- **来源字段分工**：`build-info.source` 只表示构建来源，取 `github-release`（GitHub Actions 在 tag 上构建）或 `local-fallback`（`ops ci` 本地兜底）；`fetch.json.source` 只表示分发来源，取 `github-release`（从 GitHub Release 下载）或 `mirror`（从配置镜像下载）。镜像不会写入 `build-info.json`：构建元数据不可变，且下载路径不改变构建事实。部署历史 `source` 取分发来源（`github-release`/`mirror`/`local-fallback`），`buildSource` 保留构建来源。
- Release 保留最近 5 个；GitHub Release 保留策略与公网主机保留窗口相互独立，公网清理不删除远端 Release，回滚点清理见[部署设计](./deployment-design.md)与[站点版本](./static-asset-versioning.md)。
- 公网主机的 release bundle 与 release 镜像按保留窗口清理：`current` 永远保护；`previous` 在当前版本发布后 24 小时宽限期内保留；`keep` 可配置（默认 1，即只保留 current）。清理入口是 `ops gc --bundles --images`，部署成功后自动执行、每日 timer 兜底；站点版本目录另按站点保留策略清理。更多历史需要从 GitHub Release（或配置镜像）重新下载并重新校验，本地包来源则从保留 bundle 或重新构建同一 release-id 获取。
- Release 资产通过 `ops release fetch <tag>` 下载与暂存；GitHub 公共 Release 不需要令牌，私有镜像的只读令牌只从环境读取，不进入命令行、日志、审计或 fetch 元数据。

发布角色：

| 角色 | 动作 |
|---|---|
| 开发者 | 提交源码、创建并推送 tag；不部署 |
| GitHub Actions | 在 tag 上测试、构建、生成校验清单、上传 Release |
| Lead | 核对 Release 或本地包、在公网执行 `ops deploy`；不修改产物 |
| 公网 `ops` | 校验产物、备份、迁移、替换、健康检查、失败回滚 |

校验文件示例：

```text
# SHA256SUMS
<sha256>  app-<tag>.tar.gz
<sha256>  renderer-<tag>.tar.gz
<sha256>  site-<tag>.tar.gz
<sha256>  migrations-<tag>.tar.gz
<sha256>  control-plane-<tag>.tar.gz

# build-info.json（构建来源只有两个值；镜像/下载来源见 fetch.json）
{ "releaseId": "vX.Y.Z 或 local-<短提交>", "tag": "vX.Y.Z 或 local-<短提交>",
  "source": "github-release | local-fallback", "commit": "<40-hex>",
  "dirty": false, "builtAt": "<UTC>", "node": "<version>", "pnpm": "<version>",
  "artifacts": [{ "name": "app-<tag>.tar.gz", "sha256": "<hex>", "sizeBytes": 0 }] }

# fetch.json（由下载器写入暂存目录；下载来源与降级事实）
{ "schemaVersion": 1, "tag": "vX.Y.Z", "commit": "<40-hex>",
  "source": "github-release | mirror", "transport": "github | mirror",
  "baseUrl": "<来源基址>", "fallback": false,
  "sourcesTried": [{ "kind": "github", "status": "ok" }],
  "assets": [{ "name": "app-<tag>.tar.gz", "sha256": "<hex>", "sizeBytes": 0 }],
  "buildInfoSha256": "<hex>", "releaseSha256": "<hex>" }
```

文件命名与字段由发布 workflow 生成，部署侧只读取不生成；`SHA256SUMS` 与 `build-info.json` 的字段格式保持稳定，避免部署侧解析歧义。

## 3. 信任模型

信任链由四类事实组成，并逐项在公网部署时核对：

```text
公开仓库（源码可审计、Actions 配置公开）
  + GitHub Actions 运行记录（构建在托管 Runner 上执行）
  + 不可变 GitHub Release（tag 与资产不可覆盖）
  + SHA256 校验清单 + build-info（commit/tag/工具链绑定）
  → 公网 ops deploy 校验后才落盘与替换
```

- **来源绑定**：`build-info.json` 的 commit 与 tag/release-id 必须与实际构建事实一致；公网不接受“本地构建产物声称与 tag 相同”的自我声明。
- **完整性**：所有资产逐个按 `SHA256SUMS` 校验；部分下载、缺文件、摘要不符都阻止部署。
- **可回退**：部署前确认上一 release 的镜像与站点版本仍可用；回退只切回已验证的保留版本。
- **来源分级**：GitHub Release 链启用时，标准路径的产物从 GitHub Release 下载（可经配置镜像传输，`fetch.json` 记录 `mirror`）。链未启用时，生产来源是 `ops ci` 在开发/构建机构建并受控传输的本地包，部署历史标注 `local-fallback`，仍执行同一套摘要校验；链启用后，该路径只在 GitHub 不可用时使用。本地包的公共可审计性弱于 Release，但产物摘要与回滚点要求不变。镜像只改变传输路径，不改变产物摘要与校验。
- **镜像分发**：发布 job 在草稿校验通过后把同一批镜像推送到公共 GHCR，只推版本 tag，digest 写入 Release 说明。GHCR 不进入部署信任链：公网部署仍以 Release 资产与 `SHA256SUMS` 为准，不从 registry 直接拉取。
- **账号边界**：GitHub 账号、Actions 环境保护与仓库权限由 GitHub 自身策略承担；本设计不假设 GitHub 账号失陷后的密码学可验证性，也不以签名链弥补该边界。

信任假设与非目标：GitHub 仓库权限、Actions 环境保护与 tag 推送权限是来源可信的前提；公网只消费 Release 与摘要，不验证 GitHub 账号身份；依赖与镜像供应链风险由构建侧固定版本与摘要降低，部署侧不在公网重新扫描。

发布证据：部署历史保存 tag、commit、资产摘要、`build-info` 摘要、部署结果与产物来源；GitHub Release 页面保存构建运行记录。两类证据共同构成可追溯的发布记录，不额外引入证明服务。

## 4. 部署前校验流程

```text
ops release fetch vX.Y.Z [--mirror URL] [--source-order github,mirror|mirror,github]
  → 从 GitHub Release 或镜像下载六资产 + SHA256SUMS + build-info.json + release.json
  → 复算 SHA-256、校验资产齐全与 build-info/release.json 绑定
  → deploy-preflight 只读预检（归档结构、控制面清单、迁移/seed 清单）
  → 原子暂存 releases/vX.Y.Z/ 并写 fetch.json（失败零残留）

ops deploy --release vX.Y.Z [--fetch [--mirror URL]]
  → 读取已校验暂存目录（缺失时提示先 fetch；未加 --fetch 绝不联网）
  → 再次执行 deploy-preflight（含 fetch.json 校验）
  → 校验 SHA256SUMS：完整性 + 每个文件摘要
  → 校验 build-info：commit/tag 一致、dirty=false、来源合法、公开元数据不含站点资源基址
  → 校验站点入口摘要，并从已校验入口推导站点资源基址（旧 bundle 读取 build-info 字段）
  → 确认上一 release 可用于自动回滚
  → 部署前 OSS 备份 → 迁移 → 单槽替换 → 健康检查 → 冒烟
```

`--dry-run` 保持只读，不能与 `--fetch` 组合；需要下载时先单独执行 `ops release fetch`，再执行 `ops deploy --dry-run`。

下载来源优先级：显式 `--mirror` > `GUIWEI_RELEASE_MIRROR` > `RELEASE_MIRROR` > 默认 GitHub；来源顺序默认 GitHub 后镜像，可显式配置为镜像优先。单一来源下载失败或校验不通过时丢弃该来源暂存并尝试下一来源；所有来源失败则拒绝暂存，不降低校验强度、不拼接不同来源文件。

任一校验不通过时不得解包、不得迁移、不得替换容器；旧版本继续运行，并生成问题记录与部署证据。

## 5. 公开产物的敏感信息边界

公开可下载的产物不得包含：生产密钥、token、证书私钥、数据库密码、连接串；真实用户数据、媒体、备份与审计内容；内部恢复凭据与仅公网可用的内部端点；开发环境的 CA、测试账号或测试数据库内容。迁移包只包含 schema 变更与执行元数据，不包含生产 seed、测试账号或密钥初始化值。站点 tar 不包含 `.env`、开发配置或未使用的测试资产。控制面归档只包含仓库内已定义的脚本、systemd 单元、compose、非密钥模板与 SQL，不包含 secrets、`deploy.env`、入口 Caddy 配置、入口证书、测试、构建产物或开发机路径。

站点资源基址（生产 CDN 基址）不作为公开构建元数据输出：`build-info.json`/`release.json` 不含该字段，Release 正文与 Actions step summary 不展示，Actions 日志遮蔽其值；站点入口 `index.html` 为加载资源保留该基址的绝对引用，部署侧从已校验入口推导部署清单的 `cdnBase`。旧 bundle 的 build-info 顶层或 site 段 `assetBaseUrl` 继续兼容读取。

## 6. 回退语义

- **应用与站点回退**：允许回退到本机保留或可重新校验的历史 release；回退同样经过校验、健康检查与冒烟。回退依据是 Release 的不可变产物与本地保留版本，不是重新构建。
- **数据库不回退**：部署与回退都不执行数据库向下迁移；schema 由前向兼容迁移维护。数据恢复只能通过 `ops restore` 显式执行（见[备份与恢复](./backup-restore.md)）。
- **失败发布**：可部署 Release 一旦被公网部署判定失败，仍保留为失败部署证据；不得把失败版本再作为“可用版本”推荐，重试需按部署设计的失败补偿规则进行。
- **撤销**：公开 Release 被删除或替换不影响已运行版本，但会移除其作为回滚点的能力；因此公网保留当前版本（以及宽限期内的上一版本），不依赖远端 Release 作为唯一回滚来源；清理后的更早版本只能经 Release 或重新构建恢复。

## 7. 失败语义

| 场景 | 处理 |
|---|---|
| `SHA256SUMS` 缺失或摘要不符 | 拒绝部署；旧版本继续运行 |
| `build-info` 的 commit/tag 不一致 | 拒绝部署；生成问题 |
| 构建来源为 `mirror` 或未知值 | 拒绝部署：`mirror` 只允许出现在 `fetch.json` 分发来源 |
| 下载来源失败或镜像摘要不符 | 丢弃该来源暂存并尝试下一来源；全部失败拒绝暂存，不降级校验 |
| `fetch.json` 缺失 | 按本地暂存 bundle 处理，部署历史使用 `build-info.source` |
| `fetch.json` 与 bundle 不一致 | 拒绝部署；不覆盖已暂存目录 |
| tag 不在 master 历史或格式非法 | 拒绝部署；要求重新发布正确 tag |
| Release 资产部分缺失 | 拒绝部署；不留下半成品目录 |
| 上一 release 不可用 | 拒绝自动部署，要求先恢复回滚点或明确接受风险 |
| 部署后健康失败 | 自动回退镜像与站点；保留失败证据 |
| 兜底产物来源未标注 | 视为不完整部署记录，部署历史必须标注来源 |
| GitHub 不可用 | 走构建兜底并标注来源；不把兜底产物补登为 Release |
| 发布产物被保留策略清理 | 公网保留 current 与宽限期内的 previous；更早历史从 Release 重新获取并校验，或接受当前版本 |
| 控制面归档缺失或清单/摘要不符 | 拒绝安装控制面；新 bundle 不进入部署；旧 bundle 显式降级并在部署证据中记录 |
| 新 bundle 的站点入口包含多个不同资源基址 | 拒绝部署；不猜测或选择其一 |

## 8. 边界与扩展

GitHub 不可用时的边界：无法创建标准 Release，只能使用 `ops ci` 构建兜底产物并标注来源；GitHub 恢复后必须回到标准路径，且不得把兜底产物补登记为 Release。无论走哪条路径，公网部署前的摘要校验与回滚点检查保持一致。

- 需要更强来源保证时（多维护者、公开仓被滥用、供应链攻击成为现实威胁），可引入独立签名或证明链作为扩展；引入前必须定义密钥托管、离线验证与回退策略，且不改变发布单元与校验清单的语义。
- 需要私有资产或私有仓库时，必须重新定义下载凭据边界与 VPS 的 token 存放方式，不允许把长期凭据放入公网主机脚本；当前只支持镜像只读令牌经环境变量提供，且不随重定向跨主机转发。
- 发布保留数量调整只影响 GitHub Release 与公网保留点的清理，不改变“部署前校验、失败回退”的语义。

## 9. 相关文档

[ci-release-design.md](./ci-release-design.md)、[deployment-design.md](./deployment-design.md)、[static-asset-versioning.md](./static-asset-versioning.md)、[backup-restore.md](./backup-restore.md)、[devops-platform.md](./devops-platform.md)、[production-runbook.md](./production-runbook.md)。

## 附录：发布产物校验步骤

1. 确认 tag 为语义化版本且指向 master 历史；工作树干净、提交已合入 master。
2. 读取 `build-info.json`，核对 `releaseId`/`tag`、`commit`、构建来源 `source`、`dirty`、构建时间与预期一致；存在 `fetch.json` 时核对分发来源、来源尝试与降级事实。
3. 逐文件复算 `SHA256SUMS`，确认覆盖 app 镜像、renderer 镜像、站点、迁移包与控制面归档（新 bundle）。
4. 校验 `SHA256SUMS` 中不包含 secrets、生产路径、内部 endpoint 或用户数据。
5. 解包站点与迁移包到过程目录，核对入口、资源清单、迁移版本连续性与兼容声明。
6. 核对上一 release 的镜像与站点版本仍在保留范围内，作为回滚点。
7. 任何一步失败即停止部署，保留旧版本与下载证据；不得跳过校验或改用本地文件替代。
