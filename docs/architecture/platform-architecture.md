# 三端平台架构（Shared Core & Platform Shells）

本文位于形态与总体层，回答「三端共用什么、平台差异放在哪里、如何交付」。它定义 iPhone / iPad / PC 三端共用什么、平台差异放在哪里、如何扩展。目标不是「三份代码」，而是**一套领域核心 + 可替换的平台壳层 + 少量平台专属页面**。详细实现契约见 [实现级详细设计](./implementation/index.md)：数据与接口以 [data-and-api.md](./implementation/data-and-api.md) 为准，前端行为以 [frontend.md](./implementation/frontend.md) 与 [ui-contract-matrix.md](./implementation/ui-contract-matrix.md) 为准；模型领域见[模型库](./backend/model-library.md)，运行时格式见[模型格式规范](./backend/model-format.md)；客户端交付与静态资源版本见[静态资源版本管理](./operations/static-asset-versioning.md)。

## 1. 分层

```text
┌──────────────────────────────────────────────────────────────┐
│ Platform Shells（平台壳层）                                    │
│  PhoneShell         TabletPortraitShell    TabletLandscapeShell│
│  TabBar             顶部标签栏              侧边栏              │
│  Desktop App Shell（侧栏 + 共享页面）                          │
│  Admin Console（PC 管理台独立入口路由：`.adm-console` 壳层）   │
├──────────────────────────────────────────────────────────────┤
│ Screens（页面）                                                │
│  共享：Onboarding/Join/Home/Spaces/Rooms/Find/Family/          │
│        Cabinet/Item/Add/Scan/Import/NewCabinet/Inbox/Trash/    │
│        Notifications/Install                                   │
│  平台专属：PC 管理台（16 视图 + 共享桌面组件 + Inspector）     │
├──────────────────────────────────────────────────────────────┤
│ Platform Layer（平台抽象）                                      │
│  device.ts：DeviceKind → DeviceProfile                         │
│  PlatformContext：usePlatform()                                │
│  navigation.ts：PRIMARY_NAV 唯一导航定义（含角色可见性声明）    │
│  usePlatformNavigate：平台感知跳转（防落回错误端）              │
│  SessionContext：会话/角色/家庭上下文（各端共用）               │
├──────────────────────────────────────────────────────────────┤
│ Features（业务功能模块）                                        │
│  auth/family/rooms/cabinets/containers/items/inventory/lots/   │
│  photos/catalog/search/ai/models/notify/export/admin           │
│  只编排 Core/DataSource；三端共享表单、校验与保存逻辑           │
├──────────────────────────────────────────────────────────────┤
│ Core（领域核心，平台无关）                                      │
│  packages/shared：schema/DTO/枚举/错误码/纯函数                │
│  apps/web/src/core：客户端派生与视图模型（不触网）              │
│  packages/clay-render：Clay Scene IR v2 的共享渲染与实例变换      │
├──────────────────────────────────────────────────────────────┤
│ Data Layer（数据访问）                                          │
│  DataSource（HTTP 实现/测试实现）、查询缓存与失效、             │
│  上传会话、SSE、离线只读缓存                                    │
├──────────────────────────────────────────────────────────────┤
│ 3D/渲染层                                                       │
│  CabinetScene、场景几何与材质、相机与动画、IR 缓存               │
└──────────────────────────────────────────────────────────────┘
```

依赖方向只能向下：Core 不感知设备与网络；Data 不依赖 Screens；Platform 不依赖具体页面；Screens 与 Features 使用 Core/Data/Platform；Shell 只负责导航、布局、输入与设备档。

## 2. 术语

