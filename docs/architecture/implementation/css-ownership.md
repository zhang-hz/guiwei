# CSS 所有权与分层规范

> 本文回答「一条样式该写在哪个文件、允许写什么、如何复用、由什么保证不退化」；它位于前端实现契约的样式层，向上承接[设计系统](../../design/03-design-system.md)的 token 与视觉规则，向下约束页面、功能与管理台样式文件。相邻文档：[UI 布局系统](./ui-layout-system.md)定义壳层几何与布局原语，[管理台实现设计](./admin-console.md)定义 `.adm-*` 壳层与视图组成。
>
> 核心原则：**视觉值只有一份来源（L0 token），视觉归属只有一层（L1），页面只写布局。** 页面与功能样式不复制视觉定义，也不建立第二套布局机制。
>
> 本文按 L0–L4 对现有样式文件做**所有权分类**；[设计系统实现契约](./design-system.md)定义迁移目标（token 四层、`@layer` 顺序、组件样式封闭、页面模板）。两者表达同一所有权：L0 对应 token 层，L1 对应 `base`/`components` 层，L2 对应 `layout` 层的宽度适配，L3/L4 对应 `pages` 层。token 定义在 `styles/tokens/{primitives,semantic,themes,components}.css`，`styles/tokens.css` 是只做 `@import` 的兼容入口；语义变量名保持不变；[UI 架构](./ui-architecture.md) §8 定义迁移阶段与验收。

## 1. 分层

| 层 | 目录/文件 | 允许内容 |
|---|---|---|
| L0 Token | `styles/tokens.css`（兼容聚合入口，只 `@import`）与 `styles/tokens/{primitives,semantic,themes,components}.css`（见[设计系统实现契约](./design-system.md) §2）；管理台命名空间 `admin/app/tokens.css` | 原始视觉值：颜色、材质、字号/行高/字重/字距、间距、圆角、阴影、层级、动效、安全区、断点、设备框与插画材质；唯一数值来源 |
| L1 框架/原语/组件 | `styles/base.css`、`styles/glass.css`、`styles/components.css`（聚合入口，见 §1.1）、`styles/layout-invariants.css`、`styles/layout-primitives.css`、`styles/shell.css`、`styles/page-head.css`、`styles/shell-fab.css`、`styles/pull-refresh.css`、`styles/perf-hud.css`、`styles/desktop.css`（共享桌面浮层骨架：遮罩/命令面板/键帽）、`app/styles/app-shell.css`、`app/states/states.css`、`app/pwa/update-prompt.css`、`components/**/*.css` | 玻璃/材质六层、壳层与脚手架、公共原语（CardSection/SettingsRow/FormField/ChipsScroller/ActionBar/Toolbar/Sheet/StatBlock/EntryCard 等）、按钮/输入/开关/页签、共享桌面组件、单组件样式 |
| L1 管理台镜像 | `admin/app/tokens.css`（L0 命名空间 token：`--adm-*`、暖瓷上下文色板、密度档）、`admin/styles/base.css`、`admin/styles/sidebar.css`、`admin/styles/primitives.css`、`admin/styles/shell.css` | 管理台尺寸/密度/色板 token、`.adm-console` 根表面与上下文排版、通用状态与加载骨架、侧栏内部、视图共享原语、`.adm-header` 与子区域布局 |
| L2 宽度适配 | `styles/layout-wide.css`（聚合入口）+ `styles/responsive.css`、`styles/tablet-navigation.css`、`styles/wide-shell.css`、`styles/wide-sidebar.css`、`styles/wide-device-preview.css` | 唯一允许写 `@media` / 容器查询宽度变体的位置；按组件/内容块语义适配宽度，不写页面选择器。所有权：`.app` 命名容器与容器查询在 `responsive.css`；设备外框/切换器/standalone 全屏在 `wide-device-preview.css`；宽屏壳层变形在 `wide-shell.css`；侧栏在 `wide-sidebar.css` |
| L3 页面布局 | `styles/<page>.css` | **只允许布局白名单**：display/grid/flex、position、尺寸、inset、对齐、overflow、order、grid-area、`@container`；不得声明字体/颜色/背景/玻璃/阴影/圆角/边框，也不得声明间距（padding/margin/gap）、行高/字距、z-index 与安全区 `env()` |
| L4 功能局部 | `features/<feature>/*.css` | 仅该功能的结构与状态布局；同样受布局白名单约束；可复用块必须上移到 L1。间距由共享组件（Stack/CardSection/SettingsRow/SheetSection）承担，页面只选结构不调节奏 |
| 单组件 | `components/**/<Name>.module.css` | 组件私有视觉（哈希局部类，如 `components/ui/IconButton.module.css`、`components/layout/StatePanel.module.css`）；页面不得引用局部类名，也不得覆盖组件内部样式 |

