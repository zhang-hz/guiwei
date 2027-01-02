# 前端实现级详细设计

> 本文回答浏览器端（PWA）与同一 SPA 内管理台「怎么实现」：工程怎样分层、页面怎样进入壳层、数据从哪里来、状态放在哪一层、失败怎样表达、模型与 3D 内容怎样被消费、哪些测试与性能门禁必须通过。它位于实现契约层，把需求与架构知识收敛为可编码的前端规范。
>
> 相邻文档：数据与端点以[数据与接口契约](./data-and-api.md)为权威；逐页面映射见[UI↔接口契约矩阵](./ui-contract-matrix.md)；UI 分层、优先级与治理见[UI 架构](./ui-architecture.md)，token/组件/模式契约见[设计系统实现契约](./design-system.md)；管理台壳层与键盘模型见[管理台实现设计](./admin-console.md)；布局机器见[UI 布局系统](./ui-layout-system.md)；三端壳层差异见[三端平台架构](../platform-architecture.md)。视觉与交互语义以[设计系统](../../design/03-design-system.md)、[交互规格](../../design/04-interaction-spec.md)、[系统流程](../../design/05-system-flows.md)为准。
>
> 冲突时以 [data-and-api.md](./data-and-api.md) 的端点/DTO 与 `packages/shared` schema 为准；本文只写前端如何消费与呈现（工程规范见仓库根 `AGENTS.md`）。

## 1. 目的与范围

| 本文负责 | 本文不负责（见） |
|----------|------------------|
| 前端工程结构、层依赖、模块划分与包体预算 | DDL、状态机、端点请求/响应 schema（[data-and-api.md](./data-and-api.md)） |
| 路由表、页面矩阵、路由守卫、端壳层选择 | 页面交互分镜与视觉配方（[04-interaction-spec.md](../../design/04-interaction-spec.md)、[05-system-flows.md](../../design/05-system-flows.md)、[03-design-system.md](../../design/03-design-system.md)） |
| DataSource、查询缓存键、失效与冲突、离线只读 | 服务端事务、锁、Worker（[backend.md](./backend.md)） |
| 状态分层与边界、表单草稿 | Clay Source/IR 格式与编译/渲染算法（[model-and-ai.md](./model-and-ai.md)、[model-format.md](../backend/model-format.md)） |
| 认证/权限/只读态、错误码到文案、降级与空态 | 视觉方向与设计 token 细节（[设计系统](../../design/03-design-system.md)） |
| 3D 数据管线、模型消费、五视图与当前发布 revision、找物动画数据路径 | 部署拓扑与运维 runbook（[可观测与运维](../backend/observability-and-ops.md)） |

**实现判据**：一个页面能力若无法在 [data-and-api.md](./data-and-api.md) 找到读/写契约，或无法在 `packages/shared` 找到对应 schema，则不得以「仅前端状态」实现业务语义；只有明确列为纯客户端状态的交互（导航、动画、选中、折叠、设备预览）可以没有服务端模型。本判据即「空 UI 清零」的实现侧表述，验收口径见 [ui-contract-matrix.md](./ui-contract-matrix.md) §验收。

## 2. 术语与权威边界

| 术语 | 定义 |
|------|------|
| 家庭上下文 | 由会话解析出的活动家庭、成员与角色；所有业务读写隐含该作用域，请求不携带 `familyId`（[B/S 架构](../browser-server-architecture.md) §5） |
| DataSource | 前端唯一的数据访问接口；按资源分组的读写方法，HTTP 实现与测试实现共享同一签名 |
| 查询缓存 | 服务端状态在客户端的只读副本（TanStack Query），按查询键失效与重取，不是权威 |
| UI 状态 | 仅影响本机观感的客户端状态（Sheet、选中、相机、设备预览、折叠），不进查询缓存 |
| 命令（mutation） | 一次会产生服务端副作用的写操作；带版本（`If-Match`）与/或幂等键 |
| 派生（derived） | 由权威数据确定性算出的结果：格位、叠放布局、容量占用、位置路径、待归位；不落库 |
| 会话状态 | checking / unauthenticated / ready 三态；401 统一回到登录。onboarding 页内状态（passkey-login / password-login / recovery-code / joining / bootstrap-create）见 [05-system-flows](../../design/05-system-flows.md) §2.2；会话态与页内态分层 |
| 页面可见态 | loading / ready / empty / error / offline-readonly / permission-denied / conflict，与 [05-system-flows](../../design/05-system-flows.md) 一致 |
| `ai-degraded` | AI 不可用/降级时的内联提示态：页面仍为 `ready`，在结果区展示降级卡片，不属于 `error` 页面态（与 design/05 同名） |
| 任务展示态 | queued（排队中）/ running（处理中）/ done / dead（失败，展示为「已放弃/失败待处理」）/ canceled（已取消），映射任务基础设施 `jobs.status`；模型库 Run 使用自身 `queued`/`running`/`succeeded`/`failed`/`cancelled` 状态，内容链等待原因在 Run 面板内联展示 |
| 模型作用域 | `system` / `family`：同一 `Model` 聚合属性，决定目录过滤、可见范围与管理谓词，不是页面类型或权限角色 |
| 模型状态 | 派生：当前指针为空（草稿）/ 非空（已发布）/ 行不存在（已删除）；没有 status 枚举、归档或删除标记 |
| revision 审核状态 | `pending` / `approved` / `rejected`：revision 的当前字段，不是发布状态；重审覆盖当前值，不保留记录 |
| 当前发布版本 | `Model.current_revision` 指针（`contentDigest`）与 `published_at/by`；目录是该指针上的当前态投影，没有目录副本或历史 |
| RuntimeProfile | 环境唯一的运行时格式版本；发布、渲染、导出与绑定只接受当前值，升级经 preflight 与原子 cutover |
| 发行物 | 系统模型当前集的不可变传输文件：manifest、资产摘要与 RuntimeProfile；模型库不保存发行记录或副本 |
| 容量提示 | `capacity{usedPoints,capacityPoints,over,displayOnly:true}` 的展示结果；不是错误、不阻止写入（ADR-131） |
| cellKey | **全局唯一**的不透明位置键（共享 `generateCells` 生成，含柜体短 id）；前端只把它当不透明字符串，不解析、不拼接，所有位置载荷/DTO 只以该值定位格位 |

**权威边界**：服务端是业务事实的唯一权威；客户端持有三类副本——查询缓存、`packages/shared` 纯函数派生、页面内草稿。客户端预检失败只用于即时提示，最终以服务端响应为准；任何页面不得把派生值（容量、格位 key、待归位状态、时间）当作可写权威（[B/S 架构](../browser-server-architecture.md) §6）。

## 3. 工程结构与分层

### 3.1 目标目录结构

```text
packages/
  shared/                      # 唯一机器可读契约源（ADR-150）
    src/schemas/               # Zod：auth/family/rooms/cabinets/cells/containers/items/
                               #      inventory/lots/catalog/search/ai/media/models/notify/jobs/admin
    src/dto/                   # 由 schema 生成的前端类型（z.infer / OpenAPI codegen）
    src/errors/                # 稳定错误码注册表 + 文案 key
    src/enums/                 # 角色、状态、任务阶段、AI 能力、容量结构等共享枚举
    src/pure/                  # 格位生成、叠放布局、容量估算、路径、条码校验、库存不变量
  clay-render/                 # Clay IR to three、实例变换与预设的共享实现（见 model-and-ai.md）
apps/web/src/
  app/                         # 壳层入口：main、router、providers、error-boundary、pwa
  admin/                       # 管理台独立入口路由：app/（壳层/路由模型/键盘）、views/（16 视图）、styles/（adm-* 布局）
  platform/                    # 设备判定、PRIMARY_NAV、PlatformContext、usePlatformNavigate、shells/
  screens/                     # 客户端页面；只组合 features/hooks 与 platform 渲染
  features/                    # 领域功能：auth/family/rooms/cabinets/containers/items/inventory/
                               # lots/photos/catalog/search/ai/model-library/notify/export/admin
    <feature>/model.ts         # 纯视图模型与派生（不触网、不依赖 React）
    <feature>/queries.ts       # 查询键封装与 use*Query
    <feature>/mutations.ts     # 命令封装（幂等键、If-Match、失效）
    <feature>/components/      # 手机/平板/桌面共用的字段与面板
  core/                        # 客户端专属纯函数与领域派生（不触网）；shared/pure 的再导出
  data/                        # DataSource、HTTP、上传、SSE、离线缓存、查询客户端
    datasource/                # 接口与 HTTP 实现
    query/                     # queryClient、键工厂/域根前缀、失效矩阵、场景条件缓存、前台恢复刷新、持久化
    http/                      # fetch 包装、problem+json、重试、ETag、幂等头
  three/                       # CabinetScene、模型渲染缓存、材质与画质档
  components/                  # 基础组件（Sheet、NavBar、Chip、上传器、空态、错误态）
    desktop/                   # 共享桌面组件（DataTable/FilterBar/Dialog/Inspector/CommandPalette/KeyCap）与其私有 Module
  styles/                      # token、布局、平台壳层样式；desktop.css 为共享桌面浮层骨架（遮罩/命令面板/键帽）
```

### 3.2 依赖方向与禁止事项

| 层 | 可以依赖 | 禁止 |
|----|----------|------|
| `app` / `screens` / `admin` | `features`、`platform`、`data/query`、`components`（含 `components/desktop`）、`three` | 直接 `fetch`、直接读写 `localStorage` 业务数据、复制领域规则 |
| `features` | `data`（唯一入口）、`core`、`packages/shared`、`components` | 依赖 `screens`、依赖平台壳层实现（只接收 props） |
| `core` / `packages/shared/pure` | 标准库与彼此 | React、浏览器 API、网络、路由、`Date.now()` 作为权威时间 |
| `platform` | `data`（会话/权限）、`components`、`PRIMARY_NAV` | 复制业务规则、直接写业务缓存 |
| `data` | `packages/shared`、`core` | 依赖 `screens/features/components`、持有 UI 状态 |
| `three` | `packages/shared`、`clay-render`、场景 DTO | 触网、写查询缓存、复制容量/布局规则 |

**架构不变量**：页面与 PC 管理台只编排 Core/DataSource，不复制业务规则（FR-1204、NFR-406）；三端导航只来自 `PRIMARY_NAV` 一处（[platform-architecture](../platform-architecture.md)）；派生布局与容量计算只来自共享纯函数，3D、列表、容量展示、位置选择器使用同一输出（ADR-131、NFR-402）。

### 3.3 功能模块边界

| 模块 | 负责 | 不负责 |
|------|------|--------|
| `auth` | 会话引导、Passkey/密码/恢复码表单、手机扫码登录与 `/pair` 批准、邀请接受、会话设备列表 | 权限矩阵的业务判定（读会话 + 共享守卫） |
| `family` | 家庭设置、成员与角色、AI 可用性配置、邀请管理、外观偏好 | 审计查询（P1）、家庭注销/数据删除（P1 边界，不渲染入口） |
| `rooms` / `cabinets` / `containers` | 房间、柜子定义与结构编辑、分区宽/层高比例与尺寸约束（`features/cabinet/layout-sizing.ts`）、格位与容器布局、迁移摘要展示 | 服务端结构校验与格位物化（服务端权威）；共享尺寸与结构规模上限（`@guiwei/shared` 的 `CABINET_STRUCTURE_LIMITS`） |
| `items` / `lots` / `inventory` / `photos` | 物品表单与详情、物品中心浏览/结构化筛选、批次维护、库存操作、照片挂接与排序 | 库存原子性与流水写入（服务端） |
| `taxonomy` | 分类/标签目录读写、层级投影与家庭内治理 | 系统分类种子与归属校验（服务端） |
| `labels` | 标签中心、模板列表与编辑器、单件标签 Sheet（后台预生成 PDF 与系统分享）、批量打印（预检/多页 PDF/分批照片）、打印记录与扫码结果展示；位置打印模式的唯一共享控件 | 发码/转移/退役与 renderKey 重算（服务端）；标签模板 spec 与实体位置的持久化 |
| `borrow` | 借出/归还 MVP：借出表单、到期/逾期文案、借还记录读取 | 借还状态机与并发校验（服务端） |
| `catalog` / `search` / `ai` | 商品条码查询与「条码商品」弹窗、商品图准备、关键词/NL 找物、识别建议、模型建议 | 第三方目录缓存写入与 ShowAPI 外呼（服务端）、AI 审核（模型模块） |
| `model-library` | 系统/家庭同构的模型库页面与工作台：目录、模型详情、revision 预览、target/batch/run、审核/发布/预览确认、提升与删除、发行链与 RuntimeProfile 管理页、物品模型选择与不可用态 | Clay Source/IR v2 生产、编译与评价执行（服务端/Worker）；发布历史、快照、回滚与下架（不存在） |
| `notify` | 提醒中心、已读/忽略、提醒规则设置 | 提醒派生口径（服务端） |
| `export` | 家庭导出任务与下载 | 导出产物生成（Worker） |
| `admin` | 管理台壳层与 16 视图编排、桌面表格/批量/Inspector/命令面板、资源视图、模型工作室、系统集发行物与 RuntimeProfile、运维中心（只读状态/任务/存储 + 固定低风险队列 + 失败重放） | 家庭端页面的事务编排；重写业务规则或另起数据访问路径 |

### 3.4 首屏加载与包体预算

首屏加载采用**一次性加载全部首屏代码与样式、路由切换零代码请求**的策略。具体为：入口 HTML 引入全部页面代码（四个 Tab、物品详情、柜体 3D、扫码、安装、模型库与 PC 管理台）、入口 CSS、图标与首屏必需的静态图；不使用路由级 `lazy()` 或按页动态 `import()`，也不保留按路由拆分的代码预取。路由切换只更新 URL、React 树、转场与查询缓存，不再等待任何代码下载。首屏之后按需到达的静态资源有两类：一是自托管 Noto Sans SC 可变字体按三层受控加载（分层与设计约束见[设计系统](../../design/03-design-system.md) §1.2，生成与许可见 `tools/fonts/README.md`），构建期只 preload core 1 个 woff2（`fetchpriority="low"`），ui/ext 由 `unicode-range` 命中触发，首屏字体请求 ≤1 / ≤120 KiB，全站字体产物 3 个 / ≤480 KiB；二是扫码回退的 zxing-wasm reader WASM（约 959 KB），只在首次打开扫码或相册解码时获取，不进入首屏 preload，构建产物为本地带 hash 资产，首次扫码后由浏览器 HTTP 缓存与 Service Worker 缓存复用，不请求第三方 CDN。

该策略把原本发生在路由切换时的代码加载等待前移到首屏，因此必须同时满足：构建只为体量大、变更频率低的 vendor 单独成组（`three-vendor` 为 `three`/`three-stdlib`，`zxing-vendor` 为 zxing-wasm 的 JS 胶水；React、查询库、共享 schema、应用与全部页面代码合并进入口，不为单页拆微 chunk）；渲染 Worker 作为独立脚本由构建期插件注入 `modulepreload`；全部页面 CSS 通过 `cssCodeSplit: false` 合并为一个文件；生产构建默认 minify；`/assets/**` 的 JS/CSS/WASM 生成同名 `.br`；CDN 基址为绝对 URL 时入口注入 `preconnect`/`dns-prefetch`，阻塞 CSS 与全部 `modulepreload` 排在入口脚本之前，入口脚本与入口 CSS 标记 `fetchpriority="high"`，`boot-poster.js` 使用 `defer`。扫码 WASM 通过 Vite `?url` 导入为 `assets/wasm/zxing_reader-[hash].wasm`，由 `prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true })` 显式注入，覆盖库默认的 jsDelivr `locateFile`，不进入 `modulepreload`。图片与运行时数据不做全量 preload：首页不预取海报，只有 `/cabinets/:id` 深链由 `boot-poster.js` 按路由注入当前柜体的单张海报 preload；列表缩略图与 API 数据按页面请求。

站点资源 CDN 模式（`VITE_ASSET_BASE_URL` 为绝对 URL）下，构建把 `assets/**` 的 JS/CSS/WASM 都输出为 `<CDN 基址>/...`，入口 HTML 注入该源的 `preconnect`/`dns-prefetch`；同源模式输出 `/assets/**`。扫码 WASM 的 URL 来自同一条 Vite 资产管线（`assets/wasm/zxing_reader-[hash].wasm`），不绕过 base，也不请求第三方 CDN；跨源加载依赖 `script-src` 的 `'wasm-unsafe-eval'`（保留站点 CDN 源）与 `connect-src` 中的站点 CDN 源。CDN 对 `.wasm` 返回 `application/wasm`、精确允许站点 Origin 的 `Access-Control-Allow-Origin`（无凭据）、`Vary: Accept-Encoding` 与 immutable 缓存，并同时提供 `.br` 与 gzip/Zstd 编码回退；Service Worker 对 `/assets/wasm/*.wasm` 在跨源放行前做 cache-first 缓存。

当前生产构建的代码 chunk 由入口（含全部设备壳页面、管理台 16 视图与共享代码）、模块运行时、`react-vendor`、`three-vendor`、`zxing-vendor`、`admin-app`、`app-features` 与独立渲染 Worker 组成；CSS 合并为 1 个文件，字体为 `assets/fonts` 下 3 个 woff2；扫码 WASM 为 `assets/wasm/zxing_reader-[hash].wasm`，由入口 chunk 内的本地 URL 引用，不由入口 HTML 预载；带 hash 的 JS/CSS/WASM 产物都生成 `.br`（woff2 内建 Brotli，不重复压缩）。入口 HTML 直接引用全部代码 chunk、1 个 CSS 与 core 字体 preload；后续路由切换不产生新的代码请求，字体仅在命中尚未下载的层时按需请求，扫码 WASM 仅在首次扫码时请求。