| 术语 | 定义 |
|------|------|
| 端（DeviceKind/DeviceProfile） | 预览与运行的设备档（iPhone/iPad 横竖屏/桌面）及其交互范式（phone/tablet-portrait/tablet-landscape/desktop） |
| 壳层（Shell） | 平台专属的导航表面、布局、输入方式与安全区处理；不承载业务规则 |
| Core | 三端共享的领域模型、纯函数、共享 schema/DTO/枚举；业务规则唯一实现 |
| Data Layer | DataSource 与查询缓存；页面不直接触网 |
| 平台专属页面 | PC 管理台工作台页面；只编排 Core 与 DataSource |
| 会话上下文 | 当前用户、活动家庭、成员角色、AI 可用性与功能开关；路由守卫与写权限的依据 |
| 权限态 | 控件禁用 + 一句话原因（不隐藏入口），写接口 403 时呈现可读提示 |
| P1/P2 边界 | 首版不渲染入口的能力；只在知识文档中作为边界与扩展点描述 |

## 3. 访问区分与端入口

端不是靠「点击后猜」，而是靠入口地址 + 环境判定：

| 入口 | 行为 |
|------|------|
| `/` | 自动判定：触屏平板 → iPad 横/竖屏；桌面宽屏（精细指针）→ PC 应用；其余 → iPhone |
| `/m` | 强制手机端入口 |
| `/pad` | 强制平板端入口，按窗口宽高自动横屏/竖屏 |
| `/pc` | 强制 PC 应用入口（全屏、无设备框） |
| `/admin` | PC 管理台独立入口路由（设备壳之外的管理台壳层；同一 SPA，代码随首屏构建产物加载） |
| `?device=iphone\|ipad-landscape\|ipad-portrait\|desktop` | 显式设备预览档，优先级最高；写入 sessionStorage，刷新保持 |

路由与页面清单以 [ui-contract-matrix.md](./implementation/ui-contract-matrix.md) 为权威：Tab 为 `/`、`/spaces`、`/find`、`/family`；推入页包含 `/onboarding`、`/join/:token`、`/cabinets/:id`、`/items/:id`、`/add`、`/scan`、`/import`、`/new-cabinet`、`/install`、`/inbox`、`/trash`、`/notifications`、`/rooms`；PC 管理台为 `/admin`（`/manage` 兼容重定向）。其中 `/trash` 与 `/admin` 仅 owner/admin 可进入；P1 能力（访客分享 `/s/:token`、多家庭切换、CSV 上传端点、借还入口等）不渲染入口。

## 4. 导航壳层矩阵

| Profile | 导航表面 | 说明 |
|---------|----------|------|
| phone | 底部浮动 TabBar + 添加入口 | 单手可达；推入页隐藏 TabBar，提供显式返回 |
| tablet-portrait | 顶部标签栏（图标 + 文字 + 添加按钮） | 遵循 iPad 应用顶部导航范式；**不使用侧边栏** |
| tablet-landscape | 左侧持久 Sidebar | 利用横向空间，展示品牌/统计/添加/搜索/成员/快捷键 |
| desktop-app | 全屏 + 左侧栏 + 宽屏共享页面 | 桌面浏览器运行共享页面（3D/物品/添加/找物/家庭），无设备外框 |
| desktop-workspace | PC 管理台自有管理台壳层（`.adm-console`：深色侧栏 + 标题行 + 内容滚动根 + 状态栏） | 面向批量整理与键鼠操作；与 desktop-app 共享会话、DataSource 与 Core；渲染在设备壳之外 |

- `PRIMARY_NAV`（`platform/navigation.ts`）是唯一导航定义：TabBar、顶部标签栏、侧边栏都消费同一份数据；导航项的角色可见性由声明式输入驱动，不由各壳层另写。
- 端壳层只决定导航表面、布局与输入方式，不复制业务规则，不改变数据语义（端无关 DTO）。
- 设备预览切换器只在开发/演示入口出现；产品运行时由真实设备与入口判定，不渲染设备外框。

### 4.1 跨壳层跳转规则

