# 设计系统实现契约（Token、级联、组件、模式与验收）

> 本文把设计层的视觉与交互事实收敛为**可编码、可评审、可验收**的实现契约：token 分层与命名、级联层顺序、组件 API、页面模式、七态、响应式与内容词表。它位于实现契约层，向上承接[UI 架构](./ui-architecture.md)的分层模型与优先级，向下约束 `apps/web` 的组件、样式与文案实现。
>
> **权威边界**：视觉取值（颜色、玻璃、字体角色、3D 材质、数据展示格式）以[设计系统](../../design/03-design-system.md)与[字体角色与控件系统](../../design/typography-and-controls.md)为准；交互语义以[交互规格](../../design/04-interaction-spec.md)与[系统流程与状态](../../design/05-system-flows.md)为准；管理台视图与壳层以[管理台实现设计](./admin-console.md)与[管理台设计契约](../../design/06-admin-console.md)为准；文件级样式归属以[CSS 所有权与分层规范](./css-ownership.md)为准。本文只定义这些事实如何被组织成系统，不复制它们的取值与流程。

## 1. 目的与读者

**目的**：让“新增一个界面”变成选择题而不是创作题——先选模式，再选组件，再消费 token 与文案；让“改一个视觉值”只改一处；让“删除一个组件/页面”有确定边界。设计系统不是组件数量清单，而是**决策收敛机制**。

**读者**：实现新页面/组件的前端工程师与 AI Agent、做设计评审的人、验收与回归执行者。读完本文应能回答：这条样式写在哪一层、这个交互用哪个模式、这个状态由谁渲染、这个文案从哪来、这次改动的验收证据是什么。

**不负责**：具体视觉取值（查设计系统）、页面信息架构与业务路由（查交互规格与[前端实现设计](./frontend.md)）、接口与数据契约（查[数据与接口契约](./data-and-api.md)）、布局机器（查[UI 布局系统](./ui-layout-system.md)）。

## 2. Token 四层

### 2.1 层与文件

Token 按依赖方向分为四层；每层只消费下层，禁止反向引用。

| 层 | 目标文件（`apps/web/src/styles/`） | 内容 | 允许的原始值 | 依赖方向 |
|---|---|---|---|---|
| primitive | `tokens/primitives.css` | 原始色板、渐变、场景色、字号/行高/字重/字距原值、间距刻度、圆角刻度、阴影原值、玻璃数值、时长/曲线、z-index 数值、测量值 | **只在这一层允许** hex/rgba/hsl/oklch 与裸数值（统一 `--p-*` 命名） | 不依赖任何 token |
| semantic | `tokens/semantic.css` | 角色：`--surface*`、`--label*`、`--separator*`、`--field-border*`、`--accent*`、`--link`、`--success/warning/danger`、`--bg-*`、`--glass-*`、`--shadow-*`、`--sp-*`、`--r-*`、`--t-*`、`--type-*`、`--text-*`/`--leading-*`/`--tracking-*`、`--z-*`、`--measure-*`、`--safe-*`、`--dur-*`/`--ease-*`/`--spring*`、安全区与壳层几何 | 只允许 `0`、`1px`、`100%`、`auto`、`none` 等结构性字面值 | 引用 primitive；既有语义别名（如 `--type-*: var(--t-*)`、`--page-gutter: var(--gutter)`）保持原样 |
| theme | `tokens/themes.css` | 每个品牌主题对 semantic 的完整覆盖：`[data-mood="studio"]`、`[data-mood="dusk"]`（含 `color-scheme: dark`）；`[data-glass]` 降级；`prefers-reduced-motion`/`prefers-reduced-transparency` 的 token 级降级；管理台固定语义作用域 | 同 semantic | 只引用 primitive |
| component | `tokens/components.css` | 组件契约：`--button-h-*`、`--button-pad-*`、`--button-gap`、`--icon-button-size-*`、`--row-action-h`、`--segment-*`、`--chip-h`、`--tab-strip-h`、`--card-pad/gap/min`、`--field-h-*`、`--sheet-*`、`--card-title-lines` 等 | 组件专属**几何契约**可用裸 px（高度/宽度/图标尺寸/行数/断点），必须注释用途且只被该组件消费 | 颜色/字体/圆角/阴影引用 semantic；组件几何沿用既有 token 名，tokens 目录内部可引用 primitive |

**对比度档位**：`[data-contrast="enhanced"]` 是语义层的显示偏好覆盖（挂在根节点），
只改 `--label-2/3/4`、`--accent*`、`--link/--success/--warning/--danger` 的取值来源，
不改布局、材质、字体与组件结构；标准档本身必须满足 AA。两档都以「组件/页面只消费语义 token」
为前提，禁止在组件里写 `data-contrast` 分支。管理台深色侧栏的 `--adm-sidebar-*` 在管理台
token 文件内提供同档增强覆盖。

**兼容入口**：迁移期间 `styles/tokens.css` 保留为聚合入口，只做 `@import` 并保持消费侧变量名不变；现有语义名（`--surface`、`--label`、`--sp-*`、`--r-*`、`--t-*`、`--z-*` 等）不重命名，迁移只改变这些变量的定义位置与引用关系。原值下沉到 `--p-*` 后由 semantic 引用，页面与组件零改动。

### 2.2 命名

| 对象 | 规则 | 示例 |
|---|---|---|
| primitive 变量 | `--p-<类别>-<名称>` | `--p-clay-500`、`--p-space-4`、`--p-radius-pill` |
| semantic 变量 | 角色名（沿用现有命名） | `--surface`、`--label-2`、`--sp-4`、`--r-lg`、`--t-title-2`、`--z-sheet` |
| theme 覆盖 | 只覆盖 semantic，选择器只认根节点 data 属性 | `[data-mood="dusk"] { --surface: … }` |
| component 变量 | `--<组件>-<属性>[-<变体>]` | `--button-h-md`、`--card-pad`、`--sheet-head-h` |
| 页面局部变量 | `--<page>-<用途>`，只在页面根定义 | `--find-col-min` |
| 断点 | 不定义 CSS 变量（媒体查询不支持）；只在壳层文件中出现固定档位 | 见 §9 |

### 2.3 消费矩阵

| 消费方 \ 可引用 | primitive | semantic | 自己的 component token | 其他组件的 component token |
|---|---|---|---|---|
| token 文件 | ✅ | ✅ | ✅（定义） | — |
| 组件样式（Module） | ❌ | ✅ | ✅ | ❌ |
| 页面/功能布局 CSS | ❌ | ✅（间距/测量/布局相关） | ❌ | ❌ |
| 壳层 layout | ❌ | ✅ | ❌ | ❌ |
| utilities | ❌ | ✅ | ❌ | — |

- 原始视觉值（颜色/字号/字重/字距/间距刻度/圆角/阴影/时长/曲线/z-index）只允许出现在 `tokens/primitives.css`；`0`、`1px`、`100%`、`auto`、`none` 等结构性字面值除外。
- 组件几何契约（按钮 36/46/53、图标钮 28/34/40、行内动作 28、行数上限等）只允许出现在 `tokens/components.css`；组件样式本身不得出现裸数值。
- `color-mix()` 只允许与 `var()`、`transparent`、`#000`/`#fff` 固定感知锚点组合，不得混入任意原始色值。
- **禁止猜值回退**：不得写 `var(--token, 字面值)`。token 缺失时补 token 或修正引用，不把硬编码值藏进 fallback。