### 1.1 聚合入口与子文件

`styles/components.css`、`styles/screens.css`、`styles/layout-wide.css` 只做 `@import`，**不写规则**；子文件顺序即层叠顺序。组件级单组件样式直接放在 `components/**`（按组件私有的 `.module.css`），被对应组件 import，不进入聚合入口；沉浸/例外域页面（如扫码取景）的取景、HUD、结果与目录视觉由 `components/surfaces/**` 的 Module 承担，页面层只保留脚手架接缝与区域布局。

| 聚合入口 | 子文件职责 |
|---|---|
| `styles/components.css` | `navigation`（导航）/`controls`（按钮、chip、页签、switch）/`fields`（表单控件外观唯一来源）/`feedback`（状态条、Toast）/`overlays`（Sheet、Dialog、遮罩）/`primitives`（列表行、图标圆、空状态）/`content-blocks`（内容块：卡片、统计块、内容行） |
| `styles/screens.css` | 页面布局文件（home/find/family/cabinet/item/install…），一页一文件；认证/引导布局在 `features/auth/auth.css`（一页一文件） |
| `styles/layout-wide.css` | 宽屏壳层、设备预览与内容块宽度变体；宽屏设备档用媒体查询表达、宽度用 `@container app` 收口 |

## 2. 壳层与共享原语的所有权

1. **`.app` 根容器**：基础盒模型、背景与壳层绘制唯一在 `styles/base.css`；行布局与 chrome 唯一在 `styles/shell.css`；`data-chrome` / `data-surface` / `data-fab-state` / `data-sheet-open` / `data-sidebar` 等状态变体在 `styles/shell.css`；宽度变体只在 L2。页面 CSS 不得重定义 `.app*`。宽屏设备档（iPad 横屏 / PC 应用）不发布宽度判定属性：设备档由 `@media`（精细指针 / 粗指针横屏 / 独立窗口横屏）表达，实际宽度由 `@container app` 表达，侧栏列由 `data-sidebar` 结构自证。
2. **`.app-bg`**：背景渐变与噪点唯一在 `styles/base.css`；按 surface 换色只允许壳层状态规则（`styles/shell.css` 的 `data-surface` 变体）。
3. **`.screen` / `.screen[data-scaffold]`**：基础盒模型在 `styles/base.css`，滚动脚手架四行（顶部安全区/导航/工具栏/滚动视口）与浮动坞在 `styles/shell.css`；底部安全区不占滚动脚手架的网格行，只作为内容末端内边距与浮动层偏移（沉浸页变体保留安全区行）。`.screen--pushed` / `.screen--auth` / `.screen--immersive` 是显式变体。页面不得覆盖 `.screen__body` / `.screen__safe-bottom` / `.screen__dock` 等壳层结构与浮动坞；确实需要不同底部留白时用壳层变体类，不写页面级覆盖。
4. **`.scan-screen`**：取景基类（背景/前景/材质与手电筒/命中态）唯一在 `components/surfaces/scan/ScanHud.module.css`；阶段相关的取景区几何与隐私/提示显隐在 `features/scan/scan-page.css`（页面布局）。识别中与家庭目录表单视觉分别在 `ScanRecognizing` / `ScanCatalog` Module；商品条码对话框视觉在 feature 私有 Module，`ScanResult` 只服务 `/scan/code` 标签码。功能文件（`features/**`）不得重定义 `.scan-screen` 基类，也不得在页面文件写取景材质。
5. **管理台 `.adm-console`**：`--adm-*` 尺寸/密度与暖瓷上下文色板唯一在 `admin/app/tokens.css`；根容器规则（根网格、根表面、14px 上下文排版、选中态、内容区滚动条）唯一在 `admin/styles/base.css`；子区域布局与 `.adm-header` 唯一在 `admin/styles/shell.css`，侧栏内部唯一在 `admin/styles/sidebar.css`。视图 CSS 只写视图网格/列宽/顺序。
6. **共享原语**：按钮 `.btn`、chip、页签、分段控件、徽标、输入、Sheet、ActionBar、Toolbar、列表行、CardSection 等视觉只在 L1；页面与功能样式只可组合（追加布局类），不得复制尺寸、颜色、圆角、对齐。需要差异时在 L1 增加显式变体（如 `.adm-row-actions--wrap`、`.btn--sm`），不在页面用后代选择器重写共享控件视觉。
7. **共享视图原语（管理台）**：行内反馈 `.adm-feedback`/`.adm-inline-notice`/`.adm-inline-error`、行内动作 `.adm-row-actions`、表格单元 `.adm-cell`、表单错误摘要 `.adm-form-errors`、次要说明 `.adm-muted`/`.adm-hint`/`.adm-footnote`、表格脚注 `.adm-table__footnote`、空/错态 `.adm-empty*`/`.adm-error`、徽标 tone、批量条与导出进度只在 `admin/styles/primitives.css`；视图 CSS 删除重复声明并组合这些类。共享桌面组件（DataTable/FilterBar/Dialog/Inspector/ToastHost）的私有视觉在各组件 `<Name>.module.css`，壳层与视图不得用后代选择器改写其内部类或滚动条。