| 资源/时序 | 预算目标 | 约束 |
|-----------|----------|------|
| 首屏静态请求（含 HTML、favicon、manifest、boot 脚本） | ≤ 20 个 | 全部 JS/CSS 一次加载；不计接口 JSON |
| 首屏 JS（全部页面与 3D） | ≤ 4.0 MB raw / ≤ 1.0 MB br | 生产 minify；含三端壳层、全部页面、3D 与扫码 |
| 首屏 CSS | ≤ 400 KB raw / ≤ 80 KB br | 含三层 `@font-face` 声明（随唯一 `style.css` 合并） |
| 首屏字体 | ≤ 1 请求 / ≤ 120 KiB woff2 | 只 preload core；ui/ext 由 `unicode-range` 按需；生僻字回退系统字体 |
| 全站字体产物 | 3 个 woff2 / ≤ 480 KiB | 单一字体族；构建门禁校验文件数、字节、preload 唯一性与文案覆盖 |
| 最大 chunk | ≤ 2.2 MB raw | 入口承载全部页面；3D/扫码 vendor 单独成组，但仍随首屏加载；扫码 WASM 不在 chunk 内 |
| 扫码 WASM（打开扫码/相册解码时按需） | 1 个 / ≤ 1 MB raw | 本地带 hash 资产（同时生成同名 `.br`）；不进入首屏 `modulepreload`；首次扫码后由 HTTP 缓存与 Service Worker 缓存复用；不请求第三方 CDN |
| 路由切换新增代码请求 | 0 | 不产生动态 import 或代码预取 |
| 首屏静态图片 | ≤ 1 张，仅深链海报 | 首页无海报 preload；图片不参与首屏全量预载 |
| 柜体 3D 首帧 | 缓存 ≤1.2s、4G ≤2.5s（NFR-104） | 代码已随首屏加载，不计二次请求 |
| 图片 | 列表只用服务端缩略图 URL；不内联大图 | ADR-148 |

包体门禁：`ops test` 的 `site` 适配器验证站点生产构建成功并重放字体门禁，但不解析 chunk 体积，也不把构建体积提示当作失败；上表是设计与验收口径，必须由生产 bundle 检查或独立构建测量核对，不能把“构建通过”当成“预算通过”。首屏 LCP 与可交互时间按 NFR-103 实测。表中数值是设计目标与门禁口径，不是已经取得的实测收益；对外引用任何首屏收益必须来自当次测量报告。不得以删除 3D 质量、关闭抗锯齿/阴影/降低 DPR 换取包体或帧率（`AGENTS.md` §6、ADR 画质约束）。

字体交付契约：`tools/fonts/build-fonts.mjs` 以固定源字体（版本与 SHA-256 固定）与许可频率表生成 3 个 woff2、`apps/web/src/assets/fonts/fonts.manifest.json` 与 `apps/web/src/styles/fonts.css`；生成物入库，构建与发布不下载字体、不运行字体工具。`vite build` 的 `fontPreloadPlugin` 在 closeBundle 注入 core preload 后执行 `tools/fonts/verify-fonts.mjs`：字体文件恰 3 个、总字节与 core 字节不超预算、无 woff/ttf/otf、主 CSS 恰 3 个 `@font-face` 且 raw/br 预算内、首屏字体 preload 恰 1 个、dist 与 seed 文案汉字 100% 落在三层 `unicode-range`（源字体确实缺字形的字符记录在清单中按显式边界放行）。文案新增未覆盖汉字会让构建失败并提示重新生成字体。

**传输形态**：构建为 `assets/**` 的 JS/CSS/WASM 生成同名 `.br`；入口契约要求服务器 ops 的宿主 Caddy 对 `/assets/*` 使用 `precompressed br gzip` 优先直出 Brotli，未命中 `.br` 或客户端不接受 br 时由站点级 `encode zstd gzip` 动态回退；该配置由服务器 ops 维护。CDN 分发站点 `/assets/**` 与公开媒体/模型资产能力 URL：`/assets/**` 必须保留 `Accept-Encoding` 编码变体（`Vary: Accept-Encoding`）并把 br 能力传到边缘；公开图片/模型资产按内容寻址长期缓存，以 `Access-Control-Allow-Origin: *` 无凭据读取（见[媒体与模型](../backend/media-and-models.md) §6）。源站对无 Range 请求必须返回 200 完整对象，Range 原样透传而不改写；`ops cdn verify` 以浏览器风格 GET 断言 200、缓存命中、Age 增长与解压后摘要。压缩与回源策略属于 `ops cdn` 配置，构建产物不写死 CDN 域名或压缩开关。环境变量只允许公开配置（API 基路径、功能开关展示名），不得注入密钥（[B/S 架构](../browser-server-architecture.md) §8.2）。

### 3.5 功能复用模型（一份规则，多种壳层）

同一家庭能力必须在 iPhone、iPad、PC 应用与 PC 管理台都完整可用，但各端的入口、页面结构与输入方式不同。若每端各写一套表单、校验与保存逻辑，会出现校验规则漂移、默认字段不一致、改动漏端，以及「跳到另一端的页面」伪装完整并破坏当前任务上下文。目标不是让三端长得一样，而是：**业务规则、数据契约、校验、保存与领域操作只维护一份；每端拥有完整的、符合自身交互范式的渲染与任务流。**（FR-1204、NFR-406）

| 层 | 职责 | 禁止 |
|----|------|------|
| `features/<feature>/model.ts` | 纯数据：默认值、转换、校验、结构生成、视图模型 | 依赖 React/设备/网络 |
| `features/<feature>/queries.ts` / `mutations.ts` | 查询键、读取与命令封装（幂等键、If-Match、失效） | 依赖平台壳层或页面 |
| `features/<feature>/use<Feature>Form.ts` / `use<Feature>Save.ts` | 表单状态与保存编排；三端共用 | 引用手机/PC 专属组件 |
| `features/<feature>/options.ts` | 分类、颜色、模板等唯一选项源 | 各端复制选项 |
| `screens/<PlatformPage>` | 只组合 feature hook + 平台壳层 | 重新实现校验/保存/结构生成 |
| `admin/**` | 管理台壳层、16 视图编排与 `adm-*` 布局；只编排 Core/DataSource 与 `features/admin` 既有 hooks | 复制业务规则或另起写接口 |
| `components/desktop/**`（含 `<Name>.module.css`）+ `styles/desktop.css` | 可跨 PC 页面复用的桌面通用组件（表格/筛选/对话框/Inspector/命令面板/键帽） | 绑定管理台业务状态或复制基础控件视觉 |

具体复用示例：

- **柜子定义**：模板、尺寸、结构生成、校验与迁移只在 `features/cabinet/` 实现；手机/平板 `/new-cabinet` 渲染移动表单与 3D 预览，PC 管理台 `CabinetEditorDialog` 用同一 hook 渲染桌面双栏对话框、键盘 Esc 与焦点管理；保存后两端行为一致（PC 留在管理台，手机进入柜体 3D）。
- **柜体尺寸与结构约束**：`features/cabinet/layout-sizing.ts` 负责尺寸（cm）与比例（0–1）互算、分区宽/层高可调范围、重分配、整数厘米分配（`allocateIntegerCm`）、结构规模判定及分区增删；`features/cabinet/structure-presets.ts` 负责预设结构、分区 id 与层显示文案。分区最小比例 0.1、层高最小比例 0.08，拖拽/键盘/数值输入与归一化兜底共用同一常量。`CabinetLayoutDesigner` 接收柜体 `widthCm`/`heightCm`，检查器的分区宽/层高直接尺寸字段使用共享 `NumberStepper` 的 `field` 外观（整数 cm，单位在框内）；`definition.ts` 用 `cabinetDimensionErrors` 校验原始宽/高/深（共享范围 30–300 / 30–300 / 15–100 与 1 位小数），并与共享 `validateStructure` 共同校验候选结构。候选结构保留超限分区/层交共享校验报错，不静默截断。手机页面与管理台 `CabinetFormDialog` 使用同一校验、尺寸控件与结构规模限制。
- **物品编辑**：分类与标签写服务端实体关联（`categoryId`/`tagIds`，目录选项来自 `features/taxonomy/` 查询，手机与 PC 共用 `TaxonomyFields`/`AdminTaxonomyFields`）；颜色仍来自共享 options；编辑状态、校验与 Item 构造来自 `features/item/`；手机添加页与 PC `ItemEditorDialog` 共用，PC 只改布局与字段控件。借出/归还表单与到期文案来自 `features/borrow/`，客户端详情与管理台借还视图共用同一套规则。
- **标签位置打印**：位置模式（默认/不打印位置/完整位置/相对位置）的唯一控件在 `features/labels`，由单件 Sheet 与批量打印页共用；切换时作废旧已准备字节并以新输入刷新预览，单件 Sheet 按新输入后台重新预生成 PDF，批量页同时清空预检缓存/结果（保留当前选择）。位置模式随预览、单件 PDF、批量预检/生成、照片与打印记录请求传递，已准备 PDF/照片与待补写记录保存生成时模式快照；模板编辑器的示例预览不接入该选项。单件标签 Sheet 打开即在后台按当前模板与位置模式预生成 PDF（0 写），主操作「打印标签」在准备完成前加载/禁用，单击在用户手势内同步调用系统分享，成功后写 `shared + label_pdf`；明确不支持分享文件时同步下载同一 PDF 并写 `exported + label_pdf`；批量页的 PNG/照片路径保持独立。
- **容器与叠放布局**：布局数据、归一化、边界调整、预设与叠放排序属于 feature 模块；`CabinetLayoutDesigner`、`ContainerLayoutDesigner`、`ContainerStackDesigner` 被手机页面、平板页面与管理台对话框共用，平台只传 `variant` 与尺寸。收纳盒表单（名称/类型/颜色/容量/内部隔板）唯一实现为 `ContainerEditorFields` 与 `features/cabinet/container-draft` 的预填/PATCH 映射，客户端 `ContainerDetailSheet` 与管理台 `ContainerEditDialog` 共用；位置与叠放仍走既有移动/叠放入口。柜体结构编辑器的比例/尺寸规则来自 `features/cabinet/layout-sizing.ts`，平台不另写边界。
- **位置路径**：位置树只把顶层容器放入 `cells[].containers`，其 `children` 携带直接子盒；`features/item/model.ts` 的 `findLocationContainer` 与 `itemLocationText` 统一解析 `房间 / 柜体 / 格位 / 父盒 / 子盒`，物品详情、物品中心与回收站共用这一查找；管理台物品位置索引（`admin/views/items/location-index.ts`，由 `items-model.ts` 再导出）按同一子盒摘要生成容器名称链；位置选择器（`features/placement/model.ts` 的 `flattenPlacementTargets`）把顶层容器与其直接子盒一起展平为可选目标，父盒之后紧跟子盒，目标键、搜索、最近位置与选中/当前标记共用同一路径，叠放消费者仍只读取顶层容器集合。
- **管理台原生能力**：管理台是同一 SPA 内的独立入口路由（`/admin`，设备壳之外），复用客户端 Provider、数据层、设计 token、基础组件与领域组件；桌面通用组件放 `components/desktop/`（视觉在组件私有 Module，跨组件共用的遮罩/键帽/命令面板浮层在 `styles/desktop.css`），管理台只拥有 `adm-*` 壳层布局（`src/admin/styles/`）与 `--adm-*` token（`src/admin/app/tokens.css`）。柜内 3D 复用共享 `CabinetScene`（只换 HUD/关闭/键盘行为）；CSV 导出与家庭导出复用同一下载/任务组件；邀请、批量移动、模型库与发行链视图只编排已有 DataSource 命令。
- **跨端任务**：必须依赖手机摄像头等端能力的任务，入口文案明确标注目标端；不允许隐式跳转到另一端的页面完成任务。

平台分支只在渲染层用 `variant` / 平台容器表达，不在业务逻辑中散落 `if (isMobile)`。端能力是否完整由 `apps/web/scripts/platform-completeness.mjs` 的能力矩阵验收（iPhone 底栏、iPad 竖屏顶栏、iPad 横屏侧栏、PC 应用全屏壳层、PC 管理台原生对话框与柜内 3D）；新增能力先扩展矩阵再实现各端。验收口径与矩阵见 [platform-architecture](../platform-architecture.md) §7.4、§11。

## 4. 路由、页面与壳层

### 4.1 P0 路由表

路由由 React Router 的 BrowserRouter 承载；入口对无扩展名的非 `/api` 页面路径回退 `index.html`（[B/S 架构](../browser-server-architecture.md) §9），该行为由服务器 ops 的宿主 Caddy 落实。所有推入页显式返回按钮（iOS 无边缘返回手势，`docs/design/04-interaction-spec.md` §1）。

| 路由 | 页面 | 访问角色 | 壳层 | 读/写契约入口 |
|------|------|----------|------|----------------|
| `/onboarding` | 登录/注册/恢复码/首次部署创建家庭（bootstrap）；PC 扫码登录入口 | 未登录 | 独立全屏 | auth：session/passkey/password/recovery、`/auth/pair/start`、`/auth/pair/status` |
| `/join/:token` | 邀请落地与加入家庭 | 未登录或已登录 | 独立全屏 | `GET /auth/invite/:token`、`POST /auth/invite/:token/accept` |
| `/pair` | 手机批准 PC 登录：扫码或输入 8 位用户码兜底（fragment 读取后立即清除） | 未登录或已登录（批准需登录与 Passkey） | 认证页（无 Tab） | `/auth/pair/inspect`、`/auth/pair/claim`、`/auth/pair/approve`、`/auth/pair/deny` |
| `/` | 首页 | 已登录成员 | Tab（手机底栏/iPad 顶栏或侧栏） | `GET /home/summary` |
| `/spaces` | 空间（房间分组 + 柜子卡） | 成员 | Tab | `GET /rooms`、`GET /cabinets`、计数 |
| `/rooms` | 房间管理（CRUD/排序） | editor 及以上 | 推入 | `/rooms` 读写 |
| `/find` | 找物（关键词 + NL） | 成员 | Tab | `GET /search`、`POST /ai/search`、`GET /search/suggest` |
| `/family` | 家庭（成员/角色/设置/AI/外观/数据） | 成员（管理项 admin） | Tab | `/family`、`/family/members`、`/family/invitations`、`/me/preferences`、`/ai/usage` |
| `/cabinets/:id` | 柜体 3D / 格位与收纳盒 Sheet / 柜内列表 | 成员 | 推入 | `GET /cabinets/:id/scene`、柜内 items、容器/结构写 |
| `/items` | 物品中心：全部/收藏/低库存/临期/借出中/待归位分段 + 房间/分类/标签/状态筛选与排序分页 | 成员 | 推入 | `GET /items`（`categoryId/tagId/favorite/low/expiring/borrowed/roomId/status/q/sort`）、`GET /locations`、`/categories`、`/tags` |
| `/items/:id` | 物品详情（模型、位置、库存、批次、历史、收藏、借出/归还、单位/日期字段编辑） | 成员（写操作 editor 及以上） | 推入 | `GET /items/:id`、`/history`、`/inventory`、`/lots`、模型/收藏、`POST /items/:id/borrow`/`return` |
| `/add` | 添加/编辑物品（拍照、识别、条码商品交接、位置、库存/批次、照片、模型预选） | editor 及以上 | 推入 | `/media/uploads`、`POST /catalog/barcode/prepare`、`/ai/recognize`、`POST /ai/model-suggestion`、`/items`、`/locations/tree` |
| `/scan` | 商品条码扫描：命中即打开「条码商品」对话框（重绘条码 + 名称/品牌/厂家 + 确认生成） | editor 及以上 | 推入 | `GET /catalog/resolve`（一次逻辑查询） |
| `/models` | 模型库（系统/家庭同构：目录、工作台 target/batch/run、revision 预览、审核/发布/预览确认、提升与删除；管理台 `/admin/models` 复用同一页面组件与 URL 状态） | 成员（写操作按模型作用域与家庭写权限） | 推入 | `GET /models*`、`/model-batches*`、`/model-assets/*`；写操作见下方 `/import` 与 §12 |
| `/import` | 模型生成入口（照片/文本/搜索 → 创建家庭模型草稿、target 与 run；提交后进入 `/models?tab=workbench&run=`；不承担确认发布与 CSV 导入） | editor 及以上 | 推入 | `/media/uploads`、`POST /models`、`POST /models/:id/targets`、`POST /models/:id/targets/:targetId/runs`、`GET /models/runs/:runId` |
| `/new-cabinet` | 新建/编辑柜子定义 | editor 及以上 | 推入 | `/cabinets`、结构 validate/apply |
| `/install` | 安装引导 | 成员 | 推入 | 纯客户端 + manifest |
| `/inbox` | 待归位收件箱（物品/收纳盒） | 成员 | 推入 | `GET /items?inbox=1`、`GET /containers?inbox=1`、move |
| `/trash` | 回收站（物品/柜子/收纳盒三 tab） | 管理（owner/admin） | 推入 | `?trash=1` 列表、restore、purge |
| `/notifications` | 提醒中心 | 成员（规则管理 admin） | 推入 | `/notify/*` |
| `/admin` | PC 管理台（同一 SPA 内的独立入口路由；16 视图：总览/物品/低库存/柜子/收纳盒/分类与标签/借还/商品目录/模型工作室/导入导出/成员/运维中心/任务/审计/存储/设置） | owner/admin | 设备壳之外的管理台壳层（`.adm-console`） | admin 资源与批量端点、`/admin/items?trash=1` 回收站、`/admin/items/import/*`（模板/上传会话/预览/应用/批次回滚）、`/admin/model-library/*`、`/admin/jobs`、`/admin/audit`、`/admin/ops/*` |
| `/manage` | 兼容管理台路径 | — | — | 同一 SPA 内重定向到 `/admin` |
| `/m` `/pad` `/pc` | 端入口重定向 | 按目标路由 | 入口 | 仅设备档/入口作用 |