### 2.4 主题与作用域

- **主题 = 覆盖 semantic token**：组件与页面不写 `[data-mood]` 分支，只消费 token；主题切换只改根节点 data 属性，不重建样式表。
- **三套主题必须完整**：每个 semantic 颜色/材质 token 在 `porcelain`、`studio`、`dusk` 中都有定义；新增 token 必须三主题齐全，缺失由评审拦截。`dusk` 声明 `color-scheme: dark`。
- **客户端主题作用域**：客户端品牌主题只作用于客户端壳层根；管理台固定暖瓷语义作用域（`.adm-console`），不随客户端 brand 主题漂移，避免同屏出现两套色温。
- **跟随系统**：不设置 `data-mood` 时不自动切换；暗色由用户显式选择。`prefers-reduced-transparency` 只在用户未显式选择 `data-glass` 时降级材质。
- **对比度是跨主题的显示偏好**：`data-contrast="standard|enhanced"` 由外观桥写到根节点并持久化在本机（不写家庭共享设置）。标准档满足 AA（信息性文字 ≥4.5:1、非文本控件边界 ≥3:1）；增强档在标准档基础上再深一档。对比度只映射颜色 token，不改变字阶与间距。
- **降级只改 token**：`data-glass` 与暂停动效只覆写材质/时长 token，不新增选择器分支。

## 3. 级联与 `@layer`

### 3.1 层顺序

单一顺序声明在 `styles/layers.css`，经 `styles/tokens.css` 以 `@import` 引入（不新增顶层样式模块，避免改变构建期 CSS 模块顺序）；构建产物由 Vite 插件把同一顺序声明前置到主 CSS 首位，保证 chunk 拼接顺序不影响层顺序：

```css
@layer reset, tokens, base, layout, pages, components, responsive, utilities;
```

`pages` 声明在 `components` 之前，因此**组件层永远覆盖页面层**：页面即使写出与组件同名的视觉声明也压不过组件；页面想突破框架只能依赖 `!important`、未分层样式或更高优先级的自建组件，这三类路径分别由 `CSS-08`、`CSS-02`、`TSX-06` 拦截。层顺序由 `scripts/ui-framework-check.mjs` 的 `CSS-01`/`CSS-11` 同时校验 `styles/layers.css` 与构建期兜底，二者不允许分叉。

| 层 | 内容 | 说明 |
|---|---|---|
| `reset` | 元素归一化 | 最小 reset；元素规则尽量包 `:where()` 保持 0 特异度 |
| `tokens` | 四层 token 定义与主题覆盖 | 只允许自定义属性，不出现元素/类选择器与视觉属性 |
| `base` | 元素默认、字体继承、`#root` 底衬、滚动行为 | 不写组件外观与页面布局 |
| `layout` | 壳层几何、导航、滚动容器、全屏表面、安全区 | 只命中壳层/脚手架类 |
| `components` | 共享组件的全部视觉 | 组件样式模块（CSS Modules）与过渡期共享组件 CSS |
| `pages` | 页面/功能/管理台视图布局 | **只允许布局白名单属性**（display/grid/flex/position/尺寸/inset/overflow/对齐/容器查询）；视觉、字排、间距（padding/margin/gap）、层级（z-index）与安全区 `env()` 一律归 `components`/壳层 |
| `responsive` | 宽度适配与宽屏壳层变体 | 设备档由 `@media` 表达、实际宽度由 `@container app` 表达；不写页面内容视觉，不新增 per-page wide 文件 |
| `utilities` | 全局无障碍降级与封闭工具类 | `prefers-reduced-motion` / `?still=1` 降级与截断/换行工具类，见 §10 |

- **级联由层决定，不依赖 import 顺序**；同一层内文件之间不得依赖先后顺序，冲突必须合并到同一组件/token 或调整层归属。
- **全部样式规则在层内**：所有 CSS 文件与组件 Module 都包裹在 8 层之一；构建产物层外只剩层顺序声明与 `@font-face`。未分层例外只有两类：生成的 `styles/fonts.css`（`@font-face` 不受层影响）与 `index.html` 的首屏海报内联样式（唯一选择器 `#boot-poster`）。**禁止新增未分层样式**：未分层规则的级联优先级高于全部层，等于绕过层权，由 `CSS-02` 拦截。
- `!important` 禁止：引入层后 `!important` 的优先级方向反转，任何遗留都必须清零而不是靠层级压制；门禁 `CSS-08` 对任意层生效。
- 文件头必须声明所属层（`层：pages（已收层）｜owner：...`）；声明层与实际 `@layer` 必须一致且属于该路径的允许层，由 `CSS-03`/`CSS-04` 校验。
- 组件差异用**数据属性变体**：`[data-variant]`、`[data-size]`、`[data-tone]`、`[data-density]`、`[data-state]`、`[data-loading]`；状态优先用原生语义 `[disabled]`、`[aria-pressed]`、`[aria-selected]`、`[aria-expanded]`。禁止新增 `.is-active`/`.active`/`.open` 一类全局状态类。

### 3.2 样式归属

| 文件类别 | 层 | 允许内容 | 禁止内容 |
|---|---|---|---|
| `styles/tokens/**` | tokens | 自定义属性定义、主题覆盖 | 任何元素/类选择器与视觉属性 |
| `styles/fonts.css` | 未分层（生成） | `@font-face` | 手改 |
| `styles/reset.css`、`styles/base.css` | reset/base | 元素默认、字体继承、`#root` 底衬、滚动行为 | 组件外观、页面布局 |
| `styles/layout/**`、壳层文件 | layout | 壳层网格、导航、滚动容器、全屏表面、安全区、壳层断点 | 页面内容与组件内部样式 |
| `components/**/*.module.css` | components | 组件全部视觉、token 消费、容器查询、data 变体 | 页面上下文选择器、`!important`、原始色值 |
| `styles/<page>.css`、`features/**/*.css`、`admin/styles/views/*.css` | pages | 只布局：display/grid/flex/position/尺寸/inset/overflow/order/对齐/容器查询 | 字体/颜色/背景/边框/圆角/阴影/玻璃/动效/间距(gap/padding/margin)/z-index/安全区 env/组件覆盖 |
| `styles/utilities.css` | utilities | 封闭清单 | 新增任意 utility |

## 4. Foundations 契约

### 4.1 字体

- **交付**：单一字体族 Noto Sans SC，三层 `unicode-range` 分片（core/ui/ext）；`@font-face` 只由生成的 `styles/fonts.css` 声明，构建期并入唯一主 CSS；首屏只 preload core 1 个。预算与生成流程见[前端实现设计](./frontend.md) §3.4 与 `tools/fonts/README.md`。
- **消费**：`--font-ui`/`--font-display`/`--font-number`/`--font-mono` 只声明消费顺序；字号、行高、字重、字距必须成对使用 `--type-*` 角色（权威见[字体角色与控件系统](../../design/typography-and-controls.md) §2），不直接借用 `--t-*` 拼新组合。
- **边界**：彩色 emoji、等宽场景、词频之外的生僻字回退系统字体，是显式边界；不追求全字库统一，不引入远程字体。

### 4.2 间距、圆角与测量