### 客户端页面组件 Module（`components/screens/**`）

物品详情、添加/编辑物品、待归位、回收站、找物、模型管理器等客户端页面的**组件视觉**在
`components/screens/<Domain>.module.css`（如 `ItemGallery` / `ItemPlacement` / `ItemInfo` /
`ItemActions` / `ItemModel` / `ItemLists` / `InboxScreen` / `TrashScreen` / `BatchSelection` /
`InventoryPanel` / `ItemDetail`），由对应 feature 组件或 screen 导入并消费哈希局部类。
页面/功能 CSS（`styles/<page>.css`、`features/**/*.css`）只保留盒模型、定位、间距与断点，
通过页面级全局类承担布局；同一元素可同时挂页面布局类与组件 Module 类，两者属性不重叠。

例外：共享钩子类（如批量操作条 `batch-action-bar`、物品历史 `stock-log`）被壳层/脚本或跨
组件选择器消费时，视觉仍归 Module 所有，Module 内以 `:global(.hook)` 承载，页面不再复制。

### 2.1 共享桌面组件（`components/desktop/**`）

- 组件视觉进私有 Module（`DataTable.module.css` / `FilterBar.module.css` / `Dialog.module.css` / `Inspector.module.css` / `ToastHost.module.css`），类名为哈希局部类；`styles/desktop.css` 只保留跨组件共享的 `.desk-overlay`、`.desk-keycap(s)` 与命令面板/快捷键帮助浮层。
- 管理台壳层与视图不写 `.desk-*` 后代选择器；需要跨组件协同时由组件发布 `data-*` 语义属性（如 Inspector 的 `data-inspector-drawer`）或在组件 Module 内自持。
- 共享滚动条色值来自 `admin/app/tokens.css` 的 `--adm-scrollbar-*`；滚动容器（内容区根 / 对话框体 / Inspector 体 / 表格体 / 命令面板列表）各自在 owner 文件声明细滚动条，壳层不再点名组件内部类。

## 3. 硬性规则