Tab 导航固定四项：首页、空间、找物、家庭（`PRIMARY_NAV`）。模型库入口不进入底部/顶部 TabBar：首页底部有独立入口行（所有宽度渲染），宽屏 `PRIMARY_NAV` 另有 sidebar-only 的模型入口。推入页不显示 TabBar；PC 应用（`desktop`）显示侧栏并复用共享页面；PC 管理台（`desktop-workspace`）渲染在设备壳之外，其代码属于首屏构建产物，进入 `/admin` 只做渲染切换。

> 管理台入口与壳层的权威实现契约见 [admin-console.md](./admin-console.md)，视觉与交互见 [design/06](../../design/06-admin-console.md)。`/manage` 只做兼容重定向。管理台视图固定为 16 个，不包含问题视图；问题中心只有设计契约，当前运行面不新增独立存储/API/页面（[问题中心](../backend/problem-center.md)）。管理台商品目录按作用域区分：系统目录只读、家庭商品编辑/停用、第三方目录只读且仅可硬删除（`If-Match` + 审计，成功后失效 `catalog` 查询），不提供第三方编辑。

### 4.2 端入口与设备档

| 入口/参数 | 行为 |
|-----------|------|
| `/` | 自动判定：触屏平板 → iPad 横/竖屏；桌面宽屏且精细指针 → PC 应用；其余 → iPhone |
| `/m` `/pad` `/pc` | 强制对应端 |
| `/manage` | 旧管理台路径：同一 SPA 内重定向到 `/admin`，并把设备档固定为 `desktop` |
| `/admin` | 管理台独立入口路由：渲染在设备壳之外，固定 `desktop` 平台档；代码随首屏构建产物加载，进入时渲染管理台壳层 |
| `?device=iphone\|ipad-landscape\|ipad-portrait\|desktop` | 显式预览档，优先级最高；写入 sessionStorage，刷新保持 |
| `desktop` | PC 应用：全屏无设备框，左侧栏 + 共享页面；`/admin` 为管理台自身壳层 |

端档只影响壳层、布局与输入方式，不改变数据契约（端无关 DTO，[B/S 架构](../browser-server-architecture.md) §5）。PC 管理台与 PC 应用都使用 `desktop` profile，跨壳层跳转统一走 `platform/usePlatformNavigate`（禁止裸 `useNavigate`，[platform-architecture](../platform-architecture.md) §跨壳层跳转）。

管理台为桌面键鼠专属：最小宽度 1024px；更窄视口展示「管理台需要桌面浏览器（≥1024px）」提示条并压缩布局（仍可继续使用），不提供移动/平板布局；不设独立最小宽度阻断页。

### 4.3 导航定义与页面状态

- `PRIMARY_NAV` 是唯一导航定义，携带图标、标签、路由与端可见性声明；角色可见性（例如非 admin 不显示管理台入口）也由该声明驱动，不由各壳层另写。角色未知（`role=null`：会话未就绪或已登录无家庭）时，带 `roles` 声明的导航与壳层入口按不可见处理，避免露出管理台/写入口。
- 设备预览切换器只在开发/演示入口显示；产品运行时不出现设备框与「概念原型」文案（视觉由设计系统约束）。
- 每个路由页面必须实现七种页面态的可达路径：loading（骨架）、ready、empty（空态+行动）、error（可读原因+重试）、offline-readonly（缓存可读、写禁用）、permission-denied（403 文案）、conflict（409 处理）；无数据时的空态不得留白或只显示占位符。

### 4.4 路由守卫

```
启动 → GET /auth/session
  ├─ checking：全屏骨架，不渲染业务壳层
  ├─ unauthenticated：受保护路由 → /onboarding?next=<encodeURIComponent(当前URL)>
  └─ ready：注入 SessionContext（user/family/member/ai/features）
        ├─ 家庭作用域门（`FamilyGate`）：已登录但 family=null（半注册/受邀前）访问业务页、/admin 深链
        │   → /onboarding?next=<当前URL> 的「创建或加入家庭」分支，不渲染 403 错误态
        ├─ 角色守卫：editor+ 才能进入写页面（/add /scan /import /new-cabinet /rooms）；
        │   viewer 进入时渲染 permission-denied + 返回，不渲染半可用表单
        ├─ /models：全体成员可读；工作台与写动作按模型作用域、管理员标志与家庭写权限显示或隐藏；
        │   /admin/models 与 /admin/library 由管理台路由守卫限定 owner/admin
        ├─ /admin 与 /trash：仅 owner/admin；其他角色渲染 permission-denied，不暴露条目数据
        ├─ 已登录且有家庭访问 /onboarding → /；已登录无家庭进入「创建或加入家庭」分支
        └─ 已登录访问 /join/:token → 显示接受邀请确认（无家庭会话用会话身份直接加入）
```

- 角色未知：会话已就绪但 `role=null`（家庭作用域缺失）时，`can()` 对 `editor`/`admin`/`owner` 等受限权限默认拒绝；`member` 与 `public` 仍放行。导航与壳层入口由同一 `roles` 声明隐藏受限项。
- 家庭作用域门只拦截已定义页面与管理台深链；认证页（`/onboarding`、`/join/:token`、`/pair`）与未知路径不拦截，避免登录/邀请自身成环。

- 401 全局处理：清空查询缓存与个人离线缓存，保留目标 URL，跳转登录；登录成功回到目标 URL（FR-103）。
- 403 全局处理：保持当前页面，写控件恢复可用状态并显示「没有权限」原因；不静默失败。
- 路由级错误边界：页面渲染异常显示可读错误 + 返回首页；不丢失已保存数据。

### 4.5 首版边界（不渲染入口）

按 ADR-138、ADR-139、ADR-141 与 [需求分析](../requirements-analysis.md) §8.1，以下能力在首版不渲染入口，也不保留指向它们的死按钮：

| 边界项 | 处理 |
|--------|------|
| 访客只读分享、`/s/:token` | 移除物品分享入口与「只读链接」文案（ADR-141） |
| 借出/归还、到期提醒 | P1 边界，不渲染入口；`lent` 仅作为只读状态展示（FR-405 在 §8.1 属 P1） |
| `borrow_due` / `seasonal` 提醒 | P1 预留枚举，首版不产生、不渲染（提醒中心只展示 low_stock/expiring/expired/inbox） |
| 模型库发布历史、目录快照、审核记录、发行记录 | 不渲染入口：模型库只保留当前状态；发布是移动当前指针、审核是 revision 当前字段、删除是硬删除、发行物是传输文件 |
| 系统模型的离线治理与只读目录工作流 | 不渲染入口：系统模型由管理员在模型库工作台创建、审核、发布、提升、删除与导入导出；不存在 Web 之外的审批、目录发布或只读治理 |
| 取消发布、下架、归档、恢复、强制删除、多版本 RuntimeProfile | 不渲染入口：已发布模型只能发布修正后的 revision 或先解绑再硬删除；环境只有一个当前 RuntimeProfile，升级经 preflight 与原子 cutover |
| 问题中心页面 | 只保留设计契约（来源/指纹/状态/保留期，见[问题中心](../backend/problem-center.md)）；当前运行面不新增独立存储/API/页面，管理台只提供只读状态/任务/存储与固定低风险操作 |
| 柜子彻底删除、清空回收站 | P1 边界，不渲染入口；柜子只支持恢复，到期由服务端保留策略清理 |
| 家庭注销 / 数据删除 | P1 边界，不渲染入口（注销请求/冷静期端点保留在契约中） |
| 多家庭切换 | 不提供切换入口；会话固定一个活动家庭 |
| 审计/任务/存储视图 | 管理台运维组提供只读/取消能力范围内的数据看板（审计查询、任务列表与取消、存储只读）；死信重试无 HTTP 端点，重试由离线数据管理 CLI 或来源视图重新发起；模型库工作台状态不进入任务看板 |
| CSV 导入 / 商品目录合并与批量导入导出 | 导入入口在 `/admin` 导入导出视图的「导入」页签（owner/admin）：本地 CSV 预检 → `POST /admin/items/import/preview` → `POST /admin/items/import/apply`，逐行结果显示；导出任务在「导出」页签。商品目录合并/批量导入导出为 P1 边界。CSV 上传仍受媒体 MIME 限制（白名单仅图片），真实 API 下需运维/CLI 提供 `fileId` 与 sha256 后调用预览/应用（DEV 预览可用本地文件） |
| 语音输入 | 找物输入框不显示麦克风入口（P2） |
| Web Push | 安装引导不承诺推送（P2） |
| 儿童模式 | 角色 `child` 仅数据兼容；不渲染儿童壳层与入口（ADR-139） |
| 扫描/GLB/USDZ/OBJ 参考 | 模型生成只接受照片/文本/联网搜索/知识（ADR-137、A6） |
| AI 补全 / 收纳建议 | P1 边界，不渲染入口；模型继续生成属于模型生成主流程，产品不提供手工模型编辑 |
| 渲染派生缓存持久化 | 首版只内存缓存；不提供缓存管理 UI |

边界能力若出现在其他文档或交互规格中，以本节与 [ui-contract-matrix.md](./ui-contract-matrix.md) §不渲染清单为准。

### 4.6 导航性能：首屏资源、路由切换与数据预热

目标：点击导航后立即进入目标页面，不出现整页「正在加载资源」或「正在加载 X」文字；路由切换不发起代码请求，只等待页面自身的数据。

| 关注点 | 实现契约 |
|--------|----------|
| 资源加载 | 入口 HTML 一次加载全部首屏代码与样式：四个 Tab、所有推入页、3D、扫码、安装、模型库与管理台代码，以及入口 CSS、图标与首屏必需静态图；字体 core 层随首屏 preload 到达，ui/ext 按文字命中的 `unicode-range` 按需加载（不参与路由切换等待）；扫码 WASM 不在首屏预载，首次进入扫码或相册解码时按需获取；页面模块不使用路由级 `lazy()`/动态 `import()`，不存在按页 chunk 登记表 |
| 路由切换 | 切换只更新 URL、React 树、转场与查询缓存；不得以代码下载、chunk 解析或模块求值作为切换前置，也不存在「页面 chunk 未就绪」的等待分支 |
| 构建合并 | 只保留 `three-vendor`、`zxing-vendor` 两个 vendor 组（`zxing-vendor` 为 zxing-wasm JS 胶水，WASM 二进制不属于 chunk）；应用与全部页面合并进入口，渲染 Worker 单独成脚本并由入口 `modulepreload`；chunk 数与字节由 §3.4 的包体门禁约束，禁止为单页拆微 chunk |
| 等待态边界 | 首屏只渲染与最终布局同形的中性骨架；已进入过页面后，路由切换不因资源等待而保留上一屏。页面数据使用静默骨架 `<PageState state="loading" silent />`，加载语义仅经 `.sr-only` 供读屏；用户主动分页的「加载更多」保留文字 |
| 数据预热 | `data/query/prefetch.ts` 只用 `QK` 工厂与 `DataSource` 读方法提前触发与页面**相同键、相同参数**的查询（Tab 固定查询、位置树、待归位/通知首屏、物品详情）。分页查询必须用 `prefetchInfiniteQuery` 保证 `{pages, pageParams}` 形状；不重算统计/权限等业务规则 |
| 图片与海报 | 不做全量图片 preload；首页不预取任何海报，仅 `/cabinets/:id` 深链由 `boot-poster.js` 注入当前柜体的单张海报；列表缩略图与详情大图按页面加载 |
| 网络门控 | `saveData`、2G/slow-2G、离线时跳过数据预热；代码加载不再有网络门控分支，因为它属于首屏入口 |
| 失败策略 | 数据预热失败一律静默（不产生未处理 rejection、不写 `console.error`）；页面自身的查询错误态仍是唯一失败出口 |

不变量：路由切换零代码请求是首屏全量加载策略的直接结果，不是额外的缓存技巧；它不改变数据形状、权限判断与页面可用性。扫码 WASM 是用户动作触发的首屏后按需资源，不属于路由切换代码请求。首屏收益必须以包体门禁和 LCP/可交互实测验证，不得用「切换很快」的口头结论替代证据。

## 5. 数据层：DataSource 与契约

### 5.1 契约消费方式

- `packages/shared/schemas` 是唯一 schema 源（ADR-150）；前端类型由 schema 生成，不从 `apps/web` 手写重复 DTO。
- DataSource 方法签名、请求/响应类型全部来自 schema；服务端响应按 schema 宽松校验（忽略未知字段），错误体按错误码注册表解析。
- 共享枚举（角色、状态、任务阶段、AI 能力、容量结构、错误码）只从 `packages/shared/enums|errors` 导入；页面不得写字符串字面量分支。

### 5.2 DataSource 接口

```ts
interface DataSource {
  auth: AuthApi;              // session / passkey / password / recovery / sessions / invite
  family: FamilyApi;          // family / members / invitations / preferences / aiUsage
  rooms: RoomsApi;
  cabinets: CabinetsApi;      // list/crud/copy/restore/scene/structure/items/revisions
  cells: CellsApi;            // containers list/create/order
  containers: ContainersApi;  // get/patch/delete/move/placement/inbox
  items: ItemsApi;            // list/get/create/update/delete/move/favorite/
                              // split/history/photos/model/restore/purge
                              // （borrow/return 为 P1 边界：端点存在，首版不封装 UI 入口）
  inventory: InventoryApi;    // inventory/logs/take/restock/adjust/threshold/repack(P1)
  lots: LotsApi;              // lots CRUD + fefoSuggestion
  catalog: CatalogApi;        // resolve / products / barcodePrepare / thirdPartyDelete
                              // （系统目录只读；家庭商品编辑/停用；第三方目录只读/删除）
  search: SearchApi;          // search / suggest
  ai: AiApi;                  // recognize / modelSuggestion / search / usage
  media: MediaApi;            // uploads begin/content/complete/get
  modelLibrary: ModelLibraryApi; // 目录/详情/revisionManifest/asset、targets/batches/runs（工作台）、
                                 // review/publish/previewConfirm/promote/delete/references；环境级 state/health、
                                 // 发行物 export/import 与 Profile preflight/cutover；
                                 // IR v2 与五视图只读消费，前端不编译、不执行 Source
  notify: NotifyApi;          // notifications / read / dismiss / readAll / clearAll / reminders
  jobs: JobsApi;              // get / cancel / events(SSE 由 data/sse 消费)
  admin: AdminApi;            // stats / items / bulk / export / jobs
  exportJobs: ExportApi;      // family export 创建/查询
  home: HomeApi;              // summary
}
```

约束：

1. 页面/feature 只依赖注入的 `DataSource`（`useDataSource()`），不直接 `fetch`；测试注入内存实现。
2. 每个方法返回**解析后的 DTO**；错误抛 `AppError`（§7），不返回 `{ok:false}` 形状。
3. 读方法支持 `{ signal, etag, timeoutMs? }` 选项用于取消、304 与单次超时覆盖；写方法统一接收 `{ ifMatch?, idempotencyKey?, timeoutMs? }`。
4. 写方法分 `write` 与 `writeIdempotent` 两个入口：需要幂等键的端点必须走 `writeIdempotent`（缺省生成 16–128 字符 key，调用方可传固定 key 复用）；`POST /family`、邀请接受、恢复码变更与账号安全写使用该入口。
5. 文件上传不经过普通 JSON 方法，由 `data/upload` 的会话状态机封装（§8.2）。

### 5.3 HTTP 实现约定

| 关注点 | 约定 |
|--------|------|
| 基路径与同源 | 业务 API 同源 `/api/v1`，`credentials: "include"`；业务请求无 CORS、无 token 存储（Cookie 为 `__Host-` HttpOnly）；媒体/模型资产 URL 由服务端下发，公开路由跨源无凭据 |
| 请求头 | 读：`If-None-Match`（有 etag 时）；写：`If-Match`（版本化资源）、`Idempotency-Key`（创建/库存/拆分/发布/上传完成/邀请接受）、`X-Request-Id`（ULID，客户端生成） |
| 响应 | `application/json`；304 复用缓存；错误 `application/problem+json` 统一转 `AppError` |
| 超时 | 普通请求默认 10s，单次调用可覆盖或关闭（上传、导入、环境级长事务），超时视为可重试网络错误；SSE 使用独立连接策略 |
| 重试 | GET/HEAD：网络错误与 5xx 重试 2 次（指数退避 + 抖动）；写：不自动重试，除非操作幂等且复用同一 `Idempotency-Key`（用户重试按钮触发） |
| 幂等键生命周期 | 用户发起操作时生成 ULID；同一操作的网络重试与用户重试复用；操作成功或放弃后丢弃；`IDEMPOTENCY_KEY_REUSED` 视为客户端缺陷并上报 |
| 版本获取 | 资源 DTO 的 `version`/`ETag` 保存在查询缓存元数据；写后以响应 `version` 更新；冲突后重取 |
| 认证失效 | `AUTH_REQUIRED`/`SESSION_REVOKED` 的 401 → 全局登录跳转；`INVALID_CREDENTIALS`/`RECOVERY_CODE_INVALID` 与认证页挑战失败就地展示；403 → 页面内权限提示；429 → 展示 `Retry-After` 与限流原因 |
| 取消 | 路由切换/参数变更通过 `AbortController` 取消未完成读请求 |

- 长操作默认超时：发行物导出/预演/preflight、CSV 导入预览与媒体上传完成为 10 分钟；发行物 apply/cutover、CSV 导入应用/回滚为 60 分钟；各调用可按 `timeoutMs` 覆盖或关闭。服务端事务预算仍是最终裁决。

### 5.4 测试与开发实现

- `InMemoryDataSource`：实现同一 `DataSource` 接口，数据来自 schema 构造的固定夹具，覆盖成功/空/错误/冲突分支；组件与 E2E 测试使用，不进入生产 bundle。
- 生产构建只注入 `HttpDataSource`；Mock 数据不得被页面直接导入（`apps/web/src/data/mock.ts` 仅作为测试夹具迁入测试目录）。
- 契约测试：以 `packages/shared` 生成 OpenAPI，对每个 DataSource 方法做「请求/响应 schema 一致」断言；错误码注册表全覆盖。