- PC 管理台、PC 应用和 iPad 侧栏都属于平台壳层；进入共享页面（`/add`、`/cabinets/*`、`/items/*` 等）必须使用 `platform/usePlatformNavigate`。
- 该 hook 在 `desktop` profile 下固定预览档为 `desktop` 再执行路由，防止任何入口落回手机设备框。
- 禁止平台专属页面直接使用裸 `useNavigate` 做跨壳层跳转；这是一条架构约束，不是单点修补。
- PC 管理台内的原生对话框（柜子定义、物品编辑、柜内 3D、邀请、导出）留在管理台完成任务，不静默跳转到移动端页面。必须依赖手机摄像头的任务以明确文案标注为跨端。

## 5. 会话、角色与权限态

- 角色：owner（管理员）、admin（管理员）、editor（编辑）、viewer（只读）。不设儿童模式；`child` 仅数据兼容，不暴露 UI。访客不是家庭成员角色。
- 会话上下文（`SessionContext`）由 `GET /auth/session` 提供：用户、活动家庭、成员角色、AI 可用性（家庭/成员）、功能开关。启动阶段为 checking，未认证跳转 `/onboarding`，就绪后再渲染业务壳层。
- 已登录但无家庭（半注册、建房失败或家庭关系被清空）时，根 `FamilyGate` 把业务页与管理台深链转到 `/onboarding` 的「创建或加入家庭」分支，保留 `next`；认证页与未知路径不拦截。
- 权限判定统一读会话 + 共享权限矩阵（`useCan(action)`）；页面不得手写角色字符串比较。viewer 的写控件禁用并给出一句原因，不隐藏入口（统一口径第 17 条「权限态」）；403 时呈现权限提示而非静默失败。角色未知（`role=null`）时受限权限默认拒绝，带角色声明的导航与入口按不可见处理。
- PC 管理台仅 owner/admin 可进入；editor/viewer 显示无权限页，无家庭会话先由 `FamilyGate` 转到家庭入口，均不渲染管理台内容。管理台不设独立的 Web ops 账号，运维只经 `ops` CLI。
- 会话过期（401）统一跳转登录并保留目标 URL；安装版 PWA 与浏览器标签页各自建立会话（FR-103）。
- 既有权限模型不改变端差异：三端共用同一角色矩阵与同一 403/禁用文案来源；模型库只消费管理员/普通成员两个谓词与家庭作用域，不因平台改变。
- 偏好边界：外观（视觉方向/玻璃强度/减少动态）按家庭共享，经家庭设置修改；收藏与最近搜索按成员保存，跨端同步但不共享；AI 可用性按家庭开关 + 成员授予。

## 6. 数据访问边界

- 页面与平台壳层不直接调用 HTTP：读走查询缓存（按查询键失效/重取），写走 DataSource 命令（`If-Match`/`Idempotency-Key`）。查询缓存键、失效矩阵与冲突处理见 [frontend.md](./implementation/frontend.md) §6。
- 三端共享同一 DataSource 契约与查询键命名；服务端返回端无关 DTO，不含导航、布局或设备字段。
- 3D 只消费场景聚合适配（结构/格位/收纳盒/物品/模型引用）；列表与卡片消费服务端缩略图 URL，仅详情页与 3D 场景创建 WebGL。
- 容量只展示、不裁决：任何端的写路径都不因容量被拒绝，也不产生容量错误。占用估算来自共享纯函数与服务端返回的 `capacity` 字段。
- 位置键 `cellKey` 全局唯一（共享 `generateCells` 生成，含柜体短 id）；三端只透传该值，不解析/不拼接。
- 离线只读：Service Worker 只缓存静态资产与模型/缩略图；业务读缓存由查询缓存持久化承担；写操作要求在线并禁用解释；不做离线写合并（C-06）。

## 7. 共用边界

### 7.1 必须共用（Core / Data / 设计基元）

- `packages/shared`：Zod schema、DTO 类型、枚举（角色/状态/任务阶段/AI 能力）、错误码、纯函数（格位生成、叠放布局、容量估算、位置路径、条码校验、库存不变量）——唯一契约源。
- 功能模块 `features/*`：表单状态、校验、保存逻辑、查询/命令封装；手机、平板、PC 应用与管理台共用。
- 数据访问：DataSource、查询键、失效矩阵、上传会话、SSE 客户端。
- 设计 token、玻璃材质、图标、基础组件与空态/错误态组件。
- `PRIMARY_NAV` 与 `SessionContext`：导航与会话/权限的唯一来源。

