# 管理台实现设计（独立管理台应用）

> 定位：`/admin` 是独立入口的 PC 管理台应用，不是 PWA 客户端页面、不进入设备壳。
> 本文规定入口架构、模块边界、路由与 URL 契约、键盘与命令模型、复用映射、组件契约与验收锚点；管理台固定 16 个视图，不包含问题页面，问题中心只保留设计契约。模型库的后端与数据契约以[模型库实现级详细设计](./model-library.md)为准，本文只承载管理台路由与复用关系。
> 视觉与信息架构以 [管理台设计](../../design/06-admin-console.md) 为准，数据契约以
> [数据与接口契约](./data-and-api.md) §7.16、[UI 契约矩阵](./ui-contract-matrix.md) §18 为准。
> UI 分层、优先级与治理见 [UI 架构](./ui-architecture.md)；token/组件/模式契约见 [设计系统实现契约](./design-system.md)；壳层与滚动模型见 [UI 布局系统](./ui-layout-system.md)。

---

## 1. 入口架构

### 1.1 同一应用内的独立入口路由

管理台与 PWA 客户端是同一前端应用的两类界面：共享 Provider、DataSource、设计 token、基础与领域组件，
但**不共享页面与壳层**。把管理台做成客户端 SPA 的一个普通页面会带来三个问题：管理台被设备壳导航/转场语义绑架、
管理台代码被误当作客户端页面维护、以及“管理台是否算 PC 页面”的边界模糊。因此管理台是同一 SPA 内的独立入口路由 `/admin`：
代码随首屏构建产物加载，但只在 `/admin` 渲染自己的壳层，仅 owner/admin 可进入。

| 项 | 客户端 | 管理台 |
|----|--------|--------|
| 入口 | `apps/web/index.html` → `/` | 同一文档内的路由 `/admin`（不新增 HTML/部署入口） |
| 挂载 | `AppRoot` → `AppProviders` → `SessionGate` → `AppRoutes` | 同一根 Provider；`AppRoutes` 的 `/admin` 分支渲染 `AdminRoutes`（代码已随首屏加载） |
| 壳层 | `DeviceShell` + 共享页面 | `.adm-console` 独立工作台（不进入设备壳） |
| 路由 | `app/router/route-table.ts` | `src/admin/app/route-model.ts` + `routes.tsx` |
| 资源归属 | 首屏壳层与首页 | 管理台代码随首屏构建产物加载，不额外请求；客户端首屏不渲染管理台壳层与视图 |
| Service Worker | 生产注册（离线只读壳） | 不注册额外 SW；管理台写操作为主，离线只提示不可用 |
| 视口 | 移动优先，支持安装 | 仅桌面宽屏（≥1024px）；收窄视口展示“请使用桌面浏览器”提示，不提供移动布局 |

### 1.2 路由、深链与部署

- 入口集成：`app/router/AppRoutes.tsx` 按 `/admin` 前缀渲染管理台分支——`PlatformProvider kind="desktop"` +
  `RouteErrorBoundary` + `RoleGuard(admin)` + `WarningsToast`，直接渲染已随首屏产物加载的 `AdminRoutes`；
  `PAGE_ROUTES` 中管理台条目为 `{ id: "admin", pattern: "/admin", kind: "workspace", permission: "admin" }`。
- `src/admin/app/routes.tsx` 使用 `<Route path="/admin" element={<AdminConsole/>}>` + 相对子路由；
  视图切换只更新路由与数据查询，不再请求代码；深链 `/admin/items`、`/admin/ops/jobs` 由客户端路由与既有 SPA 回退承担，
  **不需要**新增入口/部署分流或独立 HTML 入口；深链由既有 SPA 回退承担。
- `/manage` 兼容路径在 `ENTRY_REDIRECTS` 中映射到 `/admin`（同一 SPA 内导航）；客户端侧栏与设备切换器的管理台入口
  指向 `/admin`。
- 返回客户端使用同一 SPA 内的 `/` 导航；离开管理台时恢复会话记忆中的设备档（用户上次使用的档位），
  不保证一定是桌面档。

### 1.3 会话与权限

- 会话权威仍是 `GET /auth/session`（复用根 `SessionProvider`/`createSessionSource`），管理台角色要求为
  `owner`/`admin`（ADR-143）；DEV 预览会话与客户端一致（`?viewer=1` 用于权限回归）。
