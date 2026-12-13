# 系统架构（System Architecture）

> 本文位于形态与总体层，回答「系统由什么组成、请求如何流动、如何部署与交付」。它描述归位 GUIWEI 的**当前有效系统设计**：B/S 形态、运行组件、模块边界、数据流、部署与交付摘要。需求依据见 [需求分析](./requirements-analysis.md)，关键取舍见 [备选方案与取舍](./alternatives-and-tradeoffs.md)，后端细节见 [后端设计](./backend/index.md)，模型领域见 [模型库](./backend/model-library.md) 与 [模型系统](./backend/model-system.md)，公网运行与交付契约见[运维总览](./operations/README.md)。

---

## 1. 目的与范围

- 覆盖系统整体：浏览器客户端（PWA 与 PC 管理台）、服务端 API 与 Worker、模型渲染服务、数据库、文件资产、文档站点、构建与部署。
- 不覆盖：具体接口字段（见 [API](./backend/api.md)）、表结构（见 [持久化](./backend/persistence.md)）、页面视觉与交互（见 `docs/design/`）、发布/备份/恢复的操作步骤（见 [operations](./operations/README.md)）。
- 设计目标：单家庭自托管、单台公网 VPS 可运维、数据可从 OSS 恢复、AI/第三方能力可关闭、构建与部署分离、可演进到多家庭。

---

## 2. 系统上下文

```
家庭成员（iPhone 主屏 PWA / iPad / 桌面浏览器 / PC 管理台）
        │ HTTPS（业务同源：/api/v1 + SSE；站点 /assets 与公开媒体/模型资产经 CDN）
        ▼
   服务器 ops 的宿主 Caddy（交付面外；TLS、HTTP→HTTPS、路由、安全响应头）
        ├─ 浏览器应用（PWA 静态产物 /srv/example-prod/site/current + current 指针）
        ├─ 知识文档站（VitePress 静态产物 /srv/example-prod/docs）
        ├─ /assets/** 与 /api/v1/cdn/** → 阿里云 CDN（交付面；源站为主站）
        └─ /api、/healthz、/readyz → 127.0.0.1:3000
        ▼
   api 容器（HTTP/SSE、鉴权、业务）────┐
                                       ├─► PostgreSQL 容器 + 命名卷
   worker 容器（任务消费、定时器）─────┘
        ├─► renderer 容器（可选 override；Playwright WebKit，独立内存预算）
        ├─ 本地文件存储（照片/参考源/缩略图/五视图，经 MediaStore 抽象）
        └─ 外部服务（AI Provider / 联网搜索 / 第三方商品目录，可关闭）

宿主：/usr/local/bin/ops（单一运维入口）+ /srv/example-prod/{ops,site,data,secrets}
构建：GitHub 公开仓 + Actions 托管 Runner → GitHub Release（发布产物）
恢复：OSS 全量备份（数据库 + 媒体；每日 + 部署前；保留 30 天）
```

- **B/S 形态**：浏览器是表现与交互层，服务端是身份、业务规则与数据的权威。
- **同源部署**：PWA 与 API 同域名，`/api/v1` 前缀；Cookie、CSP、SSE 简单；业务 API 无需 CORS，公开媒体/模型资产能力 URL 允许跨源无凭据读取。
- **应用栈基线**：`api`、`worker`、`postgres`；`renderer` 由可选 compose override 启用，渲染与任务消费的故障/内存峰值不拖垮 HTTP 入口。公网入口由服务器 ops 的宿主 Caddy 承载，不进入应用栈或发布产物。
- **文档站**：VitePress 构建为静态产物，落在 `/srv/example-prod/docs`，由服务器 ops 的宿主 Caddy 以独立路径提供；只包含知识型文档，文档构建失败不阻断产品发布。

---

## 3. 运行时组件