- 间距只使用 `--sp-*` 刻度；页面布局的 gap/padding 必须来自刻度或页面局部几何变量（值由 token 或 `calc()` 派生）。
- 圆角只使用 `--r-*` 刻度；同心圆角按“内圆角 = max(0, 外圆角 − 内边距)”推导，胶囊 = 高度/2。
- 阅读宽度使用 `--measure-read`/`--measure-form`/`--measure-page`/`--measure-admin`；页面不写死最大宽度。
- 触控目标 ≥44pt：命中区扩展只在 `layout-invariants.css`（管理台为 `admin/styles/base.css`）声明；共享控件由组件挂载 `.tap-target`/`.tap-input`，页面不得自写 padding/min-height/伪元素补热区。
- 文本截断只使用 `.u-clamp-1/2/3` 与 `.u-wrap`；关键操作与标题不省略；被省略的次要信息必须在组件上提供 `title` 或 `aria-label`。

### 4.3 材质、动效与层级

- 玻璃材质按[设计系统](../../design/03-design-system.md) §2 的六层结构与使用纪律；同屏实时 `backdrop-filter` 层数受控，列表/表单/正文卡片不使用玻璃。顶部导航/固定页头的滚动玻璃由壳层唯一实现：`ScreenScaffold` 在存在固定顶部行时渲染材质层（固定行填充 + 越过行下边界的模糊/填充渐隐），只在 `data-scrolled="1"` 出现、只过渡 opacity；静态导航/页头本体保持 `backdrop-filter: none`。
- 动效只动画 `transform`/`opacity`，永不动画 `backdrop-filter`/阴影/布局属性；时长/曲线只来自 `--dur-*`/`--ease-*`/`--spring*`；`prefers-reduced-motion` 下移除飞行与形变、保留淡入淡出。
- 时长语义固定五档：`--dur-instant` 90ms（按压/选中）、`--dur-fast` 170ms（列表增删/行折叠/按钮）、`--dur-fade` 220ms（淡入淡出/Toast）、`--dur-base` 280ms（Sheet/Dialog 进出）、`--dur-slow` 420ms（整页/大表面）。JS 驱动动画使用 `lib/motion` 的同值常量，组件不写裸毫秒数。
- 场景规则：列表增删/行折叠只做透明度或位移，时长 fast；Sheet/Dialog 用 base，只位移 transform + 遮罩 opacity；加载态骨架只呼吸透明度（不位移、不缩放），首次加载用同形骨架、不整页文字；`prefers-reduced-motion` 下位移动画取消、透明度反馈保留。
- 层级只使用 `--z-*`；浮层统一走 `components/desktop/overlay-stack.ts`，页面不写裸 `z-index`。

### 4.4 图标与数据展示

- 图标一律 24×24 viewBox、1.8px 圆角描边、`currentColor`，来自 `lib/icons.tsx`；不引入图标字体或远程图标。
- 数值统一 `--font-number` + `tabular-nums`；尺寸/时间/件位/库存/金额/百分比的展示规则以[设计系统](../../design/03-design-system.md) §1.5 为唯一权威。

## 5. Content 契约

### 5.1 单一来源

| 内容 | 唯一来源 | 说明 |
|---|---|---|
| 普通页面禁止的开发术语与替换词 | `apps/web/src/copy/lexicon.ts` | `DEV_TERMS` 规则表，含作用域、匹配方式与替换理由；客户端、管理台、专业面板、内部实现四种作用域 |
| 页面七态文案与错误/权限映射 | `apps/web/src/app/states/page-state-copy.ts` | `PageStateKind` 七态、`pageStateCopy`、`describeError`、`describePermissionDenied` |
| 按钮动词、错误三段式、空态、确认、禁用、成功、术语与数字规范 | [UI 文案与术语规范](../../design/ui-vocabulary.md) | 写作规则；不重复维护第二份词表 |
| 用户可见术语与原始值映射（登录方式/设备/模型与任务状态/版本/UA/端点） | `apps/web/src/copy/describe.ts` | `describe*` 唯一出口；未知值给人话兜底，不回显内部枚举 |
| 时间与数字格式化 | `apps/web/src/lib/datetime.ts`、`apps/web/src/lib/format.ts` | 家庭时区、不显示秒、千分位/金额/百分比/尺寸/件位唯一实现；页面不调 `toLocale*` |

### 5.2 规则

- 普通页面不出现开发术语、HTTP 状态码、内部字段名与堆栈；错误统一经 `describe*` 映射为“发生了什么 + 为什么 + 下一步”，技术编号折叠到可展开的诊断信息。
- 专业面板（运维中心、模型任务、诊断区）可以保留技术词与原始标识，但每区块首次出现必须配中文解释。
- 组件不直接渲染服务端 `detail`/`message`；页面不复制七态文案，只选择状态并传入上下文标题。
- 词表是代码的唯一字典，文档只解释规则与用法；新增禁止词先进 `lexicon.ts`，再同步文档。

## 6. Components 契约

### 6.1 API 契约

所有共享组件（`components/ui`、`components/layout`、`components/desktop`、`components/fields`、`app/states`）遵守：

1. **有限枚举**：`variant` ≤5、`size` ≤3、`tone` 只用于图标/文字动作/徽标；`style` 不开放；`className` 只允许承载页面布局定位（外层网格/间距/顺序），不得用于覆盖组件视觉；按钮原语（`components/ui`）已完全不开放 `className`。确需尺寸差异时增加受控 prop。
2. **状态显式**：`loading`/`loadingLabel`、`disabled`、`invalid`、`readOnly`、`busy`；不用改文案或改颜色代替状态；`aria-busy`/`aria-disabled` 由组件挂。
3. **DOM 契约**：根输出 `data-variant`/`data-size`/`data-tone`/`data-state`；内部 slot 使用稳定 `data-slot`（只供测试与调试，不供页面 CSS）；`testId` 映射 `data-testid`。
4. **视觉封闭**：样式在组件 Module 或组件专属 CSS 文件内；页面只组合组件，不覆盖组件内部类或共享类。
5. **可访问性**：图标按钮 `label` 必填；命中区 ≥44；focus-visible 环；对比度 AA；禁用态可被读屏识别并关联原因；`prefers-reduced-motion` 安全。
6. **受控约定**：表单字段一律受控；浮层以非受控为默认、可选受控 `open/onOpenChange`；受控组件内部不得维护第二份状态。
7. **变体命名**：按语义/密度/尺寸命名（`compact`、`dense`、`large`），禁止按页面/路由/功能命名（`home`、`family`、`manage`）。
8. **文档**：组件 TSX 文件头写职责、边界、依赖方向与不变量；新增/变更导出 API 必须同步本文组件清单与消费页面。
9. **单位入框**：可编辑数据框的单位只显示在输入框内部（`.field-affix` 框内后缀），字段 label 不带单位；只读展示、统计、滑杆读数、单位定义/包装比例/规格自由文本不属于数据框，可保留单位。

### 6.2 状态矩阵（评审逐格确认）