1. 页面/功能 CSS 内**禁止**出现：`font*`、`color`、`background*`、`backdrop-filter`、`box-shadow`、`border*`、`border-radius`、`opacity`、`filter`、`text-shadow`、任意字面视觉值（px 字号/色值）；同时禁止 `padding*`、`margin*`、`gap`/`row-gap`/`column-gap`、`line-height`、`letter-spacing`、`z-index` 与 `env(safe-area-*)`——间距、节奏、层级与安全区一律由 L1/L2 组件与壳层承担。页面只允许布局白名单属性，其余属性同样视为越权。
2. 这些属性只能出现在 L0/L1（或 `components/**` 单组件样式）。
3. 宽屏/平板差异只能在 L2 或组件自身 `@container`；禁止新增 `wide-<page>.css` 逐页宽屏文件。
4. 一页一文件：同一页面不得同时存在 `styles/<page>.css` 与 `features/<page>/<page>.css`；重复文件必须移除。
5. 可复用视觉块（卡片、统计块、列表行、信息块、反馈条、表格单元）必须上移为 L1 原语并命名表达领域含义；管理台视图共用块进 `admin/styles/primitives.css`。
6. 页面 CSS 中字面 px 仅允许布局尺寸；间距必须用 `--sp-*`；颜色/字号一律引用 token。
7. 新增页面不得先写页面 CSS 再补框架；先确认 L1 是否已有原语；页面只写容器、网格、顺序与业务特有布局。
8. **分层与层权**：全部规则必须位于 `reset → tokens → base → layout → pages → components → responsive → utilities` 之一；`pages` 在 `components` 之前声明，组件层永远覆盖页面层。禁止未分层 CSS（未分层优先级高于所有层）、禁止 `!important`、禁止页面声明 `components` 层逃逸所有权；文件头必须声明「层：」。以上由文末硬门禁校验。
9. **44pt 命中区唯一入口**：命中区扩展只在 L1 `layout-invariants.css`（管理台为 `admin/styles/base.css`）声明。共享控件类由 L1 统一覆盖；业务自定义控件套 `.tap-target`（`::after` 已被视觉占用时 `.tap-target--before`）；输入型控件套 `.tap-input`。页面/功能 CSS 禁止用 `padding`、`min-height` 或伪元素单独补命中区。
10. **文本截断唯一入口**：单行/多行省略统一用 `.u-clamp-1` / `.u-clamp-2` / `.u-clamp-3`，关键操作与标题用 `.u-wrap` 换行或缩短文案；被省略的次要信息必须在组件上提供 `title` 或 `aria-label` 完整文本。L3/L4 不得自写 `text-overflow` / `line-clamp`。
11. **页面标题层级**：Tab 页页头用 `PageHeader`（`display`）；推入页导航标题 `.screen__nav-title` 按 `title-2` 渲染，页面不得覆盖字号或新增单页标题变体。
12. **样式相关类名变更**：只允许新增/改名样式类与 token 引用；不改变业务逻辑、状态与交互行为。共享类和视图类改名时同步组件 TSX 与证据截图。
13. **禁止静默回退**：不得写 `var(--token, #色值)` 形式的「猜值」回退——token 不存在时应补 token 或修正引用，而不是把硬编码值藏进 fallback。迁移期确需保留的一次性值必须写在 L1/L0 并注明理由。

## 4. Token 消费规则

1. 取值唯一来源是 `styles/tokens/{primitives,semantic,themes,components}.css`（客户端，经 `styles/tokens.css` 兼容入口引入）与 `admin/app/tokens.css`（管理台命名空间 token、暖瓷上下文色板、密度档）。页面/组件只引用语义 token，不写十六进制、`rgba()` 或字面 px 字号。
2. token 分组：`--font-*`/`--text-*`/`--leading-*`/`--tracking-*`/`--weight-*`/`--t-*`（排版）、`--type-*`（角色）、`--sp-*`（间距）、`--r-*`（圆角）、`--shadow-*`/`--glass-*`（阴影与材质）、`--z-*`（层级）、`--dur-*`/`--ease-*`/`--spring*`（动效）、`--safe-*`（安全区）、`--bg-*`/`--surface*`/`--label*`/`--accent*`/状态色（颜色）、`--label-on-solid`/`--label-on-warm`/`--overlay-ink`（实底/暖底/遮罩上的前景）、相机/扫码 `--camera-*`、木作 `--wood-*`、设备框 `--device-frame`/`--device-island`。
3. 颜色语义顺序：背景 → `--bg-*`、内容层 → `--surface*`、文字 → `--label*`、描边 → `--separator*`/`--field-border*`、强调 → `--accent*`、状态 → `--success/--warning/--danger`；不在具体页面自造第二套同义色。
4. 主题方向（`data-mood`）只改 L0 变量与 3D 场景色板；页面样式只消费变量，因此同一份页面 CSS 必须能在三套方向下工作。
5. 断点与媒体查询无法用 CSS 自定义属性表达，宽度断点以 `layout-wide.css` / `responsive.css` 中实际查询为权威（`@container app (min-width: 700px/900px)` 等），新增断点前先复用既有档位，不逐页新增魔法数字。
6. 一次性/特殊值（例如设备框投影、插画材质）保留在 L0 对应分组并注释理由；不为了「全部 token 化」制造无消费者的 token。

## 5. 门禁与审计