| 组件 | 职责 | 形态 | 有状态 |
|------|------|------|--------|
| `web` | PWA：路由、设计系统、3D 渲染、查询缓存、离线只读、PC 管理台 | 静态文件 | 否 |
| `docs` | 知识型文档站：架构/设计/研究 | 静态文件（可选） | 否 |
| `api` | HTTP/SSE、鉴权、校验、业务规则、事务、任务入队、运行时 AI | 容器 | 否（状态在 PG） |
| `worker` | 单进程轮询 `jobs`，执行模型/AI/索引/媒体/导出/提醒/清理，内置定时器 | 容器 | 否（状态在 PG） |
| `renderer` | 五视图与缩略图渲染：Playwright WebKit，受控输入、独立内存上限（1G） | 容器（可选 override） | 否（产物落 MediaStore） |
| `postgres` | 业务数据、会话、jobs、runs、run_steps、审计、检索索引 | 容器 + 数据卷 | **是** |
| `files` | 内容寻址文件（照片/参考源/缩略图/五视图） | 主机目录或数据卷 | **是** |
| `cdn` | 站点 `/assets/**` 与公开媒体/模型资产能力 URL 的边缘缓存；回源主站 | 阿里云 CDN（交付面） | 边缘副本 |
| `ops` | 宿主单一运维入口：部署、回滚、备份、校验、演练、恢复、清理、状态 | 宿主脚本 + systemd | 状态/历史在宿主目录 |
| 宿主入口 | TLS、HTTP→HTTPS、静态/文档路由、`/api` 反代、CSP 与安全响应头 | 服务器 ops 的宿主 Caddy（交付面外） | 证书与配置不在本仓库 |
| 外部 AI/目录 | 识别、找物、模型生成/评价、联网搜索、条码查询 | 外部 HTTPS API | 否（可关闭） |

> 关键约束：首版**不默认引入 Redis、产品侧对象存储、独立搜索引擎、消息中间件、outbox、lease/独立 scheduler**。这些组件的引入条件在 [备选方案与取舍](./alternatives-and-tradeoffs.md) 中给出，必须有需求证据才加入部署。

**进程模型**：单机单实例，`api` 与 `worker` 是独立容器与服务，共用同一代码库与数据库。任务存放在 PostgreSQL `jobs`，Worker 单并发轮询；进程崩溃不影响已提交业务数据，任务可重试。渲染任务串行进入 `renderer`，不与 API 共享内存预算。

**AI 运行模型**：`packages/harness` 同时被 API/Worker 复用；运行时 AI 在 API 内存执行，生产面 AI 由 Worker 创建持久 `runs`；`run_steps` 记录模型/工具/人工步骤。

**版本与状态**：应用镜像、站点目录、迁移包与发布元数据来自 GitHub Release；公网只保留最近 2 个 release 供回滚，GitHub Release 保留最近 5 个。数据库迁移前向兼容，应用回滚不回滚 schema。

---

## 4. 模块划分

### 4.1 服务端（模块化单体，8 个领域模块）

| 模块 | 职责 | 主要依赖 |
|------|------|----------|
| 家庭与权限 | 认证、Passkey/密码/恢复码、手机扫码登录、会话、家庭/成员/角色、邀请、偏好、AI 可用性 | audit |
| 空间与摆放 | 房间、柜子、结构 JSON、格位物化、位置树、结构迁移 | families、placement |
| 物品/容器/库存 | 物品、集合、容器、移动、待归位/回收站、借还、库存/批次/流水、低库存/临期派生 | spaces、media、models |
| 商品目录 | 家庭商品、条码解析、ShowAPI 66-22 适配、永久正缓存与 7 天负缓存、商品图准备、第三方目录只读与硬删除 | items、media |
| 模型与媒体 | Clay 模型（Source/IR v2 revision、当前发布指针、系统发行物）、生成管线（编译/技术门禁/渲染/评价/预览确认）、文件上传/MediaStore/GC | media、jobs、Harness、renderer |
| 检索 | 索引物化、关键词/混合检索、建议词 | items、inventory（读模型） |
| AI/Harness | `packages/harness`、AI 网关、Provider、配额/成本、Prompt/Schema 注册表、工具协议 | search、media、models、jobs |
| 管理运维 | 管理台聚合读模型、问题中心、批量操作编排、评价队列、任务看板、导出、审计查询、数据库优化 | 全部（只读/编排/审计） |