- 未认证：根 `SessionGate` 统一跳转 `/onboarding?next=/admin`；管理台不另建会话门。
- 已登录但无家庭（`role=null`）：根 `FamilyGate` 在进入管理台分支前转到 `/onboarding` 的「创建或加入家庭」，并保留 `next=/admin`；管理台不渲染壳层或数据。
- 非管理员：路由分支的 `RoleGuard` 渲染权限态（说明所需角色、当前角色、返回），不渲染任何管理台数据或导航。
- 401 事件复用 `features/session/session-events`：清空查询缓存并由根会话门接管。

---

## 2. 模块边界与复用

```
apps/web/src/admin/               管理台专属：入口路由、壳层、视图编排、布局样式
apps/web/src/components/desktop/  共享桌面通用组件：Dialog/DataTable/FilterBar/Inspector/CommandPalette/ShortcutHelp/KeyCap/ToastHost
apps/web/src/styles/desktop.css   共享桌面浮层骨架：遮罩、命令面板与键帽；组件私有视觉在 components/desktop/*.module.css
apps/web/src/features/admin/      管理台领域逻辑：queries / mutations / adapters / model（保持端无关）
apps/web/src/features/*           与客户端共享的领域 capability（物品/库存/柜子/收纳盒/目录/模型库/成员/会话/通知/回收站）
apps/web/src/core/                共享纯函数（库存、检索匹配、布局/容量等）
apps/web/src/data/**              DataSource、HTTP、Query、SSE、上传（原样复用）
apps/web/src/styles/**            设计 token、基础类与共享组件样式（原样复用，管理台不覆盖 token 值）
```

强制规则：

1. **禁止在管理台重写业务规则**：批量操作、库存扣减、容量计算、状态迁移、导入幂等、任务重试、模型库审核与当前指针、
   邀请与成员治理都必须调用 `features/*` 的既有 hooks/纯函数或 `features/admin` 的既有 mutations。
2. **渲染层复用优先**：按钮/输入/选择/开关/分段/徽标/chip/表单行/空态/元信息行/图标使用共享类与共享组件
   （`.btn`、`.chip`、`.badge`、`Segmented`、`Switch`、`Slider`、`FormField`、`EmptyState`、`MetaRow`、`Icon`）；
   不与客户端共享的只是页面与壳层。领域组件（库存面板、照片、布局编辑器、模型预览与工作台等）优先加 `variant`/`platform`/`density`
   扩展后复用，禁止在管理台复制一份。移动端 Sheet 型组件的**页面**不复用，但其领域 hooks、mutations、model 文案与
   校验必须复用；桌面侧只重新组织展示容器（例如库存操作在 Inspector 内联展示，而不是复制库存规则）。
3. **桌面通用组件放共享层**：`src/components/desktop/` 的 Dialog/DataTable/FilterBar/Inspector/CommandPalette 等
   是通用桌面能力（PC 端也可复用），不是管理台私有；组件视觉在 `components/desktop/<Name>.module.css`，跨组件共用的遮罩/键帽/命令面板浮层在 `src/styles/desktop.css`。管理台只保留 `.adm-*` 布局类与 `--adm-*` token。
4. **不新增数据访问路径**：视图只消费 `features/admin/*` 与端无关 hooks；新增管理台查询/写操作必须先加在
   `features/admin` 并补测试。

### 2.1 复用映射