## 6. 查询缓存与失效

### 6.1 查询键

查询键由键工厂集中定义，格式为 `[资源, ...作用域, ...参数]`；页面不得手写数组键。

键工厂有两种形态：

- **带可选参数的列表键**（`QK.items.list(params)`、`QK.locations.tree(params)`、`QK.containers.list(params)`、`QK.models.list(params)`、`QK.admin.items(params)` 等）：不传参数时返回**稳定前缀**（`["items","list"]`），传参时返回完整键（`["items","list",{...}]`）。前缀是完整键的前缀，可直接作为失效过滤器；禁止把传参形态用于失效，否则只命中一个缓存分片。
- **资源身份键**（`QK.items.detail(id)`、`QK.cabinets.scene(id, detail)`、`QK.codes.byEntity(type, id)` 等）：参数是资源身份，返回完整键。

失效矩阵只引用 `QK.roots`（各资源**域根前缀**，如 `QK.roots.items`、`QK.roots.cabinet`、`QK.roots.locations`），不引用带参数的具体键。域根前缀保证一次覆盖「全部筛选组合 + 原位置 + 目标位置」；单人项目数据量小，宽根失效只标记已缓存查询，未挂载查询不产生请求。

| 键 | 作用域/参数 | 数据来源 |
|----|-------------|----------|
| `QK.session` | — | `GET /auth/session` |
| `QK.sessions` / `QK.invite(token)` | — | `GET /auth/sessions`、`GET /auth/invite/:token` |
| `QK.family` / `QK.family.members` / `QK.family.invitations` | — | `/family`、`/family/members`、`/family/invitations` |
| `QK.me.preferences` / `QK.ai.usage` | — | `/me/preferences`、`/ai/usage` |
| `QK.home.summary` | — | `GET /home/summary` |
| `QK.rooms` | — | `GET /rooms` |
| `QK.locations.tree` | `{ withContainers }` | `GET /locations/tree` |
| `QK.cabinets.list` | — | `GET /cabinets` |
| `QK.cabinet.scene(cabinetId, detail)` | `detail=summary\|full` | `GET /cabinets/:id/scene` |
| `QK.cabinet.items(cabinetId, params)` | 搜索/分组/游标 | `GET /cabinets/:id/items` |
| `QK.cabinet.revisions(cabinetId)` | — | `GET /cabinets/:id/revisions` |
| `QK.containers.list(params)` | `{ cabinetId?, inbox?, trash? }` | `GET /containers` |
| `QK.container.detail(id)` | — | `GET /containers/:id` |
| `QK.items.list(params)` | 状态/收藏/收件箱/回收站/房间/柜子/分类/标签/搜索/游标 | `GET /items` |
| `QK.taxonomy.categories` / `QK.taxonomy.tags` | 目录选项与治理列表 | `GET /categories`、`GET /tags` |
| `QK.borrows.list(params)` | 借还记录状态筛选与游标 | `GET /borrows` |
| `QK.trash.items` / `QK.trash.cabinets` / `QK.trash.containers` | `trash=1` | `GET /items?trash=1`、`GET /cabinets?trash=1`、`GET /containers?trash=1` |
| `QK.item.detail(itemId)` / `QK.item.history(itemId)` | — | `GET /items/:id`、`/items/:id/history` |
| `QK.item.inventory(itemId)` / `QK.item.logs(itemId, cursor)` | — | `GET /items/:id/inventory[/logs]` |
| `QK.item.lots(itemId)` / `QK.item.fefo(itemId)` | — | `GET /items/:id/lots[/fefo-suggestion]` |
| `QK.search.text(query, filters)` / `QK.search.suggest(q)` | — | `GET /search`、`GET /search/suggest` |
| `QK.ai.search(query)` | — | `POST /ai/search` |
| `QK.notify.list(params)` / `QK.notify.reminders` | state/kind/游标 | `/notify/notifications`、`/notify/reminders` |
| `QK.catalog.products(params)` / `QK.catalog.resolve(barcode)` | 目录查询/扫码 | `GET /catalog/products`、`GET /catalog/resolve` |
| `QK.catalog.prepare(barcode)` | 条码商品准备（只读永久缓存、商品图 fileId/尺寸/warning） | `POST /catalog/barcode/prepare` |
| `QK.ai.modelSuggestion(params)` | AI 新建模型建议（合并后的草稿名称/分类/标签） | `POST /ai/model-suggestion` |
| `QK.models.list(params)` / `QK.models.workbench(params)` | 目录：scope（system/family）/q/category/tag/游标；工作台：scope/status/q/游标 | `GET /models`、`GET /models/workbench` |
| `QK.model.detail(id)` | — | `GET /models/:id`（公开元数据、当前 revision 摘要、manageable） |
| `QK.model.revision(modelId, contentDigest)` | 精确 revision manifest 与审核材料（管理者） | `GET /models/:id/revisions/:contentDigest` |
| `QK.model.targets(modelId)` / `QK.model.references(modelId)` | 工作台 target 列表；删除前置引用清单 | `GET /models/:id/targets`、`GET /models/:id/references` |
| `QK.model.batch(batchId)` | — | `GET /model-batches/:batchId` |
| `QK.model.run(runId)` | — | `GET /models/runs/:runId`（Run 状态、阶段、等待原因、预览引用、评价摘要、错误摘要） |
| `QK.admin.library.state` / `QK.admin.library.health` | 环境级当前状态与只读健康计数 | `GET /admin/model-library/state`、`GET /admin/model-library/health` |
| `QK.admin.stats` / `QK.admin.items(params)` / `QK.admin.jobs(params)` | 排序/筛选/游标 | `/admin/*` |
| `QK.job(jobId)` / `QK.export.job(exportJobId)` | — | `GET /jobs/:id`、`GET /family/export/:exportJobId` |

说明：`QK.cabinet.revisions`、`QK.container.detail`、`GET /cells/:cellKey` 属内部只读数据（结构修订历史、容器/格位详情由场景派生），首版不渲染独立页面/入口（矩阵 §21）。

### 6.2 读策略

新鲜度按「单人自写立刻可见」设定：正确性由写后失效矩阵保证，核心可变资源额外采用**挂载即校验**作为兜底（`staleTime=0`；服务端 ETag 让校验退化为 304 小响应）。

| 资源 | 新鲜度（staleTime） | 策略 |
|------|---------------------|------|
| 会话 | 5 分钟 | 启动必取；页面聚焦不重取（401 由请求驱动）；登录/登出/角色变更后失效 |
| 家庭/成员/偏好 | 1 分钟 | 写后失效；成员变更后全量失效（权限可能变化） |
| 首页聚合 | 0（挂载即校验） | 物品/柜体/库存/提醒写后失效；回到前台时兜底校验 |
| 房间/柜子列表 | 0（挂载即校验） | 写后失效 |
| 位置树 | 0（挂载即校验） | 带内容哈希 ETag；写后失效，并由矩阵清空场景条件缓存 |
| 柜体场景 | 0（挂载即校验） | `detail=summary` 首屏，进入 3D 后取 `full`；内容哈希 ETag；写后失效并清条件缓存 |
| 物品列表/柜内列表/物品中心 | 0（挂载即校验） | 游标分页；筛选变化生成新键；写后按失效矩阵重取 |
| 物品详情/库存/批次/历史 | 0（挂载即校验） | 写后失效；历史写后失效（新事件） |
| 分类/标签目录 | 120 秒 | 低频；目录写后失效目录、物品列表与首页聚合 |
| 条码商品准备 | 0（流程内；不因聚焦重取） | 只读 POST；同一条码在一次生成内复用；只读永久缓存，不因 stale 外呼 ShowAPI；失败不阻塞创建 |
| AI 模型建议 | 0（流程内；不因聚焦重取） | 只读 POST；AI 草稿合并后取一次；失败不阻塞保存、不持久化；只在 AI 新建路径发起 |
| 借还记录 | 0（挂载即校验） | 借出/归还写后失效物品族与借还列表 |
| 搜索/找物 | 0（挂载即校验） | 相同 query 复用；不后台轮询；物品写后失效 |
| 通知/提醒 | 0（挂载即校验） | 已读/忽略后局部更新+失效 |
| 模型目录 / 模型详情 | 0（挂载即校验） | 目录按 `catalog_version` 派生 ETag 条件读；发布、预览确认、元数据修改、提升、删除、导入与 Profile 变化后失效 |
| 工作台与 revision | 0（挂载即校验） | target/batch/run 与 revision 审核状态随写操作失效；`QK.model.revision` 按精确内容缓存、不可变 |
| 管理台列表 | 60 秒 | 分页/排序由参数生成新键；写后失效 `admin` 域根 |
| 模型 Run | 实时 | 阶段与等待原因经任务事件更新；候选预览随 `QK.model.run(runId)` 更新；断线用 `GET /jobs/:id` 轮询回退（1–2s 退避） |
| 环境级模型库 | 0（挂载即校验） | 状态/健康按需重取；导入与 cutover 成功后失效模型族与状态；计划结果为会话内状态，不缓存 |
| 任务（job） | 实时 | SSE 驱动；断线用 `GET /jobs/:id` 轮询回退（1–2s 退避） |

通用规则：

1. 服务端对契约声明的聚合读（`GET /cabinets/:id/scene`、`GET /locations/tree`、`GET /items`、`GET /items/:id`、`GET /notify/notifications`、`GET /models`、`GET /models/:id`、`GET /models/:id/revisions/:contentDigest`）发送 ETag；客户端条件读用于柜体场景与模型目录/详情/revision manifest（其余资源按全量 200 读取）。`304` 刷新缓存时间而不替换数据；其余读请求不带 `If-None-Match`。
2. 条件读只在查询**未被写操作失效**时携带 `If-None-Match`：查询被失效（`isInvalidated`）时强制一次 200，避免服务端 ETag 覆盖不全时用 304 复用旧数据。
3. 页面聚焦（`visibilitychange`/`focus`）时对 `stale` 查询重取一次；应用回到前台（`visibilitychange` 可见、bfcache `pageshow`、`focus`）时兜底失效核心可变资源域根（首页/房间/位置树/柜体/场景/容器/物品/回收站/借还/通知/检索/模型库/发行链），覆盖 iOS 主屏 PWA focus 不可靠与漏失效；事件连发在 1s 内合并。重连（`refetchOnReconnect`）无条件校验。
4. 读失败且无缓存 → error 页面态；有缓存且网络错误 → offline-readonly，展示缓存 + 顶部条，不弹阻塞错误。
5. 查询缓存按家庭隔离：会话切换/登出时 `queryClient.clear()`；缓存键不需要重复携带 `familyId`（会话决定作用域）。

### 6.3 写后失效矩阵

命令成功后按下表失效（或直接以响应 DTO 更新单条缓存）；页面按失效后的读取结果呈现，不做手工拼接。矩阵实现是 `data/query/invalidation.ts`，**只允许引用 `QK.roots` 域根前缀**，并按「写域 → 依赖域」表整组失效：

- 宽根失效是正确性优先的设计：`["cabinet"]` 覆盖全部柜体场景/格位详情，物品移动后原位置与目标位置都会刷新，不依赖调用方逐 id 传参；
- 未挂载查询只标记过期、不产生请求；单人项目的数据规模让宽失效成本可忽略；
- 任何改变柜体场景内容的写（房间/柜体/容器/物品/库存/照片/模型绑定）都必须清空场景条件读缓存，否则下一次 refetch 会带旧 ETag 命中 304；
- 新增写操作必须先补矩阵与契约测试，禁止页面内手工失效或只失效详情键。

| 写域 | 失效域根前缀 | 条件缓存 |
|------|--------------|----------|
| 家庭/成员/邀请/偏好/外观 | `session`、`family`、`me`、`home` | — |
| 账号安全（密码/Passkey/会话） | `session`、`sessions`、`account`（撤销 Passkey 时加 `passkeys`） | — |
| 房间 CRUD/排序 | `rooms`、`locations`、`cabinets`、`items`、`item`、`home`、`admin`、`search`、`codes` | 清空 |
| 柜子创建/编辑/结构 apply/删除/复制/恢复 | `cabinets`、`cabinet`、`locations`、`items`、`item`、`containers`、`trash`、`home`、`admin`、`search`、`codes`、`borrows` | 清空 |
| 容器创建/编辑/删除/移动/叠放 | `cabinet`、`containers`、`container`、`locations`、`items`、`item`、`trash`、`home`、`admin`、`search`、`codes` | 清空 |
| 物品创建/编辑/移动/删除/恢复/拆分/状态/借还/绑定模型 | `items`、`item`、`trash`、`cabinet`、`containers`、`locations`、`home`、`admin`、`notify`、`borrows`、`search`、`ai.search`、`codes` | 清空 |
| 照片上传/挂接/删除/排序 | `item`、`items`、`cabinet`、`admin` | 清空 |
| 库存 take/restock/adjust/threshold | `item`、`items`、`cabinet`、`home`、`notify`、`admin`、`search` | 清空 |
| 批次增删改 | `item`、`items`、`cabinet`、`home`、`notify`、`admin` | 清空 |
| 收藏（成员级视角） | `item`、`items` | 不清（不改变场景内容） |
| 分类/标签目录写 | `taxonomy`、`items`、`item`、`home`、`admin`、`search`、`ai.search`、`codes` | — |
| 第三方目录删除（管理台） | `catalog`、`admin` | — |
| 提醒已读/忽略/清空/规则 | `notify`、`home` | — |
| 模型库写（创建/元数据/target/batch/run/审核/发布/预览确认/提升/删除） | `models`、`model`、`item`、`items`、`cabinet`、`admin`（含 `QK.models.workbench`）；内容资产与目录版本变化时清空场景条件缓存 | 清空 |
| 发行链与 RuntimeProfile（导入应用/cutover） | `models`、`model`、`item`、`items`、`cabinet`、`admin`、`admin.library`（含 `QK.models.workbench`） | 清空 |
| CSV 导入应用/回滚 | 走物品写域（含 `admin` 根） | 清空 |
| 回收站批量恢复/彻底删除 | 对应实体写域 + `trash` | 按实体域 |
| 任务状态变化 | 单条 `job`/`export.job`；未知 id 时域根 | — |

### 6.4 版本、ETag 与 409 冲突

- 版本来源：资源 DTO 的 `version`（写）与 `ETag`（读缓存）；客户端在写请求带 `If-Match: W/"<version>"`。
- **聚合读的 ETag 必须是内容哈希，且覆盖全部内容来源**：
  - 柜体场景（`GET /cabinets/:id/scene`）：对响应正文（排除每次请求生成的 `generatedAt`）做 SHA-256 内容哈希。覆盖柜体属性/版本、房间名、格位容量、容器（名称/类型/颜色/容量/隔板/叠放/位置）与物品（名称/位置/状态/数量/模型绑定）——这些内容变化大多不更新 `cabinets` 行，若 ETag 只取柜体版本会误判 304；
  - 位置树（`GET /locations/tree`）：对响应正文做内容哈希；禁止用 JSON 长度做 ETag 输入（等长改名会碰撞成 304 旧树）；
  - 模型目录（`GET /models`）：`W/"catalog-<catalogVersion>-<predicateHash>"`，其中谓词包含作用域、搜索、分类、标签与家庭身份；发布、元数据修改、提升、删除、导入与 Profile 变化都会推进目录版本号；
  - 模型详情：`W/"model-<version>-<currentRevisionDigest>"`；revision manifest：`W/"rev-<contentDigest>"`；模型资产：`W/"<sha256>"` 且 `immutable`；
  - 单资源版本化 ETag（`W/"<version>"`）仅用于带版本写语义的资源。
- 客户端条件读安全规则：只有查询未被写操作失效时才携带缓存 ETag；写后失效矩阵同时清空场景条件缓存。二者共同保证「写后重取一定拿到 200 新内容」，而不是 304 旧数据。
- 收到 `409 CONFLICT`：保留本地草稿；展示冲突对话框「家人刚修改过」+ 当前资源摘要 + 「重新加载」/「保留我的修改（重做）」；选择重做时基于服务端当前版本重放一次（不自动合并，ADR-108/[B/S 架构](../browser-server-architecture.md) §7.5）。
- 结构 apply 冲突：展示当前柜体版本与结构修订，刷新结构后由用户重新确认迁移预览。
- 缺少 `If-Match`（428）视为客户端缺陷：提示刷新并上报监控；不自动补发。
- 容量不产生冲突/错误：服务端响应只有 `capacity` 展示值（ADR-131）；前端不因容量阻止、不显示「已满 409」。

### 6.5 SSE、轮询与刷新

- SSE 只承载任务/导出/模型生成进度与终态（ADR-147、[data-and-api.md](./data-and-api.md) §SSE）。业务数据不做失效推送。
- 事件：`progress`（`jobId/status/stage/progress/message`）、`done`（终态与产物引用）、`error`（错误码/阶段/消息）；心跳为注释行。
- 客户端按 `Last-Event-ID` 续传；SSE 连接失败降级为 `GET /jobs/:id` 轮询（1–2s 退避），终态后关闭连接；页面离开后释放。
- 任务 `stage` 到前端步骤的映射表集中定义在 `features/jobs/stages.ts`（模型六阶段为创作/校验/编译/渲染/评价/草稿，另含识别、导出等任务阶段），UI 不自行解释字符串。
- 多端读刷新：窗口聚焦重取 + 下拉刷新 + 版本号/ETag 驱动；不引入第二套推送同步协议。
- 前台恢复兜底：`visibilitychange`（可见）、`pageshow`（bfcache 恢复）与 `focus` 三路事件在 1s 窗口内合并，兜底失效核心可变资源域根；会话/家庭/安全区/管理台不参与。离线时跳过（写本身被拒绝，读由离线态处理）。

### 6.6 离线只读缓存