| 组件类 | 必备状态 | 说明 |
|---|---|---|
| 动作（Button/IconButton/LinkButton/TableRowAction） | default / hover / active / focus-visible / disabled / loading | danger 只用于破坏性主操作；一屏一个 primary |
| 字段（Input/Select/Switch/Checkbox/Slider） | default / hover / focus-visible / invalid / readOnly / disabled / loading | 错误文案与字段关联；受控值不回退 |
| 容器（CardSection/ListRow/SettingsRow/EntryCard/MediaCard） | default / 可点击时 hover+focus / empty / overflow | 行数上限由组件 token 控制 |
| 浮层（Sheet/Dialog/Inspector/CommandPalette） | open / closing / nested / submitting / inline-error | 所有模态浮层共同消费 `components/overlay/use-modal-overlay`：焦点陷阱、Esc 只关栈顶、滚动锁计数、关闭后焦点归还；确认层默认焦点在「取消」；reduced-motion 由 `MotionConfig` 统一降级 |
| 状态面板（PageState / StatePanel） | loading / empty / error / offline-readonly / permission-denied / conflict；StatePanel density regular / compact | 文案来自 §5 单一来源；compact 只用于 Sheet/卡片内嵌状态，不改变状态角色与动作 |
| 数据展示（DataTable/FilterBar/StatBlock/Badge） | loading / empty / error / selected / overflow | 管理台密度只改行高与间距，不改字号角色 |

### 6.3 组件清单与保留契约

以下组件是既有资产，**保留并增强契约，不重写视觉**。新增组件必须更新本表。

| 组 | 位置 | 组件 | 保留方式 |
|---|---|---|---|
| 按钮原语 | `components/ui/`（单一出口 `index.ts`） | Button、IconButton、LinkButton、TableRowAction | API 已收敛；IconButton/TableRowAction 使用组件私有 Module，Button/LinkButton 仍共享 `.btn` 视觉类并沿用调用点迁移路径，不重画 |
| 布局原语 | `components/layout/`（单一出口 `index.ts`） | ScreenScaffold、PageHeader、ActionBar、ActionDock（含 form 变体）、ActionTile、CardSection、SettingsRow（含 dependent 变体）、FormField、FieldGroup、FormGrid、FormOutline、SelectField、SliderField、ChipsScroller、Toolbar/ToolbarRow、Sheet、ListRow、StatBlock、MediaCard、RoomCard、ReminderRow、SetupGuide、NumberStepper、NotificationBell、FloatingTaskPill | 结构与视觉保留；差异走受控 props/variant；NotificationBell 是通知入口/面板的唯一实现（手机 Sheet / 宽屏 Popover），FloatingTaskPill 是后台任务胶囊的唯一实现；SettingsRow 不渲染行尾单位列 |
| 单页内容卡 | `features/home/components/` | EntryCard（首页模型库入口） | 仅单页消费的信息卡按特性归属，不占布局出口；视觉仍复用 `styles/content-blocks.css` 的 `.entry-card`，特性目录不写第二套视觉 |
| 通知与反馈通道 | `components/layout/`、`components/Overlays`、`app/providers/ToastProvider`、`app/shell/FloatingTaskPill` | NotificationBell（入口+面板）、Toast（成功/失败语义，2.6–3.6s）、ToastProvider（统一命令接口）、FloatingTaskPill 壳层适配器 | 通道取舍与生命周期由 Pattern 决定（§7.4）；页面不得自建第二套 Toast 或常驻通知条 |
| 桌面复合 | `components/desktop/` | DataTable、FilterBar、Dialog、Inspector、CommandPalette、ShortcutHelp、KeyCap、ToastHost、overlay-stack | 管理台与 PC 应用共享；不复制到视图 |
| 字段复合 | `components/fields/`（统一出口 `index.ts`） | Input、Textarea、SearchField、DateField、Checkbox、Radio、Switch、ColorPicker、DimensionGroup、PackagingEditor、QuantityStepper、SpecRows、StatusField、TagEditor | 受控/受 a11y 契约统一；私有视觉进各自 `<Name>.module.css`，表单输入外观仍唯一来自 `styles/fields.css`；可编辑数据框的单位由框内 `unit` 槽位承载（DimensionGroup 三边各自 `cm`，QuantityStepper 透传单位） |
| 表单/反馈/导航杂项 | `components/` | GlassSearch/SearchField、NavBar、Overlays（Toast/Slider）、PullToRefresh、SyncIndicator、StatusBar、IsoCabinet、ItemPreview、Bits（Avatar/EmptyState/IconCircle 等） | 保留；Segmented/Chip/Switch 已迁到 `components/layout|fields`（Overlays/Bits 保留兼容再导出），其余杂项待页面迁移波收敛 |
| 页面七态 | `app/states/`（PageState/page-state-copy）与 `components/layout/`（StatePanel/Banner/ConfirmDialog） | 七态由 PageState 统一渲染；状态面板与细条视觉分别在组件私有 Module（Banner 为 `components/layout/Banner.module.css`），Banner 的 `role` 只负责读屏语义、视觉统一使用提示底色，文案唯一来源仍是 page-state-copy | 保留；页面不得自拼空/错/载；确认流程走 ConfirmDialog |
| 管理台壳层 | `admin/app/`、`admin/styles/`、`admin/views/`（16 视图） | AdminConsole、路由模型、键盘、DataTable 组合 | 保留；视图只编排共享组件与 Core 能力 |
| 浮层行为底座 | `components/overlay/` | `useModalOverlay`（焦点陷阱/Esc 栈/滚动锁/焦点归还/壳层与桌面浮层登记） | 行为契约：Sheet、桌面 Dialog、确认层与保留自有视觉的领域浮层共用 |
| 壳层个人入口 | `components/layout/AccountMenu.tsx` + `app/shell/AccountMenu.tsx`（壳层适配） | 账号与提醒一级菜单（提醒中心/账号与安全/家庭设置/安装） | 行为契约：手机页头与平板顶栏共用，不改变 `PRIMARY_NAV` 结构 |
| 内容字典 | `copy/describe.ts` | `describeLoginMethod`/`describeDevice*`/`describeModel*`/`describeJob*`/`describeRevision`/`describeSiteVersion`/`describeUserAgent`/`describeEndpoint` | 行为契约：用户可见原始值映射的唯一出口 |
| 时间/数字工具 | `lib/datetime.ts`、`lib/format.ts`、`lib/motion.ts` | 时间格式化、数字/单位格式化、JS 动效常量 | 行为契约：共享组件与页面只消费这些出口 |

**状态面板密度契约**：`StatePanel` 的 `density?: "regular" | "compact"`（默认 `regular`）输出 `data-density`。`compact` 只去掉大块纵向最小高度并按语义间距收紧内边距，供 Sheet/卡片内嵌空态使用；六态图标色、静默骨架、动作与读屏语义不变，页面级 `PageState` 保持 regular。见[布局系统](./ui-layout-system.md) §5.12。

**输入与单位槽位契约**：