| 管理台能力 | 复用资产 |
|-----------|----------|
| 物品表格 / 低库存 / 回收站 | `useAdminItemsQuery`、`useBulkItemsMutation`（move/status/delete/restore）、`useAdminItemPatchMutation`、`selection.ts`、`features/item/model`、`features/taxonomy` 目录查询（房间/分类/标签/状态/收藏/借出筛选） |
| 批量移动 / 待归位 | `useBulkItemsMutation`、`useSceneLocationTreeQuery`、`features/placement` 树选择逻辑（数据） |
| 物品编辑 | `useAdminItemPatchMutation` + `ItemDTO`；分类/标签选择走 `features/taxonomy`（`AdminTaxonomyFields`），颜色来自 `features/item/options.ts`；单位/购买日期/保修/到期进入 PATCH；照片复用 `ItemPhotoManager`、批次复用 `LotManageSheet`、借还复用 `BorrowPanel` |
| 分类与标签 | `features/taxonomy` 查询/写操作、`AdminTaxonomyFields`、系统分类只读判定与删除后果文案 |
| 借还 | `features/borrow`（`useBorrowRecordsQuery`、归还 mutation、到期/逾期文案）、物品 Inspector 内 `BorrowPanel` |
| 库存操作 | `features/inventory`（`InventoryPanel` 的 hooks/mutations）、`core/stock` 文案口径 |
| 柜子 | `useCabinetsQuery`/`useCabinetSceneQuery`、`useCreateCabinetMutation`/`usePatchCabinetMutation`/`useRemoveCabinetMutation`、`CabinetLayoutDesigner`、`features/cabinet/definition`、共享 3D 检视 |
| 收纳盒 | `features/admin/queries.useAdminContainersQuery`、`usePatchContainerMutation`/`usePlaceContainerMutation`/`useMoveContainerMutation`、`ContainerEditorFields` + `features/cabinet/container-draft`（名称/类型/颜色/容量/内部隔板）、`ContainerStackDesigner`（叠放坐标）、`ContainerLayoutDesigner`（共享字段组件内的隔板编辑）、`adapters.containerColumns/compartmentsPayload` |
| 商品目录 | `useAdminCatalogProductsQuery`、`useCreateFamilyProductMutation`/`usePatchFamilyProductMutation`/`useDeprecateFamilyProductMutation`、`useDeleteThirdPartyProductMutation`、`adapters.catalog*`、`features/catalog/model` |
| 模型工作室 | `features/model-library` 的目录/详情查询、工作台 target/batch/run、revision 预览与审核、发布、家庭预览确认、提升与删除 mutations，以及 `ModelPreviewPanel`、五视图证据与工作台行组件；系统模型与家庭模型共用同一端点、同一组件与同一状态，差异只在权限与作用域；客户端 `/models` 推入页复用同一 feature 与组件 |
| 系统集发行物 / 运行时 | `features/model-library` 的发行物导出/导入预演与应用、RuntimeProfile preflight/cutover、库状态与健康查询；`ReleasePlanPanel`、`ProfilePlanPanel` 与冲突/缺口文案；分别由「导入导出 · 系统集」页签与「运维中心 · 运行时状态」区承载；仅管理员 |
| 成员 | `features/family` 查询/写操作、`features/admin` 账号治理 queries/mutations（显示名/停用恢复/安全总览/定向吊销）、`useAdminStatsQuery` 的成员计数、邀请链接逻辑（`features/family/invite-link`） |
| 导入 / 导出 | `useImportTemplateQuery`、`useCreateImportUploadMutation`/`useAbortImportUploadMutation`、`DataSource.admin.importContentWriter`（原始 text/csv 字节流 + 进度/取消）、`usePreviewImportMutation`/`useApplyImportMutation`/`useRollbackImportMutation`、`useAdminExportMutation`/`useFamilyExportMutation`、`useJobQuery`、`csv.ts` |
| 任务 / 审计 / 存储 | `useAdminJobsQuery`、`useAdminCancelJobMutation`/`useRetryAdminJobMutation`、`useAdminAuditQuery`、`useAdminStorageQuery`、`model.ts` 文案 |
| 总览 | `useAdminStatsQuery`、`useAdminItemsQuery`（低库存/最近入库）、`useAdminJobsQuery` 摘要 |
| 登录/会话 | `SessionProvider`/`createSessionSource`/`features/session`、`features/auth` 的 `next` 语义 |

---

## 3. 路由、导航与 URL 状态

`route-model.ts` 是管理台唯一的视图与导航来源；侧栏、命令面板、快捷键、面包屑、文档标题都从它派生。