| 项 | 设计 |
|----|------|
| 缓存范围 | SW 安装时预缓存应用壳（入口文档、manifest 与品牌图标）；首屏 JS/CSS 与静态资源由入口加载后进入同源运行时 cache-first；字体与扫码 WASM 的跨源 CDN 响应同样 cache-first；缩略图与 Clay IR 使用运行时缓存（内容寻址、LRU 上限）。业务 API **不经 SW 缓存**（[B/S 架构](../browser-server-architecture.md) §9.3） |
| 离线读 | 查询缓存持久化到 IndexedDB（最近成功的只读快照，按查询键，最多保留 7 天或 200 条）；断网时优先展示缓存并标记 `offline-readonly` |
| 离线写 | 一律禁用：写按钮显示禁用+原因「离线时只能查看」；不排队、不静默失败、不做离线合并（C-06、E2E-7） |
| 会话与隐私 | 登出/401/家庭切换时清空查询缓存、IndexedDB 快照与最近搜索；共享设备风险在隐私说明披露 |
| 恢复联网 | 重连后重取当前页面 `stale` 查询；版本冲突按 §6.4 处理 |
| 版本更新 | SW 检测新版本 → 顶部提示「有新版本，刷新后生效」；用户确认后 `skipWaiting` 并刷新；已加载页面在刷新前保持可用 |

## 7. 状态分层与边界

### 7.1 四类状态

| 状态 | 归属 | 生命周期 | 示例 |
|------|------|----------|------|
| 服务端状态（查询缓存） | TanStack Query | 按查询键失效/重取/持久化 | 会话、首页聚合、场景、物品详情、库存、通知、任务、模型 Run、模型库与发行链状态 |
| UI 状态 | Zustand `useUiStore` | 会话/页面级，可持久化非业务偏好 | Sheet 开关、选中格位、抽屉/开门态、设备预览档、命令面板、折叠分组 |
| 表单与草稿 | 组件局部 + `sessionStorage`（草稿恢复） | 编辑期到提交/放弃 | 添加物品、柜子结构编辑、模型 target 表单参数 |
| 3D 场景状态 | 渲染层内存 | 页面级，离开释放 | 几何、材质、相机、动画时钟 |

**不变量**：服务端状态不进 UI store；UI 状态不进查询缓存；两者都不写入 SW 缓存。页面从查询缓存取业务数据，从 UI store 取交互状态，二者在组件层组合。

### 7.2 状态归类规则

| 状态内容 | 权威归属 | 读写方式 | 不得放入 |
|----------|----------|----------|----------|
| 物品/柜子/容器/库存/模型/任务等业务实体 | 服务端 | `features/*/queries.ts` 读、`mutations.ts` 写；成功后按失效矩阵刷新 | UI store、mock、localStorage |
| 格位、叠放、容量、路径、待归位等派生结果 | 共享纯函数或服务端 DTO | 只读消费；用于表单预检与展示 | 可写状态、查询缓存的写路径 |
| 外观/AI 开关 | 家庭设置（服务端） | `PATCH /family`；收藏走成员级 `isFavorite` | localStorage 业务副本 |
| 个人偏好（最近搜索、通知静音、减少动态） | 服务端 `me/preferences` 或家庭设置 | 对应端点 | 查询缓存之外的业务副本 |
| 设备预览档、表格密度、折叠分组、列表模式 | 本机 | sessionStorage/localStorage，纯客户端 | 服务端实体、权限结果 |
| 表单未提交内容 | 页面组件/草稿 | 提交前本地；冲突时保留 | 查询缓存（不得先写缓存再提交） |
| 筛选/排序/分页/导出 | 服务端 | 参数驱动查询键；服务端执行 | 页面内全量计算 |

### 7.3 UI store 边界

`useUiStore` 只允许存放：导航与浮层状态（当前 Sheet、命令面板、返回栈辅助）、页面选择（选中物品/格位/容器、多选集合、Inspector 切换）、3D 交互态（开门、抽屉、打开容器、相机预设、动画是否已播放）、纯本机偏好（设备预览档、管理台密度、折叠分组、列表视图模式）。禁止存放：任何服务端实体、权限判定结果、容量占用、待归位列表。

## 8. 认证、会话、家庭与权限

### 8.1 会话引导

```
App 启动 → 注入 DataSource/QueryClient → GET /auth/session
  checking：渲染全屏启动骨架（不渲染 TabBar/路由内容）
  ready：写入 SessionContext；开始预取首页聚合 + PRIMARY_NAV 可见性
  unauthenticated：路由守卫跳转 /onboarding?next=<当前URL>
```

- 会话 DTO 提供：user、family（含 role）、`features{aiEnabled,aiAvailable,catalogEnabled,modelStudio}`；成员级 AI 可用性以成员列表 `aiEnabled` 为准；前端不自行拼接权限。
- 会话检查遇到 5xx/网络/解析失败（非 401）时不清空本地快照：有快照继续以只读会话渲染并按 0.4/0.8/1.6s 退避重验；没有快照时仍进入登录页，重试成功后自动恢复。明确 401 才清快照并跳登录。
- 安装版 PWA 与浏览器标签页存储隔离：首次打开无会话时进入登录并保留目标 URL（FR-103）；登录后回到 `next`。
- 所有请求由 Cookie 认证，前端不持有 token；登出调用 `POST /auth/logout` 后清空查询缓存与个人离线数据。

### 8.2 认证流程（`/onboarding`）

| 流程 | 交互 | 契约 |
|------|------|------|
| Passkey 登录 | 页面就绪预取挑战 → 点击处理器内同步 `navigator.credentials.get` → `finish` 换取会话；挑战失效时提示显式重新发起，不自动 `begin` | `POST /auth/passkey/begin|finish` |
| Passkey 注册（首次引导） | 输入显示名 → `begin`（部署无家庭时 bootstrap）→ `navigator.credentials.create` → `finish`（`family=null`）→ 创建家庭并成为 owner。finish 成功即注入会话；建房失败保留会话与恢复码，只重试建房（同一幂等键；409 `FAMILY_EXISTS` 视为已提交并刷新会话）或改用邀请，不重放注册 | `POST /auth/register/begin`、`POST /auth/register/finish`、`POST /family` |
| 已登录无家庭 | 注册 finish 后建房失败、受邀前或家庭关系已清空：进入「创建或加入家庭」分支，提供创建家庭（幂等重试）与邀请链接入口；`BOOTSTRAP_CLOSED` 时仅保留邀请；不展示注册/密码分支 | `POST /family`、`POST /auth/invite/:token/accept` |
| 邀请加入 | `/join/:token` 预校验家庭名/角色/有效期 → 预览有效时预取注册挑战 → 提交时在点击手势内注册 Passkey → 接受邀请 → 进入家庭；已登录无家庭会话确认后只发空 body（不要求密码），同一 token 重试复用幂等键 | `GET /auth/invite/:token`、`POST /auth/invite/:token/accept` |
| 密码兜底 | 账号 + 密码登录；失败提示统一文案，错误次数限流提示 | `POST /auth/login/password` |
| 恢复码 | 输入登录标识 + 恢复码 + 新密码完成重置；消费一组、吊销其他会话并签发新会话。轮换在家庭 → 数据与安全，需当前密码或一组未使用恢复码验证；界面不提供无二次验证的轮换入口 | `POST /auth/recovery/change`、`POST /auth/recovery-codes/rotate` |
| PC 扫码登录 | PC 展示服务端二维码 PNG、用户码与倒计时，每 5 秒轮询；手机 `/pair` 读取 fragment 中的 secret 与用户码，核对 PC 上下文后 Passkey UV 批准；相机不可用时切换用户码输入，经 `claim` 定位同一票据；批准后 PC 轮询取得会话并跳转 `?next=`；拒绝/过期/已消费/限流/离线分别显示可执行文案 | `POST /auth/pair/start`、`GET /auth/pair/status/:pairId`、`POST /auth/pair/inspect`、`POST /auth/pair/claim`、`/auth/pair/approve`、`/auth/pair/deny` |
| 引导注册 | 仅部署尚无家庭时：`register/begin` 返回 `bootstrap=true`（免邀请）→ `register/finish`（`family=null`）→ 创建家庭并成为 owner。已有家庭且无邀请时 `begin` 返回 403 `BOOTSTRAP_CLOSED`；受邀用户不走引导注册，而是通过 `/join/:token` → `POST /auth/invite/:token/accept` 完成注册/加入 | `POST /auth/register/begin|finish`、`POST /family`、`POST /auth/invite/:token/accept` |
| 会话重建 | 401 或安装版首次打开时引导重新登录；已登录设备继续有效 | `GET /auth/session` |
| 设备管理 | 家庭设置「安全」区列出会话（设备/时间/当前），可吊销其他会话 | `GET /auth/sessions`、`DELETE /auth/sessions/:id` |

- WebAuthn 选项（`challenge`、`rpId`、`allowCredentials`）由服务端返回、客户端原样透传；不自行构造。
- 进入注册/登录主路径前预检 `window.isSecureContext`、HTTPS（或本机回环）与 `window.PublicKeyCredential`；不满足时不调用认证器，展示「换用 HTTPS 正式域名/新版浏览器」等可操作文案，密码、恢复码与邀请入口保持可用。
- 认证挑战 TTL 为 5 分钟，客户端预取超过 4 分钟或已消费即丢弃；页面只在用户显式「重新发起验证」时重新 `begin`，失败路径不自动循环。
- 恢复码只在生成时展示一次，提示抄写；刷新或关闭后无法再次查看；界面不显示剩余数量。无密码账号设置密码或轮换恢复码只能用一组未使用恢复码验证，恢复码全部丢失后无法自助设置密码或轮换。
- 认证页面不渲染 TabBar；错误显示在表单内联位置，不弹全局 toast。
- 首次家庭创建：Passkey 注册完成后进入「创建家庭」（家庭名 + 时区）；服务端创建家庭并把当前成员设为 owner。

### 8.3 权限与只读态

角色权限（ADR-139；`child` 仅数据兼容，不暴露首版 UI）：

| 能力 | owner | admin | editor | viewer |
|------|-------|-------|--------|--------|
| 读取全部页面与数据 | ✓ | ✓ | ✓ | ✓ |
| 收藏（成员级，与编辑权限无关） | ✓ | ✓ | ✓ | ✓ |
| 添加/编辑/移动/删除物品、柜子、收纳盒结构 | ✓ | ✓ | ✓ | 禁用+原因 |
| 库存操作、批次 | ✓ | ✓ | ✓ | 禁用+原因 |
| 借出/归还（P1 边界） | 不渲染 | 不渲染 | 不渲染 | 不渲染 |
| 房间管理、结构编辑、模型生成/继续/检查/预览确认 | ✓ | ✓ | ✓ | 禁用+原因 |
| 家庭模型创建/生成/预览确认/发布/删除（本家庭） | ✓ | ✓ | ✓ | 不可见 |
| 系统模型管理与发行链（创建/审核/发布/提升/删除/导入导出/Profile 切换） | ✓ | ✓ | 不可见 | 不可见 |
| 邀请成员、改角色/移除 | ✓ | ✓ | 不可见 | 不可见 |
| 家庭设置、AI 可用性、导出家庭数据 | ✓ | ✓ | 只读展示 | 只读展示 |
| 回收站彻底删除 | ✓ | ✓ | 不可见 | 不可见 |
| PC 管理台 | ✓ | ✓ | 无权限页 | 无权限页 |

- 只读成员看到禁用控件 + 一句原因（统一口径第 17 条「权限态」），不隐藏入口；提交时若服务端仍返回 403（会话角色变化），展示权限提示并失效会话。
- 角色授予规则：admin 只能授予 editor/viewer，`admin` 角色仅 owner 可授予；owner 不可降级/移除（须先转移所有权）；最后 owner 不可降级/移除。
- 收藏是成员级能力（含 viewer），不属于编辑权限；`PATCH /items/:id/favorite` 对所有成员开放。
- 权限判定统一走 `useCan(action)`（读会话 + 共享权限矩阵），页面不得手写角色字符串比较。
- 只读态同样适用于离线：离线时所有写控件禁用，与角色无关（§6.6）。

## 9. 错误、冲突、降级与空态

### 9.1 错误模型

所有 HTTP 错误按 `application/problem+json` 解析为 `AppError`：

```ts
interface AppError {
  code: string;            // packages/shared/errors 注册的稳定错误码
  status: number;          // HTTP 状态
  title: string;           // 服务端标题（兜底）
  detail?: string;         // 服务端说明（不直接展示给用户）
  requestId?: string;      // 排查关联
  fieldErrors?: { path: string; message: string }[];   // 422 字段级
  current?: unknown;       // 409 当前资源摘要
  currentVersion?: number; // 409 当前版本
  remaining?: number;      // 库存不足等上下文
  requested?: number;
  fallback?: string;       // 可降级能力的原因枚举
  retryAfter?: number;     // 429
  challengeState?: ChallengeState; // 仅 401 AUTH_CHALLENGE_INVALID；决定是否自动换新挑战
}
```

- 401 语义细分：只有 `AUTH_REQUIRED`/`SESSION_REVOKED` 触发全局清会话；`INVALID_CREDENTIALS`/`RECOVERY_CODE_INVALID` 作为表单错误就地展示，不把用户踢回登录页；认证页的 `AUTH_CHALLENGE_INVALID` 按表单错误处理。
- 完整错误码与文案 key 见 [data-and-api.md](./data-and-api.md) §8；前端按 `code` 映射中文文案，不解析 `detail`，不向用户展示内部错误；错误映射表必须覆盖注册表全部 code，不得出现未注册码分支。
- 未知错误码统一显示「操作没有完成，请重试」+ requestId（可复制），并上报监控；禁止静默吞错。
- 成功响应（200/202）中的 `warnings[]` 必须可见但不阻断，展示位置由警告码的作用域决定（唯一来源 `apps/web/src/data/http/warning-scope.ts`）：标签渲染类（`LABEL_TEXT_TRUNCATED`/`LABEL_TEXT_HIDDEN`/`LABEL_FONT_TOO_SMALL`/`LABEL_FAMILY_NAME_VISIBLE`）只在标签编辑器、标签 Sheet 与批量打印的校验清单内联；柜体结构类（`CAPACITY_CHANGE`/`STACK_STABILITY`/`READABILITY`）只在柜体结构编辑与结构迁移摘要 Sheet 内联；模型资产缺失或 RuntimeProfile 不符以明确不可用状态表达，不通过 warning 静默降级；只有跨功能区、操作已成功、低风险且不指向单一可编辑表面的服务降级提示（`CATALOG_DEGRADED`、`AI_DEGRADED`）允许进入全局轻提示。未登记的警告码不展示，不得进入全局通道。

### 9.2 错误码到 UI 的映射（节选）

| 错误码 | HTTP | UI 位置 | 处理 |
|--------|------|---------|------|
| `AUTH_REQUIRED` / `SESSION_REVOKED` | 401 | 全局 | 清缓存、跳登录、保留目标 URL |
| `INVALID_CREDENTIALS` | 401 | 登录表单 | 统一「登录标识或密码不正确」；不区分账号是否存在 |
| `AUTH_CHALLENGE_INVALID` | 401 | 认证页内联 | 「验证已失效，请重试」；仅 `challengeState` 为 `not_found`/`expired`/`consumed`/`purpose_mismatch`（或旧服务端缺省）时自动换新挑战重试一次；`verify_failed`/`credential_duplicate` 不自动重试；同一页面连续失败 2 次后停止自动重发，保留手动重试/返回登录/恢复码出口与错误码、请求 ID |
| `RECOVERY_CODE_INVALID` | 401 | 恢复码表单 | 「恢复码不正确或已使用」，保留输入允许重试 |
| `INVALID_CURSOR` | 400 | 列表页 | 丢弃当前游标、回到首屏重取（客户端不应构造游标） |
| `FORBIDDEN` | 403 | 页面/表单 | 权限提示；失效会话权限；不禁用页面其余内容 |
| `NOT_FOUND` | 404 | 页面 | 空态「内容不存在或已删除」+ 返回；不显示跨家庭存在性 |
| `VALIDATION_FAILED` | 422 | 字段内联 | 按 `fieldErrors.path` 定位字段并聚焦第一个错误 |
| `PHOTO_LIMIT_EXCEEDED` | 422 | 照片管理内联 | 说明照片合计 ≤10（含主图），保留已上传照片 |
| `CONFLICT` / `STRUCTURE_CONFLICT` | 409 | 冲突对话框 | 展示当前值与版本；重新加载/保留草稿重做（§6.4） |
| `PRECONDITION_REQUIRED` | 428 | 全局 | 视为客户端缺陷：刷新后重试并上报 |
| `IDEMPOTENCY_KEY_REUSED` | 409 | 全局 | 提示操作已提交；重取结果；上报 |
| `STOCK_INSUFFICIENT` | 409 | 库存卡内联 | 展示 `remaining/requested`，刷新库存后重试 |
| `STOCK_CONFLICT` | 409 | 库存卡内联 | 展示服务端当前库存，要求用户确认后重做 |
| `LOCATION_INVALID` | 422 | 位置选择器 | 刷新位置树，重新选择 |
| `ITEM_NOT_SPLITTABLE` | 422 | 集合适配入口 | 说明库存型物品不可拆分；刷新物品 |
| `INVITE_INVALID` | 410 | 邀请页 | 明确过期/用尽/撤销；提供登录或联系管理员 |
| `BARCODE_INVALID` / `BARCODE_SYMBOLOGY_UNSUPPORTED` | 422 | 扫码输入内联 | 说明原因，允许重新输入 |
| `UNSUPPORTED_FORMAT` / `PAYLOAD_TOO_LARGE` | 415/413 | 上传项内联 | 说明限制，允许重新选择 |
| `RATE_LIMITED` / `QUOTA_EXCEEDED` | 429 | 页面/对话框 | 展示 `Retry-After` 与配额说明；AI 请求降级到关键词 |
| `FAMILY_EXISTS` / `LAST_OWNER_REQUIRED` / `BOOTSTRAP_CLOSED` | 409/403 | 家庭设置/注册 | 说明已属家庭 / 需保留 owner / 引导注册已关闭（改走邀请） |
| `FAMILY_DELETION_PENDING` | 409 | 全局 | 家庭处于注销冷静期，写操作禁用并说明 |
| `UPLOAD_STATE_INVALID` / `STORAGE_FULL` | 409/507 | 上传项 | 说明可重试/存储已满，要求释放空间 |
| `MODEL_VALIDATION_FAILED` / `MODEL_GENERATION_FAILED` / `MODEL_BUDGET_EXCEEDED` / `MODEL_REFERENCE_UNSUPPORTED` / `MODEL_ASSET_INVALID` | 422/429/415 | 模型生产与预览 | Run 面板失败卡：阶段+脱敏原因；评价不可用显示「检查未完成」并允许重试检查；资产不完整时预览与发布明确不可用；`MODEL_BUDGET_EXCEEDED` 按「执行时长/调用次数预算」解释，预算终止后只能发起新 Run |
| `MODEL_TARGET_CONFLICT` / `MODEL_RUN_NOT_CANCELABLE` / `MODEL_REVIEW_CONFLICT` | 409 | 模型库工作台 | 指向当前运行、刷新状态或重新加载审核材料；不重复提交、不重复取消 |
| `MODEL_REVISION_NOT_PUBLISHABLE` / `MODEL_NOT_PROMOTABLE` / `MODEL_SCOPE_INVALID` | 409/422 | 模型库发布与提升 | 列出未满足项（未审核通过 / RuntimeProfile 非当前值 / 资产缺失 / 前置不满足）；刷新当前指针与作用域后重试 |
| `MODEL_IN_USE` | 409 | 模型硬删除 | 展示引用清单（绑定数、活跃 target/run 数）与去解绑/取消运行出口；不提供强制删除 |
| `MODEL_RELEASE_INVALID` / `MODEL_RELEASE_CONFLICT` / `MODEL_RELEASE_PLAN_STALE` / `MODEL_RELEASE_LOCKED` | 422/409 | 发行链导入 | 预演逐项原因；冲突整包失败；计划过期重新预演；库被占用稍后重试 |
| `MODEL_PROFILE_PREFLIGHT_GAP` / `MODEL_PROFILE_PLAN_STALE` | 422/409 | 发行链 RuntimeProfile | 缺口按类型列出并阻塞切换；计划过期重新 preflight |
| `JOB_NOT_CANCELABLE` | 409 | 任务 | 说明任务已终态，刷新任务状态 |
| `AI_UNAVAILABLE` / `CATALOG_UNAVAILABLE` | 503 | 内联提示 | 降级路径（§9.4），不阻塞主流程 |
| `NOT_READY` | 503 | 全局 | 「系统正在准备，请稍后重试」+ 自动重试一次 |
| `INTERNAL` | 500 | 全局 | 通用失败 + requestId；可重试 |

