# tests/e2e — 统一 E2E / 回归入口

本目录是原型回归脚本迁移后的受控 E2E 基座：统一入口、单浏览器实例、产物不进入知识型目录。
重型浏览器测试仍属串行执行的显式检查，默认入口只跑轻量冒烟。

## 运行方式

```powershell
node tests/e2e/run.mjs                                # 默认：dev 服务 + 轻量冒烟
node tests/e2e/run.mjs --list                         # 列出检查与旧脚本迁移映射
node tests/e2e/run.mjs --server preview               # 生产构建 + vite preview + 轻量冒烟
node tests/e2e/run.mjs --check routes                 # 路由覆盖（19 共享屏幕 + 1 公开邀请 + 管理台 + 404 + 入口重定向）
node tests/e2e/run.mjs --check family-pages           # 家庭页四块 + /family/settings 五选项卡 + 成员/邀请/只读
node tests/e2e/run.mjs --check account-security       # /account 账号安全 + /family/settings 家庭归属
node tests/e2e/run.mjs --check admin-console          # 管理台独立入口 /admin：14 视图/键盘/表格/Inspector/导入导出
node tests/e2e/run.mjs --check admin-ops-center       # 运维中心 M0–M6 / 低风险操作 / 降级态 / CLI 只读交接
node tests/e2e/run.mjs --check bundle                 # 生产 bundle 扫描（无浏览器，需构建）
node tests/e2e/run.mjs --server preview --check smoke,routes,bundle
node tests/e2e/run.mjs --check visual                 # 关键页视觉检查
node tests/e2e/run.mjs --check platform               # 三端能力矩阵（重型）
node tests/e2e/run.mjs --check performance            # 3D 画质/draw call/布局/导航基线（重型）
node tests/e2e/run.mjs --all                          # 全部检查（重型，串行）
```

- 基础地址默认 `http://127.0.0.1:5177`，可用 `--base-url` 或 `GUIWEI_E2E_BASE_URL` 覆盖（只允许本机回环）。
- `--server dev`（默认）自动起停 Vite dev server；`--server preview` 会先执行 `apps/web` 生产构建，
  再起 `vite preview`，用于验证生产 standalone 壳层与真实构建产物。
- 端口未监听时自动启动对应服务，退出路径（含异常）用进程树终止；已有服务则复用。`--no-server` 要求服务已启动。
- `--skip-build` 只用于「源码正在并行修改、构建暂时不可用」时复用最近一次 dist 做诊断；正式验收不得使用。
- 产物（截图）写入 `tests/e2e/test-results/`（本目录 `.gitignore` 排除），按内容命名；不写 `docs/design/`。
- 浏览器实例由 `apps/web/scripts/isolated-browser.mjs` 的 `launchIsolatedBrowser()` 创建，全程只允许一个实例；
  检查串行执行，重型检查一次只跑一个浏览器。

## URL 与路由约定

应用已迁移到 **BrowserRouter pathname 路由**（`/m` `/pad` `/pc` 为入口重定向，`/manage` 为旧管理台路径兼容跳转，
`/admin` 是同一 SPA 内的管理台独立入口路由——设备壳之外、桌面壳层、14 视图）。
`config.buildAppUrl()` 以 pathname 为主构造 URL，支持 base path、查询参数与可选 hash；
不再使用 `#/` hash 路由，深链/刷新由服务端 SPA 回退承担。

## preview（无后端）会话语义

生产构建 + 无后端时，`SessionGate` 的真实会话语义是：`/`、受保护屏幕/占位页、`/admin`（管理台）、未知路径都先重定向到
`/onboarding?next=…`（公开 `/join/:token` 除外）；唯一网络失败是 `GET /api/v1/auth/session` 的 404
（静态服务器无 API），属于预期探测。`smoke`/`routes` 在 preview 模式按此断言，并用 response 监听证明没有其他
静态资源 4xx/5xx；404 内容、占位骨架与屏幕标题的完整覆盖由 **dev 模式**承担（DEV 预览会话）。
认证后的真实路由 E2E 待前端接入真实 API 后补；API 行为断言由 `tests/security/auth` 真实链路套件承担。

## 浏览器锁与并行运行

全局只允许一个隔离浏览器、且只允许一个 E2E 入口进程；其他成员并行运行 `tests/e2e/run.mjs` 时，
后启动者会因锁占用失败，应等待其结束再重试，禁止并发启动第二个浏览器。端口冲突时可用
`--base-url http://127.0.0.1:<port>` 使用独立端口，避免复用他人遗留服务。