| id | 路径 | 导航标签 | 分组 | G 序列 | 说明 |
|----|------|----------|------|--------|------|
| overview | `/` | 总览 | 工作台 | `g o` | KPI、分布、低库存、最近入库、任务摘要 |
| items | `/items` | 物品 | 库存 | `g i` | 服务端筛选（房间/分类/标签/状态/收藏/借出/低库存/临期）、排序/分页、回收站视图与批量恢复、固定 28px 操作列、行选择、批量、Inspector |
| low-stock | `/low-stock` | 低库存 | 库存 | `g l` | 固定 `filter=low` 的物品视图 + 补货快捷 |
| cabinets | `/cabinets` | 柜子 | 库存 | `g c` | 柜体列表、新建/编辑、柜内 3D 检视、删除（物品进待归位） |
| containers | `/containers` | 收纳盒 | 库存 | `g b` | 收纳盒列表、编辑收纳盒（基本信息/容量/内部隔板）、叠放、整体移动 |
| taxonomy | `/taxonomy` | 分类与标签 | 库存 | `g n` | 分类层级（系统只读、家庭分类可新建子类/改名/删除上移）与标签 CRUD；删除后果在确认层说明 |
| borrows | `/borrows` | 借还 | 库存 | `g r` | 借出中/已逾期/已归还/全部筛选、约定归还与逾期、行内归还确认 |
| catalog | `/catalog` | 商品目录 | 数据与团队 | `g p` | 系统只读 + 家庭编辑/停用 + 第三方只读/删除（If-Match/审计/失效 catalog）；不提供第三方编辑 |
| models | `/models` | 模型工作室 | 数据与团队 | `g s` | 模型库工作台：系统与家庭模型共用目录、target/batch/run、revision 预览与审核、发布当前指针、预览确认、编辑元数据、提升与硬删除；系统作用域管理仅管理员可用；不展示发布记录、目录副本、回滚或下架/归档操作 |
| exchange | `/exchange` | 导入导出 | 数据与团队 | `g d` | Tabs：导出（物品 CSV/家庭全量）/ 导入（选择/拖拽文件→本地预检→二段式上传（进度/取消）→服务端预览（映射/错误/警告）→应用（逐行结果）→批次回滚；模板下载）/ 系统集（发行物导出、导入预演与整包应用、资产暂存；`?tab=system`） |
| members | `/members` | 成员 | 数据与团队 | `g m` | 成员列表（显示名/用户名/角色/状态/加入时间/最近登录）、详情抽屉（账号事实、登录安全总览与定向吊销、治理动作与审计深链）、角色/移除/邀请；owner 保护与 1024 固定操作列 |
| ops-center | `/ops/center` | 运维中心 | 运维 | `g y` | 恢复就绪结论（备份成功 + 校验通过 + 近期演练成功才「可恢复」）、备份历史/恢复点、部署历史与失败原因、CDN 证书 message/mode、服务健康/维护态/自检/CDN、操作队列明细；按权限只读，owner 可经固定队列发起 `backup.start`/`backup.verify`/`gc`/`certificate.renew` 并仅对已失败操作重放；排队/运行中动作禁用新动作；发布/回滚/恢复/演练/维护/账号恢复经分组 CLI 交接（只复制不执行，参数按当前事实代入） |
| jobs | `/ops/jobs` | 任务 | 运维 | `g j` | 任务进度、取消（queued/running）与死信重试（仅 dead）；类型筛选按家庭任务域生成，系统任务明确不在家庭视图 |
| audit | `/ops/audit` | 审计 | 运维 | `g a` | 只读审计查询：服务端动作/动作前缀、操作者、实体、结果与时间范围筛选；成员治理与运维提交动作有中文动作字典；实体 id 只出现在详情，支持成员详情 `entityType/entityId` 深链 |
| storage | `/ops/storage` | 存储 | 运维 | `g t` | 配额、文件、导出与磁盘水位（只读） |
| settings | `/settings` | 设置 | 运维 | `g ,` | 工作区偏好（密度/外观/减少动态）、会话与版本信息 |

- 模型库的环境级操作不单独占视图：系统集发行物由「导入导出 · 系统集」承载，RuntimeProfile preflight/cutover 与模型库健康由「运维中心 · 运行时状态」承载；`/admin/library` 只做兼容重定向到 `/admin/exchange?tab=system`。
- 问题中心当前只保留设计契约（见[问题中心](../backend/problem-center.md)）：当前运行面不新增独立存储/API/页面，管理台不提供问题页面，只提供只读状态/任务/存储页与固定低风险队列操作。
- 管理台没有发布、回滚、恢复、演练、站点切换或任意命令入口；这些操作只经宿主 `ops` CLI（运维中心提供按任务分组的命令交接，只复制、不执行，发布 tag/备份点/站点版本按状态代入，无法代入的标记为待确认）。运维中心展示的发布版本、备份与 CDN 证书状态均为只读聚合；失败重放只重新提交同一白名单动作，不提供任意命令、参数或原 requestId 复用。
- 取消已排队的一键操作需要宿主控制面撤销协议，当前未实现：界面只展示 running/pending 明细并如实说明“不支持取消、等待执行或过期”。
- 列表视图的筛选、排序、密度、选中项写入 URL 查询参数（`q`、`filter`、`sort`、`dir`、`density`、`page`、`item`），
  刷新/分享/返回均可还原；游标分页在 URL 中保留游标栈（`cursor` 为当前游标，`prev` 为返回栈），不把整表状态放全局 store。