### 7.2 允许平台差异（Shell / Platform）

- 导航表面（底栏 / 顶栏 / 侧栏 / 桌面工具栏）。
- 设备外框、预览切换、真实平板检测与安全区处理。
- 页面布局（iPad 横向仪表盘、PC 表格 + Inspector、管理台对话框）。
- 输入方式（触控、触控 + 键盘、鼠标 + 键盘快捷键）。

### 7.3 平台专属页面

 - PC 管理台 `/admin`：同一 SPA 内的独立入口路由与独立管理台壳层（设备壳之外，代码随首屏构建产物加载）。16 个视图：总览、物品、低库存、柜子、收纳盒、分类与标签、借还、商品目录、模型工作室、导入导出、成员、运维中心、任务、审计、存储、设置；问题中心只保留设计契约，当前运行面不新增独立问题页；运维中心提供状态展示、固定低风险操作与按任务分组的 CLI 命令交接（只复制不执行），应用升级、恢复、演练、回滚、维护与账号恢复仍由 `ops` CLI 执行；死信任务重试经 `POST /admin/jobs/:id/retry`（仅 dead）。模型任务列表消费 `GET /admin/jobs?typePrefix=clay.`；导入导出视图的「导入」页签提供 CSV 预检→预览→应用（真实 API 需运维/CLI 提供 `fileId`）。模型库工作台（管理台「模型工作室」视图）负责系统模型与家庭模型的目录、生产工作台、revision 预览与审核、发布当前指针、提升与删除；系统集发行物导入导出属于「导入导出」视图的「系统集」页签，RuntimeProfile preflight/cutover 与模型库健康属于「运维中心」视图的「运行时状态」区。普通成员在家庭端完成家庭模型的生成、预览确认与绑定，家庭模型的确认即设置模型当前发布 revision。系统目录是已发布系统模型的读投影，对所有成员只读；家庭模型由所属家庭具备写权限的成员管理。模型内容发布与应用发布是两条链，后者只经 `ops`。管理台只编排 Core/DataSource，不复制业务规则。权威实现契约见 [admin-console.md](./implementation/admin-console.md) 与[模型库](./backend/model-library.md)。
- 手机与平板页面全部共享；布局差异由容器查询与 `.app--<profile>` 类控制。

### 7.4 能力矩阵

| 能力 | iPhone | iPad | PC 应用 | PC 管理台 |
|------|--------|------|---------|-----------|
| 首页/空间/找物/家庭 | ✓ | ✓ | ✓ | —（工作台视图替代） |
| 模型库（iPhone 首页底部按钮 / 宽屏侧栏） | ✓ | ✓（侧栏） | ✓（侧栏） | —（管理台模型库工作台） |
| 柜体 3D、格位/收纳盒操作 | ✓ | ✓ | ✓ | ✓（柜内 3D 对话框） |
| 添加/编辑物品（含拍照识别） | ✓ | ✓ | ✓ | ✓（原生对话框；照片上传走同一会话协议） |
| 扫码录入 | ✓（浏览器相机） | ✓ | ✓（浏览器相机） | —（不渲染扫码视图；需跨端时明确标注） |
| 家庭模型生成/预览确认与绑定 | ✓ | ✓ | ✓ | —（模型库工作台面向系统库治理；家庭模型主路径在家庭端） |
| 待归位/提醒中心/房间管理/物品历史 | ✓ | ✓ | ✓ | ✓（资源视图） |
| 回收站（恢复/彻底删除） | ✓（仅 owner/admin） | ✓（仅 owner/admin） | ✓（仅 owner/admin） | ✓（仅 owner/admin） |
| 系统模型审核与发布 | — | — | — | ✓（管理员在模型库工作台执行） |
| 批量操作/CSV 导出 | —（不做小屏批量） | — | — | ✓ |
| 管理台 | — | — | — | ✓（owner/admin） |
| 安装引导 | ✓（Safari） | ✓ | ✓（Chromium 安装事件） | — |