## 多端视口/DPR/触控矩阵（单一事实源 `tests/e2e/device-matrix.mjs`）

| 设备档 | 视口（CSS px） | DPR | isMobile / hasTouch | 期望壳层 | 主要检查 |
|--------|----------------|-----|---------------------|----------|----------|
| `iphone` | 390×844 | 3 | true / true | `data-device=iphone`（底栏、无侧栏） | smoke、p4d-pages、p4d3-find-scan、notify-pages、real-api、flows 全流程、performance 3D |
| `iphone-large` | 430×932 | 3 | true / true | `data-device=iphone`（底栏、无侧栏） | flows 关键步骤（多设备截图） |
| `ipad-portrait` | 834×1194 | 2 | true / true | `data-device=ipad-portrait`（顶部标签、无侧栏） | visual、platform、flows 关键步骤 |
| `ipad-landscape` | 1194×834 | 2 | true / true | `data-device=ipad-landscape`（侧栏） | platform、routes `/pad` 入口、flows 关键步骤 |
| `pc` | 1440×900 | 1 | false / false | `data-device=desktop`（侧栏工作台） | visual、platform、routes、flows 全流程 |

- 关键约束：iPad 横屏宽度 1194 已 ≥1100，必须保留 `hasTouch:true`（coarse pointer），否则真实设备判定
  会落入 desktop；`routes` 入口与断点用例用 `canonicalContext()`/`boundaryContext()` 保证。
- 断点用例（platform）：699（touch）→iphone、700（touch）→ipad-portrait、1099（fine）→iphone、1100（fine）→desktop，
  均不显式传 `?device=`，验证 `platform/device.ts` 的判定顺序。
- 断言：`assertCanonicalViewport()` 校验 innerWidth/innerHeight、devicePixelRatio、coarse pointer 与壳层
  `data-device`；管理台 `/admin` 渲染在设备壳之外（无 `.app[data-device]`），该处跳过壳层项但保留视口/DPR/触控断言。
- 截图按设备命名（`visual-*-iphone-*`、`visual-*-ipad-portrait-*`、`visual-*-pc-*` 等）；performance 仅在
  空闲机器运行并记录原始数据（软件 WebKit 帧时间只记录不加放行结论）。


> 前置：仓库根目录；已安装依赖；无其他 e2e 进程占用浏览器锁；preview 会在入口内自动构建，
> 正式验收**不得**使用 `--skip-build`。每轮运行会清空并重建 `tests/e2e/test-results/`（需要保留旧截图时先复制）。

### dev（Vite dev server + DEV 预览会话；页面内容可测）

```powershell
# 轻量日常回归（默认 smoke）
node tests/e2e/run.mjs

# 轻量组合（壳层/路由/P4d-2/P4d-3 批次 A+B/P7 索引）
node tests/e2e/run.mjs --check smoke,routes,p4d-pages,notify-pages,p4d3-find-scan,p7-journeys

# 全量回归（浏览器检查 + bundle 构建；重型 platform/performance 串行，需空闲机器）
node tests/e2e/run.mjs --check smoke,routes,p4d-pages,visual,platform,performance,bundle

# 仅 3D 性能复核（空闲机器；原始数据记录，不做自动放行结论）
node tests/e2e/run.mjs --check performance
```

### 真实分步旅程（flows；真实 API + 生产构建冻结产物 + 真实 worker）

```powershell
# 一条命令：构建并冻结生产 bundle → 真实 API + 静态预览 + Worker → 独立账号/通知 → 5 设备分步 E2E → 清理
node scripts/e2e/run-real-flows.mjs --web-mode preview --json docs/progress/e2e-real-flows-results.json

# 开发态热调试（源码可能被并行修改，HMR 会影响稳定性；正式验收用上面的 preview）
node scripts/e2e/run-real-flows.mjs --web-mode dev

# 只跑主设备全流程 / 指定旅程 / 复用仓库外账号
node scripts/e2e/run-real-flows.mjs --web-mode preview --devices iphone,pc --mode full
node scripts/e2e/run-real-flows.mjs --web-mode preview --devices iphone --mode full --journeys inventory,inbox,trash
node scripts/e2e/run-real-flows.mjs --web-mode preview --account-env C:\Data\Code\secrets\e2e-flows.dev.env --keep-account

# 对已启动的真实环境直接跑（凭证经环境变量注入，不打印）
node tests/e2e/flows/run.mjs --base-url http://127.0.0.1:5197 --devices iphone,pc --mode full
```