- Inspector 选中项：物品用 `?item=<id>`；柜子用 `?cabinet=<id>`；其余资源用 `?detail=<id>` 或对话框。
- `document.title` 按 `管理台 · <视图名> · 归位` 更新；命令面板与 G 序列只作用于管理台。
- 面包屑：`管理台 / <分组> / <视图>`；选中 Inspector 时追加资源名。

---

## 4. 壳层布局与滚动契约

```
.adm-console[data-admin-console][data-view=<id>]         高度 = 100dvh，display:grid
├─ .adm-sidebar                                           固定列：品牌 / 家庭卡 / 分组导航 / 用户卡（自身可滚）
└─ .adm-main                                              网格行：标题行 / 内容区
   ├─ .adm-header                                         固定行：面包屑、标题、计数、全局动作
   ├─ .adm-content[data-scroll-root]                      唯一纵向滚动根（含视图工具栏与表格/卡片）
   └─ .adm-statusbar                                      固定行：计数/快捷键提示/会话与同步状态
浮层：.adm-overlay（命令面板、快捷键帮助、对话框），portal 到 `[data-admin-console]`，绝对定位覆盖整台
```

- 文档与 `body` 不滚动；`[data-scroll-root]` 唯一（布局门禁断言）。
- PC 最小宽度 1024；≥1280 时 Inspector 常驻 380–420px 右栏；<1280 时 Inspector 改为覆盖式抽屉（仍为桌面交互）。
- 焦点：视图切换回到标题/首个可操作元素；对话框焦点陷阱与归还复用 `components/overlay-focus`；
  表格为 `role="table"`/`role="row"`，行 `tabIndex` 参与 roving focus。
- 密度三档（紧凑 36px / 标准 44px / 舒适 52px 行高）由设置与头部“密度”按钮控制，持久化到 localStorage（键 `guiwei-admin`），
  与客户端偏好隔离。

---

## 5. 键盘与命令模型

| 键 | 行为 | 作用域 |
|----|------|--------|
| `⌘K`/`Ctrl+K` | 打开/关闭命令面板（模糊过滤，Enter 执行，↑↓ 选择） | 全局（输入框内仍允许 Ctrl+K） |
| `/` | 聚焦当前视图搜索框 | 全局（输入框内不劫持） |
| `G` + 字母 | 切换视图（见 §3 表） | 全局（输入框内不劫持） |
| `J`/`K` | 下一行/上一行（表格或列表） | 列表视图；输入框/对话框内不劫持 |
| `Space` | 勾选/取消勾选当前行 | 列表视图 |
| `Enter` | 打开当前行（Inspector/详情/编辑器） | 列表视图 |
| `E` | 编辑当前选中资源 | Inspector 存在时 |
| `⌘E`/`Ctrl+E` | 导出当前筛选 | 物品/低库存/收纳盒 |
| `?` | 打开快捷键帮助 | 全局 |
| `Esc` | 逐层关闭：命令面板/帮助 → 对话框 → 批量选择 → Inspector → 清行焦点 | 全局 |
| 行内 `Shift+单击`/`⌘+单击` | 范围选择/追加选择 | 表格 |
| 右键行 | 上下文菜单（编辑/移入待归位/移动/删除等，按视图能力） | 表格 |

- 快捷键分发在壳层统一捕获，视图通过注册 `AdminRowController`（`rowCount`、`activeIndex`、`setActiveIndex`、
  `toggleSelection`、`openActive`、`clearSelection`）与 `AdminCommand[]` 接入；输入框/文本域/组合键输入不劫持。
- 命令面板命令来自：视图切换、视图注册命令（刷新/全选/导出/新建…）、当前行操作、全局帮助与退出。
- 帮助面板按视图显示快捷键表；G 序列等待态在头部显示 `G · 等待视图键`。

---