**依赖规则**：模块拥有自己的数据与 repository；跨模块只通过 service 接口或任务；事务默认单模块，跨模块原子操作采用显式 UoW 编排；禁止跨模块直接查询对方表。详见 [后端总览](./backend/overview.md)。

### 4.2 浏览器端

| 层 | 职责 |
|----|------|
| App Shell | 路由、导航壳、Sheet/FAB/TabBar、错误边界、PWA 更新提示；三端导航由唯一 `PRIMARY_NAV` 定义驱动 |
| Core（跨端共享） | 领域模型与 store、库存处理器、检索匹配、商品目录、容量/状态迁移/路径计算、设计 token 与基础组件 |
| Platform（端差异） | 设备判定、导航表面（底栏/顶栏/侧栏/桌面工作台）、布局与输入方式 |
| Features | 首页、空间、找物、家庭、柜体 3D、物品、添加/扫码、管理台、设置；只编排 Core |
| 3D Engine | 参数化柜体、容器叠放、物品模型（ClayScene + Clay Scene IR v2）、拾取、相机、找物动画 |
| Data Layer | `DataSource` 接口（HTTP/Mock 双实现）、查询缓存、失效、错误映射 |
| Shared | 领域 schema、格位/布局/容量纯函数、常量、DTO 类型 |

前端不拥有业务权威：所有写操作提交服务端校验；客户端的结构生成/布局/容量展示是**确定性副本**，最终以服务端结果为准；容量只做展示，不阻断写入。

### 4.3 共享契约

- `packages/shared`：领域 schema（Zod）、DTO、错误码、结构/格位/布局/容量纯函数、条码校验、参数字典。
- 同一份 schema 用于：API 请求/响应校验、前端表单校验、Mock 数据、契约测试、OpenAPI 生成。
- 模型：唯一内容格式为 Clay Source（受限 TSX）+ Clay Scene IR v2；编译在服务端沙箱子进程（`@guiwei/clay-compiler`），运行面只消费 IR；渲染由共享 `@guiwei/clay-render`（`<ClayScene>`）与独立 `apps/renderer`（Playwright WebKit）负责，前后端同预设同构建；固定五视图 `hero + front + right + back + left`（发现顶部/底部问题时追加 `top`/`bottom`）。形态只由基础形状 + 参数 + 组合 + 近似表达，不引入几何引擎（见[模型格式规范](./backend/model-format.md)）。
- `packages/harness`：Run/Profile/Skill/Context/Tool/Memory 内核；领域模块只提供 tools。

---

## 5. 典型数据流

### 5.1 打开柜体 3D（读路径）

```
浏览器 ── GET /cabinets/:id/scene ──► api
  api: 鉴权 → 家庭作用域 → 读取柜子结构/格位/容器/物品摘要/资产地址
       → 组装 CabinetScene DTO（含 ETag/版本）
浏览器: 缓存（按 ETag）→ 3D 引擎用共享纯函数生成几何/布局 → 渲染
```

### 5.2 添加/移动物品（写路径）

```
浏览器: 表单校验（副本）→ POST/PATCH（Idempotency-Key、If-Match）
api: 鉴权 → 结构/位置合法性校验 → 事务写入 → 写 item_moves/审计（容量只重算展示值，不拒绝写入）
   → 同事务写 jobs（搜索索引/提醒派生）→ 返回新版本
浏览器: 失效场景/列表/统计查询 → 重新拉取
```

### 5.3 库存操作（写路径，强一致小写）

```
POST /items/:id/inventory/take {amount} + Idempotency-Key
api: 事务内 SELECT ... FOR UPDATE（或版本检查）→ 校验 0≤remaining
   → 更新 inventory/lot → 写 stock_log → 同事务写 jobs（提醒派生）
返回剩余量；冲突/超量给可读错误
```

### 5.4 AI 添加/找物（运行时同步）

```
浏览器 → POST /ai/recognize、/ai/items/complete 或 /ai/search
api: 自动激活 Harness Profile → 内存 Run
   → shared.read/runtime 工具（添加/补全可联网搜索；找物不联网）
   → schema 校验 → 建议/答案 → 用户确认 → 领域写入
失败 → 返回明确错误；用户可改用手动填表或关键词检索
```