- 前置：数据库隧道可用、仓库外 `db.env` 提供 `DATABASE_URL`、已 `pnpm run build`、浏览器锁空闲；
  **必须启动真实 worker**（检索索引任务），否则找物会空结果。
- 产物：截图 `docs/progress/shots/e2e-real-flows/<journey>/`，结果 JSON 与报告
  `docs/progress/e2e-real-flows-results.json`、`docs/progress/e2e-real-flows-report.md`。
- 步骤契约/动作/断言/多设备模式见 `tests/e2e/flows/README.md`；失败不重试、不静默跳过。

### preview（生产构建 + vite preview；无后端按真实会话语义）

```powershell
# 轻量组合（/ → /onboarding、standalone、受保护路由守卫、bundle 扫描）
node tests/e2e/run.mjs --server preview --check smoke,routes,p4d-pages,bundle

# 端口冲突/复用遗留服务时使用独立端口
node tests/e2e/run.mjs --server preview --check smoke,routes,p4d-pages,bundle --base-url http://127.0.0.1:5199
```

- **模式适用范围**：`smoke` / `routes` / `p4d-pages` 双模式可用（内部按模式分支断言）；
  `visual` / `platform` / `performance` 需要已认证的 DEV 预览会话，**仅 dev**；`bundle` 只扫描 dist（无浏览器），
  可单独在任何模式下运行（会触发构建）。
- **预期基线（2026-11-09，P4d-2 63a 阶段）**：
  - dev smoke：10 PASS + 1 SKIP（standalone 仅 preview）；
  - dev routes：31 PASS（15 屏幕 + 3 占位 + 404 + 4 入口）；
  - dev p4d-pages：**54 PASS + 0 SKIP**（63a/63b/63c 全部，含成功页四动作/AI 降级/上传失败重试/柜体场景）；
  - dev notify-pages：5 PASS + 1 SKIP（通知能力待 P4d-3 页面；§22）；
  - preview smoke：16 PASS；preview routes：16 PASS；preview p4d-pages：8 PASS；bundle（两种模式）：18 PASS；
  - performance（空闲机器）：9 项断言（3D 首屏 <2500ms、draw call ≤35、布局不遮挡、导航提交 <150ms）。
- **运行后自检**：端口（5177/5199）释放、`%TEMP%\guiwei-isolated-browser.lock` 不存在、
  `WebKitWebProcess`/`WebKitNetworkProcess` 残留为 0；失败时先看是否被其他成员 e2e/集成测试占用资源。
- **停止条件**：出现非预期 FAIL 时立即停止后续重型检查并保留截图/控制台日志；不得用 `--skip-build` 或放宽断言绕过。

## P4d-2 页面选择器与模拟开关（p4d-pages）

- **63a 物品详情**：`item-detail`/`item-identity`/`item-title`/`item-location-card`/`item-inventory-card`/
  `item-history-section`/`item-permission-notice`/`item-feedback`；历史默认折叠（`data-open=0` 时正文不挂载），
  断言历史行前先点 `.card-section__toggle` 展开；`?viewer=1` 只读、`?conflict=1` 409 反馈、
  `?deleted=1` 软删+恢复；未知 id 空态「这件物品不在了」。
- **63b `/add`**：`add-screen[data-stage]`、`add-capture-entry`/`add-album-entry`/`add-scan-entry`/
  `add-manual-entry`、`add-recognize-stage[data-phase]`、`add-upload-error`/`add-upload-retry`/
  `add-upload-manual`、`add-form`/`add-name`/`add-location`/`add-save`、`add-ai-badge[data-tone]`/
  `add-ai-notice`、`add-success` 四动作 `add-success-view/cabinet/continue/home`。
  DEV 开关：`?uploadFail=1`（首写失败、重试成功）、`?ai=disabled|degraded|draft`（默认 disabled）。
- **63c `/cabinets/:id`**：`cabinet-scene[data-state]`、`cabinet-list-open`（先点才出现格位）、
  `cabinet-cell-*`、`cell-detail-sheet`、`cabinet-capacity-note[data-over]`、`cabinet-container-*`、
  `container-detail-sheet`、`cabinet-container-capacity`、`cabinet-inbox-entry[data-count]`。
- preview 使用同一检查，只断言受保护路由的会话引导与 standalone；未认证不把「无后端」当页面缺陷。

## 检查清单