能力矩阵由 `apps/web/scripts/platform-completeness.mjs` 一类自动化验收覆盖；新增能力先扩展矩阵再实现各端。

### 7.5 功能复用模型（一份规则，多种壳层）

同一能力在三端都完整可用，但入口、页面结构与输入方式不同。复用目标不是让三端长得一样，而是：**业务规则、数据契约、校验、保存与领域操作只维护一份；每端拥有符合自身交互范式的渲染与任务流**（FR-1204、NFR-406）。

| 层 | 职责 | 禁止 |
|----|------|------|
| `packages/shared` + `core` | 领域纯函数、schema/DTO、枚举、错误码与派生口径 | 依赖设备/网络/React |
| `features/<feature>/` | 表单状态、校验、保存编排、查询与命令封装、共享选项 | 引用平台壳层或页面 |
| `screens/<PlatformPage>` | 只组合 feature hook 与平台渲染 | 重新实现校验/保存/结构生成 |
| `admin/**` | PC 管理台壳层、16 视图编排与 `adm-*` 布局，只编排 Core/DataSource 与 `features/admin` hooks | 复制业务规则、另起写接口 |
| `components/desktop/**`（含 `<Name>.module.css`）+ `styles/desktop.css` | 可跨 PC 页面复用的桌面通用组件与浮层骨架 | 绑定管理台业务状态 |

- **柜子定义**：模板、结构生成、校验与迁移只在 `features/cabinet/`；手机 `/new-cabinet` 与 PC `CabinetEditorDialog` 共用 hook，只改布局与输入控件（PC 保存后留在管理台）。
- **物品编辑**：分类/颜色/标签等选项唯一来源；手机添加页与 PC 物品编辑对话框共用编辑状态、校验与 Item 构造。
- **容器与叠放布局**：布局数据、归一化、边界调整与预设属于 feature 模块；同一套可视化编辑器被手机、平板与管理台复用，平台只传 `variant` 与尺寸。
- **3D 与管理台原生能力**：柜内 3D 复用共享 `CabinetScene`，PC 只提供 HUD/关闭/键盘行为；CSV 导出、家庭导出、邀请与批量移动复用共享 DataSource 命令。
- **跨端任务**：依赖手机摄像头等端能力的任务必须显式标注目标端，不允许隐式跳转到另一端的页面伪装完整。
- 平台分支只在渲染层用 `variant`/平台容器表达，不在业务逻辑中散落设备判断；能力完整性由平台能力矩阵脚本验收。

## 8. P1/P2 边界（不渲染入口）

| 边界项 | 处理 |
|--------|------|
| 访客只读分享、`/s/:token` | 不渲染入口；分享不是家庭成员角色 |
| 多家庭切换 | 不渲染切换入口；会话固定一个活动家庭 |
| 审计/任务/存储视图 | 管理台运维组按只读/取消能力提供数据看板；死信重试无 HTTP 端点（由 CLI 或来源视图发起）；模型任务列表为 P0（图 7.3），消费 `GET /admin/jobs?typePrefix=clay.` |
| 商品目录合并/批量导入导出 | 不渲染入口（P1）；导入导出视图的本地 CSV 预检/预览/应用为 P0，但 CSV 上传端点仍为 P1（真实 API 需运维/CLI 提供 `fileId`，媒体白名单仅图片） |
| 借出/归还、到期提醒 | 不渲染借还入口；`lent` 仅只读展示（FR-405 在需求 §8.1 属 P1） |
| `borrow_due` / `seasonal` 提醒 | P1 预留枚举，首版不产生、不渲染 |
| 柜子彻底删除、清空回收站 | P1 边界，不渲染入口（柜子只恢复） |
| 家庭注销 / 数据删除 | P1 边界，不渲染入口 |
| 语音输入、Web Push、儿童模式、扫描/GLB 参考 | 不渲染入口（P2） |
| 编译缓存持久化、实时协同、离线写 | 不实现；只内存编译缓存、无实时推送、离线只读（C-06） |