## 6. 组件契约

视觉原语复用共享类与共享组件（`.btn`、`.chip`、`.badge`、`Segmented`、`Switch`、`Slider`、`FormField`、
`EmptyState`、`MetaRow`、`SectionHeader`、`Icon`），不另造 admin 视觉套件。以下为桌面场景新增的**共享**组件：

| 组件 | 位置 | 职责与关键 props |
|------|------|------------------|
| `Dialog` | `components/desktop/Dialog.tsx` | 桌面模态：portal 到管理台根、焦点陷阱、Esc 关闭、焦点归还、宽度档、footer、testId |
| `KeyCap` | `components/desktop/KeyCap.tsx` | 键帽展示（共享 `.kbd` 语义） |
| `Inspector` | `components/desktop/Inspector.tsx` | 右侧检视骨架：`open`、`title`、`onClose`、分区、底部动作；`data-testid="admin-inspector"` |
| `CommandPalette` | `components/desktop/CommandPalette.tsx` | 通用命令面板：`commands`、`open`、`onClose`、模糊过滤、↑↓/Enter |
| `ShortcutHelp` | `components/desktop/ShortcutHelp.tsx` | 快捷键帮助浮层：分组快捷键表 |
| `ToastHost` | `components/desktop/ToastHost.tsx` | 桌面结果提示宿主（aria-live）；不订阅警告总线 |
| `FilterBar` | `components/desktop/FilterBar.tsx` | 搜索（`/` 聚焦）、筛选、排序、结果计数、重置、主操作插槽 |
| `DataTable` / `Pager` | `components/desktop/DataTable.tsx` | 列/对齐/排序头/选择列/密度/活跃行/右键/粘性表头/骨架；游标分页 |
| 批量条 / 逐项结果 / 状态栏 / 面包屑 / KPI | 管理台视图或壳层内 | 管理台组合件，只做布局与编排 |

视图默认导出（`src/admin/views/<area>/<Name>View.tsx`）无 props，自行读取路由/URL 状态并注册键盘命令；
每个视图根节点必须带 `data-testid="admin-view-<route id>"`。共享组件若被管理台与 PC 端同时使用，
必须保持通用 API，管理台不得为其加只服务本端的特殊分支。

共享边界说明：`components/desktop/**` 的默认 portal 宿主、锚点与 Inspector 插槽当前面向管理台（`[data-admin-console]`、
`admin-*` testid、`[data-admin-inspector-slot]`），通过 `portalTarget`/`testId` 等 props 可覆盖；PC 端复用时需要提供
自己的宿主与锚点。`DataTable`/`FilterBar`/`Dialog`/`CommandPalette`/`KeyCap`/`ToastHost` 为通用桌面组件；
`Inspector` 的插槽契约由管理台壳层提供，属于管理台的组合层。

---

## 7. 数据一致性与失效

- 查询键、staleTime、失效矩阵沿用 `features/admin/queries.ts` 与 `data/query/invalidation.ts`；
  管理台不自行拼缓存键或手写失效逻辑。模型库视图使用共享的 `QK.models.*`、`QK.model.*` 与 `QK.admin.library.*` 键：
  目录与详情按 `catalog_version`/ETag 条件读，发布、审核、确认、提升、删除、导入与 Profile cutover 后按
  [`frontend.md`](./frontend.md) §6.3 失效模型族与相关物品/场景查询。
- 写操作成功后按既有失效矩阵刷新；批量操作逐行结果在视图内展示，不静默重试；部分成功保留成功项并刷新列表。
- 第三方目录删除只作用于 `scope='third_party_cache'`：请求携带 `If-Match`，成功后写审计并失效 `catalog` 域根与管理台目录列表；428/409 冲突重载当前行，删除后下一次查询重新请求 ShowAPI。系统目录仍只读，家庭商品仍编辑/停用，第三方目录不提供编辑。
- 所有异步写显示行内进度/禁用原因；网络失败、403、409/412、422 按 `features/admin/model.describeAdminError` 映射文案。
- 管理台自身警告（运维状态 `warnings[]`、导入预览警告等）在对应视图内联展示；只有全局作用域的跨功能区服务降级警告经共享 `WarningsToast` 轻提示（管理台保留该宿主，作用域见 [frontend.md](./frontend.md) §9.1）。

---

## 8. 验收锚点（E2E 契约）