- `Input` 的 `unit` 使用 `.field-affix` 外壳与 `.field-affix__suffix`，单位后缀经 `aria-describedby` 关联；`.field-affix` 同时承担边框、焦点环与 `data-invalid`/`data-disabled` 状态，后缀取 `--label-2`，货币等前缀保留 `--label-3`。
- `Input` 在 `type="number"` 时把 `min`/`max` 透传到原生 input；范围只作浏览器提示，业务校验仍在 feature/服务端。
- `NumberStepper` 的 `unit` 是框内可见后缀（`appearance="stepper"` 与 `"field"` 一致），单位同时进入 `aria-valuetext`；`QuantityStepper` 把单位透传给 `NumberStepper`，库存型只读态以「值 单位」文本呈现。
- `NumberStepper` 在聚焦编辑期间保留本地草稿（可暂空、仅负号或越界中间态），只有 `[min, max]` 内整数即时 `onChange` 且不吸附 `step`；失焦/Enter 提交时空串回落受控值、有限整数按区间收敛回显，非法字符丢弃、负号仅在 `min < 0` 时允许。−/+ 与 ↑/↓、Home/End 继续按 step 网格提交；外部 `value` 变化仅在非编辑态同步草稿。
- `SelectField` 的展开态只由 `data-open` 驱动箭头旋转与面板展开，触发器不再叠加第二层强调色外圈；整条搜索行容器（含搜索图标）以 `:focus-within` 承担唯一焦点环（与共享输入、`NumberStepper` 相同的 inset accent + accent-soft），内部搜索输入不画独立 outline，避免双重描边。
- 整数草稿的清洗、解析与提交规则集中在 `components/layout/controls-math.ts`（`sanitizeIntegerDraft`/`parseIntegerDraft`/`resolveIntegerDraft`）；柜体结构容量、叠放坐标、标签打印校准、拆分数量与邀请参数等即时整数字段复用同一套规则，不在各自输入事件里 clamp 键击。小数输入（`DimensionGroup`、标签自定义尺寸）保留小数字符串草稿，禁止改用整数 stepper。
- `DimensionGroup` 的长/宽/高各自使用 `.field-affix` 并在框内显示 `cm`，支持 1 位小数输入。
- `SettingsRow` 的 `label` 不带单位；单位属于右侧控件，dependent `inline` 为标签与控件两列，说明占整行。
- `.field-affix__input[type="number"]` 隐藏浏览器原生步进按钮，使单位入框的数字字段与自定义控件外观一致。
- 库存操作 Sheet（取用/补货/盘点/阈值）的字段使用共享 `FormField`（默认 stack：标签在上、控件满宽）与 `Stack` 的 `group` 档组织纵向节奏；带单位的数量输入用 `.field-affix` 把单位后缀放进输入框，所有控件左右缘一致；feature 不定义标签列或字段宽度。

**表单骨架原语契约**：表单页按「身份块 → `FormOutline`（吸顶分组大纲）→ `FieldGroup`（分组）→ `FieldGroup/FormGrid` + `FormField`（字段/双列）」组织；底部唯一主操作由 `ActionDock` 的 `form` 变体承担（胶囊主操作 + 一行 inline 原因 notice；`textSecondary` 能力保留给非取消的次级动作），其安全区与 `safe+8` 由 `ScreenScaffold.actionDock`（绝对定位悬浮坞、容器透明）与 `--dock-gap` 提供，坞高由壳层实测写入 `--screen-dock-h` 让滚动内容让位；页面不写 `env()` 与底部固定条。推入式表单的取消/返回由顶部导航返回承担并走未保存离开确认，底部操作区不重复取消；弹层内的取消仍留在弹层页脚。`FormOutline` 是内容宽度的居中胶囊：标签可容纳时在内容列内水平居中，仅当标签总宽超出可用宽度时横向滚动并在右缘渐隐；`FieldGroup` 的锚点与 `FormOutline` 的 44pt 吸顶高度通过 `--form-outline-h` 对齐（`scroll-margin-top` 避开大纲）；`FormField` 的错误与提示共用同一槽位，错误不改变字段几何；`DateField` 只接受 `YYYY-MM-DD` 字符串契约并保留原生日期选择器。

### 6.4 新组件准入

新增共享组件**默认拒绝**，必须走[组件准入规范](../../design/component-admission.md)的完整流程：提案 → 独立对抗评审（作者不得自审）→ Lead 批准 → Registry 登记 → 重新生成注册表文档。canonical 必须同时满足：

1. **职责唯一**：能力族内无等价组件；与既有组件的重叠分析可复现，并说明为什么不能扩展既有 canonical 的 variant。
2. **需求证据**：≥2 个真实源码消费文件（排除出口文件、测试与组件自身）；单消费视觉组件只能降级为 feature 私有领域组合或合并删除；零视觉结构原语可 1 个消费方但必须被 canonical/领域组合消费。
3. **命名与角色不冲突**：不得与既有 canonical 构成同角色命名（同角色名词/词元包含/同名文件）；替代旧实现必须用 `replaces` 登记且旧实现标 `deprecated` 冻结消费。
4. **状态完备**：给出 §6.2 对应状态矩阵、键盘/读屏/对比度与命中区（≥44pt）；截图只作评审对照，不作为正确性证据。
5. **token 就绪**：只消费已有 token；需要新 token 时说明为何不能复用并登记组件 token；视觉与间距归属符合 §2 与 CSS 所有权规范。
6. **注册表登记**：写入[共享组件注册表](../../design/component-registry.md)（状态/视觉归属/批准人/评审引用/`replaces`/消费方等字段），并由 `node scripts/ui-framework-check.mjs --write-registry` 重新生成文档。门禁 `REG-06`…`REG-13` 强制：未登记新组件、未审批、无独立评审、单消费视觉 canonical、同角色 canonical、冻结组件新消费、领域组合越界、迁移闭环缺失均失败；`REG-01`…`REG-05` 继续校验登记结构、导出、文件存在、死样式与文档指纹。

