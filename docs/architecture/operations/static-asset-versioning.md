# 站点版本管理

本文回答“前端站点如何以不可变版本发布、`current` 与 `previous` 如何切换、缓存与保留如何工作”；它位于交付面与运行面交界，被[部署设计](./deployment-design.md)编排为部署的一步，被[发布与信任](./release-and-trust.md)约束为同一发布单元的一部分。相邻文档：部署流程见[deployment-design.md](./deployment-design.md)，CDN 与证书见[production-runbook.md](./production-runbook.md)与[运行时安全](./runtime-security-design.md)。

## 1. 边界与不变式

1. **不可变版本目录**：每次发布安装到 `site/releases/<tag>/`；目录内容安装后不改写，修复通过新 tag 产生新目录。
2. **指针即入口**：服务器 ops 的宿主 Caddy 只读 `/srv/example-prod/site/current` 符号链接作为站点根；`current` 与 `previous` 指向不可变版本目录。
3. **零手动**：版本目录、清单与指针只能由 `ops deploy` 与 `ops rollback` 内部变更；站点原语不单独公开；禁止手工复制资源、手工编辑清单或手工切换符号链接。
4. **版本身份**：站点版本以 release tag 为身份，与同 tag 的镜像、迁移包同属一个发布单元；不得混用不同 tag 的站点与镜像。
5. **保留指针与清理策略分离**：`current` 与 `previous` 两个指针始终指向存在的版本目录，作为回滚点；存储层由 `ops gc` 按保留策略清理更早版本，`current`/`previous` 目录永远受保护。公网 release bundle 与镜像另按"只保留 current + previous 宽限"的保留窗口清理（见[发布与信任](./release-and-trust.md)），站点目录与 bundle 是两类对象、两套口径。
6. **缓存一致性**：入口与清单短缓存，带内容 hash 的资源与公开能力 URL 可长期缓存；站点切换以目录为单位原子发生，公开能力 URL 以内容标识为身份，二者不共享可变路径。
7. **路径权威**：站点路径只来自目标环境配置；站点原语不接受调用方环境变量改道，production 拒绝任何非标准站点根。隔离演练只能由 dev 显式指定环境根之外的隔离目录，并在任何写操作前完成校验。

## 2. 目录与清单

```text
/srv/example-prod/site/
  releases/<tag>/               # 不可变站点版本：入口、资源、manifest、构建元数据
  current -> releases/<tag>     # 当前对外版本
  previous-<new-tag> -> releases/<old-tag>  # 切换时保留的上一版本回滚链接
  releases.json                 # 版本清单与保留元数据（current/previous 字段）
```

`releases.json` 记录当前版本、上一版本、版本条目（tag、commit、站点摘要、入口文件、文件数、安装时间、站点资源基址）与保留信息；它由 `ops` 原子更新，不包含密钥或用户数据。站点归档自带入口、资源清单与构建元数据；安装前核对归档摘要、入口文件存在与资源摘要一致。版本条目的文件数与字节按站点归档统计，不含为兼容旧 hash 资源而硬链接的历史文件。顶层 `cdnBase` 始终描述 `current` 版本：安装阶段只写版本条目、不改顶层；切换后顶层跟随目标版本的站点资源基址，缺少该字段的旧条目保持原值而不猜测。站点资源基址由部署预检从已通过入口摘要校验的站点入口推导：取绝对 `/assets/` 资源引用的 URL 前缀并归一化尾斜杠，入口包含多个不同基址时拒绝部署；旧 bundle 读取 build-info 顶层或 site 段的 `assetBaseUrl`。该基址不写入公开的 `build-info.json`/`release.json`，也不进入 Release 正文或 Actions step summary，Actions 日志中遮蔽其值；站点入口保留该基址的绝对资源引用来加载资源。`cdnBase` 是站点资源基址（构建期 `VITE_ASSET_BASE_URL` 的产物），不是 API 运行配置 `CDN_BASE_URL`；后者只决定媒体/模型资产能力 URL，不写入站点清单。

```json
{
  "schemaVersion": 1,
  "current": "vX.Y.Z",
  "previous": "vX.Y.W",
  "releases": [
    { "tag": "vX.Y.Z", "commit": "<40-hex>", "siteDigest": "<sha256>",
      "entry": "index.html", "files": 0, "installedAt": "<UTC>" }
  ]
}
```

清单只由控制面写入；读取方（服务器 ops 的宿主 Caddy、管理台、`doctor`）以目录内容与清单记录一致为准。

## 3. 关键流程

### 3.1 安装