**不存在的错误**：任何容量相关错误码。容量溢出只通过 `capacity.over` 展示提示（ADR-131）；不得出现「已满 409」「容量不足」错误路径。

### 9.3 网络、超时与离线

| 场景 | 行为 |
|------|------|
| 普通请求超时（默认 10s；上传与长事务按端点配置） | 视为网络错误；有缓存则显示缓存 + 顶部「连接不稳定，显示上次内容」；无缓存则 error 页面 + 重试 |
| 完全离线 | 顶部细条「离线 · 只读」；写按钮禁用并解释；已缓存页面可读；不自动轮询 |
| 恢复联网 | 重取当前页面 stale 查询；若服务端版本变化且本地有未提交草稿，进入冲突流程 |
| 5xx | 自动重试一次（GET）；仍失败显示 error 页面；写操作不自动重试 |
| 请求被取消 | 不提示、不记录错误（路由切换导致） |

### 9.4 降级策略

| 能力 | 降级触发 | UI 表现 |
|------|----------|---------|
| AI 找物 | 家庭关闭 / 成员不可用 / 配额耗尽 / 超时 / `mode=keyword` | 结果页顶部内联「AI 暂时不可用，已用关键词搜索」；仍展示普通结果；不阻断 |
| AI 识别（拍照填表） | 识别失败/超时/不可用 | 表单进入「手动填写」并保留照片；提示原因；不阻塞保存。条码分支只有拿到商品图才请求视觉识别，无图只做目录预填 |
| AI 模型建议 | 无匹配/低于阈值/请求失败 | 表单不预选模型，保存继续；请求失败不写成空建议；成功阶段不自动绑定，用户可手动选择 |
| AI 生成（模型） | 任务失败/预算耗尽 | Run 面板显示阶段与错误摘要；工作内容已清理，重试是同一模型新建 target 与 run，不覆盖原记录；原当前指针与物品绑定保持不变 |
| 商品目录/条码商品弹窗 | 第三方关闭/超时/未收录/请求失败 | 弹窗保留重绘条码，提供「手动生成物品」；不提供再次查询；确认或手动生成都进入 `/add`，AddItem 不调用 ShowAPI |
| 上传 | 网络中断/服务端拒绝 | 上传项显示失败原因 + 重试/取消；不假装成功 |
| 导出 | 任务失败/过期 | 任务状态可读 + 重新导出；下载链接过期时提示重新生成 |
| 3D 模型加载 | 精确绑定内容缺失/版本不兼容/资产损坏 | 显示明确的模型不可用状态并提供重新生成或选择其他可用模型入口；不得回退旧 revision 或占位模型 |
| SSE | 连接失败 | 自动轮询任务状态；不显示为错误页 |

降级必须显式：不把降级结果伪装成完整能力；提示中说明当前模式（如「仅关键词匹配」）。

### 9.5 加载、空态与骨架

| 状态 | 规范 |
|------|------|
| loading | 首次进入页面使用与最终布局同形的骨架（卡片/列表行/表格行），避免布局跳动；局部刷新用行内 spinner，不用整页骨架 |
| ready | 正常内容；SSE/后台重取用顶部细条「同步中」，不覆盖内容 |
| empty | 图标 + 一句事实 + 一个行动按钮（交互规格 §3）：如「还没有物品」+「添加物品」；空态不得包含假数据 |
| error | 标题句 + 可读原因 + 重试；不影响导航 |
| offline-readonly | 缓存内容 + 顶部细条 + 写操作禁用 |
| permission-denied | 说明所需角色 + 返回；不渲染半可用表单 |
| conflict | 当前值与版本 + 两个动作（重新加载/保留并重做） |

## 10. 写路径、幂等与上传

### 10.1 命令封装

每个写操作经 `features/<feature>/mutations.ts` 封装，统一执行：

```
用户操作 → 本地预检（共享 schema/纯函数，可失败即提示）
        → 生成/复用 Idempotency-Key（如需）
        → DataSource 写方法（带 If-Match/幂等键/取消信号）
        → 成功：用响应 DTO 更新相关单条缓存 + 按 §6.3 失效
        → 失败：AppError 映射（§9）；保留表单/草稿；不失效缓存
```

- 写方法的 `onMutate` 只允许对 §10.2 允许的乐观操作；其余显示按钮级 submitting（禁用 + 进度），页面态保持 ready。
- 破坏性操作（删除、彻底删除、结构 apply、批量删除、模型发布/预览确认、发行物导入应用、RuntimeProfile 切换、导出）必须二次确认，确认文案说明影响范围与可逆性。
- 所有写成功后以服务端返回的 `version` 更新本地缓存；不得用客户端时间或自增号伪造版本。

### 10.2 幂等、版本与批量

| 类别 | 要求 |
|------|------|
| 创建类（物品、柜子、容器、结构 apply、邀请接受、模型创建/target/batch/run 启动/继续/检查/取消/审核/发布/预览确认/提升/删除、发行物导入应用/Profile cutover、家庭导出、管理台导出、上传完成、批量） | `Idempotency-Key` 必填；重试复用同一键；成功后丢弃（逐端点必填表见 [data-and-api.md](./data-and-api.md) §7.17 与[模型库实现级详细设计](./model-library.md) §11.6） |
| 库存类（take/restock/adjust） | `Idempotency-Key` + `If-Match`；禁止自动重试 |
| 可并发编辑（物品、柜子结构、容器、批次、提醒规则） | `If-Match` 必填；409 进入冲突流程 |
| 集合拆分、结构 apply、模型库删除/导入应用/Profile cutover、邀请接受、批量操作 | `Idempotency-Key`；逐项结果显示或整包全成/全败 |
| 批量操作 | 响应返回逐项结果 `{index, itemId, ok, code?, message?, version?}`；部分成功时展示成功/失败分组，不回滚已成功项（契约见 data-and-api §7.16 BulkItemsResponse） |
| 乐观更新 | 仅允许收藏、模型颜色/缩放/朝向、外观偏好、列表排序 pending 态；库存、移动、删除、结构、拆分、发布不可乐观 |

版本号来源与冲突处理见 §6.4。写操作不做离线排队（C-06）。

### 10.3 上传状态机

照片与模型参考源统一走上传会话（首版流式 PUT；分片为 P1 边界，不渲染分片进度）。条码商品图不由客户端上传，由 `POST /catalog/barcode/prepare` 返回的 `imageFileId` 直接加入照片序列。客户端状态：

```
idle → selecting（图片 WebP 规范化 + 本地预检）→ creating（POST /media/uploads）
     → uploading（PUT /media/uploads/:id/content，XHR/fetch 流上传，显示进度）
     → completing（POST /media/uploads/:id/complete）
     → processing（服务端规范化/缩略图；可轮询 job 或使用返回状态）
     → done（拿到 fileId）
     ↘ failed（网络/4xx/5xx）：显示原因 + 重试（复用上传会话）/ 取消
```

| 规则 | 说明 |
|------|------|
| 文件用途（kind） | `item_photo`（物品照片）、`room_cover`（房间封面）、`cabinet_photo`（柜子封面）、`avatar`；模型生成的参考图使用 `reference_source` 且必须带 `referenceContext=model_generation`（每模型 ≤4 张） |
| 本地图片规范化 | 会话创建前统一转 WebP（q≈0.82、长边 ≤2560）：相册原图等比缩小不裁切；相机产物保持 1:1；已合规 WebP 原样通过。浏览器不支持 WebP 编码或解码失败时保留原文件并由服务端规范化，不伪装为 WebP |
| 本地预检 | 规范化后的类型白名单（jpeg/png/webp/avif；HEIC/HEIF 首版不支持，选择时提示转换为上述格式）、单文件大小上限（图片 ≤100MB）、空文件；失败立即提示。像素上限由服务端解码校验（单边 ≤12000、总数 ≤6000 万像素） |
| 进度 | 前台可见；切后台/锁屏提示可能中断；首版流式上传（`mode=api_stream`），分片/续传为 P1 边界 |
| 超时 | 内容写入按无进度计时（默认 60 秒，进度事件重置计时器），不设总时长上限；创建/完成请求使用各自请求超时；服务端上传会话 TTL 为 1 小时 |
| 并发 | 同一物品多张照片串行或限制并发 2；每项独立状态，不因一张失败阻塞其余 |
| 失败 | 不自动重试；用户可重试/取消（`POST /media/uploads/:id/abort`）；已上传成功的照片保留 |
| 派生状态 | `complete` 返回 `derivativeJobId`（非空）时先展示原图占位，经 `GET /jobs/:id/events` 跟踪缩略图任务，完成后刷新图片 |
| 隐私 | 客户端转 WebP 以降低流量并移除元数据；服务端最终规范化并去 EXIF/GPS，不依赖客户端声明 |
| 清理 | 取消上传调用 abort；客户端不保留本地原图副本 |

### 10.4 照片与物品关联

- 物品照片模型：照片总量 ≤10 张（含主图：1 张主图 `sortOrder=0` + 最多 9 张附图）；`GET /items` 列表返回主图 `url/thumbUrl`，详情返回全量。
- 条码商品图由 `POST /catalog/barcode/prepare` 下载为媒体文件，固定作为物品照片最后一张：用户拍照/相册上传的照片排在它前面；商品图可删除；与用户照片合计不超过 10 张（已有商品图时用户照片最多 9 张，用户已满 10 张时商品图不加入并给说明）。下载失败不阻塞创建，只返回 warning 并继续使用用户照片。
- 添加/编辑物品：先上传拿 `fileId`，创建时提交 `photoFileIds`（第一张为主图）；编辑时用 `POST /items/:id/photos`、`PATCH /items/:id/photos/:photoId`（排序/设主图）、`DELETE /items/:id/photos/:photoId`。
- 删除主图：若仍有附图，服务端自动把最小 `sortOrder` 提升为主图；前端以响应结果刷新，不本地猜测。
- 列表/卡片只消费服务端缩略图 URL（ADR-148）；URL 为同源受保护内容，`<img src>` 可直接携带会话 Cookie，无需 blob 下载。详情页与 3D 场景才创建 WebGL。

## 11. P0 流程的数据流

### 11.1 库存、批次与盘点

| 交互 | 数据流 | 失败/边界 |
|------|--------|-----------|
| 库存卡 | `GET /items/:id/inventory` 展示 total/remaining/unit/lowThreshold；低于阈值显示「该补货了」 | 无库存语义物品不显示库存卡 |
| 取用/补货 | 输入数量（默认 1；补货按包装推荐量）→ `POST .../take|restock`（幂等键+If-Match）→ 更新库存与流水 | 超量 409 `STOCK_INSUFFICIENT`；并发 409 `STOCK_CONFLICT` |
| 盘点 | 输入实盘数 + 备注 → `POST .../adjust` → 返回差异流水 | 与当前相同则提示无需调整 |
| 阈值设置 | 库存卡「设置补货线」→ `PATCH /items/:id/inventory {lowThreshold}` | 权限 editor+ |
| 批次 | 物品详情「批次」区：列表（批次号/到期日/数量/备注）→ 增删改 `GET/POST/PATCH/DELETE /items/:id/lots`；所有物品可填（ADR-140） | 库存型物品 remaining 由批次汇总；非库存型仅记录信息，不触发低库存 |
| FEFO 建议 | 取用时请求 `GET .../lots/fefo-suggestion`，展示建议批次与原因；用户可选择其他批次 | 只建议，不自动扣减 |
| 流水 | `GET .../inventory/logs` 游标分页；最近 5 条在详情卡内 | 分页加载更多；操作者与时间为服务端值 |
| 临期/过期 | 由提醒中心与首页 reminders 展示；详情页批次徽标 | 只展示，不自行计算阈值（服务端派生） |

### 11.2 待归位收件箱（`/inbox`）

- 读：`GET /items?inbox=1` 与 `GET /containers?inbox=1`；计数来自 `GET /home/summary.counts{inboxItems,inboxContainers}`。
- 分组：物品（无有效放置）/收纳盒（无有效父级放置或父级失效）。
- 行动：单件/批量「归位到…」→ 位置选择器 → `POST /items/:id/move {to:{cellKey|containerId}}` / `POST /containers/:id/move`；成功后刷新 inbox 与目标场景。
- 空态：「没有待归位的物品」+「去空间看看」；不显示假计数。
- 待归位是派生结果，不写 `status`（ADR-131、[实现原则](./index.md) §4）：客户端不得直接置位，只通过移动位置产生/解除。

### 11.3 回收站（`/trash`）

- 读：`GET /items?trash=1`、`GET /cabinets?trash=1`、`GET /containers?trash=1`；页面仅 owner/admin 可进入（其他角色 403 + 权限说明），页内 tabs 物品/柜子/收纳盒。
- 展示：删除时间 + 剩余保留天数（30 天，来自服务端）；恢复 → `POST /items/:id/restore`、`POST /cabinets/:id/restore`、`POST /containers/:id/restore`；彻底删除 → `DELETE /items/:id/purge`、`DELETE /containers/:id/purge`（二次确认，不可逆，有引用时 409）。柜子彻底删除与清空回收站为 P1 边界，不渲染入口；柜子只恢复，到期由服务端清理。
- 收纳盒删除语义：`DELETE /containers/:id?strategy=` 总是软删进回收站，`strategy` 只决定内容物去向（`move_to_parent` 默认 / `inbox` 进待归位）；物品永不级联删除。
- 行动权限均为 owner/admin（含恢复与彻底删除）；操作后失效列表、home、admin 统计；恢复后相关场景可能变化，需失效柜体场景并展示待重定位数。
- 空态：「回收站是空的」；不渲染导出/CSV 等无关入口；房间不支持回收站页面（删除要求房间为空）。

### 11.4 提醒中心（`/notifications`）

- 读：`GET /notify/notifications?state=&kind=&cursor=`（成员）；`GET /notify/reminders`（成员可读）。
- 结构：单一列表（未读/已读/已忽略），**无任务 Tab**；任务进度由发起页的任务卡与 SSE 承载，不在提醒中心聚合。
- 分组：未读/已读/已忽略；首版提醒类别仅 `low_stock`（低库存）、`expiring`（临期）、`expired`（已过期）、`inbox`（待归位）与 `system`（系统通知）；`borrow_due`/`seasonal` 为 P1 预留，首版不产生、不渲染；`handled` 归入已忽略视图，不新增 tab。
- 忽略规则：dismissed 后 7 天内免打扰（同一实体同一类提醒在此期间不出现）；条件变化或窗口到期时由服务端提醒扫描重新生成提醒/通知，前端只消费列表，不新增 UI 状态、不本地计时复现。
- 行动：单条已读、忽略、全部已读、全部清空（`POST .../read|dismiss`、`POST /notify/read-all`、`POST /notify/clear`）；点击条目跳转对应资源（物品详情/收件箱/批次区/回收站）。全部清空是不可逆动作，走共享 `ConfirmDialog`（默认焦点在取消）；成功后失效 `notify.*` 与 `home.summary`，列表/未读数/徽标立即回到空态，失败用页内 inline 反馈而不是阻塞 Toast。
- 规则设置（admin）：`PATCH /notify/reminders/:id` 只改 `enabled`（是否生成该类提醒）；阈值单一来源是家庭设置 `inventory.lowRatio` 与 `inventory.expiringWarnDays`（默认 30 天），物品级 `lowThreshold` 覆盖低库存线；成员只读展示；保存后失效 `home.summary`。
- 个人静音：`PATCH /me/preferences {notificationPrefs.mutedKinds}`，只影响个人展示，不改变家庭规则。
- 空态：「暂时没有提醒」；提醒徽标只使用 `home.summary.notifications.unreadCount`（提醒以 notification 行物化，单一计数覆盖提醒+通知），不使用 max 5 的 `reminders` 数组推算全量。