| 检查 | 覆盖 | 旧脚本/基线 |
|------|------|-------------|
| `smoke`（默认，轻量） | dev：产品壳层 `.app[data-device]`、`main.app-main`、PRIMARY_NAV 4 项、首页内容、客户端路由、无脚本错误、截图；preview（无后端）：`/`→`/onboarding?next=…`、standalone、认证页入口、无导航假入口、API 探测 404 来源校验 | —（新增基座冒烟） |
| `routes`（轻量） | dev：19 共享屏幕（18 需登录 + 登录页）+ 1 公开邀请 + 管理台 `/admin`（设备壳外、14 导航项、深链）+ 未知路径 404 + `/m /pad /pc` 入口重定向/设备档 + `/manage → /admin` 兼容跳转；preview：受保护路由全部被会话引导、公开邀请页可达、入口重定向保留 | —（新增路由覆盖） |
| `p4d-pages`（轻量） | P4d-2 页面：63a 物品详情（内容/低库存/历史/viewer 只读/409/软删恢复/未知 id 空态）；63b `/add`（入口四动作/手动兜底/上传失败重试/AI 草稿成功页四动作/AI 降级 notice）；63c 柜体场景（3D/draw call/格位/容器/容量只展示/待归位）；preview 验证守卫重定向 + standalone | —（P4d-2） |
| `p0-fixes`（轻量） | P0 修复后 E2E：新建柜子真实创建→UUID 路由+scene ready；`/import` 模型生成工作室；首页模型生成入口 owner/viewer；库存面板/viewer 禁用；`/find` AI/关键词降级；扫码相机降级；preview `sw.js` 注册（管理台导入/权限由 `admin-console` 覆盖） | —（P0 fix） |
| `family-pages`（轻量） | `/family` 四块（家庭卡/统计/成员卡/设置入口卡）、邀请入口唯一、成员 Sheet 角色即时保存、邀请一次性链接与撤销、`/family/settings` 五选项卡 `?tab=` 深链/独立保存条/未保存圆点/离开确认、只读角色每栏原因 | —（家庭页） |
| `account-security`（轻量） | `/account` 账号安全唯一位置：改密成功/401、Passkey 撤销与最后因子恢复码、登出其他设备保留当前、恢复码轮换 10 组、账号就绪提示；`/family/settings?tab=security` 我的账号入口/转移所有权/退出家庭 owner 阻断；家庭页不承载账号安全 | —（页面拆分） |
| `admin-console`（轻量） | 管理台独立入口 `/admin`：壳层/14 视图/标题面包屑/深链、⌘K 命令面板、G 序列与 J/K/Space/Enter/Esc、搜索→结果、筛选/排序、Inspector、批量逐行结果、编辑对话框保存反馈、导入 CSV 预检→预览→应用、导出任务、任务取消、成员用户管理（添加/改名/改密）与邀请折叠、模型工作室三页签、密度切换、<1024 桌面提示、viewer 权限拒绝 | —（管理台独立入口） |
| `admin-ops-center`（轻量） | 运维中心值班台 M0–M6：运行结论、数据恢复/站点与发布、主机与计划、最近活动、默认折叠 CLI 交接、数据脚注；备份低风险操作确认→结果条→成功/失败重放；`?ops=warn|stale|local|empty` 降级态；详情 Inspector 深链；首屏无原始表格/无导出 | —（运维中心） |
| `real-api`（轻量，opt-in） | 真实 API 浏览器 smoke：HTTP 登录/会话 → 首页真实聚合 → 空间/房间/封面；需 `GUIWEI_E2E_REAL_API=1` + 登录夹具 env，未配置显式 SKIP | —（真实 API 联调） |
| `flows`（独立入口，真实链路） | 分步旅程（点击/输入/截图/断言）：登录首页、房间/柜子、手动与拍照/条码添加入口、库存取用/盘点、找物、待归位、回收站恢复/彻底删除、通知已读、家庭邀请、管理台页签、登出；单浏览器串行；截图与报告见 `docs/progress/e2e-real-flows-report.md` | —（`tests/e2e/flows/**`） |
| `p4d3-find-scan`（轻量） | P4d-3 批次 B：`/find`（搜索/结果/深链/空态）、`/scan`（条码命中/未命中/不可用/手动输码）、`/add?barcode=` 目录预填；preview 守卫重定向 | —（P4d-3 B） |
| `notify-pages`（轻量） | P4d-3 批次 A：提醒中心（筛选/已读/全部已读/提醒开关）、待归位（移动 Sheet）、回收站（保留说明/恢复/彻底删除确认）；preview 守卫重定向 + standalone | —（P4d-3 A） |
| `visual` | iPhone 首页、iPad 竖屏无横向溢出、管理台 `/admin` 总览/物品/导入导出截图 | `apps/web/scripts/visual-check.mjs` |
| `bundle`（无浏览器） | 生产 JS 不含设备切换器/性能 HUD/开发预览浮层；About「概念原型/演示数据」文案为**阻断项**；含 `.app--standalone`/`.route-layer`；3D/导入/管理台按需分包；死 CSS INFO 记录 | —（新增生产 bundle 扫描） |
| `platform`（重型） | iPhone / iPad 竖屏 / iPad 横屏 / PC / 管理台 `/admin` 原生编辑能力矩阵 | `apps/web/scripts/platform-completeness.mjs` |
| `performance`（重型） | 3D 画质不变量与 draw call 预算、布局不遮挡、主导航提交时间 | `apps/web/scripts/performance-gate.mjs` |