- AI 新建物品时，服务端以全量模型索引（短码 + 名称）和只读工具 `item.model.find` 生成模型建议（最多 3 轮/4 次/8 秒），最终只返回 `code`；服务端校验模型可见、已发布、当前 revision 与置信度后作为默认预选，物品保存成功后 best-effort 绑定，失败不回滚。手动新建不自动选模型。

### 5.5 模型生成（异步长任务）

API 校验目标与可选参考并创建持久任务 → Worker 通过 Harness 依次推进 `authoring → validating → compiling → rendering → reviewing → drafting` 六个阶段 → 模型在阶段内自主使用 5 个工具（`clay.docs.read`、`clay.source.read`、`clay.compile`、`clay.render`、`clay.source.submit`）→ 生成五视图并做 AI 多模态自检 → 有界修正（最多 4 轮、≤1000 次模型调用、≤1800 秒）→ 质量门（技术门禁 + AI 视觉自检 + 预览确认）→ 写入工作内容 revision；家庭模型由成员确认后发布当前 revision 并原子绑定物品，系统模型由管理员审核并发布。

- 质量门阻断进入下一阶段；评价只作诊断，不自动放行。评价不可用时不得绕过技术门禁确认。
- 工作内容以 revision 语义管理；确认前不改变物品绑定。超限、取消或不可恢复失败清理工作数据，只保留错误摘要。
- 内容采用受限 Clay Source 与纯数据 IR v2；21 个 canonical recipe 是语言校准集、共享渲染回归集和质量评价基线，而非对象模板或类别白名单。
- 形态表达 = 基础形状（组合、盒、柱、球、回转、环、圆片、轮廓板、楔形、胶囊、空心管）+ 参数 + 组合 + 近似；不引入几何引擎、布尔/扫掠/曲面或 WASM。
- 展示尺寸与真实尺寸独立，按物品保存并由共享渲染契约统一应用。

详见[模型系统](./backend/model-system.md)与[模型格式规范](./backend/model-format.md)。

### 5.6 检索与找物

```
浏览器: GET /search?q= / POST /ai/search
api: （可选）AI 解析为结构化过滤 → 数据库检索（全文/模糊/可选向量）
   → 结果含位置路径与深链 → 浏览器跳转 3D 定位
```

### 5.7 扫码与条码商品（写路径）

```
浏览器（扫码页）: 商品条码解码命中 → 打开「条码商品」对话框（重绘条码）
  → 自动一次逻辑查询 GET /catalog/resolve
api: 家庭商品/系统商品 → 第三方正缓存（图片 URL 有效，0 次外呼）
  → 图片 URL 缺失/超过约 24 小时 → 同一次逻辑查询调用 ShowAPI 66-22 并整条覆盖
  → 无正缓存 → ShowAPI（每个弹窗最多 2 次 HTTP 尝试；429/4xx 不重试）
  → 写永久正缓存 / 7 天未收录负缓存
浏览器: 名称/品牌/厂家表格 → 确认生成物品 → AddItem
api: POST /catalog/barcode/prepare（只读缓存 + 服务端下载商品图，不查 ShowAPI）
  → 视觉 AI + 目录字段静默合并 → POST /ai/model-suggestion → 表单预选模型
  → 保存物品；AI 新建路径 best-effort 绑定模型（失败不回滚）
```

- AddItem 不再调用 ShowAPI，也不重复 `GET /catalog/resolve`；商品图作为物品照片最后一张，下载失败不阻塞创建。
- 第三方目录在管理台只读，硬删除要求 admin、`If-Match` 与审计；删除后下次查询重新请求 ShowAPI，已创建物品与家庭商品不受影响。

### 5.8 构建、发布与文档

```
docs/*.md ── VitePress build（docs profile）──► 静态站点（/docs，可选）
apps/web ── Vite build ──► PWA 静态产物（站点版本目录）
tag vX.Y.Z（master HEAD + 干净工作树）
  → GitHub Actions release-light.yml/release-heavy.yml：构建镜像 tar、站点 tar、迁移包、
    SHA256SUMS、build-info.json → 上传 GitHub Release（保留 5 个）
VPS: ops deploy --release vX.Y.Z
  → 下载 Release 资产 → 校验 SHA256SUMS/build-info
  → ops backup --label pre-deploy（OSS）→ Expand/Contract 迁移
  → docker load + compose up -d（单槽替换，停机 1–5 分钟）
  → 健康检查 + 关键旅程冒烟 → 失败自动回滚到上一 release
  → 写部署历史；VPS 保留最近 2 个 release
```