| 锚点 | 说明 |
|------|------|
| `[data-testid="admin-console"]` | 管理台根 |
| `[data-admin-view]` / `data-view` | 当前视图 id |
| `[data-testid="admin-nav-<id>"]` | 侧栏导航项 |
| `[data-testid="admin-view-<id>"]` | 视图根 |
| `[data-testid="admin-header"]`、`admin-breadcrumb`、`admin-view-title` | 标题行 |
| `[data-testid="admin-command-open"]`、`admin-command-palette`、`admin-command-input`、`admin-command-item` | 命令面板 |
| `[data-testid="admin-help"]`、`admin-shortcuts` | 帮助浮层 |
| `[data-testid="admin-density"]` | 密度切换 |
| `[data-testid="admin-statusbar"]`、`admin-status-count` | 底部状态栏 |
| `[data-testid="admin-table"]`、`admin-row-<id>`、`admin-row-active`、`admin-select-<id>`、`admin-select-all` | 表格 |
| `[data-testid="admin-filter-search"]`、`admin-filter-<id>`、`admin-sort`、`admin-pager-next`、`admin-pager-prev` | 筛选/排序/分页 |
| `[data-testid="admin-inspector"]`、`admin-inspector-close`、`admin-inspector-<section>` | Inspector |
| `[data-testid="admin-bulk-bar"]`、`admin-bulk-result` | 批量条与逐行结果 |
| `[data-testid="admin-dialog"]`、`admin-dialog-submit`、`admin-dialog-cancel` | 对话框 |
| `[data-testid="admin-catalog-tab-third-party"]`、`admin-catalog-third-party-row-<id>`、`admin-catalog-third-party-delete`、`admin-catalog-third-party-confirm` | 第三方目录只读/删除 |
| `[data-testid="admin-model-<tab>"]`、`admin-model-scope-<scope>`、`admin-model-card`、`admin-model-row-<id>` | 模型库目录/工作台 |
| `[data-testid="admin-model-detail"]`、`admin-model-preview`、`admin-model-review`、`admin-model-publish`、`admin-model-confirm`、`admin-model-promote`、`admin-model-delete` | 模型详情与动作 |
| `[data-testid="admin-model-run"]`、`admin-model-run-continue`、`admin-model-run-check`、`admin-model-run-cancel`、`admin-model-batch` | Run 面板与批次 |
| `[data-testid="admin-system-set"]`、`admin-system-set-export`、`admin-system-set-import`、`admin-system-set-plan`、`admin-system-set-apply-impact`、`admin-ops-runtime`、`admin-ops-runtime-state`、`admin-ops-runtime-health`、`admin-ops-runtime-preflight`、`admin-ops-runtime-cutover` | 系统集发行物与运行时状态 |
| `[data-testid="admin-feedback"]` | 行内反馈 |
| `[data-testid="admin-view-<id>"] [data-testid="admin-*"]` | 视图内部动作（按视图约定） |
| `[data-testid="admin-ops-action-replay"]`、`admin-ops-recent-replay-<id>`、`admin-ops-dialog-replay` | 失败操作重放（确认弹窗说明新请求与原请求关系） |

E2E 必须覆盖“点击 → 输入 → 看到结果”的完整链路：导航切换、命令面板、键盘 J/K/Space/Enter/Esc、搜索输入、
筛选/排序、分页加载、Inspector 打开与动作、对话框编辑保存、批量操作逐行结果、导入预检/应用、导出任务创建与下载态、
任务取消/重试、模型库目录与工作台、revision 预览与审核、发布当前指针、家庭预览确认、删除引用阻塞、提升确认、
发行物预演/应用与 Profile preflight/cutover 的计划与冲突状态、商品目录第三方只读/删除（二次确认、If-Match 冲突、
审计记录与失效重取）、成员邀请、权限拒绝、离线提示、错误重试。

---

## 9. 与客户端的边界