## 9. 扩展点

| 需求 | 扩展方式 |
|------|----------|
| 更多设备（Android/鸿蒙） | 新增 DeviceKind → Profile 映射与壳层；Core/Data 不变 |
| 原生壳 | 复用 Core、DataSource 契约与会话协议；导航壳层替换为原生 Tab/Sidebar |
| 管理台新增视图 | 在 `src/admin/views/` 增加视图并在 `src/admin/app/route-model.ts` + `routes.tsx` 注册，复用 DataSource 查询/命令；不复制业务规则 |
| 新角色或权限细分 | 扩展共享权限矩阵与 `useCan`；同步会话 DTO 与契约测试 |
| iPad 分栏/多窗口/Stage Manager | Shell 增加窗口级布局；Screens 仍按容器宽度自适应 |
| 多家庭 | 会话增加活动家庭切换；所有查询键与缓存按家庭隔离 |
| 访客分享 | 独立分享令牌与只读页，不复用家庭成员角色 |

## 10. 边界与约束

- **服务端权威**：身份、家庭、权限、结构、摆放、库存、检索、文件、模型、任务与审计以服务端为准；客户端只持有确定性副本与缓存。
- **单一实现**：业务规则、校验、保存逻辑只在 `features/*` + `packages/shared` 实现一次；平台专属页面不得重新实现。
- **单一导航**：导航只改 `PRIMARY_NAV` 一处。
- **单一契约**：端点/DTO/错误码只来自 `packages/shared` 与 [data-and-api.md](./implementation/data-and-api.md)。
- **iOS PWA 限制**：无边缘返回手势（推入页显式返回）、无后台上传与推送、安装与存储隔离（需登录重建）、视口/键盘适配（壳层锚定可见视口矩形、键盘偏移与失焦恢复、捏合缩放门控、`dvh` 回退、输入 ≥16px）、`backdrop-filter` 与 3D 预算化。
- **质量不静默降级**：3D 画质档位显式、用户可见；不得以降低 DPR/分辨率、关闭抗锯齿或阴影换取性能（`AGENTS.md` §6）。
- **无死入口**：任何平台壳层入口都必须对应真实路由、真实接口或明确的纯客户端状态；P1 能力不渲染。
- **响应式而不是分叉**：移动端不提供批量危险操作与 PC 表格；PC 管理台只面向宽屏（管理台入口不开放给移动端）。
- **数据显示口径**：尺寸 cm、件位最多 1 位小数、时间按家庭时区展示；格式化只消费共享纯函数结果（03 §1.5）。

## 11. 交付与运行时边界

三端壳层不改变交付单元：只有一套 PWA 静态产物、一套 API 与一套共享契约。

| 关注点 | 当前设计 | 边界 |
|--------|----------|------|
| 客户端交付 | 同一 PWA 构建产物发布到不可变站点版本目录，由 `current`/`previous` 指针切换 | 不按端拆分部署包，不为某端单独发布 |
| 静态资源 | `index.html`、`sw.js`、manifest 与无 hash 图标由主站提供；带 hash 的 `assets/**` 经 CDN 分发 | 设备判定在运行时完成，不写入构建产物 |
| API 与模型 | 同源 `/api/v1`；3D 只消费服务端返回的 Clay Scene IR v2 与场景聚合 | 客户端不执行 Clay Source，不持有密钥 |
| 服务端派生图 | `renderer` 容器统一生成五视图/缩略图，按内容寻址分发 | 客户端不承担服务端缩略图渲染，不各自建立 WebGL 上下文 |
| 更新 | 新版本提示后刷新；API 保持向后兼容，旧缓存页面不崩溃 | 不做端级灰度；发布是整站单槽替换（见[部署设计](./operations/deployment-design.md)） |
| 版本管理 | 站点版本目录、`releases.json` 清单与保留清理由 `ops deploy` 完成 | 禁止手工复制旧 assets、手改清单或手切 `current` |