```text
ops deploy 下载站点 tar → 解包到 staging → 校验归档摘要与入口/资源
  → 移动到 site/releases/<tag>/（不切 current）
  → 写 releases.json（记录新版本，不改 current）
  → 应用健康检查通过后原子切换 current，旧 current 记为 previous
```

站点版本必须在应用启动前解包就绪、在健康检查通过后切换；切换与容器替换属于同一次部署，任一环节失败都不留下 `current` 指向未验证版本。新站点校验失败时删除 staging 与新版本目录，`current` 不变。部署内部把“安装”与“切换”分成两步：安装只写不可变版本目录与清单条目（`--no-switch`），切换在应用健康门禁通过后经内部原语原子完成，并把旧版本记为清单 `previous` 与 `previous-<new-tag>` 回滚链接。同一版本重复安装时逐个核对待安装归档的文件摘要，全部一致才复用目录；任一缺失或不一致视为不可变版本冲突并拒绝覆盖，不凭入口摘要或文件数推断相同。

既有 `current` 不在 `releases/` 布局时（旧式目录布局），首次部署先以硬链接把当前版本纳入 `releases/<current>/` 并登记清单，保留原目录；此后的站点版本、清单与回滚链接都按不可变版本目录语义维护。

### 3.2 站点回滚

站点回退由 `ops rollback --release <tag>` 执行；仅站点回退使用 `ops rollback --site-only`，不得手工切指针。回滚的 schema 兼容门禁与镜像回退由[部署设计](./deployment-design.md)定义；站点版本本身只切换指针与清单，不重启运行面。

站点回滚只改指针与清单，不重启运行面；回滚前核对目标版本目录存在、摘要匹配且未被清理。若目标应用镜像未同步回退，站点与应用可能跨版本，因此站点回滚通常与 `ops rollback` 一起使用，按部署设计执行。

站点回滚矩阵：

| 目标状态 | 操作 |
|---|---|
| 应用与站点均回退 | `ops rollback --release <tag>`（按部署设计同时回退镜像与站点） |
| 仅站点回退 | `ops rollback --release <tag> --site-only` |
| 回滚点已被清理 | 禁止手工恢复目录；从 Release 重新部署或接受当前版本 |
| 回滚后仍异常 | 停止进一步切换，按故障处置流程处理，不连续试错 |

### 3.3 保留清理与 CDN

- `ops gc` 在 dry-run 与引用检查后删除站点保留策略之外的旧版本目录，并更新 `releases.json`；`current`/`previous` 永远受保护，失效 `previous-*` 链接与中断 staging 一并清理。站点版本目录体积小且静态资源按内容寻址硬链接共享，保留 `keep=5`/`days=14` 即可；更早版本不构成回滚点。清理结果写入 `ops/gc.json` 与审计摘要（`ops/audit/audit.jsonl`）。
- `ops gc --bundles --images` 清理保留窗口外的 release bundle 目录与 release 镜像 tag：保护 `current`、最近 `keep` 个 release（默认 1）、`current` 发布后 24 小时宽限期内的 `previous`、宽限期内新产生的产物、未成功部署且未满 7 天的失败/实验产物，以及运行中/Created 容器引用的镜像；清单缺失或无 `current` 时拒绝清理（fail-closed）。部署成功后自动执行一次，每日 04:15 timer 兜底。
- CDN 由受支持的 `ops cdn` 管理：`status`/`verify` 检查域名、回源与资源一致性，`set-origin`/`set-cache` 幂等更新回源与缓存规则，`cert-issue`/`cert-deploy`/`cert-renew` 维护证书，`refresh <url...>` 刷新站点 `/assets/**` 与公开能力 URL。CDN 分发面包括站点 `/assets/**` 与公开媒体/模型资产能力 URL `/api/v1/cdn/**`；后者由 API 按 `CDN_BASE_URL` 生成，不进入站点版本目录，也不随 `current` 切换。站点切换后执行 `ops cdn verify`：用浏览器风格 `Accept-Encoding` 对入口首个 `/assets/**` 连续发起 3 次 GET，首次允许 MISS，后续必须 `X-Cache` HIT 且 `Age` 增长；响应必须为 200（拒绝 206/`Content-Range`）并带正的 `X-Swift-CacheTime`，解压后 SHA-256 与源站一致；同时校验入口 HTML 保持 `no-cache`。br 编码与 `Vary` 由同一响应头断言，不使用 HEAD/identity 代替浏览器请求。站点资源基址由部署预检从已校验入口推导后写入站点清单，不在主机侧改写站点入口或猜测基址；缓存刷新不通过删改文件绕过版本切换。缓存规则按路径优先级生效：阿里云 `path_based_ttl_set` 的权重 1–99 数值越大优先级越高，具体路径（如 `/assets/`）必须高于兜底 `/`，更长路径必须高于其前缀；`/assets/` 权重 99，`/api/v1/cdn/` 权重 98，两者均为一年 immutable。`set-cache` 从唯一规则表派生写入载荷并在写入前后回读对账，`verify` 输出权重摘要并在规则漂移时失败；本地模拟还校验 `/api/v1/cdn/` 规则存在，生产 verify 以入口首个 `/assets/**` 摘要为主。删除物品、家庭或模型并解除全部引用后源站 404；已缓存的能力 URL 可能继续命中至 TTL，`ops cdn refresh` 按 `/assets/` 或 `/api/v1/cdn/` URL 提交失效，传播完成前边缘仍可能返回旧副本。
- 构建为 `/assets/**` 的 JS/CSS/WASM 生成同名 `.br`；入口契约要求宿主 Caddy 的 `/assets/*` 文件服务以 `precompressed br gzip` 优先直出 Brotli，未命中时由站点级 `encode zstd gzip` 回退。源站必须把无 Range 请求作为 200 完整对象返回：`/assets/*` 不得删除或改写 `Range`，也不得在命中 `.br` 且请求无 Range 时返回 206。CDN 需保留 `Vary: Accept-Encoding` 或按编码变体缓存，并把 br 能力传到边缘；CDN 侧压缩与回源策略由 `ops cdn` 管理，入口压缩规则由服务器 ops 维护，不得写死到单一发布流程。
- 入口资源引用口径：站点入口中的资源可以是构建期 CDN 基址的绝对 URL，也可以是站内 `/assets/...` 相对路径。`ops cdn verify` 与 `set-origin` 回源自检共用同一解析规则：绝对 URL 只校验协议/主机并提取路径，不再拼接 CDN 域名；相对路径按清单 `cdnBase` 拼接；只接受 `/assets/**`，空值、协议相对 URL、跨主机或跨协议绝对 URL、query/fragment、显式端口与路径穿越一律拒绝（fail-closed），诊断包含原始引用。
- `ops doctor` 检查 `current`/`previous` 指向有效目录、清单与目录内容一致、无悬空符号链接。