- 管理台不渲染设备壳、TabBar、PWA 安装提示、移动 Sheet；不把用户带回客户端页面伪装成管理台任务。
- 依赖手机摄像头的任务（如扫码录入）不在管理台提供；需要时以文案标注为跨端任务。
- 跨端边界（管理台不渲染假入口，给出明确文案）：
  - 回收站恢复/彻底删除：客户端回收站页面负责；管理台只做软删除并提示 30 天可恢复。
  - 照片上传/编辑、扫码录入、物品级 3D 预览与拆包：客户端添加/详情页负责。
  - 家庭设置（家庭名/时区/提醒阈值）：客户端负责；管理台不渲染假入口。收纳盒在格位内新建由客户端与管理台的新建对话框提供；收纳盒属性（名称/类型/颜色/容量/内部隔板）编辑、叠放、移动与删除在客户端与管理台都可用，两端共用 `ContainerEditorFields`、容器草稿映射与 `PATCH /containers/:id` 契约；标签打印只在客户端提供，管理台不渲染标签 UI。
  - 管理台新建物品为快速登记（照片/批次/库存初始值在客户端补齐）。
- 客户端与管理台共享同一家庭数据与会话；管理台写操作后客户端对应查询按失效矩阵自然更新。
- 第三方目录只在管理台「商品目录」中只读展示与删除；客户端不渲染第三方目录管理入口，也不提供编辑。删除是硬删除，已创建物品与家庭商品不受影响。
- 模型库是跨壳层共享页面的示范：客户端 `/models` 推入页与管理台 `/admin/models` 复用同一 feature、同一页面组件与同一 URL 状态，管理台只提供桌面表格、Inspector 与命令；系统集发行物与 RuntimeProfile 只属于管理台，不渲染客户端入口。
- 客户端侧栏与管理台之间是同一 SPA 内导航（`/admin` 与 `/`），离开管理台时恢复会话记忆中的设备档；管理台“返回客户端”同样走同一 SPA 导航，不整页刷新。
- 共享桌面组件（`components/desktop/**`）默认宿主/锚点面向管理台，可通过 props 覆盖；PC 端复用时需要提供自己的宿主（如 `portalTarget` 与 testid 前缀），管理台壳层只负责提供 `[data-admin-console]` 宿主与 Inspector 插槽。

---

## 10. 模块文件布局

```
apps/web/src/
├─ app/router/                            # 根路由：/admin 分支渲染管理台（代码随首屏产物，设备壳外）
├─ components/
│  └─ desktop/                            # 共享桌面通用组件（§6，PC 端可复用）
│     ├─ Dialog.tsx  DataTable.tsx  FilterBar.tsx  Inspector.tsx
│     ├─ CommandPalette.tsx  ShortcutHelp.tsx  KeyCap.tsx  ToastHost.tsx
├─ styles/
│  └─ desktop.css                         # 共享桌面浮层骨架（遮罩/命令面板/键帽）
└─ admin/                                 # 管理台专属
   ├─ app/
   │  ├─ route-model.ts                   # 视图/导航/序列/标题唯一来源
   │  ├─ routes.tsx                       # `<Route path="/admin">` + 视图路由
   │  ├─ AdminConsole.tsx                 # 壳层组合（侧栏/标题/内容/状态栏/浮层）
   │  ├─ admin-runtime.tsx                # 行控制器/命令/状态栏上下文
   │  ├─ use-admin-hotkeys.ts             # 键盘分发
   │  └─ density.ts                       # 密度偏好
   ├─ views/                              # 16 个视图（每个视图自带 URL 状态与行控制器）
   │  ├─ overview/ items/ low-stock/ cabinets/ containers/ taxonomy/ borrows/
   │  ├─ catalog/ models/ exchange/ members/ ops/ settings/
   └─ styles/
      ├─ base.css                          # :root/密度 token、`.adm-console` 根网格/表面/14px 上下文排版、滚动条
      ├─ sidebar.css                       # 侧栏内部（品牌/工作区/导航/账号）
      ├─ shell.css                         # 子区域布局与 `.adm-header`
      ├─ primitives.css                    # 视图共享原语：feedback/row-actions/cell/form-errors/muted
      └─ views/                            # 各视图布局样式（单文件 ≤800 行）
```

样式不写轮次/日期命名；管理台布局类使用 `.adm-*` 命名空间，视觉原语复用客户端共享类（`.btn`/`.chip`/`.badge` 等），
不修改客户端 token 与共享组件样式。样式所有权：`.adm-console` 根规则只在 `base.css`，`.adm-header` 只在 `shell.css`，
侧栏内部只在 `sidebar.css`，视图共享块只在 `primitives.css`；`views/*.css` 只写视图网格/列宽/顺序，不复制控件与共享块视觉。