构建与部署分离：GitHub 不可用时，开发机可用 `ops ci` 构建同一产物再经 `ops deploy` 部署，属于构建兜底而不是测试或发布入口。发布/回滚/恢复/演练只能经 `ops` 执行；管理台只读展示状态。完整契约见[CI 与发布](./operations/ci-release-design.md)、[部署设计](./operations/deployment-design.md)与[发布与信任](./operations/release-and-trust.md)。

---

## 6. 数据与存储

| 数据 | 存储 | 说明 |
|------|------|------|
| 业务实体 | PostgreSQL | 关系模型 + JSONB 结构字段；约束与索引 |
| 会话/任务/Run/审计 | PostgreSQL | 少组件；任务可查可重放 |
| 照片/参考源/缩略图/五视图 | 本地文件 + `MediaStore` 抽象 | 内容寻址；展示类图片与模型资产经公开能力 URL 由 CDN 分发；随主机备份；接口预留 S3 兼容实现 |
| 检索索引 | PostgreSQL（tsvector/pg_trgm；向量可选） | 异步更新；可重建 |
| AI 会话/工具结果 | PostgreSQL（model_sessions/tool_artifacts） | 每模型独立；跨模型只交接摘要/产物 |
| 浏览器缓存 | Cache Storage / IndexedDB / 查询缓存 | 离线只读；不存权威数据 |
| 发布产物 | GitHub Release；VPS 站点版本目录与镜像 | GitHub 保留 5 个 release；VPS 保留 2 个；`current`/`previous` 指针 |
| 全量备份 | OSS（数据库 + 媒体） | 每日 + 部署前；保留 30 天；本地只保留备份过程中的工作目录 |

**一致性策略**：业务写强一致（事务 + 约束 + 乐观锁）；派生数据（搜索索引、缩略图、提醒）最终一致（jobs + Worker，幂等）；不引入 outbox。

---

## 7. 安全边界（摘要）

- 公网入口只开放服务器 ops 的宿主 Caddy 80/443；api 只发布宿主回环 `127.0.0.1:3000`，Worker、Renderer、PostgreSQL 与宿主控制面不监听公网；secrets 为 root-only 结构化文件。
- 浏览器不可信：所有权限与不变量在服务端校验；前端隐藏入口不作为安全措施。
- 认证：Passkey 优先 + 手机扫码/密码/恢复码兜底；服务端会话与可吊销 Cookie；邀请链接短期有效。
- 授权：家庭作用域 + 角色矩阵 + 对象级校验；数据表带 `family_id`；多家庭扩展时以 RLS 作为第二道防线。
- 文件：上传校验（MIME/魔数/大小/结构）、不可执行；展示类图片与模型资产经不可猜测能力 URL 公开分发，私有路由与导出归档保留会话鉴权；不可信模型不直接执行；模型源码只在服务端沙箱编译。
- AI/第三方：密钥只在服务端；AI 默认开启、成员可用性由管理员配置；数据最小化；可配置关闭；失败返回明确错误，不静默降级。
- 第三方商品图：仅按永久缓存中的 URL 在服务端下载，拒绝私网、回环、链路本地与元数据地址，重定向逐跳校验，限制大小/超时并校验 MIME 与魔数、拒绝 SVG；失败不阻塞物品创建。
- 联网搜索：只在 AI 添加/补全与模型生成/评价开放；结果仅作参考，不写系统记忆。
- 审计：登录、成员变更、删除/恢复、导出、结构迁移、库存调整、AI 可用性。
- 问题中心：安全、备份、发布、迁移、健康、CDN 证书、容量、运行时与控制面异常统一记录；恢复后从当前列表移除，保留期与只读边界见[问题中心](./backend/problem-center.md)；不发送远程告警；管理台只读。