生命周期：`Proposal`（提案 + 评审中，未进入 UI 库）→ `canonical`（Lead 批准后登记，可按受控变体演进）→ `deprecated`（共享位被拒绝/被替代，冻结新增消费，等待合并或删除）→ 移除。feature 私有装配只能登记为 `domain-composition`（零视觉或 feature 私有视觉），跨 feature 复用即升级 canonical 重新准入。存量组件见[存量基线豁免](../../design/component-admission.md#6-存量基线豁免)。

### 6.5 禁止项

- 页面/功能 CSS 出现字体、颜色、背景、边框、圆角、阴影、玻璃、滤镜、过渡动画。
- 页面覆盖共享组件类（`.btn*`、`.card*`、`.sheet*`、`.chip*`、`.segmented*` 等）或组件内部类。
- 原始视觉值出现在 `tokens/primitives.css` 与 `tokens/components.css` 之外；裸 px 字号/间距/圆角/阴影。
- 新增 `.is-active`/`.active`/`.open` 全局状态类；新增未分层样式；运行时 `<style>` 注入。
- 组件开放任意 `style`；`className` 被用于覆盖组件视觉；页面拼组件变体类名。
- 复制已有卡片/统计/列表/页签/按钮视觉；同一视觉块出现第二次仍不抽组件。
- 为单页新增组件 variant/prop、按页面/路由命名变体、组件内判断路由。
- 页面/功能层新建名称以按钮/卡片/行/切换器/状态/页头/底部结尾的“第二套共享组件”；共享目录新增未登记组件或未登记导出。
- 页面/功能层直写原生 `<button>`/`<input>`/`<select>`/`<textarea>`/`<label>`、手写 `<h1>`–`<h6>`、自绘 header/bottom/nav，或使用 `navSize`/`roomy`/`data-wide` 等废弃顶部基线变体。

## 7. Patterns 契约

### 7.1 五个页面模板

模板 = “骨架 + 必备状态 + 动作位置”；内容区开放 slot，页面只填数据与文案。目标位置：`components/patterns/`。

| 模板 | 结构槽位 | 必备状态 | 动作规则 | 可复用资产 |
|---|---|---|---|---|
| ListPage（列表/网格） | PageHeader + SearchField/Toolbar（筛选/排序/计数）+ 内容区（列表/网格/表格）+ 分页或加载更多 | loading（骨架）/ empty（事实+行动）/ error（原因+重试）/ offline-readonly / permission-denied | 每屏一个 primary；行内动作用 LinkButton 或 TableRowAction | PageHeader、Toolbar、ListRow、PageState、DataTable |
| DetailPage（详情） | PageHeader（返回+标题+一个动作）+ 身份块 + 分区 CardSection + 关联列表 + 可选底部 ActionBar | loading / error（含资源不存在）/ conflict / permission-denied | 主操作唯一；危险操作走 ConfirmDialog；移动端详情不再塞在列表下方 | PageHeader、CardSection、StatBlock、ActionBar、Sheet |
| FormPage（创建/编辑） | ScreenScaffold（统一行高导航 + 滚动玻璃）+ 身份块 + FormOutline + 分组 FieldGroup/FormField + 底部 ActionDock（form 变体）+ 未保存离开确认 | pristine / dirty / invalid（字段级）/ submitting / server-error / conflict | 唯一主按钮=保存（胶囊，safe+8）；取消/返回=顶部导航返回并走离开守卫，底部不重复取消；禁用保存必须给原因（pristine/offline/readonly/invalid）；错误只做字段 inline + 操作区 notice | ScreenScaffold、FieldGroup、FormGrid、FormField、FormOutline、ActionDock、SelectField、DateField、Toast |
| SettingsPage（设置） | PageHeader + Segmented 分区 + SettingsRow 分组 + 每区保存/自动保存 | loading / ready / error / no-permission / saving | 每区独立保存；切换分区未保存时确认；危险设置单独确认 | SettingsRow、Segmented、CardSection、PageState |
| AdminView（管理台列表/详情） | `.adm-console` 壳层 + header（面包屑/计数/动作）+ DataTable/FilterBar + Inspector/Dialog + 批量条/状态栏 | loading / empty / error / selected / bulk-pending | 行内 28px 只用 TableRowAction；危险操作 ConfirmDialog；键盘可达 | DataTable、FilterBar、Inspector、Dialog、CommandPalette |

**支撑模式**（与模板配套，不单独成页）：

| 模式 | 规则 |
|---|---|
| 状态面板 | 七态统一由 `PageState` 渲染；页面不自拼空/错/加载文案；加载不写大标题，骨架即可 |
| 确认流程 | 标题=动词+对象；正文=后果+可逆性；主按钮=动词；危险色只用于破坏性；异步 pending 防双击；失败内联不关闭。由共享确认组件承载（目标 `ConfirmDialog`；当前以 `components/desktop/Dialog` 或 `components/layout/Sheet` 组合实现同一契约，不各自手写） |
| 移动导航 | TabBar/顶栏/侧栏只来自 `PRIMARY_NAV`；跨壳跳转只走 `platform/usePlatformNavigate` |
| 管理台表格 | 行高按密度 token；行内动作用 TableRowAction（28px 视觉、44 命中）；动作列声明 `pin: "right"` 固定在右侧，横向溢出时出现渐变滚动提示；列优先级只有 `priority: "low"`（<1440 隐藏）一档；分页统一 `Pager`（游标语义，不伪造页码）、排序只对服务端白名单列开放；批量/导出入口放在表格工具行，紧邻选择与计数 |
| 专业面板（运维/模型） | 人话摘要为主；原始命令/ID/错误码折叠到“诊断信息”；每区块首现术语配中文解释 |

### 7.2 七态

页面可见态固定为七种：`loading`、`ready`、`empty`、`error`、`offline-readonly`、`permission-denied`、`conflict`。`ready` 由页面内容承担，其余六种由 `PageState` 渲染；`offline-readonly` 由 `SessionGate`（离线冷启动无会话）与页面级离线细条真实消费，离线不得静默登出或清空会话快照。加载/错误/权限态保留页头（由 `ScreenScaffold` 导航行提供），错误态把 `requestId` 渲染为「问题编号」次级行。

| 状态 | 判定来源 | 呈现 | 动作 |
|---|---|---|---|
| loading | 数据未就绪 | 与内容同形的骨架；不出现整页“正在加载”文案 | 无（可取消长任务时给取消） |
| ready | 数据可用 | 页面内容 | 按页面 |
| empty | 请求成功且集合为空 | 事实 + 为什么空 + 一个行动 | 主行动由页面给 |
| error | 请求失败/未知错误 | 原因 + 下一步 + 重试；有旧内容时用顶部细条 | 重试/返回 |
| offline-readonly | 离线且命中缓存 | 顶部细条 + 缓存内容；写控件禁用并解释 | 重连后刷新 |
| permission-denied | 角色或权限不足 | 说明所需角色 + 返回 | 返回/申请 |
| conflict | 版本冲突（409/If-Match 失败） | 说明他人修改 + 重新加载 / 保留并重做 | 重新加载/重做 |

### 7.3 内容模板（详细规则见文案规范）

- 按钮：动词开头、同一动作同名；禁止“确定/好的/提交”泛动词。
- 错误：发生了什么（人话）+ 为什么（非技术）+ 下一步；技术编号折叠。
- 空态：事实 + 为什么空 + 一个行动；不堆插画。
- 确认：动作 + 对象 + 后果 + 可逆性。
- 禁用：说明原因，不隐藏入口。
- 成功：结果 + 下一步，不用空感叹。

### 7.4 横向交互模式

页面模板解决「页面骨架」，横向模式解决「同类界面怎么组合、何时消失、失败去向哪里」。权威规格在 `docs/design/patterns/`，页面 Spec 必须引用 Pattern ID：

| Pattern | 权威 | 组件映射 | 关键约束 |
|---|---|---|---|
| PAT-NOTIFY-01 | `design/patterns/notify-feedback.md` §2 | NotificationBell、Sheet、ListRow | 未读只在页头一个入口；面板按需弹出；不加常驻通知条 |
| PAT-FEEDBACK-01 | 同上 §3 | Toast、行内反馈、Banner、ToastProvider | 成功 2.6–3.6s 不入历史；失败必须有持久通道 |
| PAT-TASK-01 | 同上 §4 | FloatingTaskPill、任务卡 | 进行中给胶囊；完成/失败进通知中心；不渲染常驻成功段落 |
| PAT-DISMISS-01 | 同上 §5 | Toast、FloatingTaskPill、Banner | 常驻表面必须声明并实现消失方式 |
| PAT-STATS-01 | `design/patterns/stats-summary.md` | StatBlock、摘要行、CardSection/SectionHeader | 有标题/有来源/可下钻；0 值与未知值有区分 |
| PAT-SETTING-01 | `design/patterns/settings-row.md` | SettingsRow（含 dependent 变体）、Input、NumberStepper、SliderField | 父子依赖缩进表达；单位在控件框内或滑杆读数内、label 不带单位；范围说明在整行下方；关闭父开关禁用并解释 |

新增横向模式按 `docs/design/patterns/README.md` 的准入与生命周期登记；页面评审逐条对照 Pattern ID。

## 8. Surfaces 契约

### 8.1 客户端壳层

- 入口为 `app/shell/DeviceShell.tsx`；根容器 `.app` 持有背景层 `.app-bg`、安全区 token、层叠根、顶部表面与底部 chrome。表面基调（`paper`/`camera`/`scan`）由壳层解析一处（`app/shell/shell-surface.ts`），同时驱动 `.app[data-surface]`、根节点 `data-surface`、页面外底色与 `theme-color`（`app/shell/use-surface-theme.ts`）；页面不写这些取色。
- 系统顶部区域取色的唯一实现：`app/shell/TopEdgeColorSource.tsx` 在 standalone 下渲染空的 fixed 元素（`.app-top-edge`），用 computed `background-color` + `background-clip: text` 做到「有颜色、零像素」，向 iOS 26+ 提供顶部区域实色并收起系统模糊；`.app-bg` 顶部以同一 `--surface-underpage` 平铺后再过渡。页面不得复制该元素、可见顶帽或另行消费 `--surface-underpage`。
- 页面根结构由 `ScreenScaffold` 提供（顶部安全区行/导航行/工具栏行/滚动视口；底部安全区由滚动内容末端内边距承担，底部操作在透明浮动坞）；页面不创建第二滚动容器、不自消费 `env(safe-area-inset-*)`、不写固定底栏。
- 导航唯一来源 `platform/navigation.ts` 的 `PRIMARY_NAV`（首页/空间/找物/模型/家庭；模型只出现在侧栏表面）；手机底栏 `PhoneTabBar`、平板顶栏 `TabletTopBar`、宽屏侧栏 `WideSidebar` 只是同一声明的不同表面。
- 三端共享 Core、领域组件与 token；平台差异只允许出现在 `platform/` 与壳层。

### 8.2 管理台壳层

- 管理台是同一 SPA 内的独立入口路由 `/admin`（设备壳之外），根容器 `.adm-console[data-view]`，16 视图路由见[管理台实现设计](./admin-console.md)。
- 管理台只编排 Core、DataSource 与共享组件；视图 CSS 只写视图网格/列宽/顺序，不复制表格/筛选/Inspector/Dialog 视觉。
- 管理台固定暖瓷语义作用域与密度 token（`--adm-*`）；不跟随客户端品牌主题，不复制颜色/字体 token。

### 8.3 共享与不共享

- **共享**：token、字体与排版角色、Button/Form/Sheet/Dialog/DataTable 等组件、玻璃材质、状态与可访问性契约。
- **不共享**：页面布局 CSS、页面局部变量、per-page 宽屏规则；管理台视图不导入客户端页面样式。

## 9. 响应式契约

### 9.1 两档机制

1. **壳层用 `@media`**：只出现在布局层与平台壳层文件；用于窗口级结构（设备档、独立 Web App 显示模式、管理台网格）。设备判定权威在 `platform/device.ts`（阈值 700 与 1100，结合指针能力与 standalone），CSS 只消费设备档结果，不在页面里复制判定。
2. **页面/组件用 `@container`**：组件根可声明 `container-type: inline-size`，内部按自身可用宽度切换紧凑/完整；页面容器查询用于网格列数，不针对窗口。

**唯一允许的容器查询档位**（`.app` 容器）：`700 / 900 / 1024`；组件内容阈值由组件契约定义并写入组件清单。**唯一允许的窗口媒体查询**：独立 Web App（760）与管理台壳层（1024 / 1280 / 1440）；其余窗口断点随壳层收敛删除。

### 9.2 设备档与页面矩阵

| 设备档 | 判定 | 壳层 | 布局 |
|---|---|---|---|
| iPhone | 窄屏/手机（`?device=iphone` 强制） | 底部 TabBar + 顶部上下文导航 | 单列；推入页占满 |
| iPad 竖屏 | 粗指针平板且宽高比竖（≥700） | 顶部浮动标签栏，无侧栏 | 多列仪表盘；推入页用自身导航 |
| iPad 横屏 | 粗指针平板且宽高比横，或 `ipad-landscape` | 左侧持久侧栏 | 宽屏仪表盘；隐藏 TabBar |
| PC 应用 | 精细指针且窗口 ≥1100，或 `desktop` | 侧栏 + 桌面工作台 | 全屏无设备框；复用宽屏布局 |
| PC 管理台 | `/admin` 且窗口 ≥1024 | `.adm-console` 独立壳层 | 侧栏 248 + 内容 + Inspector（按宽度折叠） |

- 页面不得新增 `wide-<page>.css`；宽屏设备档由设备档媒体查询（精细指针 ≥1100 / 粗指针横屏 ≥700 / 独立窗口横屏 ≥700）表达，实际宽度由 `@container app` 收口，L2 宽屏样式只允许壳层文件使用该组合；页面不得按设备档反推宽度。
- 断点与设备档的对照由[UI 布局系统](./ui-layout-system.md) §2.8 与 §4.4 维护；本文只约束“谁能写断点”。

## 10. 结构与工具类

### 10.1 目标目录

```text
apps/web/src/
  styles/
    layers.css                  # 仅 @layer 顺序声明（经 tokens.css @import 引入）
    tokens.css                  # 兼容聚合入口，只 @import tokens/*
    tokens/{primitives,semantic,themes,components}.css
    fonts.css                   # 生成文件，不改（@font-face 例外）
    base.css                    # 元素默认与排版工具类
    shell.css / layout-invariants.css   # 壳层几何与布局不变量
    responsive.css / layout-wide.css / wide-*.css  # 宽度适配与宽屏壳层变体
    reduced-motion.css          # 全局无障碍降级（utilities 层）
  admin/app/tokens.css         # 管理台 --adm-*、暖瓷上下文色板与密度档（tokens 层）
  lib/
    datetime.ts                 # 时间格式化唯一实现（家庭时区/相对时间/不显示秒）
    format.ts                   # 数字/单位格式化唯一实现
    motion.ts                   # JS 动效时长/曲线常量（与 --dur-* 同值）
    use-online-status.ts        # 在线状态唯一 hook（data 层再导出）
  components/
    overlay/use-modal-overlay.ts # 模态浮层共享行为底座
    ui/<Name>.tsx + <Name>.module.css          # 按钮四件套（IconButton/TableRowAction 已 Module 化）
    layout/<Name>.tsx + <Name>.module.css      # 布局原语与状态/确认/页签组件
    desktop/<Name>.tsx + <Name>.module.css     # 桌面复合（Dialog/DataTable/FilterBar/Inspector/ToastHost 视觉均在本组件 Module）
    types.ts / *.tsx                           # fields 与 patterns 按文件共置
    patterns/                   # 六个页面模式：ListPage/DetailPage/FormPage/SettingsPage/AdminView/ConfirmFlow
  screens/*.tsx                 # 页面：一页一文件布局
  features/<feature>/**         # 功能布局与该功能私有视觉组件
  admin/{app,styles,views}/    # 管理台壳层 token 与布局、视图布局
```

### 10.2 工具类（封闭清单）

只允许 `.u-clamp-1`、`.u-clamp-2`、`.u-clamp-3`、`.u-wrap`、`.visually-hidden` 与命中区工具 `.tap-target`/`.tap-target--before`/`.tap-input`。新增 utility 必须更新本文清单并说明不能由组件承载的原因。

## 11. 评审清单

每个含 UI 的改动在评审时逐项确认：

1. 用了哪个页面模板？没有合适模板时，是否走了模式提案？
2. 是否只组合 `components/**`？有没有裸 `<button>`、自制卡片、自制页签？
3. 样式写在哪一层？页面/功能 CSS 是否只剩布局属性？
4. 是否新增原始视觉值、字面 px、裸 `z-index`、`!important`？
5. 是否覆盖共享组件类或组件内部类？需求差异是否应该做成组件 variant？
6. 状态是否齐全（七态中对本页适用的部分）？状态是否用原生语义/data 属性？
7. 危险操作是否有标准确认流程（动作+后果+可逆性+失败内联）？
8. 文案是否过词表？错误是否经 `describe*`？专业术语是否首现解释？
9. 三表面（iPhone 390×844 / iPad 834×1194 / PC 1440×900）与管理台（1440×900、1280×800）是否验证？
10. 键盘可达、焦点顺序、命中区 ≥44、对比度（标准/增强两档）、减少动效是否检查？浮层是否共用焦点陷阱/滚动锁/Esc/焦点归还底座？
11. 迁移/删除组件或页面时，旧样式、旧 token、旧测试是否一起删除？
12. 是否更新组件清单、本文或文案规范，并附设计审查结论、真实任务验收与真机状态矩阵证据？截图只作对照，不得用“与旧版像素一致”证明正确或修复完成。
13. 时间/数字是否走 `lib/datetime`/`lib/format`？原始值是否经 `describe*` 映射？表格操作列是否 `pin: "right"` 并使用 `TableRowAction`？

## 12. 验收清单

### 12.1 视觉回归（仅纯归类迁移）

- 固定截图矩阵：客户端 iPhone 390×844、iPad 834×1194、PC 1440×900；管理台 1440×900 与 1280×800；主题 `porcelain` 全量 + `studio`/`dusk` 抽查；`data-glass=full/opaque` 抽查玻璃密集页；`?still=1` 冻结动效并等待字体就绪。
- 纯归类迁移（只改样式归属与组织）的前后对照：预期内差异逐项列出（如模板结构改变导致的亚像素差异），未解释差异即回退。**该对照只用于发现非预期附带变化，不证明 UI 正确、修复完成或设计质量**。
- 截图是回归诊断与评审对照材料，不是自动门禁；与上一版构建产物对照时保留对照基线。

### 12.1.1 UI 质量验收（与视觉回归分离）

页面设计、Pattern 落地、IA 调整与缺陷修复的“完成/正确”由以下证据共同成立，不得以零像素差异或截图一致代替：

- **设计审查**：非实现者按 Page Spec 与 Pattern 规格逐块评审（页面任务、重复事实/入口、常驻表面可消除性、0/空/错/依赖状态、层级与动作）；结论记录在评审记录中。
- **真实任务验收**：在生产级测试环境用真实家庭数据执行主任务脚本，记录任务完成与失败恢复；DEV 预览与软件渲染截图不作结论。
- **真机状态矩阵**：iPhone（主屏 PWA）/iPad/桌面至少三档，覆盖正常、零值/空、错误、离线、只读（适用时）、权限拒绝与 200% 缩放；记录设备、渲染器与证据路径。
- **可访问性、尺寸、排版与交互验收**：键盘/焦点/读屏、命中区 ≥44、对比度 AA、200% 无横向滚动；布局无遮挡/越界；文本截断、换行与数字不拆行符合排版角色；loading/disabled/提交中/失败重试可完成。
- **预期差异清单**：设计变更列出“改什么/为什么/影响页面”，经评审与用户确认；差异落在预期清单内才通过。

### 12.2 交互与展示逻辑回归

- 七态：每个受影响页面至少验证 loading/empty/error，适用时验证 offline-readonly/permission-denied/conflict。
- 关键交互：导航与返回、Sheet/Dialog 焦点、表单校验与保存、危险确认、批量结果、滚动与底部操作可达。
- 内容：按钮动词、错误文案、术语替换、数字单位与时间格式。
- 可访问性：键盘走查、焦点可见、读屏语义、减少动效。

### 12.3 门禁与证据

- 测试只经 `ops test`：日常 `fast`，阶段验收 `ci`，涉及浏览器/布局加 `render`/`e2e`，文档改动加 `docs`。
- **UI 框架硬门禁**：`scripts/ui-framework-check.mjs` 接入 `ops test` 的 `ui-framework` 适配器（`fast`/`ci`/`preview`/`release` 均包含）与 pre-commit 钩子；默认严格模式任何违规失败，`--baseline` 只冻结既有违规，新增即失败。规则覆盖层权（CSS-01/02/03/04/11）、页面属性白名单（CSS-05/06/07/09）、`!important`（CSS-08）、页面 DIY 结构（TSX-01…06）、共享组件注册表结构（REG-01…05）与组件准入（REG-06…13：未登记新增/未审批/自审/单消费视觉 canonical/同角色冲突/冻结消费/领域组合越界/迁移闭环）；`REG-*` 不参与基线冻结。违规清单与逐文件计数见运行输出、`--json` 或 `--report`，规则自检见 `--selftest`。门禁验收口径是**新增 0 且基线不扩项**；存量违规按基线冻结，整批清零是独立迁移单元，不与功能改动或 UI 波次绑定（基线机制见 [CSS 所有权](./css-ownership.md) §8）。
- 其余静态契约以单元测试形式存在于 `ops test` 的 unit 适配器（按钮契约、排版角色、CSS 所有权抽样、命中区/截断、字体策略、布局不变量）；专项诊断脚本（`scripts/css-ownership.mjs`、`scripts/layout-contract.mjs`、`scripts/ui-layout-gate.mjs`、`scripts/audit/ui-copy.mjs`）继续用于迁移决策与证据，不替代硬门禁。
- 验收证据分层：§12.1 的截图对照与像素一致只作纯归类迁移的回归诊断，不判定页面正确性；§12.1.1 的设计审查、真实任务、真机状态矩阵与可访问性/尺寸/排版/交互验收才构成 UI 完成与修复正确的证据。
- 新增门禁或放宽既有门禁属于架构变更，需要单独确认；门禁不接受“先合入后清理”或页面级跳过参数。

## 13. 边界与扩展点

- 本文不定义颜色值、字体数值、玻璃参数与 3D 材质；以[设计系统](../../design/03-design-system.md)为准。
- 本文不定义路由、数据流、接口与权限矩阵；以[前端实现设计](./frontend.md)、[UI 契约矩阵](./ui-contract-matrix.md)与[数据与接口契约](./data-and-api.md)为准。
- 本文不定义壳层网格、滚动归属与安全区的几何实现；以[UI 布局系统](./ui-layout-system.md)为准。
- 本文不定义管理台每个视图的交互；以[管理台实现设计](./admin-console.md)与[管理台设计契约](../../design/06-admin-console.md)为准。
- 扩展点：新增视觉方向、组件、模式与 utility 都按本文 §6.4 与[组件准入规范](../../design/component-admission.md)进入；DTCG/Figma 等 token 交换格式只在出现跨端设计交付需求时评估，不引入第二套 token 事实源。

相关文档：[共享组件注册表](../../design/component-registry.md) · [UI 架构](./ui-architecture.md) · [CSS 所有权](./css-ownership.md) · [UI 布局系统](./ui-layout-system.md) · [前端实现设计](./frontend.md) · [设计系统](../../design/03-design-system.md) · [字体角色与控件系统](../../design/typography-and-controls.md) · [UI 文案与术语规范](../../design/ui-vocabulary.md)