## 4. 契约与失败语义

| 场景 | 行为 |
|---|---|
| 归档摘要或入口校验失败 | 删除 staging 与新目录；`current` 不变；生成问题 |
| 安装中断留下部分目录 | 不写入 `releases.json`，不作为可切换版本 |
| 同版本目录已存在且归档逐文件摘要一致 | 复用目录并登记清单，不重复复制；任一文件不一致时拒绝覆盖（不可变版本冲突） |
| 站点目标目录与目标环境配置不一致 | 任何写操作前拒绝（production 一律；dev 未显式演练开关同样拒绝）；不写版本目录、清单或指针 |
| 旧布局 `current` 首次部署 | 先硬链接纳入 `releases/<current>/` 并登记清单，保留原目录后再安装新版本 |
| `current` 缺失或悬空 | 视为站点不可用；`doctor`/问题记录报告；不猜测目标目录 |
| `previous` 缺失 | 自动回滚能力不足；部署预检阻止继续，或由人工明确接受风险 |
| 切换时旧目录被清理 | 禁止：清理前核验引用；切换只允许指向存在且摘要匹配的目录 |
| 回滚目标不存在 | 拒绝回滚；保留当前版本 |
| CDN 缓存未刷新 | 入口与清单短缓存应自然过期；不通过删改文件绕过版本切换 |
| 手工改动目录或清单 | `doctor` 报告不一致；按清单与目录重新对齐，禁止手工修复 |
| 版本目录文件权限异常 | `doctor` 报告；按安装流程重新安装该版本 | 直接改线上目录权限 |
| 磁盘不足无法解包新版本 | 部署预检中止；旧版本继续服务 | 删除 current/previous 腾空间 |

## 5. 缓存与内容边界

| 资源 | 缓存策略 |
|---|---|
| 入口 `index.html`、站点清单、Service Worker | 短缓存并带版本标识 |
| 带内容 hash 的 JS/CSS/WASM/图片 | 长期缓存（不可变） |
| 公开媒体/模型资产能力 URL | `public, max-age=31536000, immutable`；CDN 边缘缓存至 TTL，删除后经 `ops cdn refresh` 失效 |
| 私有媒体/模型资产路由 | `private, max-age=31536000, immutable`；只进入浏览器缓存，不经共享 CDN |
| CDN 路径规则 | 按权重生效；具体路径与更长路径高于兜底 `/`；`/assets/` 与 `/api/v1/cdn/` 均为一年 immutable |
| 文档站与静态文档 | 独立目录 `/srv/example-prod/docs`，由服务器 ops 的宿主 Caddy 读取；不共享产品站点目录 |