---

## 8. 部署与交付（摘要）

- **运行形态**：单台公网 VPS（2 vCPU / 1.7 GiB + 2 GiB swap / 40 GiB）上的应用栈 `api`/`worker`/`postgres`，需要渲染时叠加 `renderer` override；站点与文档为宿主静态目录，`ops` 为宿主单一入口，公网入口由服务器 ops 的宿主 Caddy 承载。
- **发布**：语义化 tag 在 GitHub Actions 构建镜像/站点/迁移包与 `SHA256SUMS`、`build-info.json`，上传 GitHub Release；公网执行 `ops deploy --release <tag>`，下载并校验后备份、迁移、`docker load` 与 `compose up -d` 单槽替换，健康检查与关键旅程冒烟失败时自动回滚。
- **停机与保留**：单槽替换允许 1–5 分钟停机；VPS 保留最近 2 个 release，GitHub Release 保留最近 5 个；应用回滚使用上一 release 的镜像与站点，数据库不随应用回滚。
- **构建兜底**：GitHub 不可用时由开发机 `ops ci` 构建同一产物并传输部署；信任模型仍是公开 GitHub Release + `SHA256SUMS` + `build-info.json` + commit/tag 绑定，不引入独立控制仓、签名服务或证明链。
- **迁移**：Expand/Contract 前向兼容；迁移在部署流程中执行，失败即停止并回滚应用；数据库恢复只能单独执行 `ops restore`。
- **备份**：OSS 为唯一全量备份存储（数据库 + 媒体），每日 1 次 + 部署前 1 次，保留 30 天；季度隔离恢复演练；RPO ≤24h、RTO ≤4h；禁止 `docker compose down -v`。
- **CDN**：站点 `/assets/**` 与公开媒体/模型资产能力 URL 由阿里云 CDN 分发；域名、回源、缓存、证书与刷新只经 `ops cdn`；入口 CSP 的 `img-src`/`connect-src` 必须包含 CDN 基址；删除后的边缘失效窗口由 TTL 与 `ops cdn refresh` 界定。
- **安全**：公网仅服务器 ops 的宿主 Caddy 80/443；api 只发布宿主回环；secrets root-only；应用容器最小权限；Render 容器独立内存与网络边界；管理员发布/回滚/恢复/演练仅 CLI，管理台只读状态与固定低风险队列操作。
- **质量门禁**：统一由 `ops test` 编排（`fast`/`ci`/`db`/`render`/`e2e`/`docs`/`release`），本地与 GitHub Actions 共用同一入口；失败即停，不自动重试。
- **观测**：结构化日志、关键指标（API P95、任务失败/积压、AI 成本、存储用量）和后台问题中心；不发送远程告警。

详细命令、目录、权限、恢复步骤见 [operations/README.md](./operations/README.md)、[部署设计](./operations/deployment-design.md)、[备份与恢复](./operations/backup-restore.md) 与 [公网环境 Runbook](./operations/production-runbook.md)。

---

## 9. 质量目标（摘要）

| 类别 | 目标 |
|------|------|
| API | 非 AI P95 ≤200ms；场景 ≤300ms；搜索 ≤300ms |
| 前端 | LCP ≤2.5s；3D 可交互 ≤2.5s（4G）；离线只读可用 |
| 3D | iPhone 13+ ≥55fps；静止 0 重绘；单交互 Canvas |
| 可用性 | ≥99.5%/月（单机目标）；发布停机 1–5 分钟；RPO ≤24h、RTO ≤4h |
| 安全 | OWASP ASVS L2 方向；越权/上传/AI 隐私可控；公网仅 80/443 |
| 可维护 | 单一契约源；核心纯函数可测；文档与 git 可审计 |

---

## 10. 边界、演进与扩展点