## 12. 验收

| 项 | 口径 |
|----|------|
| 端能力矩阵 | 每个 Profile 的导航表面、P0 页面可达、无横向溢出、无隐藏入口缺失；自动化脚本覆盖 |
| 导航单一来源 | TabBar/顶栏/侧栏/管理台入口均来自 `PRIMARY_NAV` 或其声明式可见性；无各端硬编码路由 |
| 共核一致 | 同一数据在 iPhone/iPad/PC 应用的列表、容量展示、路径文案一致；共享纯函数 golden test |
| 权限态 | 四角色矩阵自动化测试通过；viewer 禁用+解释；管理台仅 owner/admin；模型库的管理员/普通成员谓词与家庭作用域覆盖跨家庭拒绝 |
| 数据层 | 页面无直接 fetch；查询键/失效矩阵与 [frontend.md](./implementation/frontend.md) 一致；冲突/离线/降级有页面态 |
| 边界 | P1/P2 入口 grep 为 0；无 `apps/web` 页面导入 mock |
| 质量 | NFR-101/103/105/107 可复现验证；包体预算与 3D 门禁通过 |

## 13. 交叉引用

- 实现契约：[implementation/index.md](./implementation/index.md)、[data-and-api.md](./implementation/data-and-api.md)、[frontend.md](./implementation/frontend.md)、[ui-contract-matrix.md](./implementation/ui-contract-matrix.md)
- 需求与质量属性：[requirements-analysis.md](./requirements-analysis.md)、[backend/requirements.md](./backend/requirements.md)
- B/S 边界与缓存：[browser-server-architecture.md](./browser-server-architecture.md)
- 模型与渲染：[backend/model-library.md](./backend/model-library.md)、[backend/model-system.md](./backend/model-system.md)、[backend/model-format.md](./backend/model-format.md)
- 交付与静态资源：[operations/deployment-design.md](./operations/deployment-design.md)、[operations/static-asset-versioning.md](./operations/static-asset-versioning.md)
- 历史决策登记（非当前依据）：[decisions.md](./decisions.md)
- 交互与设计：[04-interaction-spec.md](../design/04-interaction-spec.md)、[05-system-flows.md](../design/05-system-flows.md)、[03-design-system.md](../design/03-design-system.md)
- 后端专题：[backend/api.md](./backend/api.md)、[backend/auth-and-security.md](./backend/auth-and-security.md)、[backend/jobs-and-events.md](./backend/jobs-and-events.md)、[backend/media-and-models.md](./backend/media-and-models.md)

## 附录：三端能力与导航矩阵

| 能力 | iPhone | iPad | PC / 管理台 | 共享层 |
|---|---|---|---|---|
| 主导航 | 底栏 + 页面内导航 | 顶栏/侧栏 + 底栏 | 侧栏 + 工作台 | `PRIMARY_NAV` |
| 列表与详情 | 列表 → 推入详情 | 列表 + 双栏 | 列表 + Inspector | Core 查询与缓存 |
| 表单与保存 | 原生对话框/面板 | 原生对话框/面板 | Dialog/Inspector | `features/<feature>` |
| 3D 场景 | 详情/柜内/盒内 | 详情/柜内 | 详情/工作台 | `@guiwei/clay-render` |
| 批量与拖拽 | 受控简化 | 支持 | 完整工作台 | 布局纯函数 |
| 管理台 | 不提供 | 不提供 | 桌面宽屏 | 只读运维面 + 模型库工作台 |

约束：平台差异只出现在 `platform/` 与壳层；业务规则、校验、保存与几何消费位于 Core/feature；同一能力不得在端内复制。跨壳层跳转统一使用 `usePlatformNavigate`。