### 11.5 房间管理（`/rooms`）

- 读：`GET /rooms`（含柜子数、物品数统计）；CRUD：`POST/PATCH/DELETE /rooms`；排序：`POST /rooms/reorder {ids}`。
- 表单字段：名称、展示图形/色调、说明、排序；删除房间需说明柜子去向（由服务端校验，存在柜子时拒绝或要求先移动——以 data-and-api 为准，不静默级联删除）。
- 成功后失效：rooms、locations.tree、home、admin.stats；进入空间页立即可见。
- 入口：空间页「管理房间」进入本页。

### 11.6 物品历史（物品详情内）

- `GET /items/:id/history` 时间线：创建、移动位置、状态变更、借出/归还、库存操作、批次变更、模型替换、集合拆分。
- 每条含：类型、时间（家庭时区展示）、操作者、摘要；库存流水可跳转完整流水列表。
- 分页加载更多；写操作成功后失效历史并重取。
- 空态：仅显示「尚无记录」；不伪造历史。

### 11.7 家庭数据导出（`/family`）

- 触发：家庭设置「数据」→「导出家庭数据」→ `POST /family/export` 返回 202 `ExportJobResponse`：`taskJobId`（jobs.id，用于 SSE/轮询）与 `exportJobId`（export_jobs.id，用于产物查询/下载）。
- CSV 导出（管理台当前筛选）同为异步任务：创建任务 → 等待 ready → 下载；CSV 与家庭导出共用同一任务/过期语义，不做同步文件路径。
- 进度：任务卡展示 queued/processing/ready/failed/expired（`export_jobs.status`）；可通过 `GET /jobs/:taskJobId` 与 SSE 更新；stage 映射 `collecting/packing/finalizing` 到「收集数据 → 打包 → 完成」。
- 完成：`GET /family/export/:exportJobId` 返回下载地址与过期时间（7 天）；点击下载；过期后重新导出。
- 失败：展示可读原因 + 重试；权限 admin；普通成员看不到入口。

### 11.8 商品条码扫码与 AddItem 交接

`/scan`（商品条码）与 `/scan/code`（标签码）是两条流程，不共用结果 UI。商品条码路径以弹窗完成一次生成，确认后只把条码与商品上下文交给 `/add`。页面结构、状态与文案以[商品条码扫码设计](../../design/pages/scan-barcode.md)与[添加物品设计](../../design/pages/add-item.md)为准，本节只规定实现侧数据流与缓存：

```text
取景解码命中
  → 打开「条码商品」对话框（立即显示重绘条码；同时发起一次逻辑查询）
  → 命中：名称/品牌/厂家三列表格；未收录/不可用：「手动生成物品」
  → 确认生成物品 / 手动生成物品
  → 关闭对话框，进入 /add
```

- 弹窗即一次生成：打开时自动查询一次；关闭或重新扫码后再命中是新的一个弹窗与一次逻辑查询。
- 一次逻辑查询最多 2 次 HTTP 尝试：首次 + 自动重试 1 次；自动重试仅网络、超时与 5xx，429/4xx 不重试。失败只保留「手动生成物品」与重新扫码，不提供再次查询按钮。
- 弹窗顶部重绘 EAN-13/EAN-8/UPC 图形与数字；下方三列表格为名称、品牌、厂家，空值显示「—」；底部主按钮为「确认生成物品」，未收录/不可用为「手动生成物品」。
- 确认生成与手动生成都进入 `/add`，条码随路由交接传入。直接深链 `/add?barcode=` 且没有弹窗结果时，先以同一共享「条码商品」弹窗完成一次查询，再进入表单。
- AddItem 不调用 `GET /catalog/resolve`，也不调用 ShowAPI；它通过 `POST /catalog/barcode/prepare` 读取永久缓存并下载商品图。prepare 只读缓存，不触发第三方外呼；返回商品图 fileId（可为空）、宽高与 warning。
- 商品图固定作为物品照片最后一张：用户后续拍照/相册照片插在它前面；商品图可删除；与用户照片合计 10 张上限（已有商品图时用户照片最多 9 张）；下载失败只给 warning，不阻塞创建。
- 条码分支只有在拿到商品图时才做视觉 AI（商品图 + 名称/品牌/厂家 hint）；无商品图或下载失败只做目录预填，不请求视觉识别，也不请求模型建议。拍照分支仍识别用户照片。
- AI 草稿与目录字段按 [数据与接口](./data-and-api.md) 的静默合并规则合并。合并完成后，AI 新建路径以合并后的名称/分类/标签请求 `POST /ai/model-suggestion`，将结果作为表单模型预选；无建议或请求失败时表单保持未选模型，保存继续。手动新建不请求该端点，也不自动选模型。
- 物品创建成功后进入成功阶段；若有预选模型，best-effort 调用 `PATCH /items/:id/model` 绑定一次。绑定失败显示可读原因与重试/手动选择，不删除物品，不回滚照片、批次、库存与位置。
- 查询键：`QK.catalog.prepare(barcode)` 保留同一条码的准备结果；`QK.ai.modelSuggestion(params)` 保留当前 AI 新建的建议结果。两者都只在当前生成流程内消费，不持久化，不因重新聚焦自动重取。
- 第三方目录正缓存永久有效；扫码弹窗的一次逻辑查询在图片 URL 缺失或超过新鲜窗口时刷新整条缓存，AddItem 的 prepare 只读缓存，下载失败返回 warning。客户端不感知缓存来源，也不直接请求源图 URL。

## 12. 模型生成与 3D 数据管线

### 12.1 模型库页面与工作台（`/models`、`/import`、`/admin/models`）

模型库只有一套页面实现：客户端 `/models` 推入页与管理台 `/admin/models` 复用同一 `features/model-library` 组件、同一 URL 状态与同一端点；系统模型与家庭模型的差异只体现在查询谓词与可见动作。页面结构与文案以[模型库页面设计](../../design/pages/models.md)为准，端点语义以[模型库实现级详细设计](./model-library.md) §11 为准。

| 交互 | 数据流 | 缓存与失效 |
|------|--------|------------|
| 目录读取 | `GET /models?scope=&q=&category=&tag=&cursor=&limit=` → `ModelCatalogItem[]`；页面用作用域筛选、搜索、分类/标签与游标加载更多 | 键 `QK.models.list(params)`；按 `catalog_version` 派生 ETag 条件读，304 复用；发布、预览确认、元数据修改、提升、删除、导入与 Profile 变化后失效 |
| 模型详情 | `GET /models/:id` → 公开元数据、当前 revision 摘要、`manageable`、工作台摘要（管理者） | 键 `QK.model.detail(id)`；详情 ETag；写后失效并重取 |
| revision 预览 | `GET /models/:id/revisions/:contentDigest` → immutably-addressed manifest（IR、预览、测量、版本向量、RuntimeProfile、评价摘要、审核字段）；资产地址由服务端下发（配置 `CDN_BASE_URL` 时为公开能力 URL，否则为 `GET /model-assets/:sha256`） | 键 `QK.model.revision(modelId, digest)`；manifest 不可变可长期缓存；资产 `immutable`；审核字段写入后失效 |
| 工作台列表 | `GET /models/workbench?scope=&status=&cursor=&limit=`（返回 `WorkbenchModelView`：可管理模型的草稿/已发布状态、最近 target/run、待审 revision 数与当前指针）→ 行级细化读 `GET /models/:id/targets`、`GET /models/runs/:runId`、`GET /models/:id/references` | 键 `QK.models.workbench(params)`、`QK.model.targets(id)`、`QK.model.run(runId)`、`QK.model.references(id)`；发布、预览确认、审核、元数据修改、target/run 状态变化、删除、提升、导入与 cutover 后失效 |
| 生成入口 `/import` | 参考图 `POST /media/uploads`（`reference_source`）→ `POST /models`（家庭草稿）→ `POST /models/:id/targets` → `POST /models/:id/targets/:targetId/runs`；成功后导航 `/models?tab=workbench&run=` | 每一步使用幂等键；提交失败保留表单与已上传参考图；成功后失效 `QK.models.*` 与 `QK.models.workbench` |
| Run 面板 | `GET /models/runs/:runId` → 状态、阶段、等待原因、候选预览引用、评价摘要、错误摘要；`POST /models/runs/:runId/continue\|check\|cancel`、`POST /models/:id/targets/:targetId/cancel` | 阶段与终态经任务事件更新，断线以 `GET /jobs/:id` 轮询回退（1–2s 退避）；键 `QK.model.run(runId)`；终态后停止轮询 |
| 审核 | `POST /models/:id/revisions/:contentDigest/review {decision, note?, expectedReviewStatus}` | 非乐观写；成功失效 `QK.model.revision`、`QK.model.detail`、`QK.models.workbench`；409 `MODEL_REVIEW_CONFLICT` 时重载审核材料 |
| 发布当前指针 | `POST /models/:id/publish {contentDigest}` + `If-Match` + 幂等键 | 成功后失效 `QK.models.*`、`QK.model.detail`、`QK.model.revision`；409 `MODEL_REVISION_NOT_PUBLISHABLE` 列出未满足项；同一 revision 重复发布为 no-op |
| 家庭预览确认 | `POST /models/:id/preview-confirm {contentDigest, instance?}` + `If-Match` + 幂等键 | 同事务完成批准 revision、当前指针与关联物品绑定；成功失效模型族与 `QK.item.detail`、`QK.cabinet.scene`；失败保留原绑定 |
| 编辑公开元数据 | `PATCH /models/:id` + `If-Match` + 幂等键 | 立即生效并推进目录版本；成功失效 `QK.models.*` 与 `QK.model.detail`；简介字段提示「简介会用于 AI 新建物品时自动匹配」 |
| 提升与删除 | 提升 `POST /models/:id/promote` + `If-Match`；删除先读 `GET /models/:id/references`，再 `DELETE /models/:id` + `If-Match` + 幂等键 | 提升成功失效目录与详情；删除 409 `MODEL_IN_USE` 展示引用清单并中止；成功后失效模型族 |
| 管理台同构 | `/admin/models` 以 DataTable + Inspector 渲染同一状态与动作；`/admin/exchange?tab=system` 承载系统集发行物，`/admin/ops/center` 承载 RuntimeProfile 与模型库健康 | URL 参数 `tab/scope/status/q/model/revision/run/batch` 与客户端一致；计划结果为会话内状态 |

**系统集发行物与运行时（管理台「导入导出 · 系统集」与「运维中心 · 运行时状态」）**：

- 状态与健康：`GET /admin/model-library/state`、`/health` → 当前 RuntimeProfile、目录版本、当前发行摘要与只读计数；键 `QK.admin.library.state`、`QK.admin.library.health`。
- 导出：`POST /admin/model-library/releases/export` 返回发行物与 `manifestDigest`；任一已发布系统模型不满足当前 profile 或资产完整性时整体失败并展示缺口清单，不产生部分发行物。
- 整包上传：`POST .../releases/import/package` 以 `application/octet-stream` 一次性上传 ZIP；服务端解包校验并暂存全部资产，返回清单与 `manifestDigest`，随后再用返回的清单预演。失败不进入预演，重试幂等。
- 导入预演：`POST .../releases/import/preview {manifest}` 只读返回新增/更新/移除/冲突、`action` 与 `planDigest`；计划不进入查询缓存，刷新后重新预演。
- 导入应用：`POST .../releases/import/apply {manifest, planDigest}` + 幂等键；破坏性全量替换，冲突整包失败，no-op 返回 `applied:false`；成功失效模型族与 `QK.admin.library.*`。
- Profile 预演/切换：`POST .../profile/preflight {targetProfile}` 返回映射、缺口与 `planDigest`；`POST .../profile/cutover {targetProfile, planDigest, revisionMappings}` 单事务切换当前值、当前指针与绑定；计划过期与缺口分别映射冲突与可读缺口清单；成功后失效模型族、物品与场景查询。

**revision 与内容边界**：

- revision 身份是 `(modelId, contentDigest)`，不可变；`current_revision` 是唯一发布指针。前端不渲染 revision 列表、发布记录、目录快照、回滚或下架入口，不选用非当前 revision。
- 前端只读共享受限渲染包消费 IR v2 与五视图，不编译、不执行 Source；内容链固定六阶段由任务事件与 Run 状态呈现，阶段到前端步骤的映射集中在 `features/jobs/stages.ts`，UI 不解释字符串。
- 内容资产缺失、RuntimeProfile 不符或渲染失败时显示明确不可用状态，不回退旧 revision、系统占位或其他类别模型；不静默降低画质。
- 媒体与模型资产地址由服务端 DTO 下发；配置 `CDN_BASE_URL` 时为绝对能力 URL，客户端不拼接基址也不自动回退同源；`<img>` 与模型 manifest `fetch` 直接消费，公开路由 CORS `*`、无凭据，Service Worker 不写入会话或凭据。
- 目录与详情只消费当前发布版本；管理者通过工作台读取本模型任意 revision 的 manifest 作为审核材料。

### 12.2 物品模型替换与不可用状态

- 物品详情「模型」区展示精确绑定的当前发布 revision 及实际预览；编辑者从可见模型目录选择其他模型并调用 `PATCH /items/:id/model`（`modelId`、当前发布 `revisionDigest`、`overrides`）。模型目录查询与卡片复用模型库目录组件。
- 新绑定只能指向模型当前发布 revision；模型发布新 revision 不自动迁移既有绑定，要更换内容由物品域重新选择并绑定。
- 精确绑定内容缺失、RuntimeProfile 不符或资产损坏时，`ItemModelRef.resolvedStatus='unavailable'`；前端显示明确错误和重新生成/选择其他可用模型入口，不自行查找替代，也不渲染旧 revision 或系统占位模型。
- 替换不丢覆盖值：颜色/缩放/朝向保留策略以 `overrides` 语义为准；UI 展示替换后的实际值。
- 物品绑定与模型发布是两条写路径：模型库发布只移动当前指针、不改变既有绑定；绑定变化只由物品域写入并受可见性与 RuntimeProfile 校验。

### 12.3 3D 场景数据管线

```
进入 /cabinets/:id → 查询 QK.cabinet.scene(id,"summary")（首屏）→ 渲染骨架/poster
  → 进入 3D 后请求 detail=full（若 summary 不含容器/物品全量）
  → 场景 DTO = cabinet{structure,dims} + cells[] + containers[] + items[] + counts
  → 共享纯函数：由结构复核格位（校验对照）、叠放归一化、位置路径文案
  → 3D 几何：结构 JSON → 参数化柜体；容器 placement → 2.5D 叠放
  → 物品：读取精确绑定的 Clay Scene IR v2（`format='guiwei.clay.scene'`, `version=2`；身份为 `(modelId, contentDigest)`）→ 共享渲染器
           （`@guiwei/clay-render`）按内容/实例/渲染版本构建或读取派生缓存 → 渲染；失败显示不可用状态，不替换内容
  → 缩略图/卡片：直接使用服务端 thumbUrl（不建 WebGL）
```

- 场景是唯一 3D 输入（[B/S 架构](../browser-server-architecture.md) §11）：客户端不发明结构/位置；格位 key 以服务端物化结果为准，共享生成器只用于预览对照。
- 运行端只消费 IR v2，不编译、不执行 Source，不引入网格/GLB/LOD/贴图或几何引擎；15 类基础形状与五视图由共享渲染实现统一解释。
- 渲染派生缓存键：`modelId@contentDigest:formatVersion:rendererVersion[:paramsHash]`（`paramsHash` 为实例颜色/展示尺寸/朝向的规范哈希）；内容寻址内容不可变，缓存可长期复用；首版不把渲染派生缓存持久化到服务端存储。
- 单 Canvas 全场景；离开页面释放几何/材质/上下文；静止时按需渲染（NFR-105）。
- 画质：默认原生 DPR 2x、MSAA、实时阴影；质量档位显式且用户可见，不静默降低（AGENTS.md §6）。
- 格位/物品选中、开盒、抽屉等为 UI 状态；容量展示来自场景 `capacity` 字段，不本地重算后拦截。
- 3D 指针命中：仅在 pointer 事件发生时用相机射线调用纯函数 `pickScene`，优先级为可见物品（直接物品、打开容器内物品、打开/焦点抽屉内物品）→ 收纳盒 → 格位 → 空白。格位取射线与柜体前表面 `z = layout.D / 2` 的交点；物品的 OBB 使用 `ItemMesh` 从当前渲染几何（兜底占位 IR、绑定模型加载中/回退、绑定模型就绪）量出的局部包围盒乘 `placement.scale`，再叠加副本错位与朝向、抽屉抽开前移；收纳盒按 `node.base` / `node.dims` 构造盒体，并按所在抽屉的同一偏移前移，与抽屉内物品保持一致。关闭的收纳盒与抽屉内物品先按可见性过滤；柜门、顶/底/侧/背板与抽屉面板按距离参与遮挡近似。不做逐帧 raycast，也不使用屏幕 / 世界二维半径估算。
- 命中结果同时驱动悬停 / 按下高亮：物品与收纳盒绘制细轮廓，格位复用格位框，触屏按下保留短暂反馈；空白点击清空选中，柜门、结构板等不可交互表面吞掉事件并保持选中。
- 渲染位置与命中位置共用副本偏移（`buildScene.ts` 的 `itemCopyOffset` / `itemCopyRotationY`）、抽屉前移（`layout.ts` 的 `drawerOpenOffsetZ`、`buildScene.ts` 的 `drawerOffsetZForCell`）与抽屉开合判断（`isDrawerOpen`）；物品命中尺寸只来自渲染侧 `ItemMesh` 量出的 `ItemRenderBounds`（`itemRenderBounds.ts` 按渲染根节点局部坐标计算，经 `ScenePickLayer` 注入拾取层），物品与抽屉内收纳盒的渲染、高亮、拾取不各自维护尺寸或偏移。层板、隔板与容器盒壁不参与遮挡近似。