| 边界 | 说明 |
|------|------|
| 不做原生 App | PWA 能力边界内设计；首版不做扫描/GLB 参考 |
| 不做实时协同 | 乐观锁 + 冲突提示；需要时再评估 WebSocket/CRDT |
| 不做公网 SaaS | 多家庭模型预留，但首版不实现计费/注册 |
| 不做房间级 3D/AR | 柜体级 3D 已覆盖找物场景 |
| 不做平台级 Agent | 单个 Worker、单并发、PG jobs；不引入 outbox/lease |
| 不做几何引擎/网格生成 | 模型只用基础形状 + 参数 + 组合 + 近似；不做布尔/扫掠/曲面、WASM 或高保真 CAD |
| 不做蓝绿/独立控制面 | 单槽部署 + GitHub Release；控制面是单仓宿主脚本 `ops`，不设独立控制仓库、签名服务或证明链 |
| 不追求高可用集群 | 单 VPS 单故障域；可靠性来自 OSS 备份与恢复演练，而不是冗余节点 |

| 扩展点 | 触发条件 | 演进方式 |
|--------|----------|----------|
| 引入 Redis | 任务量/限流/会话延迟成为瓶颈 | 任务/缓存/会话迁移，接口不变 |
| 对象存储（S3/MinIO） | 文件量/多机/备份需求 | 实现 `MediaStore` 适配器，迁移文件 |
| 独立搜索引擎 | 中文召回/规模不足 | 新增索引适配器，保持查询契约 |
| 拆服务 | 多家庭/团队协作/独立扩容 | 沿模块边界拆分，先拆 worker/AI |
| 多家庭/RLS | 第二家庭或 SaaS | 启用 RLS 与租户切换 |
| PWA 能力增强 | iOS 新 Web 能力 | 渐进增强，保留降级 |

---

## 11. 边界与交叉引用

外部供应商、文档站发布位置与真机性能样本等需在部署前验证的事项见[需求分析](./requirements-analysis.md) §9 与[备选方案与取舍](./alternatives-and-tradeoffs.md) §18；本文不重复维护。

| 主题 | 文档 |
|------|------|
| 实现级详细设计（数据/接口/前后端/模型 AI） | [implementation/index.md](./implementation/index.md) |
| 需求与验收 | [requirements-analysis.md](./requirements-analysis.md) |
| B/S 职责与安全边界 | [browser-server-architecture.md](./browser-server-architecture.md) |
| 三端共享 Core 与平台边界 | [platform-architecture.md](./platform-architecture.md) |
| 后端模块、端点、持久化、任务 | [backend/index.md](./backend/index.md) |
| 模型库、模型格式、生成、渲染、评价、管理与发行链 | [backend/model-library.md](./backend/model-library.md) · [backend/model-system.md](./backend/model-system.md) |
| 公网运维总览与交付契约 | [operations/README.md](./operations/README.md) · [operations/devops-platform.md](./operations/devops-platform.md) |
| 发布与信任 | [operations/release-and-trust.md](./operations/release-and-trust.md) |
| 备份与恢复 | [operations/backup-restore.md](./operations/backup-restore.md) |
| 问题中心 | [backend/problem-center.md](./backend/problem-center.md) |
| 历史决策登记（非当前依据） | [decisions.md](./decisions.md) |

## 附录：运行时依赖与故障边界

| 组件 | 依赖 | 不可用时的边界 |
|---|---|---|
| 宿主 Caddy（服务器 ops） | DNS、入口证书签发/续期、静态目录与 api 反代 | 公网入口不可用；业务数据不受影响，恢复由服务器 ops 负责 |
| app | postgres、媒体目录、AI/目录外部服务 | API 与 Worker 同时不可用；恢复后按队列继续 |
| renderer | 内部认证、渲染资产、浏览器运行时 | 模型派生图与评价不可用；生成可停在检查未完成 |
| postgres | 数据卷、备份/恢复链路 | 业务只读或不可用；恢复走 OSS 与 `ops restore` |
| OSS | 网络、凭据、对象存储 | 备份/校验/演练失败，部署被阻断；运行面不受直接影响 |
| GitHub | Actions、Release、公开网络 | 新发布与构建不可用；本地 `ops ci` 为构建兜底 |

设计前提：单机、单数据库、无跨节点高可用；任何单点失效都通过“保留旧版本 + OSS 恢复 + 显式人工处置”收敛，不以自动切换到第二套运行实例掩盖故障。扩展节点、托管数据库或外部告警属于触发条件明确后的重新评估项。