## 模型库旅程状态

登录后模型库主链路（`E2E-MODEL-01`～`05`：家庭生成确认绑定、管理员系统审核发布、删除阻塞、提升、发行链与 Profile 操作）当前**未自动化**：
本目录的默认/轻量检查只覆盖登录前 `smoke`/`isolation`/`bundle` 旅程（无认证后端），模型库 DEV 预览页面检查不能替代登录后浏览器旅程。
旧 `model-manager` 检查模拟已删除的 `/models/jobs|generate|runs` 端点，不能作为覆盖证据，已删除。
旅程状态见 `tests/e2e/journeys/catalog.mjs`（`pending` + 原因）；不得由 `ci`/`db`/`render` 或管理台组件测试推断该旅程通过。

## 选择器策略

- 壳层与导航使用新 `app/platform` 结构的语义/稳定锚点：`.app[data-device]`、`main.app-main`、
  `nav[aria-label="主导航"]`、`aside[aria-label="主导航"]`、`[data-route]`、`[data-testid]`；
- 不依赖将被 P4e 删除的旧壳层组件类名（旧 TabBar/AppSidebar/TabletTabBar、`.device` 等）；
- 页面内部 feature 编辑器的断言在 P4 重构时由对应任务同步更新（task-6 已登记该要求）。

## 已知偏差与待清理

- Family「关于」卡片原型文案（「归位 · 概念原型」「数据保存在本机演示环境」）已在 P4e 清理；经 Lead 批准，
  两条已从已知偏差转为 `bundle` **阻断项**（当前 18 项断言全部通过）。
- 开发预览专用 CSS（`.device-switch` / `.stage__caption` / `.device__island` / `.perf-hud`）仍随全局样式进入
  CSS bundle，但没有对应 DOM 时不会渲染；`bundle` 检查记录为待 P4e 清理的死 CSS，不作为失败。

## 安全与并发约束

- 只能通过唯一入口启动浏览器；禁止系统 Edge/Chrome 与 headed 浏览器；
- 同一时间只允许一个浏览器实例，所有检查在单进程内共享该实例并串行执行；
- 旧原型脚本与新入口不得同时运行；重型性能检查一次只跑一个；
- 网络只允许本机/局域网开发地址，外部请求由入口 allowlist 阻断；
- 截图基线是「可运行 + 结构断言 + 产物落盘」的迁移验收口径，像素级 diff 基线在 P7 视觉回归阶段单独建立。

## 后续

其余旧脚本（`shoot`、`interact`、`manage-shots`、`tablet-visual-check`、`cross-device-check`、
`generate-cabinet-posters`、`performance.mjs`）尚未迁移：迁移/删除前保持废弃状态，不得与新入口并行运行。
迁移完成后同步更新 `docs/progress/test-baseline.md` 的映射表与 P7 基线计划。

## UI 布局 / 滚动门禁

```bash
node scripts/layout-contract.mjs        # L1 静态布局契约（棘轮，基线只减不增）
node scripts/ui-layout-gate.mjs         # 门禁：L1 + W1–W5 全部页面滚动审查（27 page id）
node scripts/ui-layout-gate.mjs --full  # 全量页面滚动审查（迁移验收/诊断）
SCROLL_AUDIT_PAGES=home,add node tests/e2e/run.mjs --check scroll-audit  # 局部页面
```

滚动审查截图与 findings：`docs/progress/shots/ui-scroll-audit/`。通过依据必须包含分段滚动/页尾证据，首屏截图不能单独作为 UI 验收。