- 公开测试入口只有 `ops test`（见[测试编排实现](./test-orchestrator.md)）。CSS 分层/所有权当前由专项审计脚本 `scripts/css-ownership.mjs` 输出人读与 JSON 报告（`--report` 生成 `docs/progress/css-architecture-audit.md`），它是**审计工具，不在 `ops test` profile 内**；`scripts/css-ownership.baseline.json` 是历史存量指标快照，不是验收门禁，也不要求只减不增。
- 分层验收以「真实复用与所有权」为准：L3/L4 是否新增视觉声明、壳层/共享原语是否被页面重定义、同页多文件与 per-page wide 是否只减不增、共享类是否被页面覆盖（见 §6 检查清单）。
- 视觉回归：涉及布局或共享原语的改动必须附 iPhone/iPad/PC 截图（隔离 WebKit headless，遵守 [测试自动化安全](../test-automation-safety.md)）；布局与遮挡的运行时检查见[UI 布局系统](./ui-layout-system.md) §9。
- 既有违规按基线冻结，不做「冻结增长」式棘轮；迁移按文件所有权批量完成，每次迁移只换归属、不改取值。存量清理是独立迁移单元：清理一批即收缩一批基线，但清零不作为普通 UI 改动的验收条件（验收口径见 §8）。

## 6. 检查清单（评审/合并前逐项）

1. 新增视觉值是否落在 L0/L1？页面/功能文件是否只剩布局？
2. 是否复制了已有原语（卡片/列表行/页签/表单/徽标/Sheet/ActionBar/表格单元/反馈条）？能否组合现有类而删除新声明？
3. 壳层选择器（`.app*/.app-bg/.screen*/.scan-screen/.adm-console/.adm-header`）是否只在所有权文件与显式变体中？
4. 是否出现 `var(--token, 字面值)` 或新造同义 token？
5. 同页是否多文件、是否新增 per-page wide 文件？
6. 44pt 命中区、文本截断、字号是否只引用 token / L1 工具？
7. 改名是否同步 TSX 类名与截图证据？是否引入视觉差异（若有，是否属于「颜色/材质统一」且已记录）？

## 7. 边界

- 本文不定义颜色、字体、材质、圆角或动效取值；这些以[设计系统](../../design/03-design-system.md)与 `tokens.css` 为准。
- 本文不定义 token 分层与命名、`@layer` 顺序、组件 API 与页面模板；这些以[设计系统实现契约](./design-system.md)与[UI 架构](./ui-architecture.md)为准。
- 本文不定义壳层网格、滚动归属、安全区消费与布局原语结构；这些以[UI 布局系统](./ui-layout-system.md)为准。
- 本文不定义管理台视图与壳层组成；这些以[管理台实现设计](./admin-console.md)为准。
- 内联样式不承担布局（见[UI 布局系统](./ui-layout-system.md) 禁止项）；样式文件是布局的唯一落点。

## 8. 硬门禁与基线

UI 框架硬门禁 `scripts/ui-framework-check.mjs` 是本文规则的强制执行者，接入 `ops test` 的 `ui-framework` 适配器（`fast`/`ci`/`preview`/`release`）与 pre-commit 钩子；默认严格模式任何违规退出码 1，`--baseline` 只按文件/规则计数冻结既有违规，新增或计数上涨仍失败。

| 规则 | 拦截内容 |
|---|---|
| `CSS-01` / `CSS-11` | `styles/layers.css` 与构建期层顺序兜底必须一致且为 `pages` 先于 `components` |
| `CSS-02` | 未分层规则（含 `@media`/`@container` 内的未分层规则） |
| `CSS-03` / `CSS-04` | 实际层/声明层不属于文件路径允许层；文件头缺少层归属 |
| `CSS-05` / `CSS-06` | 页面层视觉/间距/层级属性；非布局白名单属性 |
| `CSS-07` / `CSS-09` | 页面层 `env(safe-area-*)`；`var(--token, 字面值)` 猜值回退 |
| `CSS-08` | 任意层 `!important` |
| `CSS-10` | 聚合入口文件直接写规则 |

```bash
node scripts/ui-framework-check.mjs                 # 严格模式（默认，违规即失败）
node scripts/ui-framework-check.mjs --baseline      # 基线模式：冻结存量、拦截新增
node scripts/ui-framework-check.mjs --report <path> # 按文件/规则计数输出 Markdown
node scripts/ui-framework-check.mjs --update-baseline # 显式收缩基线（默认只降不升）
```

基线文件 `scripts/ui-framework.baseline.json` 是存量违规的冻结上限，不是豁免：新增违规与同文件同规则计数上涨一律失败，`--update-baseline` 只接受下降。存量违规清零是独立迁移单元，不与功能改动或 UI 波次绑定，也不作为门禁验收条件——门禁验收口径是**新增 0 且基线不扩项**；清理完成一批后用 `--update-baseline` 收缩一批，全部清零后删除基线文件回到严格模式。规则自检（`--selftest`）验证每条规则能命中且不误伤。