- 入口 `index.html`、站点清单与 Service Worker 使用短缓存，并在响应中带可校验的版本标识；带内容 hash 的 JS/CSS/图片/字体/扫码 WASM 与公开媒体/模型资产能力 URL 可长期缓存，CDN 对 `/assets/**` 与 `/api/v1/cdn/**` 返回 `Cache-Control: public, max-age=31536000, immutable`。自托管字体与其它 hash 资产同级：`/assets/fonts/noto-sans-sc-<layer>-<hash>.woff2`，首屏只 preload core 1 个（≤120 KiB），ui/ext 由 `unicode-range` 按需；woff2 内建 Brotli，不生成 `.br`。扫码回退 WASM 位于 `/assets/wasm/zxing_reader-<hash>.wasm`，不属于首屏代码，只在首次打开扫码或相册解码时获取，首次之后由 Service Worker 对同源与 CDN 响应做 cache-first 缓存。
- 首屏加载为一次加载全部构建 JS/CSS：生产构建的代码 chunk 由入口、模块运行时、三方 vendor、按域拆分的应用 chunk 与独立渲染 Worker 脚本组成，CSS 合并为 1 个文件，字体为 `assets/fonts` 下 3 个 woff2（core 由入口 HTML preload，ui/ext 按 `unicode-range` 按需）；路由切换不产生新的代码请求。带 hash 的 JS/CSS/WASM 产物都生成同名 `.br`，由 `/assets/*` 的 `precompressed br gzip` 优先直出；woff2 已内建 Brotli，不重复生成。扫码回退 WASM 不参与首屏加载，首次扫码时才请求并进入 Service Worker 缓存。版本切换后，旧标签页仍可从 `previous` 与硬链接资源取得旧 chunk，新入口只引用新版本 hash 资源。
- CDN 规则权重表示优先级而非规则顺序：同一请求命中多条路径规则时权重高者生效；兜底 `/` 权重最低，具体路径与更长路径必须更高。`ops cdn set-cache` 以单一规则表生成写入载荷并在回读一致后才算成功；存在未受管或重复规则时拒绝写入。
- 资源引用解析与缓存规则解耦：引用规范化只决定“校验/请求哪个 URL”，缓存 TTL 与权重仍由路径规则决定；引用无法规范化时校验直接失败，不降级为跳过 CDN 校验。
- 新旧版本不共享可变资源路径；切换是目录级原子操作，避免出现“新入口引用旧资源”或“旧入口引用新资源”。
- 无 Range 的 GET 必须返回 200；`Content-Range` 只出现在客户端显式请求区间时。`ops cdn verify` 把 206 或带 `Content-Range` 的响应视为失败，因为 CDN 不会把这种响应落成可复用的完整对象。
- 站点归档不包含 `.env`、密钥、测试数据库或开发 CA；文档站可作为独立可选产物，不混入产品站点版本。

### 5.1 缺失路径与回退边界

- `/assets/**` 只按文件系统直出：请求的文件不存在时返回 404，**不配置 `try_files` 回退到 `index.html`**。否则缺失的哈希资源会以 HTML 内容进入 immutable 缓存，污染 CDN 与浏览器缓存，并让后续版本难以自愈。
- 入口契约要求 SPA 路由回退只覆盖无扩展名的页面路径（`/`、`/admin`、`/cabinets/<id>` 等）；带扩展名的静态路径（`/static/img/x.webp`、`/favicon.svg`）缺失时返回 404，不猜测为页面。该行为由服务器 ops 的宿主 Caddy 实现，本仓库只验证站点目录与入口文件。
- 入口文档、`sw.js`、`manifest.webmanifest` 与无内容 hash 的启动脚本使用 `no-cache`；带 hash 的 `/assets/**` 使用一年 immutable。无 hash 的启动脚本不进入 Service Worker 的缓存优先路径，避免版本陈旧。

### 5.2 公开能力 URL 的 CDN 规则与失效

CDN 同时分发站点 `/assets/**` 与公开能力 URL `/api/v1/cdn/**`；两者都由 `ops cdn` 管理缓存规则，但版本身份不同：`/assets/**` 以构建 hash 为身份并随 `current` 切换；`/api/v1/cdn/**` 以 fileId/sha256 为身份，跨站点版本存在，删除后靠 TTL 与刷新失效。