### 12.4 找物数据路径与 3D 定位

```
输入（文字/建议词）→ 提交
  ├─ AI 可用：POST /ai/search {q, filters?, limit} →
  │            {query{intent,keywords,filters,confidence,usedAI},
  │             results[{itemId,name,thumbUrl,status,location,deepLink,score,matchReason,matchedTerms}],
  │             answer, mode, fallback, suggestions[]}
  └─ AI 关闭/降级：GET /search?q= → SearchResponse{mode=keyword|fuzzy|empty,usedAI,suggestions,...}
点击「带我去」→ router.push(deepLink) → /cabinets/:id?focus=itemId&cell=cellKey
  → 场景加载 → 打开祖先收纳盒/抽屉 → 高亮格位 → 「找到啦」HUD
```

- 结果项展示：名称、分类、位置路径（服务端 `location.pathText`，不由客户端拼接）、匹配原因、状态；置信度/模式在 AI 卡展示，降级时显示「仅关键词匹配」。
- 动画分镜参数由设计文档定义；前端只消费 `focus`/`cell` 与场景数据，`prefers-reduced-motion` 时直接定位无飞行动画（NFR-501）。
- 找物只读：不产生任何写请求；结果中的收藏/编辑入口单独走权限校验。

### 12.5 CSV 导入（`/admin` 导入导出视图的「导入」页签）

- 入口与权限：PC 管理台 `管理台 → 导入导出 → 导入` 页签（owner/admin 可见；editor/viewer 不渲染页签，直接 URL 访问按路由守卫返回 permission-denied）。`/import` 只承担模型生成，数据导入只在管理台导入导出视图；首页快捷入口同样为「模型生成」。
- 流程：选择本地 CSV → 页内预检（编码/表头/列类型）→ `POST /admin/items/import/preview`（服务端位置与行级校验，返回差异报告）→ `POST /admin/items/import/apply`（幂等键，逐行结果；成功块保留、失败行不写）→ 结果卡；`fileHash + rowKey` 保证重复导入幂等。
- 数据来源约束：媒体上传白名单仅图片（ADR-158），CSV 不能经媒体上传端点；真实 API 下预览/应用需运维/CLI 预先落盘并返回 `fileId` 与 sha256（页面说明该边界），DEV 预览（dev-preview 数据源）可用本地文件走完整流程。
- 失败与边界：位置未命中/歧义行返回行级错误，不静默回退默认柜/格；容量只提示不阻止写入；导入导出视图的页签切换写 URL（`?tab=` 可深链），刷新可还原。

### 12.6 客户端渲染 daemon（全局 Worker）

- 宿主：应用壳层 `AppRoot` 在会话 ready 且存在会话后静态挂载 daemon，不绑定模型页或任何路由；所有页面共用同一全局渲染 Worker。
- 启动：先读取 `/render-clients/config` 与 `/render-clients/versions`，再注册；客户端稳定键持久化在 `localStorage`（隐私模式回退内存随机），会话 Cookie 仍由浏览器管理，前端不保存任何令牌。
- 心跳：空闲 10 秒、渲染中 3 秒；页面隐藏停止领取新任务，已领取任务继续并续租；服务端 `revoke`/`needReload` 时停止领取并释放或中止在途任务。
- 领取：只在 `document.visibilityState==='visible'`、无在途任务且开关允许时轮询 `POST /render-jobs/claim`（1.5 秒）；无 SSE 端点。
- 渲染：优先模块 Worker + OffscreenCanvas；Worker 不可用、超时或崩溃时降级主线程共享 renderer，再失败才释放任务给服务端。画质、尺寸、相机与预设全部来自共享渲染包。
- 版本：注册、领取与提交三处校验版本；`needReload` 时用 `sessionStorage` 防止循环，只刷新页面一次。
- 边界：daemon 不上传 Source、不写业务数据，只上传渲染产物与协议 metadata；未实现预览/图库客户端化、管理端取消 UI 与在线率指标（见[客户端优先渲染](./client-rendering.md)）。

## 13. PWA、安装与更新

| 项 | 设计 |
|----|------|
| manifest | `name/short_name`、`start_url:/`、`display:standalone`、`theme_color`、`background_color`、192/512 与 maskable 图标；方向不作为强制（iPad 横竖屏自适应） |
| Service Worker | 生成策略 `prompt`：预缓存 shell 与静态资产；运行时缓存缩略图/Clay IR（内容寻址、LRU 上限）与字体（`destination === "font"`，同源与 CDN 一致，cache-first）；API 响应 `NetworkOnly`（离线读由查询缓存持久化承担） |
| 更新 | 检测到新版本显示「有新版本，刷新后生效」；用户确认后激活并刷新；不静默强制刷新（避免丢失草稿） |
| 安装 | iOS：Safari 分享 → 添加到主屏幕（无 `beforeinstallprompt`）；Chromium：使用 `beforeinstallprompt` 事件提供安装按钮；`display-mode: standalone` 时不显示安装引导 |
| 能力边界 | 首版无 Web Push、无后台上传；切后台上传可能中断，UI 提示并允许重试 |
| 会话 | 安装版与标签页存储隔离；首次打开无会话时进入登录（§8.1） |
| 离线 | 只读（§6.6）；断网顶部条 + 写禁用 |

## 14. 可访问性、国际化与数据展示

- WCAG 2.2 AA（NFR-501）：正文对比度 ≥4.5:1；图标按钮 `aria-label`；Sheet/Dialog `role=dialog` + `aria-modal` + 焦点陷阱与焦点返回；表单错误 `aria-describedby` + `aria-invalid`；动态消息 `aria-live=polite`；触控目标 ≥44pt。
- 3D 必须有 DOM 等价视图：柜内列表/物品列表提供全部物品与位置，键盘可达（NFR-501、交互规格 §5）。
- 减少动态：读取系统 `prefers-reduced-motion` + 家庭设置 `reduceMotion`；关闭转场、相机飞行与脉冲，仅保留静态高亮。
- 国际化：中文优先（C-13），文案集中为 key；日期时间按家庭时区展示（ISO-8601 UTC 存储），数值等宽 token；尺寸 cm、容量件位、金额分。
- 件位与占用展示：件位最多 1 位小数；占用估算与配置容量的展示规则按设计系统 §1.5（数据展示）；前端只格式化共享纯函数结果，不重新计算口径。
- 数据展示：绝对时间显示日期或「日期 + 时间」，相对时间仅用于近期（阈值由设计系统定义，`docs/design/03-design-system.md`）；不把服务端相对文案直接入库/透传。

## 15. 测试策略与门禁

测试由 `ops test` 的对应 profile 编排（见[CI 测试策略](../operations/ci-test-strategy.md)），下表只说明覆盖范围，不构成独立运行入口。

| 层级 | 覆盖 |
|------|------|
| 单元（Vitest） | `packages/shared/pure` 的格位/布局/容量/路径/条码/库存纯函数 golden test；`features/*/model.ts` 视图模型；错误码→文案映射完整。根 `vitest.config.ts` 同时收集 `apps/web` 的 `.test.tsx` 组件与交互测试（需要 DOM 的文件按 `// @vitest-environment jsdom` 切换）；`apps/web/vitest.config.ts` 只作为包内开发命令，不是独立门禁入口 |
| 组件（Testing Library） | 表单校验与字段错误、权限禁用态、空态/加载/错误/冲突、上传状态机、位置选择器（含子盒目标、容量只提示不阻止） |
| 契约（MSW + schema） | DataSource 每个方法的请求/响应符合 schema；304/401/403/409/422 分支；幂等键与 If-Match 头存在性 |
| 集成 | 查询失效矩阵（写后缓存正确重取）、冲突流程、离线只读、SSE 断线轮询回退、批量逐项结果 |
| E2E（隔离浏览器） | **当前门禁覆盖**：`smoke`（PWA 壳层、未认证会话引导、客户端路由）、`isolation`（网络白名单运行时验证）、`bundle`（生产构建扫描），共 3 条旅程 / 67 条断言，全部在登录前，不连接后端或数据库。**目标覆盖**：注册/邀请加入 → 建房间/柜子 → 添加物品（拍照识别、条码商品弹窗、商品图、模型建议与绑定）→ 库存/批次 → 找物→3D 定位 → 移动/收件箱 → 回收站恢复 → 模型生成→五视图预览→预览确认并绑定 → 管理台模型库审核与发布、发行链预演/Profile 计划 → 管理台批量/导出、商品目录第三方只读/删除；布局审查覆盖页面壳层、滚动、遮挡与安全区 |
| 渲染（render profile） | Clay 编译/渲染回归、21 canonical、五视图完整性、Worker/Harness 阶段检查点 |
| 可访问性 | axe 扫描全部 P0 页面；键盘走查 Sheet/对话框/表格/3D 列表等价视图 |
| 性能 | 首屏 LCP/可交互（NFR-103）、场景 P95（NFR-101）、3D 帧率与 draw call（`ops test` 的性能检查）、包体预算（§3.4） |
| 离线/网络 | 断网读、写禁用、恢复后重取；上传中断重试；429 退避 |

当前 E2E 覆盖与目标覆盖必须分开表述：门禁内只有上述 3 条无认证旅程，登录后的页面与主链路、认证/注册/邀请接受、Passkey 注册与登录成功链都不在门禁内；隔离浏览器尚未提供虚拟认证器（virtual authenticator），无法在没有真实平台认证器时覆盖注册/登录成功链。目标覆盖要在 `e2e` profile 内以一次性后端、虚拟认证器、合成账号与受控清理实现，不能用 dev-preview 夹具、组件测试或人工走查替代。发布报告只能声明其实际执行范围，不得把「release 全绿」表述为登录后主链路已经验证。

门禁：测试与质量检查只经 `ops test` 的七个 profile（`fast/ci/db/render/e2e/docs/release`，定义见[CI 测试策略](../operations/ci-test-strategy.md)）；所选 profile 的必需适配器必须实际执行并通过，报告必须完整。`ops ci` 只是构建兜底，不是测试入口；包体、a11y 与性能不得回退。涉及可拖拽可视化或 3D 的页面由 `e2e`/`release` profile 执行性能与布局检查，不以降低画质换取通过。

## 16. 不变量与失败策略

| # | 场景 | 用户可见表现 | 前端行为 |
|---|------|--------------|----------|
| 1 | 任意写操作容量超出 | 「已超出配置容量」提示，保存成功 | 不阻止、不灰显、不产生容量错误（ADR-131） |
| 2 | 待归位 | 收件箱出现条目 | 只由位置派生；「标记待归位」= 移动到 inbox；不写 status |
| 3 | 会话过期/401 | 回到登录，登录后回原页 | 保留目标 URL，清缓存 |
| 4 | 并发写冲突 409 | 「家人刚修改过」+ 当前值 | 保留草稿，重新加载/重做，不自动合并 |
| 5 | 离线 | 「离线 · 只读」 | 缓存可读、写禁用、不排队 |
| 6 | AI/目录不可用 | 内联降级提示 | 关键词搜索/手动填写继续可用 |
| 7 | 上传中断 | 进度停止 + 失败原因 | 重试/取消，不假装成功 |
| 8 | 任务失败 | 失败卡片（阶段+原因+重试） | 不阻塞其他页面；可从入口重进 |
| 9 | 新版本可用 | 顶部「有新版本」提示 | 用户确认后刷新；不强制 |
| 10 | 只读成员写 | 控件禁用 + 原因 | 不隐藏入口；403 时权限提示 |
| 11 | 条码商品弹窗失败/未收录 | 重绘条码 + 「手动生成物品」 | 不提供再次查询；一个弹窗最多一次逻辑查询、最多 2 次 HTTP 尝试；确认或手动生成都进入 `/add` |
| 12 | 商品图下载失败 | warning，不打断表单 | 商品图缺失时继续；有图才请求视觉 AI；商品图固定最后一张并计入 10 张 |
| 13 | 模型建议失败/自动绑定失败 | 表单不预选或显示绑定失败原因 | 保存继续、不回滚；AI 新建才预选与绑定，手动新建不自动选；绑定失败提供重试/手动选择 |

## 17. 验收

1. **空 UI 清零**：所有保留入口在 [ui-contract-matrix.md](./ui-contract-matrix.md) 有读/写契约或明确纯客户端状态；P1/P2 入口不渲染。
2. **契约一致**：所有 DataSource 方法有 schema；错误码全部有文案映射；无页面直接 `fetch`/导 mock。
3. **容量语义**：任意写路径存在「超容量仍成功」的 E2E 断言；UI 无容量阻止分支。
4. **权限**：四种角色对 P0 页面的读写矩阵通过自动化测试；viewer 禁用+解释。
5. **失败路径**：401/403/404/409/422/429/503、离线、上传失败、任务失败均有页面态与可读文案；模型库的发布门禁、审核冲突、删除引用、发行冲突、Profile 缺口与计划过期各自可达且文案可执行。
6. **模型**：消费 Clay Scene IR v2 与五视图；系统与家庭共用同一模型库页面与组件；发布是移动当前指针，预览确认与物品绑定同事务；精确绑定不可用时显式不可用，不回退旧 revision 或占位模型。
7. **管理台**：固定 16 视图，无问题页面；模型工作室、系统集发行物与 RuntimeProfile 使用真实端点；运维中心只提供只读状态、固定低风险队列与失败重放。
8. **性能**：NFR-101/103/105/106/107 有可复现验证；包体预算不超；3D 无静默降质。
9. **可访问性**：键盘可完成 P0 主链路；Sheet 焦点管理正确；3D 有 DOM 等价视图。
10. **离线**：断网可读已缓存页面；写禁用；恢复联网后按版本重取。
11. **条码商品交接**：命中即打开弹窗并自动查询一次；失败重试规则与上限可断言；失败不提供再次查询；确认/手动生成进入 `/add`；AddItem 对 `GET /catalog/resolve` 与 ShowAPI 的外呼为 0；深链复用同一弹窗。
12. **商品图与照片顺序**：准备返回的商品图固定最后一张；用户照片排在其前；商品图可删除；合计 10 张；下载失败不阻塞创建；无商品图时不请求视觉识别。
13. **模型建议与自动绑定**：AI 新建请求模型建议并预选，手动新建为空；建议失败不阻塞保存、不 200 降级；成功阶段 best-effort 绑定一次，绑定失败不回滚物品并提供重试/手动选择；建议不移动模型当前指针。

## 18. 交叉引用

- 契约与数据模型：[data-and-api.md](./data-and-api.md)
- 逐页面映射与空 UI 清单：[ui-contract-matrix.md](./ui-contract-matrix.md)
- 后端实现结构：[backend.md](./backend.md)
- 模型与 AI：[model-and-ai.md](./model-and-ai.md)
- 三端与壳层：[platform-architecture.md](../platform-architecture.md)
- 交互与流程：[04-interaction-spec.md](../../design/04-interaction-spec.md)、[05-system-flows.md](../../design/05-system-flows.md)
- 设计 token、数据展示、a11y：[03-design-system.md](../../design/03-design-system.md)
- 需求与验收口径：[requirements-analysis.md](../requirements-analysis.md)、[后端开发需求](../backend/requirements.md)
- 边界与缓存：[browser-server-architecture.md](../browser-server-architecture.md)、[API](../backend/api.md)


## 附录：视图与能力矩阵

| 视图 | 主要数据源 | 关键交互 | 失败/空态边界 |
|---|---|---|---|
| 首页/找物 | 家庭摘要、场景、搜索 | 导航、搜索、3D 定位 | 离线只读；搜索失败保留输入并可重试 |
| 空间/柜体 | 结构、容量、物品 | 结构编辑、拖拽、沉浸查看 | 容量只提示不阻断；结构冲突提示刷新 |
| 物品/添加 | 物品、条码商品准备、照片、库存、模型建议 | 条码商品弹窗交接、表单、照片排序、模型预选/绑定 | 容量不阻断；商品图失败不阻塞；模型建议失败显式提示且不阻塞保存 |
| 模型库 | 目录、模型详情、revision manifest、target/batch/run、审核材料 | 生成/继续/检查/取消、审核、发布、预览确认、提升、硬删除 | 系统/家庭同构；发布门禁、审核冲突、删除引用与发行计划状态分别表达；无历史与回滚 |
| 提醒/收件箱/回收站 | 通知、待归位、回收站 | 归位、恢复、批量操作 | 过期数据不留假成功状态 |
| 家庭/成员 | 家庭、成员、会话 | 邀请、角色、移除 | 撤权立即生效；失败保留原状态 |
| 安装/PWA | 安装状态、版本 | 安装引导、更新提示 | 版本不一致时提示刷新，不静默降级 |
| 管理台（16 视图） | 只读聚合、任务、审计、存储、模型库、系统集发行物与运行时 | 只读查询、固定低风险队列/失败重放、模型库审核与当前指针、发行物与 Profile 操作 | 问题中心仅设计契约；无应用发布/回滚入口 |

前端只消费服务端状态与共享 schema，不复制业务规则；跨端差异仅出现在平台壳层与输入方式。所有失败态必须可解释、可重试或可退出，不以空列表或禁用按钮掩盖失败。