| 路径 | TTL | 权重 | 说明 |
|---|---:|---:|---|
| `/assets/` | 31536000 | 99 | 站点 hash 资源，immutable |
| `/api/v1/cdn/` | 31536000 | 98 | 公开媒体/模型资产能力 URL，immutable |
| `/.well-known/` | 0 | 92 | ACME 等挑战路径 |
| `/sw.js` | 0 | 91 | 入口更新可见 |
| `/index.html` | 0 | 90 | 入口更新可见 |
| `/static/` | 86400 | 80 | 无 hash 静态图片 |
| `/` | 0 | 1 | 兜底 |

- 权重 1–99 数值越大优先级越高；`/api/v1/cdn/` 低于 `/assets/`、高于兜底 `/`，具体路径高于其前缀与 `/`。`ops cdn set-cache` 从唯一规则表生成载荷并回读对账；`ops cdn verify` 在生产校验入口 `/assets/**` 摘要与规则权重，在本地模拟中校验 `/api/v1/cdn/` 规则存在。
- `CDN_BASE_URL` 是 API 运行配置：非空时为 http(s) 绝对 origin（无 path/query/fragment/凭据，尾部斜杠归一化），`FileAccessService.fileUrl` 与 `modelAssetUrl` 生成 `https://<cdn>/api/v1/cdn/...` 绝对 URL；空值保持同源私有路由，Worker/CLI 不注入该基址、保持同源路径。它与站点资源基址 `VITE_ASSET_BASE_URL`（部署预检从站点入口推导后写入 `releases.json` 的 `cdnBase`）互不推导。
- 删除物品、家庭或模型并解除全部引用后源站 404；CDN 边缘已缓存副本可能继续命中至 TTL。`ops cdn refresh` 接受 CDN 域名下 `/assets/` 或 `/api/v1/cdn/` 的 https 完整 URL 提交失效；刷新传播完成前边缘仍可能返回旧副本。该窗口是公开能力 URL 的明确失效边界。
- 公开能力 URL 不改变 CDN 回源与证书：回源仍为主站 HTTPS:443，回源 Host/SNI 不新增域名，证书仍只覆盖 CDN 域名；`ops cdn set-origin`/`cert-*` 的既有契约不变。
- 公开能力 URL 的响应头与私有路由边界见[媒体与模型](../backend/media-and-models.md) §6 与[认证与安全](../backend/auth-and-security.md) §9.3.2。

## 6. 边界与扩展

- 迁移到独立静态托管或 CDN 源站时，仍以站点清单与不可变版本目录为权威；不得恢复手工资产复制与手工版本切换。
- 公开媒体/模型资产能力 URL 不进入站点版本目录，由 API 路由与内容标识决定；站点回滚不改变已发布图片/模型资产的 URL 或缓存，删除后的边缘失效单独经 `ops cdn refresh`。
- 站点版本保留数量调整只影响 `ops gc` 策略，不改变 `current`/`previous` 指针语义与回滚约束。
- 多环境部署使用各自独立的 `site` 根目录与清单，不共享指针。

## 7. 相关文档

[deployment-design.md](./deployment-design.md)、[release-and-trust.md](./release-and-trust.md)、[control-plane-design.md](./control-plane-design.md)、[production-runbook.md](./production-runbook.md)、[runtime-security-design.md](./runtime-security-design.md)、[媒体与模型](../backend/media-and-models.md)。

## 附录：站点版本清单字段

| 字段 | 说明 |
|---|---|
| `version` | 不可变站点版本标识（通常取 release tag） |
| `commit` / `tag` | 来源提交与发布 tag，用于追溯 |
| `builtAt` | 构建完成时间（UTC） |
| `entry` | 入口 HTML 与关键路由回退文件 |
| `assets[]` | 资源路径、字节数、SHA-256、内容类型 |
| `manifest` | `manifest.webmanifest` 与 PWA 清单摘要 |
| `serviceWorker` | Service Worker 路径与版本（如有） |
| `basePath` / CDN 基址 | 站点部署路径与站点资源基址 `cdnBase`（构建期 `VITE_ASSET_BASE_URL` 的资源引用，部署侧从已校验入口推导）；不含 API 运行配置 `CDN_BASE_URL` |
| `checksum` | 清单自身摘要，写入部署审计 |
| `previous` | 上一版本指针，用于回滚与旧资源保留 |

安装新版本时先解包到过程目录、校验清单与摘要，再原子切换到 `current`；旧版本保留到清理策略允许删除为止。`releases.json` 由 `ops` 维护，人工不得修改；资源按 hash 命名，入口与 Service Worker 使用短缓存。
