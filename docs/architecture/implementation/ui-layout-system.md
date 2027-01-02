# UI 布局系统 — App Shell、ScreenScaffold 与布局门禁

> 本文定义归位 GUIWEI Web 端的**布局机器**：应用壳层网格、唯一滚动视口、安全区消费、页面脚手架、布局原语、三端布局差异，以及让这些约束持续成立的静态与运行时门禁。
> 视觉取值（颜色、字体、圆角、玻璃、动效曲线）以[设计系统](../../design/03-design-system.md)为准；页面结构与交互语义以[交互规格](../../design/04-interaction-spec.md)、[系统流程与状态](../../design/05-system-flows.md)为准；路由、权限与数据流以[前端实现设计](./frontend.md)、[UI↔接口契约矩阵](./ui-contract-matrix.md)为准。本文只补齐这些文档之间缺失的一层：**页面如何被放进壳层、内容如何滚动、底部操作如何占位、布局如何被自动验证**。

---

## 0. 定位、术语与边界

### 0.1 本文解决的问题

页面级 CSS 各自决定导航留白、滚动容器、底部间距与浮层定位时，同一类缺陷会在每个页面以不同形态复现：顶部被状态栏裁切、底部留下空白、浮动导航压住内容、长标签被挤成一列、横向选项被裁掉、保存按钮出现在内容中间。逐页修补只能改变症状出现的位置，不能改变症状的产生方式。

本文把「内容放在哪里、滚动发生在哪个元素、底部 chrome 占多少空间、安全区由谁消费、浮层在哪一层」收束为**壳层与脚手架的唯一实现**。页面只描述内容与业务动作，不再声明布局坐标。

### 0.2 术语

| 术语 | 定义 | 代码锚点 |
|------|------|----------|
| 应用壳层 App Shell | `.app` 及其顶部表面、侧栏、底部 chrome、安全区 token 与浮层根 | `styles/base.css`、`app/shell/DeviceShell.tsx` |
| 页面脚手架 ScreenScaffold | 页面唯一允许的根结构，提供顶部安全区行、导航行、工具栏行、滚动视口（铺到视口真实底边）与浮动坞；底部安全区只作为内容末端内边距与浮层偏移，沉浸页变体保留为布局行 | 本文 §3 |
| 滚动视口 Scroll Viewport | 页面唯一可滚动元素，标记 `data-scroll-root` | 本文 §2.6 |
| 底部 chrome Bottom Chrome | TabBar、FAB、页面操作条等占据视口底部固定高度的表面 | 本文 §2.4 |
| 安全区行 Safe Row | 顶部为 `env(safe-area-inset-*)` 预留的网格行；底部在滚动脚手架中不是网格行，只作为内容末端内边距与浮层偏移，保证静止态最后一块内容停在 Home 指示条之上；沉浸页（不滚动）保留底部安全区布局行 | 本文 §2.3 |
| 魔数留白 Magic Padding | 页面为避开导航或底部 chrome 而写死的 `padding-top: 64px/88px/92px`、`padding-bottom: 140px` 一类值 | 本文 §7 禁止项 |
| 布局原语 Layout Primitive | 只解决一种布局关系、被所有页面复用的小组件（SettingsRow/FormField/ChipsScroller/CardSection/ActionBar/Toolbar/Stack/SheetSection） | 本文 §5 |
| 布局契约 Layout Contract | 可机器执行的布局约束：静态规则 + 运行时断言 + 视觉基线 | 本文 §9 |
| 沉浸页 Immersive Screen | 内容自绘全屏（3D 柜体、扫码取景、相机）的页面变体，仍由脚手架提供安全区与浮层根 | 本文 §3.3 |
| 表面基调 Surface Tone | 当前屏幕的取色基调（`paper` / `camera` / `scan`），决定壳层页面背景、页面外底色与 theme-color | `app/shell/shell-surface.ts`、`app/shell/use-surface-theme.ts` |
| 页面外底色 Under-page Color | 系统绘制在页面之外（iOS 状态栏区域、WKWebView under-page 区域）的颜色，由根节点 `--surface-underpage` 提供 | 本文 §2.5 |
| 顶部取色元素 Top-edge Color Source | 仅 standalone 渲染的零像素 fixed 元素，向 iOS 26+ 提供系统顶部区域的 computed 背景色并收起系统模糊 | `app/shell/TopEdgeColorSource.tsx` |

### 0.3 本文负责 / 不负责

| 本文负责 | 本文不负责（权威文档） |
|----------|------------------------|
| 壳层网格与行定义、滚动容器归属、安全区消费位置 | 视觉 token 取值、玻璃材质、字体阶梯（[设计系统](../../design/03-design-system.md) §1–§2） |
| `ScreenScaffold` 的 API、DOM 结构与 CSS | 页面信息架构、happy path 交互（[交互规格](../../design/04-interaction-spec.md) §2） |
| 布局原语的结构规格与禁止用法 | 页面七态文案与失败策略（[系统流程与状态](../../design/05-system-flows.md) §17） |
| 三端布局差异（phone / tablet / desktop / admin） | 设备判定与导航表面选择（[三端平台架构](../platform-architecture.md) §4、`platform/device.ts`） |
| 布局门禁：静态规则、滚动/遮挡/溢出审查、视觉基线 | 路由表、权限、DataSource、缓存（[前端实现设计](./frontend.md) §4–§6） |
| 页面覆盖范围、依赖顺序与每页验收顺序 | 业务组件交互状态（Sheet 内容、表单校验规则等） |

**权威层级**：发生冲突时，视觉值以设计系统为准；布局结构以本文为准；路由与数据语义以前端实现设计与契约矩阵为准。本文不复制上述文档已有的规范细节，只引用并补齐布局机器。

### 0.4 证据约定

- 所有问题与规范都以 `path:line` 或可直接复制的代码片段给出证据。行号指向本仓库工作树源码；选择器与代码片段是稳定锚点，行号漂移时以片段为准。
- 源码持续变动，行号可能整体偏移；写作规范时优先保证「选择器 + 代码片段」可定位，行号只用于快速跳转。评审发现行号与片段不一致时，以片段为准并修正行号。
- 代码路径相对仓库根目录；文档内链接相对 `docs/architecture/implementation/`。
- 「页面」指 `PAGE_ROUTES`（`apps/web/src/app/router/route-table.ts:67`）中的 22 条路由（21 条设备壳屏幕路由 + `/admin` 管理台入口），不含端入口重定向与 404。

---

## 1. 布局约束的来源

布局规则来自五类可复现的失效机制，而不是页面级审美偏好。每一类都对应后文的结构约束或禁止项：

| 失效机制 | 典型表现 | 对应约束 |
|---|---|---|
| 视口与安全区不一致 | 顶部被状态栏/刘海裁切、底部出现空白或被裁断 | 顶部安全区网格行 + 底部内容末端让位；页面不自行消费 safe-area |
| 根底色与页面表面不一致 | 顶部一条固定色带；亮色页与页面渐变断层、暗色取景页「上白下黑」；底部 TabBar/FAB 被裁出屏幕 | 表面基调 `data-surface` + `--surface-underpage` + 顶部取色元素与页面顶部同色平铺（§2.5）+ theme-color 同步（旧系统兜底）；可见视口矩形锚定（§2.5） |
| 滚动容器归属不清 | 页面与壳层各自滚动、返回后位置丢失 | 唯一滚动视口 `data-scroll-root` |
| 浮动 chrome 不占位 | TabBar/FAB/操作条压住内容或被读作遮挡 | 内容末端让位（浮层本体 + 安全区 + 呼吸）+ 浮层根 |
| 内容宽度与换行策略缺失 | 长标签竖排、分段控件溢出、表格截断 | 原语宽度策略 + 横向滚动容器 |
| 门禁只覆盖首屏/字符串存在性 | 同一缺陷在多页复现、修复后回归 | 静态规则 + 运行时断言 + 视觉基线（§9） |

这些机制共同决定：页面不得拥有自己的滚动容器、导航留白、底部固定操作条与浮层定位；它们必须由壳层与 `ScreenScaffold` 统一提供。

## 2. 目标架构

### 2.1 五层结构

```
┌─ 壳层 App Shell ──────────────────────────────────────────────┐
│  .app：视口高度、背景、安全区 token、层叠根、顶部表面、底部 chrome │
│  ┌─ 页面脚手架 ScreenScaffold（每个路由一个）───────────────┐  │
│  │  顶部安全区行 / 导航行 / 工具栏行 / 滚动视口（铺到底边）+ 浮动坞 │  │
│  │  ┌─ 区块 CardSection ────────────────────────────────┐  │  │
│  │  │  ┌─ 布局原语 Row / Field / Chips / ActionBar ─┐   │  │  │
│  │  │  │  业务内容（列表、表单、3D、图表）           │   │  │  │
│  │  │  └──────────────────────────────────────────────┘   │  │  │
│  │  └────────────────────────────────────────────────────┘  │  │
│  └──────────────────────────────────────────────────────────┘  │
│  浮层根：Sheet / Dialog / Toast / 更新提示（独立层叠区）         │
└──────────────────────────────────────────────────────────────┘
```

**分层规则**

| 层 | 可以决定 | 不可以决定 |
|----|----------|------------|
| 壳层 | 视口高度、背景、安全区、底部 chrome 高度、侧栏/顶栏表面、浮层根、层叠顺序 | 页面标题、返回动作、页面内间距 |
| 脚手架 | 顶部安全区行、导航行、工具栏行、滚动视口（铺到视口底边）、底部安全区让位、浮动坞、状态面板、滚动状态 | 具体业务区块的内部布局 |
| 区块 CardSection | 标题层级、区块间距、卡片外观 | 页面级 padding、安全区 |
| 原语 | 单一布局关系（行/字段/横向滚动/操作组） | 页面上下文、数据请求 |
| 业务内容 | 内容自身的排布与响应式列数 | 滚动容器、导航、底部 chrome、`position: fixed` |

### 2.2 App Shell 网格

壳层用两个网格分别解决「视口分配」与「页面内部行分配」：外层决定内容区与底部 chrome 的占位关系（非浮动 chrome 独占网格行；浮动 chrome 覆盖主体下沿，静止态由内容末端让位避免永久遮挡），内层保证导航/工具栏不在滚动流里，底部动作统一进安全区之上的浮动坞。

**外层（`.app`）**

```css
.app {
  /* 视口高度与安全区 token 见 §4.1；这里只声明壳层自身的网格 */
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto; /* 顶部表面 / 主体 / 底部 chrome */
  width: 100%;
  height: 100%;            /* 高度链：#root（= html 的 --app-h）→ .app；生产壳层另按可见视口矩形锚定（§2.5） */
  min-height: 0;
  overflow: hidden;
  isolation: isolate;
  background: transparent; /* 页面背景由 `.app-bg` 唯一绘制，见 §2.5 */
  color: var(--label);
}

/* 唯一页面背景层：渐变 + 噪点；按 data-surface 换色（§2.5） */
.app-bg {
  position: absolute;
  inset: 0;
  z-index: var(--z-content);
  background: var(--bg-gradient);
  pointer-events: none;
}

/* 生产壳层：跟随 #root 铺满；无脚本时作为 dvh 回退，运行期由下方锚定规则固定到实测矩形 */
.app.app--standalone {
  height: 100%;
}

/* 运行期锚定：根节点写入 --app-w/--app-h/--app-top/--app-left 后固定到可见视口矩形 */
:root[data-app-viewport="anchored"] .app.app--standalone {
  position: fixed;
  top: var(--app-top, 0px);
  left: var(--app-left, 0px);
  width: var(--app-w, 100%);
  height: var(--app-h, 100%);
  min-height: var(--app-h, 100%);
}

/* 主体：侧栏 + 内容两栏；手机只有内容一栏 */
.app-body {
  grid-row: 2;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  min-height: 0;
  min-width: 0;
}

.app-main {
  position: relative;
  min-width: 0;
  min-height: 0;
}

/* 顶部表面：iPad 竖屏标签栏等壳层级导航；手机/桌面不渲染 */
.app-top {
  grid-row: 1;
  padding-top: var(--safe-top);
  padding-left: var(--safe-left);
  padding-right: var(--safe-right);
}

/* 底部 chrome 容器：高度由 data-chrome 决定；浮动时脱离网格行，见 §2.4 */
.app-chrome {
  grid-row: 3;
  position: relative;
  z-index: var(--z-chrome);
  height: calc(var(--chrome-h, 0px) + var(--safe-bottom));
  padding-left: var(--safe-left);
  padding-right: var(--safe-right);
  pointer-events: none; /* 只有 chrome 内部控件接收指针事件 */
}
.app-chrome > * { pointer-events: auto; }
```

> DOM 顺序是「顶栏 → 主体 → 底部 chrome」；`DeviceShell` 按此顺序渲染（`app/shell/DeviceShell.tsx`）。网格显式行号保证即使 DOM 顺序变化也不会互相挤压；浮动 chrome 下第三行被移除，见 §2.4。

**内层（`.screen`，由 ScreenScaffold 渲染）**

```css
.screen {
  position: absolute;
  inset: 0;
  display: grid;
  /*
   * 四行：顶部安全区 / 导航（或页头） / 工具栏 / 唯一滚动视口。
   * 底部安全区刻意不占网格行：滚动视口铺到视口真实底边，滚动中内容可以穿过
   * Home 指示条区域；静止时的末端让位由 .screen__body 的末端内边距承担，
   * 最后一块内容仍停在安全区之上。不滚动的沉浸页是唯一保留底部安全区行的变体（§3.3）。
   */
  grid-template-rows:
    var(--screen-safe-top)  /* 1 顶部安全区行 */
    auto                    /* 2 导航行（tab 页可为 0） */
    auto                    /* 3 工具栏行 */
    minmax(0, 1fr);         /* 4 唯一滚动视口，铺到视口底边 */
  min-width: 0;
  min-height: 0;
}

/* 顶部表面存在时，页面不再重复消费顶部安全区 */
.app[data-topbar="tablet"] { --screen-safe-top: 0px; }

.screen__body {
  grid-row: 4;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  overflow-x: clip;
  /* 末端让位 = 底部安全区 + 固定呼吸；滚动中视口本身仍铺到底边。 */
  padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap));
  scroll-padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap));
  /* 左右留白由 .page-column 承担，避免双倍 gutter */
}
```

> 为什么两层网格而不是一个：页面转场需要导航随页面一起滑动（`AnimatePresence` 的每个 `.route-layer` 是独立页面），而 `.app-chrome` 属于壳层、不参与转场。外层管「哪些像素留给 chrome」，内层管「页面内部谁滚动」。两者都不依赖页面 CSS。

**窄屏与宽屏的列差异**

```css
/* 手机：无侧栏，主体只有内容列（styles/shell.css） */
.app-body { grid-template-columns: minmax(0, 1fr); }

/* 侧栏列只在侧栏实际渲染时存在：宽度由设备档媒体查询 + @container app 收口，列由结构属性自证 */
[data-sidebar="1"] .app-body { grid-template-columns: auto minmax(0, 1fr); }
[data-sidebar="1"] .app-main { grid-column: 2; }

/* 侧栏自身宽度与滚动在 styles/wide-sidebar.css；容器 <900px 收成 84px 图标栏 */
```

### 2.3 安全区模型

**唯一消费点**：壳层把安全区声明为四个变量；只有壳层与脚手架可以读取，页面与业务组件禁止直接调用 `env()`。

```css
.app {
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
  --screen-safe-top: var(--safe-top);
  /* 底部安全区在所有页面唯一取值：不按 data-chrome 状态清零，也不做滚动脚手架的网格保留行。 */
  --screen-safe-bottom: var(--safe-bottom);
}
```

管理台是 PC 宽屏专用壳层（`.adm-console`，最小宽度 1024），不消费安全区变量；其滚动契约见 [admin-console.md](./admin-console.md) §4。

**分配规则**

| 安全区 | 由谁预留 | 效果 |
|--------|----------|------|
| top | 脚手架第 1 行（`--screen-safe-top`）；壳层顶栏存在时为 0 | 内容与导航永远不会进入刘海区 |
| bottom | 单一取值：`--screen-safe-bottom = var(--safe-bottom)` 在所有页面相同，不按 `data-chrome` 状态清零。滚动脚手架由 `.screen__body` 的末端内边距消费（安全区 + 固定呼吸；浮动 chrome / 浮动坞再叠加浮层本体），沉浸页（不滚动）保留底部安全区网格行 | 滚动视口铺到视口真实底边，滚动中内容穿过 Home 指示条区域；静止态最后一块内容停在安全区或浮层之上，tab 页与 pushed 页底部行为一致 |
| left / right | 壳层左右内边距（顶栏、chrome、侧栏）；横屏时页面内容不贴边 | 横屏刘海不遮挡内容 |

**底部安全区的语义**：底部安全区不是滚动视口的裁剪行，只承担两件事——内容末端的让位（静止态）与浮动层（chrome / 浮动坞 / 任务胶囊）相对视口真实底边的偏移。把安全区做成网格保留行会让滚动视口在安全区上缘被裁断，内容流看起来被一条只有壳层背景的纯色带截住；底部行为因此只由「有无浮动层」表达，与页面类型无关（§2.6）。

**测试可注入**：安全区作为 CSS 变量而非直接 `env()`，运行时可覆盖，从而在无刘海的无头浏览器里稳定复现真机布局：

```js
await page.evaluate(() => {
  const app = document.querySelector(".app");
  app.style.setProperty("--safe-top", "47px");
  app.style.setProperty("--safe-bottom", "34px");
  app.style.setProperty("--safe-left", "0px");
  app.style.setProperty("--safe-right", "0px");
});
```

这条能力是 §9.3 运行时审查的前提：没有变量注入，Playwright 的 `env()` 恒为 0，顶部裁切与底部安全区问题在自动化中不可见。

### 2.4 底部 chrome 模型

手机 Tab 页的底部 chrome 是**浮动层**：`.app` 在 `data-chrome="float"` 时只保留「顶部表面 + 主体」两行，`.app-chrome` 绝对定位覆盖在主体下沿，内容因此可以滚到玻璃下方；视觉上的悬浮感由 TabBar/FAB 自身的玻璃胶囊提供，chrome 容器本身始终透明。内容不被永久遮挡的原因不是「预留一条带」，而是滚动视口铺到视口真实底边、滚动中内容从玻璃下方穿过，静止时末端内边距按「chrome 本体 + 安全区 + 呼吸」让位（§2.6）。浮动 chrome 只改变 chrome 本体高度与占位方式，不改变底部安全区 token 的取值。

```css
.app[data-chrome="none"] .app-chrome { display: none; }

/* 浮动 chrome：从网格第三行移除，改为覆盖主体下沿 */
.app[data-chrome="float"] {
  grid-template-rows: auto minmax(0, 1fr);
  /* 不覆盖 --screen-safe-bottom：安全区在所有页面唯一取值，底部让位见 §2.6 */
  --chrome-h: calc(var(--tabbar-h) + var(--tabbar-inset));
}
.app[data-chrome="float"][data-chrome-content="tabbar-fab"] {
  --chrome-h: calc(var(--tabbar-h) + var(--tabbar-inset) + var(--fab-h) + var(--fab-gap));
}
.app[data-chrome="float"] .app-chrome {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: calc(var(--chrome-h) + var(--safe-bottom));
}

/* 滚动视口为浮层让出空间：最后一块内容可以滚到玻璃之上 */
.app[data-chrome="float"] .screen[data-scaffold] .screen__body {
  padding-bottom: calc(var(--chrome-h) + var(--safe-bottom) + var(--screen-bottom-gap));
  scroll-padding-bottom: calc(var(--chrome-h) + var(--safe-bottom) + var(--screen-bottom-gap));
}
```

```css
/* TabBar 在 chrome 容器内水平居中，底边只读 --tabbar-bottom */
.tabbar {
  position: absolute;
  right: 0;
  bottom: var(--tabbar-bottom);
  left: 0;
  display: flex;
  justify-content: center;
  pointer-events: none;
}
.tabbar__glass {
  width: calc(100% - 32px);
  max-width: 380px;
  padding: 6px;
  border-radius: 30px;
  pointer-events: auto;
}

/* FAB 位于 TabBar 上方，与胶囊共享同一个底边公式 */
.home-fab {
  position: absolute;
  right: var(--sp-5);
  bottom: calc(var(--tabbar-bottom) + var(--tabbar-h) + var(--fab-gap));
  height: var(--fab-h);
}
```

**高度 token**

| token | 值 | 说明 |
|-------|----|------|
| `--tabbar-h` | `62px` | 胶囊本体：50px 项 + 上下各 6px 内边距 |
| `--tabbar-inset` | `var(--sp-3)`（12px） | 参与 chrome 高度预算；TabBar 底边位置由下方公式决定 |
| `--tabbar-lift` | `var(--sp-1)`（4px） | 有安全区时胶囊从安全区上沿抬起的距离 |
| `--tabbar-bottom-floor` | `var(--sp-4)`（16px） | 无安全区时的最小底距，与左右 16pt 视觉同心 |
| `--tabbar-bottom` | `max(calc(var(--safe-bottom) - var(--tabbar-lift)), var(--tabbar-bottom-floor))` | TabBar/FAB 共用的唯一底边公式 |
| `--fab-h` | `50px` | FAB 高度 |
| `--fab-gap` | `var(--sp-3)`（12px） | FAB 与胶囊之间的距离 |
| `--chrome-h` | 见上 | 手机首页 136px；其它 Tab 页 74px；推入页 0 |

chrome 容器内允许放三类表面：

1. **导航表面**：手机 TabBar、iPad 竖屏顶部标签栏（后者属于 `.app-top`，不是底部）。
2. **全局动作**：首页 FAB。
3. **页面操作组**：表单保存、批量选择、批量结果——表单保存由 `ScreenScaffold.actionDock` 的 `ActionDock` form 变体承载，其余由 `ActionBar` 的 `pinned` 变体由脚手架安全区之上的浮动坞承载；`inline` 变体是内容最后一块。它们都**不进入 `data-chrome`**，因为它是页面语义而不是壳层语义。浮动坞容器透明、不画固定条带。

`data-chrome` / `data-chrome-content` 由壳层根据 `resolveShellSurfaces` 的结果计算（`app/shell/shell-surface.ts:30-45`），页面不参与。

**Sheet 与 chrome 的关系**：Sheet 位于独立浮层根（§2.7），打开时不需要用 `:has()` 隐藏 TabBar；遮罩层覆盖 chrome，Sheet 自身从安全区上方升起：

```css
.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  max-height: calc(var(--app-h) * 0.82);
  padding-bottom: calc(var(--sp-4) + var(--safe-bottom));
}
```

### 2.5 背景、表面基调与断层

背景只有两层且各负其责：壳层 `.app-bg` 画页面氛围渐变（唯一页面背景）；根节点 `html`
画「页面外底色」，供系统绘制在页面之外、页面高度之外的区域使用。

**系统顶部区域取色的平台边界**

页面外区域（系统状态栏区域、WKWebView under-page）不属于网页的绘制面，网页只能提供
「颜色输入」，不能决定绘制层。不同系统的输入不一致：

- **iOS 26+ 主屏 Web App**：系统不读 `theme-color`；WebKit 在页面顶边中央 4px 内命中一个
  `fixed`/`sticky` 元素，取其 computed `background-color` 作为顶部区域实色，并据此收起
  系统顶部的渐进模糊。没有候选元素时退回根背景色（`--surface-underpage`）且模糊保留。
  该判定是 WebKit 内部实现，不是公开 API（源码与实机结论见
  [iOS 3D 扫描、Web 3D 与 PWA 平台能力边界](../../research/3d-and-pwa.md) §4.5）。
- **iOS 18 及更早主屏 Web App、Safari 标签页、Android**：消费 `theme-color` meta；
  iOS 主屏默认状态栏样式下，系统在状态栏区域填充根背景色。
- **共同点**：无论哪条路径，唯一的颜色输入都是当前表面基调解析出的
  `--surface-underpage`；根节点背景、`theme-color`、顶部取色元素三处必须同源。

**顶部取色元素（零像素）**

为了在 iOS 26+ 同时得到实色顶部区域并收起系统模糊，壳层渲染唯一一个「有颜色但零像素」
的元素（`app/shell/TopEdgeColorSource.tsx`，样式在 `styles/shell.css` 的 `.app-top-edge`）：

- 只在 `display-mode: standalone` / `navigator.standalone` 为真时渲染；Safari 标签页、
  开发预览不产生该 DOM。不能用 `display: none` / `opacity` / `visibility` 隐藏：
  那会让系统保留上一次 edge，必须整个不渲染；
- `position: fixed; top: 0; left: 0; right: 0; height: 12px; z-index: 2147483647;
  pointer-events: none;`，满足顶部 4px 内命中、边框盒 >10px、接近满屏宽的候选条件；
- `background-color: var(--surface-underpage)` + `background-clip: text`（含
  `-webkit-` 前缀）：空元素没有文本，背景被裁剪到不存在的字形，因此不绘制任何像素，
  不产生可见顶帽/遮盖，也不进入命中区；元素无子节点、无内联样式；
- 颜色只由 CSS 变量提供，随 `data-surface` 与 `data-mood` 自动变化，不需要 React 重渲染。

**页面背景顶部必须同色连续**

系统顶部区域是一块平坦实色，页面背景是设计渐变，两者在接缝处必须同色同源，否则仍会
看到「顶部色带」。`.app-bg` 采用两层背景：第一层从 `--surface-underpage` 平铺
`--bg-top-hold`（12px），再在 `--bg-top-fade`（48px）内过渡到透明；第二层仍是原
`--bg-gradient`。平铺高度与过渡长度是几何量，颜色只有 `--surface-underpage` 一个来源，
三套主题（porcelain/studio/dusk）各自解析。噪点伪元素在同色带内用 `mask-image` 淡出，
避免软光混合在接缝处产生逐像素抖动。`camera`/`scan` 表面由 `data-surface` 覆盖为整层
取景底色，不存在渐变接缝。

**表面基调（Surface Tone）**

| 基调 | 含义 | 页面背景 `.app-bg` | 页面外底色 `--surface-underpage` |
|------|------|--------------------|----------------------------------|
| `paper` | 常规页面（默认） | 顶部同色平铺 12px + 48px 过渡 + `--bg-gradient` | 当前主题的渐变顶边色 `--p-*-bg-edge` |
| `camera` | 相机取景（添加物品的相机阶段） | `--surface-camera-bg`（整层实色） | 同取景底色 |
| `scan` | 扫码整屏取景（`/scan`） | `--surface-scan-bg`（整层实色） | 同取景底色 |

- 基调解析只有一个入口：`resolveScreenSurface(pathname, claimed)`（`app/shell/shell-surface.ts`）
  合并「路由登记」（固定整屏取景路由，`ROUTE_SURFACES`）与「页面声明」
  （`ScreenScaffold.surface`，只用于随阶段变化的取景流程）。`DeviceShell` 把同一个值写到
  `.app[data-surface]` 与根节点 `data-surface`。
- 根底色 / 系统 chrome 的同步只有一个入口：`useSurfaceTheme(tone)`（`app/shell/use-surface-theme.ts`）
  写根节点属性、从 `--surface-underpage` 解析颜色并更新 `<meta name="theme-color">`（旧系统
  与其它浏览器兜底，不是 iOS 26+ 顶部区域的修复手段）。
- token 映射在 `styles/tokens/themes.css`：`:root[data-mood]` 给纸面底色，
  `:root[data-surface="camera"|"scan"]` 覆盖为取景底色；`html` 背景只消费
  `--surface-underpage`（`styles/layout-invariants.css`）。
- 页面不参与这层取色：页面根保持透明，页面不写死顶部条带颜色、不直接改 `.app-bg`、
  不复制取色元素；顶部取色元素与 `.app-bg` 顶部同色带都只由壳层实现。

**规则**

1. 应用壳层 = 可见视口矩形：`html { height: var(--app-h) }`，`body`/`#root` 100% 继承，
   `.app--standalone { height: 100% }`；`--app-h` 定义为 `100dvh`。入口装配在首次渲染前调用
   `applyViewportHeightAnchor()`，运行期由 `useViewportHeightAnchor` 监听 `visualViewport`
   的 resize/scroll、窗口尺寸/方向/可见性与焦点事件，把可见视口的 width/height/offsetTop/offsetLeft
   写入根节点 `--app-w` / `--app-h` / `--app-top` / `--app-left` 并标记
   `data-app-viewport="anchored"`；生产 `.app.app--standalone` 在该标记下以 `position: fixed`
   固定到该矩形（宽度、高度与偏移同时消费实测值，但偏移只在键盘确实压缩可见视口时采用），使键盘
   缩小可见视口时 Sheet 底部操作区贴着键盘上沿、壳层顶部不随页面可视区平移。没有脚本或尚未完成
   首次测量时标记不存在，壳层回退到
   `width/height: 100%` 与 `--app-h` 的 dvh 定义；开发预览不使用 `.app--standalone`，设备框不受影响。
   测量模型（`app/providers/viewport-anchor.ts`）把布局视口与可见视口分开：布局高度取
   `innerHeight` 与 `documentElement.clientHeight` 的较大值，布局宽度取 `innerWidth` 与
   `documentElement.clientWidth` 的较大值（iOS 26.2 键盘平移时 `innerHeight` 可能缩小到
   `visualViewport.height`，`clientHeight` 仍保持完整布局视口，不能复用可见高度的取小结果）。
   `idle`/`editing` 的可见高度仍取 `innerHeight`、`visualViewport.height`（缩放为 1 时）与
   `documentElement.clientHeight` 的最小值（letterbox 规则），宽度同样纳入 visualViewport 取小；
   只有 `editing` 且 `visualViewport.height` 相对布局高度按 1px 容差确实缩小时才采用
   offsetTop/offsetLeft，idle 与 recovering 偏移归零。`recovering` 忽略 visualViewport 几何并
   直接输出布局视口高度/宽度，直到缩放约为 1、偏移归零、visualHeight/visualWidth 都回到布局
   视口才回到 `idle`；捏合缩放（`visualViewport.scale ≠ 1`）一律不采信 visualViewport 几何。
2. 不采用 `max(100vh, 100dvh)`：iOS 主屏 Web App 的 `100vh` 可能大于真实可视高度，
   取大值会把壳层撑出屏幕、裁掉底部 TabBar/FAB（真机症状：底栏只露出上半截）。
3. 页面外区域只由根节点绘制：`html { background-color: var(--surface-underpage) }`，
   `body`/`#root` 透明；页面背景只由 `.app-bg` 绘制一次（`styles/base.css`）。
   根背景是旧系统/Safari/Android 与取色元素不可用时的同源兜底。
4. 顶部取色元素是系统 chrome 的唯一取色出口：只在 standalone 渲染、空元素、
   `background-clip: text`、无指针事件；页面不得再渲染第二个同类元素或可见顶帽。
5. 页面顶部不得先画渐变再让系统条带独立取色：`.app-bg` 必须先用
   `--surface-underpage` 平铺，再过渡到设计渐变；同色带内噪点必须淡出。取景表面
   （camera/scan）整层实色，不参与过渡。
6. 页面不画页面级背景：`.screen[data-scaffold]` 背景透明；深色取景表面的背景由壳层
   `data-surface` 切换 `.app-bg` 承担，取景页只保留 `.stage` 内的氛围渐变。
   `overflow: clip` 用于切断横向溢出，不用 `overflow: hidden` 包住整个页面
   （会连带裁掉焦点环与浮层，且破坏 `position: sticky`）。

### 2.6 滚动契约

**唯一滚动视口**

- 每个路由层有且只有一个可滚动元素：`.screen__body[data-scroll-root]`。
- `.app`、`.app-body`、`.app-main`、`.route-layer`、`.screen` 全部 `overflow: hidden`；`body`、`html` 不滚动。
- 页面内容不得再创建纵向滚动容器；横向滚动只允许出现在 `ChipsScroller` 与明确的表格/图集容器（标记 `data-hscroll`）。
- 沉浸页（3D、扫码、相机）允许 `overflow: hidden`，因为它们没有需要滚动的内容；其内容若需要滚动，必须把滚动职责交回脚手架，而不是自建容器。

```css
html, body, #root { height: 100%; overflow: hidden; overscroll-behavior: none; }
.app, .app-body, .app-main, .route-layer, .screen { overflow: hidden; }
.screen__body { overflow-y: auto; overscroll-behavior: contain; }
```

**底部安全区与滚动视口**

- 滚动脚手架网格不含底部安全区行：`.screen__body` 的底边就是视口真实底边，滚动过程中内容会穿过 Home 指示条区域（与浮动 chrome 下已经成立的 tab 页行为一致）；沉浸页（不滚动）是唯一保留底部安全区布局行的变体（§3.3）。
- 静止状态的末端让位只由内边距承担，三种写法都从「视口真实底边」反推（`scroll-padding-bottom` 同值，保证键盘与锚点聚焦同样让位）：
  1. 无浮动 chrome、无浮动坞：`calc(var(--screen-safe-bottom) + var(--screen-bottom-gap))`；
  2. 浮动 chrome（tab 页）：`calc(var(--chrome-h) + var(--safe-bottom) + var(--screen-bottom-gap))`；
  3. 浮动坞：`calc(var(--screen-dock-h) + var(--dock-gap) + var(--screen-safe-bottom) + var(--screen-bottom-gap))`。
- `.screen__safe-bottom` 在滚动脚手架中 `display: none`：不是布局行、不绘制背景、不占高度；安全区只作为内边距与浮层偏移消费。
- 同一个安全区 token 在所有页面只有一个来源（`--safe-bottom` → `--screen-safe-bottom`）；不得按 `data-chrome` 状态把 `--screen-safe-bottom` 清零，也不得为某个页面类型单独恢复底部保留行。

**滚动恢复**：`scroll-restoration` 从 `.screen` 改为 `[data-scroll-root]`，并对滚动事件做同样过滤。改动点：

```ts
// app/router/scroll-restoration.ts
function findScrollContainer(routeKey: string): HTMLElement | null {
  const layer = document.querySelector<HTMLElement>(`[data-route-key="${escapeAttributeValue(routeKey)}"]`);
  return layer?.querySelector<HTMLElement>("[data-scroll-root]") ?? null;
}
// onScroll：target.matches("[data-scroll-root]") 代替 classList.contains("screen")
```

**下拉刷新**：`PullToRefresh` 不再自建滚动容器，接收脚手架的滚动元素，只注册手势；指示器绝对定位在滚动视口顶部（不进入内容流），避免拉动时内容整体位移。

**滚动状态**：脚手架在滚动时设置 `data-scrolled="1"`。固定导航/页头/工具栏直接消费页面根底色（`--surface-underpage`），不叠玻璃填充、渐变或实时模糊；滚动内容不会从固定行下方穿过，因此不需要遮挡材质。固定行底边始终显示一条 1px 实色分隔线（`.screen__chrome-glass::after`），静止和滚动时都能区分标题栏、吸顶切换条与滚动内容；分隔线不改变行高或内容位置，页面不监听滚动。相机/扫码沉浸表面保持透明，不消费页面底色。

### 2.7 层叠模型

**层级 token**（全部在 `.app` 与 `.adm-console` 的隔离上下文中）：

```css
:root {
  --z-content: 0;      /* 页面内容 */
  --z-chrome: 20;      /* TabBar / FAB / 浮动坞所在层 */
  --z-nav: 70;         /* 导航 */
  --z-tabbar: 80;
  --z-fab: 90;
  --z-hud: 100;        /* HUD（3D/取景） */
  --z-overlay: 140;    /* 浮层根：Sheet/Dialog/菜单/全屏查看 */
  --z-sheet: 150;
  --z-home-indicator: 200;
  --z-toast: 220;
  --z-update: 260;
  --z-system: 300;     /* 更新提示等系统级条 */
  --z-dev: 900;        /* 仅开发预览：设备切换、性能 HUD、模拟 Home 指示条 */
}
```

**层叠规则**

1. 页面内容不得设置 `z-index`；需要高于同级内容时用文档顺序或局部 `isolation`。
2. 所有浮层通过 `OverlayRoot` 渲染到 `.app__overlay`（`grid-area: 1 / 1 / -1 / -1; z-index: var(--z-overlay); pointer-events: none`），而不是就地 `position: fixed`。`Sheet` 已用 portal 挂到 `.app`（`components/Overlays.tsx:25-33`、`:81-84`），改为挂到 `.app__overlay` 并把根节点的 `pointer-events` 打开。
3. 浮层内部只允许使用本层的相对 z 值：遮罩 1、面板 2。
4. 开发层（设备框、HUD、模拟指示条）统一 `--z-dev`，且只在 `import.meta.env.DEV` 渲染。
5. 删掉按页面状态隐藏 chrome 的 `:has()` 规则；Sheet 的遮罩天然覆盖 chrome。

### 2.8 三端响应式策略

**断点的事实来源**

- 设备判定以 `platform/device.ts` 为准：`< 700` 手机；`≥ 700` 且粗指针或主屏模式 → iPad（按宽高比横竖）；`≥ 1100` 且精细指针 → PC。
- 壳层表面由设备档决定（`DeviceShell` 按 profile 选择 `PhoneTabBar`/`TabletTopBar`/`WideSidebar`），不是按原始窗口宽度写条件分支。
- CSS 用**容器查询**跟随 `.app` 宽度，不用 `@media` 跟随窗口，因为开发预览里 `.app` 可能被设备框约束（`responsive.css` 的 `.app { container-type: size; container-name: app }`）。窗口/显示模式等环境规则（设备外框、standalone 全屏、切换器隐藏）在 `wide-device-preview.css`。容器查询档位见 §4.4。

| 设备档 | 壳层 | 页面网格 |
|----------|------|----------|
| phone | 手机：底部 TabBar、FAB | 单列；`--gutter: 20px`；阅读宽度不限制（满宽减 gutter） |
| tablet-portrait | iPad 竖屏：顶部标签栏（`.app-top`），无侧栏 | 单列为主；首页/空间使用共享响应式网格；设置两列 |
| tablet-landscape | iPad 横屏：常驻侧栏 | 两栏（主内容 + 辅助区）；表单上限 820 |
| desktop | PC 应用：常驻侧栏 + 全屏工作台 | 仪表盘多列；表单上限 820；列表两列 |

**测试视口与断点的对应**（与 `tests/e2e/device-matrix.mjs:19-56` 一致）：

| 视口 | 设备档 | 对应断点 |
|------|--------|----------|
| 390×844 @3x | iPhone | `< 700` |
| 834×1194 @2x | iPad 竖屏 | `tablet-portrait` 设备档（顶部标签栏，无侧栏） |
| 1194×834 @2x | iPad 横屏 | `tablet-landscape` 设备档（左侧栏） |
| 1440×900 @1x | PC | `desktop` 设备档（全屏工作台，无设备框） |

> 断点值不能写成 CSS 自定义属性再用于 `@container`：容器查询的条件必须是字面量。因此断点只允许出现在 `tokens.css` 的注释表、`platform/device.ts` 与壳层/布局文件（`shell.css`、`responsive.css`、`layout-wide.css`、`tablet-navigation.css`、`admin/styles/*.css`）中；页面 CSS 禁止新增断点。

**阅读宽度**：所有页面内容有统一上限，避免宽屏上一行文字横跨 1400px。

```css
:root {
  --measure-read: 640px;   /* 正文/说明 */
  --measure-form: 820px;   /* 表单、推入页内容 */
  --measure-page: 1120px;  /* Tab 页仪表盘 */
  --measure-admin: 1440px; /* 管理台内容 */
}
.screen__body > .page-column { width: 100%; max-width: var(--measure-page); margin-inline: auto; }
```

**平台差异只允许出现在壳层**：手机/平板/PC 的行结构相同，差异只在列数与导航表面。页面不得写 `if (isMobile)` 改布局。

### 2.9 转场与动效边界

- 转场作用于 `.route-layer`（整页），壳层 chrome、侧栏、TabBar 不参与转场（`app/router/route-transition.ts`）。
- 导航行随页面进入/退出，因此它必须在 `.screen` 内部（§2.2 内层网格的第 2 行）。
- 减少动态：`prefers-reduced-motion` 与 `data-still=1` 下，转场位移为 0，仅保留透明度变化（`base.css` 动画降级规则）。
- 布局动画只允许 `transform` 与 `opacity`；禁止对 `height`、`top`、`grid-template-rows` 做过渡，避免滚动位置抖动。

---

## 3. ScreenScaffold 规范

`ScreenScaffold` 是页面唯一允许的根结构。它把「顶部安全区、导航、工具栏、滚动视口」变成固定网格行，并提供一个透明浮动坞承载页面底部动作；底部安全区不占滚动脚手架的网格行，只由内容末端内边距与浮层偏移承担（沉浸页变体保留安全区行）。页面只填写每行的内容。

### 3.1 API

```tsx
// apps/web/src/components/layout/ScreenScaffold.tsx
import type { ReactNode, RefObject } from "react";

export type ScaffoldKind = "tab" | "pushed" | "auth" | "immersive";
export type ScaffoldMeasure = "read" | "form" | "page" | "none";
/**
 * @deprecated 导航行高度已收敛为全局唯一契约（--nav-row-h：44pt 内容槽 + 上下固定避让），
 * 不存在按页面切换的 regular/roomy 两套顶部基线；仅为兼容页面调用保留，传入不产生视觉差异。
 */
export type ScaffoldNavSize = "regular" | "roomy";

export interface ScreenScaffoldProps {
  /** 页面类型；决定导航行是否存在、底部是否保留安全区布局行（immersive）。默认 pushed。 */
  kind?: ScaffoldKind;
  /** 导航标题与副标题（有 title/onBack/navRight 时渲染导航行）。 */
  title?: string;
  subtitle?: string;
  /** 返回动作；不传则不渲染返回按钮（tab/auth 不传）。 */
  onBack?: () => void;
  /** 导航右侧动作（1–2 个 44×44 控件）。 */
  navRight?: ReactNode;
  /** @deprecated 传入不产生视觉差异；所有 pushed 页统一使用 --nav-row-h。 */
  navSize?: ScaffoldNavSize;
  /** 固定页头行（tab 页常驻页头）；与 title/onBack 的导航行互斥。 */
  header?: ReactNode;
  /** 导航之下、滚动区之上的固定工具行（筛选、搜索、分段）。 */
  toolbar?: ReactNode;
  /**
   * 浮动操作组（批量选择条、表单提交等）：渲染在安全区之上的透明浮动坞内，
   * 不占网格行、不画通栏背景/分隔线。与 actionDock 同时传入时 actionDock 优先。
   */
  actionBar?: ReactNode;
  /**
   * 悬浮操作入口（胶囊/圆形动作）：绝对定位浮在安全区上方（底边距 --dock-gap），
   * 不占脚手架网格行、不画通栏背景/分隔线。与 actionBar 同属浮动坞，actionDock 优先；
   * 坞实测高度写入 --screen-dock-h，滚动内容据此让出末端空间。
   */
  actionDock?: ReactNode;
  /** 非 ready 页面态；提供时替代 children 渲染，且不渲染浮动坞。 */
  state?: ReactNode | null;
  /** 滚动容器引用；需要命令式滚动或「回到顶部」时使用。 */
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** 滚动状态变化（顶部固定行 1px 分隔线的显隐）；页面不自行监听滚动改壳层。 */
  onScrolledChange?: (scrolled: boolean) => void;
  /** 内容列宽度上限；默认 page。 */
  measure?: ScaffoldMeasure;
  /** 页面表面基调：paper（默认）/ camera / scan；页面改壳层视觉的唯一入口。 */
  surface?: SurfaceTone;
  className?: string;
  bodyClassName?: string;
  testId?: string;
  children: ReactNode;
}

export function ScreenScaffold(props: ScreenScaffoldProps) {
  const kind = props.kind ?? "pushed";
  const measure = props.measure ?? "page";
  // 底部只有一条规则：所有动作进安全区之上的浮动坞；actionBar 与 actionDock 只是坞内容不同。
  const hasFloatingActions = Boolean(props.actionDock || props.actionBar);
  // 页头与导航行互斥，二者都占用网格第 2 行。
  const showsNav = !props.header && Boolean(props.title || props.onBack || props.navRight);
  // 非 ready 态不渲染浮动坞，避免错误态出现可点击保存。
  const showsActions = hasFloatingActions && props.state === null;
  const floatingActions = props.actionDock ?? props.actionBar;

  return (
    <div
      data-scaffold={kind}
      data-nav={showsNav ? "1" : "0"}
      data-dock={showsActions ? "1" : undefined}
      data-scrolled="0"
    >
      <div className="screen__safe-top" aria-hidden="true" />
      {showsNav && (
        <div className="screen__nav" data-scaffold-nav>
          <div className="screen__nav-leading">{/* 44pt 返回圆钮 NavCircle */}</div>
          <div className="screen__nav-titles">{/* 标题/副标题 */}</div>
          <div className="screen__nav-right">{props.navRight}</div>
        </div>
      )}
      {props.header && <div className="screen__header">{props.header}</div>}
      {props.toolbar && <div className="screen__toolbar">{props.toolbar}</div>}
      <div className="screen__body" data-scroll-root ref={props.scrollRef}>
        <div className={`page-column page-column--${measure}`}>{props.state ?? props.children}</div>
      </div>
      <div className="screen__safe-bottom" aria-hidden="true" />
      {/* dockRef 为组件内部 ref：悬浮坞高度由 ResizeObserver 量测后写入 --screen-dock-h。 */}
      {showsActions && <div className="screen__dock">{floatingActions}</div>}
    </div>
  );
}
```

> 悬浮坞不在网格行内：`ScreenScaffold` 用 `ResizeObserver` 量测坞实际高度（含表单坞的状态说明行），
> 写入根节点 `--screen-dock-h`；`.screen__body` 据此计算末端留白，滚到底时最后一块内容停在坞上方。

**props 语义**

| prop | 约束 |
|------|------|
| `kind` | 页面类型必须由路由表推导（`tab` / `pushed` / `auth` / `immersive`），页面不得自行声明为其它类型 |
| `navSize` | 已废弃：所有 pushed 页共用一条全局契约 `--nav-row-h`（44pt 内容槽 + 上下固定避让），不再按页面分档。传入不产生视觉差异，仅为兼容尚未清理的页面调用保留 |
| `header` | 与导航行（`title`/`onBack`）互斥；二者都占网格第 2 行，渲染 `data-scaffold-header` |
| `actionBar` | 浮动操作组（通常 `ActionBar variant="pinned"` 或批量条）：与 `actionDock` 渲染在同一个透明浮动坞内，不占网格行；`inline` 变体仍作为 children 的最后一块。一页只应传一个底部动作 prop |
| `actionDock` | 与 `actionBar` 同属浮动坞且优先；绝对定位浮在安全区上方（底边距 `--dock-gap` 8pt），不占网格行、容器透明、只有内部按钮有视觉。坞实测高度经 `--screen-dock-h` 让滚动内容让出末端空间；安全区由内容末端内边距承担（§2.6），不存在底部保留行 |
| `state` | 传入 `PageState` 实例；非空时不渲染浮动坞也替代 children，避免错误态出现可点击保存 |
| `measure` | 默认 `page`；表单/推入页用 `form`，纯文本页用 `read`，沉浸页用 `none` |
| `scrollRef` | 指向唯一滚动视口 `.screen__body[data-scroll-root]`；页面不得另行创建滚动容器 |
| `onScrolledChange` | 滚动状态变化回调（>2px 视为已滚动）；页面不自行监听滚动改壳层 |
| `surface` | 页面声明动态表面基调的唯一入口；`paper` 不占用状态栈，离开页面自动回落到路由默认 |

### 3.2 DOM 与 CSS

**DOM 契约**

```
.screen[data-scaffold][data-nav][data-scrolled]
├─ .screen__safe-top                      (aria-hidden)
├─ .screen__scroll-fade                   (aria-hidden；可缺省：保留 DOM，材质已停用)
├─ .screen__chrome-glass                  (aria-hidden；可缺省：固定行底边的 1px 常驻分隔线容器)
│   └─ .screen__chrome-glass-blur         (aria-hidden；保留 DOM，display:none)
├─ .screen__nav[data-scaffold-nav]        ← 可缺省；高度由 --nav-row-h 统一（44pt 内容槽 + 上下避让）
│   ├─ .screen__nav-leading               (44pt 返回圆钮 / 空槽)
│   ├─ .screen__nav-titles                (标题/副标题，单行省略)
│   └─ .screen__nav-right                 (navRight)
├─ .screen__header[data-scaffold-header]  ← 可缺省；与导航行互斥
├─ .screen__toolbar                       ← 可缺省
├─ .screen__body[data-scroll-root]        ← 唯一滚动视口
│   └─ .page-column[.page-column--*]
│       └─ 业务内容
├─ .screen__safe-bottom                   (aria-hidden；滚动脚手架 display:none，沉浸页保留网格行)
└─ .screen__dock[data-testid="screen-dock"][data-measure] ← 可缺省；actionDock ?? actionBar
    （绝对定位、不占网格行、容器透明；宽屏按 data-measure 对齐内容列右 gutter）
    └─ ActionDock（float/form 变体）/ ActionBar / BatchActionBar
```

**CSS（可复制）**

```css
/* ============ 页面脚手架 ============ */
.screen {
  position: absolute;
  inset: 0;
  display: grid;
  /*
   * 四行：顶部安全区 / 导航（或页头） / 工具栏 / 唯一滚动视口。
   * 底部安全区不占网格行：滚动视口铺到视口真实底边，静止态末端让位由
   * .screen__body 的 padding-bottom 承担；沉浸页变体保留安全区行。
   */
  grid-template-rows:
    var(--screen-safe-top)
    auto
    auto
    minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--screen-bg, transparent);
}

.screen__safe-top { grid-row: 1; min-height: 0; }
.screen__nav {
  grid-row: 2;
  display: grid;
  /*
   * 标题居中不依赖左右动作数量：两侧是等宽弹性槽（1fr），中列按内容取宽。
   * 0/1/2 个动作只改变两侧槽内部的对齐，标题中心始终等于导航行中心；
   * 冲突时中列先收缩并由 .screen__nav-title 单行省略，不把标题推离中心。
   */
  grid-template-columns: minmax(var(--nav-h), 1fr) auto minmax(var(--nav-h), 1fr);
  align-items: center;
  gap: var(--sp-2);
  /* 唯一行高契约：44pt 内容槽（返回圆钮 / 标题+副标题两行）+ 上下固定避让。 */
  height: var(--nav-row-h);
  min-height: var(--nav-row-h);
  padding: 0 var(--gutter);
  position: relative;
  background: transparent; /* 内容不进入导航行，静态背景由壳层渐变承担 */
}
.screen__nav-leading { justify-self: start; }
.screen__nav-titles { justify-self: center; text-align: center; min-width: 0; }
.screen__nav-right { justify-self: end; }

/*
 * 顶部固定 chrome：页面底色，不再叠白色玻璃/渐隐。
 * 固定导航/页头/工具栏是网格行，滚动内容不会从它们下方穿过；三行统一消费
 * 页面根底色（--surface-underpage），与壳层背景同一来源。滚动状态只保留固定行
 * 底边的 1px 实色分隔线；旧 scroll-fade/glass 材质层停用，不覆盖滚动视口。
 */
.screen__nav,
.screen__header,
.screen__toolbar {
  background: var(--surface-underpage);
}

/* 相机/扫码沉浸表面保持透明，不套页面底色。 */
:root[data-surface="camera"] .screen__nav,
:root[data-surface="camera"] .screen__header,
:root[data-surface="camera"] .screen__toolbar,
:root[data-surface="scan"] .screen__nav,
:root[data-surface="scan"] .screen__header,
:root[data-surface="scan"] .screen__toolbar {
  background: transparent;
}

.screen__scroll-fade,
.screen__chrome-glass-blur,
.screen__chrome-glass::before {
  display: none;
}

.screen__chrome-glass {
  position: relative;
  z-index: calc(var(--z-nav) + 1);
  grid-row: 2 / 4;
  grid-column: 1;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

.screen__chrome-glass::after {
  content: "";
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 1px;
  background: var(--separator);
}

.screen__toolbar {
  grid-row: 3;
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--gutter);
  background: var(--surface-underpage);
  min-width: 0;
}

.screen__body {
  grid-row: 4;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: clip;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  /* 末端让位 = 底部安全区 + 固定呼吸；滚动中视口本身铺到底边。 */
  padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap));
  scroll-padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap));
}
.screen__body::-webkit-scrollbar { display: none; }

/* 底部没有固定操作行：透明浮动坞绝对定位叠在内容之上，底边距安全区 --dock-gap，
 * 右侧与内容列同 gutter；容器完全透明且不吃指针事件，只有坞内控件有视觉。
 * 安全区不是布局行，由滚动内容末端内边距承担（§2.6）。 */
.screen__dock {
  position: absolute;
  right: 0;
  bottom: calc(var(--screen-safe-bottom) + var(--dock-gap));
  left: 0;
  z-index: var(--z-chrome);
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  min-width: 0;
  /* 宽屏下坞右缘对齐内容列右 gutter，窄屏回落到 --gutter。 */
  --screen-dock-measure: var(--measure-page);
  padding-inline: max(var(--gutter), calc((100% - var(--screen-dock-measure)) / 2 + var(--gutter)));
  background: transparent;
  border: 0;
  box-shadow: none;
  pointer-events: none;
}
.screen__dock[data-measure="read"] { --screen-dock-measure: var(--measure-read); }
.screen__dock[data-measure="form"] { --screen-dock-measure: var(--measure-form); }
.screen__dock[data-measure="none"] { --screen-dock-measure: 100%; }
.screen__dock > * { flex: 1 1 auto; min-width: 0; pointer-events: auto; }
/* 坞不占网格行，滚动视口要自己让出坞高 + 坞间距 + 末端呼吸；坞高由壳层实测写入。 */
.screen[data-scaffold][data-dock="1"] { --screen-actions-h: 0px; }
.screen[data-scaffold][data-dock="1"] .screen__body {
  padding-bottom: calc(
    var(--screen-dock-h, 0px) + var(--dock-gap) + var(--screen-safe-bottom) + var(--screen-bottom-gap)
  );
  scroll-padding-bottom: calc(
    var(--screen-dock-h, 0px) + var(--dock-gap) + var(--screen-safe-bottom) + var(--screen-bottom-gap)
  );
}
/* 滚动脚手架的底部安全区不是布局行：不渲染占位、不绘制背景；沉浸页变体恢复该行。 */
.screen__safe-bottom { display: none; grid-column: 1; min-height: 0; }

.page-column {
  width: 100%;
  margin-inline: auto;
  padding-inline: var(--gutter);
  min-width: 0;
}
.page-column--read { max-width: var(--measure-read); }
.page-column--form { max-width: var(--measure-form); }
.page-column--page { max-width: var(--measure-page); }
.page-column--none { max-width: none; padding-inline: 0; }

/* ============ 变体 ============ */
/* 沉浸页不滚动：保留底部安全区布局行，舞台/HUD 不进入 Home 指示条。 */
.screen--immersive {
  grid-template-rows: var(--screen-safe-top) minmax(0, 1fr) var(--screen-safe-bottom);
}
.screen--immersive .screen__body { grid-row: 2; padding-bottom: 0; overflow: hidden; }
.screen--immersive .screen__safe-bottom { display: block; grid-row: 3; }
.screen--immersive .page-column { max-width: none; padding-inline: 0; height: 100%; }

/* 沉浸页需要导航时（3D 柜体页）：导航仍由脚手架提供并占网格行，页面不得自绘 topbar。 */
.screen--immersive[data-nav="1"] {
  grid-template-rows: var(--screen-safe-top) auto minmax(0, 1fr) var(--screen-safe-bottom);
}
.screen--immersive[data-nav="1"] .screen__nav { grid-row: 2; }
.screen--immersive[data-nav="1"] .screen__body { grid-row: 3; }
.screen--immersive[data-nav="1"] .screen__safe-bottom { grid-row: 4; }

.screen--auth { --screen-bg: var(--bg-gradient); }
.screen--auth .screen__body {
  padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap));
  scroll-padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap));
}
```

**导航行契约（导航由脚手架渲染，不再由 NavBar 组件承担）**

页面导航行不再由 `components/NavBar` 承担：`ScreenScaffold` 直接渲染 `.screen__nav` 的三槽结构，页面只填 `title` / `subtitle` / `onBack` / `navRight`（`navSize` 已废弃，不再按页面切换行高）。`components/NavBar.tsx` 仍导出导航圆钮 `NavCircle`（页面放进 `navRight` 的 44pt 图标动作）与一个保留的独立 header 组件；页面不得自绘 `position: fixed`/绝对定位的顶部导航。

```tsx
// ScreenScaffold 内部（省略其余网格行）
<div className="screen__nav" data-scaffold-nav>
  <div className="screen__nav-leading">
    {onBack && (
      <button className="nav-circle glass glass-interactive" onClick={onBack} aria-label="返回">
        <Icon name="chevronLeft" size={21} strokeWidth={2.1} />
      </button>
    )}
  </div>
  <div className="screen__nav-titles">
    {title && <div className="screen__nav-title">{title}</div>}
    {subtitle && <div className="screen__nav-subtitle">{subtitle}</div>}
  </div>
  <div className="screen__nav-right">{navRight}</div>
</div>
```

导航三槽的排版、统一行高（`--nav-row-h`）、标题层级与滚动分隔线由 `styles/shell.css` 唯一提供（leading/titles 居中/right；标题按页面标题 `title-2` 单行省略；标题+副标题收在 44pt 内容槽内不撑高行）；圆钮视觉尺寸与命中区由组件样式与 `layout-invariants` 的统一 44pt 规则承担，页面不写内联定位。

### 3.3 变体与适用页面

| 变体 | 行结构 | 适用页面 | 关键约束 |
|------|--------|----------|----------|
| `tab` | 顶部安全区 / 页头(可选) / 空 / 滚动视口（铺到底边；末端 padding = chrome + 安全区 + 呼吸） | `/`、`/spaces`、`/find`、`/family` | 首页大标题在滚动内容内；家庭页用固定 `header` 行（`page-head`）常驻，设置区块默认折叠而不是平铺；底部由壳层浮动 chrome 承担 |
| `pushed` | 顶部安全区 / 导航 / 工具栏(可选) / 滚动视口（铺到底边；末端 padding = 安全区 + 呼吸，浮动坞再叠加坞体） | `/rooms`、`/cabinets/:id`、`/items/:id`、`/add`、`/scan`、`/import`、`/new-cabinet`、`/install`、`/inbox`、`/trash`、`/notifications` | 导航固定不滚动；底部动作在透明浮动坞内，不进入滚动流，也不形成固定条带 |
| `auth` | 顶部安全区 / 标题导航(可选) / 空 / 滚动视口（底部让位同 pushed） | `/onboarding`、`/join/:token` | 表单可滚动；键盘弹起时主按钮仍在安全区之上的浮动坞内 |
| `immersive` | 顶部安全区 / 空或导航(可选) / 全屏内容 / 底部安全区行（保留） | `/cabinets/:id` 的 3D 舞台、`/scan` 取景、`/add` 相机态 | 内容自己铺满并 `overflow: hidden`；底部安全区保留为布局行，舞台/HUD 不进入 Home 指示条 |
| `admin` | 见 §3.4（管理台壳层） | `/admin` | 独立于 `.app`，自带侧栏与主滚动区；桌面键鼠专属 |

### 3.4 管理台壳层（`.adm-console`）

管理台是同一 SPA 内的独立入口路由 `/admin`（设备壳之外、桌面键鼠专属），使用自己的壳层而不是 `.screen` 脚手架。壳层网格与滚动契约的权威定义在 [admin-console.md](./admin-console.md) §4，视觉规格在 [design/06](../../design/06-admin-console.md) §3；本文件不再重复维护管理台布局细节。

```css
/* 摘要：完整契约见 admin-console.md §4 */
.adm-console {
  display: grid;
  grid-template-columns: var(--adm-sidebar-w) minmax(0, 1fr);
  height: var(--app-h);
  min-height: 0;
  overflow: hidden;
}
.adm-sidebar { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-height: 0; }
.adm-main { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-width: 0; min-height: 0; }
.adm-content { min-height: 0; overflow-y: auto; overscroll-behavior: contain; } /* 唯一滚动根 [data-scroll-root] */
```

- 标题行 `.adm-header`、筛选行 `.adm-filterbar`、内容 `.adm-content[data-scroll-root]`、状态栏 `.adm-statusbar` 是固定网格行；文档与 `body` 不滚动。
- 对话框/命令面板/帮助等浮层绝对定位覆盖 `.adm-console`（不 portal 到 body、不用 `position: fixed`）；桌面通用浮层组件在 `components/desktop/`：组件私有视觉在 `<Name>.module.css`，跨组件共享的遮罩/键帽/命令面板浮层在 `styles/desktop.css`。
- 布局契约检查把 `admin/styles/`（壳层 + 视图内部桌面布局）与 `styles/desktop*.css`（共享桌面组件样式）视为布局层白名单文件，页面级禁止项对管理台壳层不适用；检查只由 `ops test` 的静态检查编排。

### 3.5 接线：PageState、PullToRefresh、滚动恢复

```tsx
// 页面：状态与刷新都交给脚手架，页面不再自建骨架容器
const stateNode = pageState === "ready" ? null : (
  <PageState
    state={pageState}
    error={error}
    onAction={retry}
    actionLabel="重试"
  />
);

return (
  <ScreenScaffold
    kind="pushed"
    title="待归位"
    subtitle={items.length ? `${items.length} 件物品等待归位` : undefined}
    onBack={goBack}
    navRight={<SelectModeButton />}
    toolbar={<FilterToolbar />}
    state={stateNode}
    testId="inbox-screen"
  >
    <PullToRefresh onRefresh={refresh}>
      <InboxList items={items} />
    </PullToRefresh>
  </ScreenScaffold>
);
```

- `PageState` 保持在滚动视口内（状态面板也需要可滚动，避免小屏溢出）；页面级状态面板保留默认 `density="regular"` 与 `min-height: min(46vh, 360px)`。嵌入 Sheet/卡片的空态使用 `StatePanel` 的 `density="compact"`：去掉大块纵向最小高度并改用语义间距收紧内边距，避免空收纳盒等内嵌空态占去近半屏；六态角色、静默骨架与动作保持不变（§5.12）。
- `PullToRefresh` 是内容容器：页面把它包在滚动内容外层，手势只从滚动容器顶部（`scrollTop <= 0`）开始识别；脚手架不提供刷新注册位，页面不写第二个滚动容器。
- 路由滚动恢复按 §2.6 的选择器执行，唯一滚动视口仍是 `.screen__body[data-scroll-root]`；转场层按 `data-route-key` 定位当前层。
- 首次加载的中性骨架在 `app/router/RouteView.tsx` 内由转场层渲染（`aria-hidden` 装饰块，不含加载文案）；页面不挂起，正常导航不出现骨架。

### 3.6 示例

**Tab 页（首页）**

```tsx
<ScreenScaffold kind="tab" measure="page" testId="home-screen">
  <PageHeader
    density="compact"
    caption="11 月 10 日 · 周二"
    title="夜深了，测试成员"
    actions={
      <>
        <NotificationBell unread={unread} />
        <AccountMenu initial={initial} />
      </>
    }
  />
  <HomeSections />
</ScreenScaffold>
```

**推入页 + 表单操作坞（/add 表单阶段）**

```tsx
<ScreenScaffold
  kind="pushed"
  title={isEdit ? "编辑物品" : "添加物品"}
  subtitle={isEdit ? "编辑后保存，回到物品详情" : "手动填写，保存后归位"}
  onBack={leaveGuard.requestLeave}
  state={editLoadFailed ? <PageState state="error" … /> : null}
  actionDock={
    <AddItemActionDock
      isEdit={isEdit}
      busy={saving}
      feedback={feedback}
      online={online}
      canWrite={canWrite}
      dirty={dirty}
      invalidLabels={invalidFieldLabels}
      saveAttempted={saveAttempted}
      onSave={save}
    />
  }
  testId="add-screen"
>
  <AddItemForm … />
</ScreenScaffold>
```

`actionDock` 只承载唯一保存主操作与状态说明；取消/返回由 `onBack` 与未保存离开确认承担，底部不重复「取消编辑」或「返回上一步」。弹层（Sheet/Dialog）内的取消仍留在自己的页脚。

**工具栏 + 列表（提醒中心）**

```tsx
<ScreenScaffold
  kind="pushed"
  title="提醒中心"
  subtitle={unread ? `${unread} 条未读` : "全部已读"}
  onBack={goBack}
  navRight={<PreferencesButton />}
  toolbar={<NotificationFilters filter={filter} onChange={setFilter} />}
  testId="notifications-screen"
>
  <NotificationList … />
</ScreenScaffold>
```

**沉浸页（柜体 3D）**

```tsx
<ScreenScaffold
  kind="immersive"
  measure="none"
  testId="cabinet-scene"
>
  <div className="cabinet-stage">
    <SceneStage />
    <div className="cabinet-hud">…</div>
  </div>
</ScreenScaffold>
```

```css
.cabinet-stage { position: relative; height: 100%; overflow: hidden; }
.cabinet-hud {
  position: absolute;
  left: var(--sp-4);
  right: var(--sp-4);
  bottom: calc(var(--sp-4) + var(--safe-bottom));
}
```

**认证页**

```tsx
<ScreenScaffold
  kind="auth"
  measure="read"
  actionBar={<ActionBar variant="pinned" primary={{ label: "使用 Face ID 继续", onClick: signIn }} />}
  testId="onboarding-screen"
>
  <div className="auth__brand">…</div>
  <div className="auth__body">…form…</div>
</ScreenScaffold>
```

---

## 4. 布局 token

### 4.1 新增 token（写在 `styles/tokens.css` 的 `/* ---- Layout system ---- */` 段）

```css
:root {
  /* 视口与安全区 */
  --app-h: 100vh;                     /* 不支持 dvh 时的回退；@supports(dvh) 覆盖为 100dvh */
  /* 运行期由视口锚定写入：--app-w / --app-h / --app-top / --app-left；无脚本时不设置 */
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
  --screen-safe-top: var(--safe-top);
  --screen-safe-bottom: var(--safe-bottom); /* 所有页面唯一取值；不按 chrome 状态清零 */
  --screen-bottom-gap: var(--p-size-16);    /* 滚动内容末端固定呼吸：安全区之上再留 16 */

  /* 纵向节奏 */
  --nav-h: 44px;                      /* 导航内容槽：返回圆钮/三列槽宽/标题两行槽高（不含安全区） */
  --nav-row-pad-y: 4px;               /* 导航内容槽上下固定避让（只做光学呼吸，不缩小 44pt 圆钮） */
  --nav-row-h: calc(var(--nav-h) + 2 * var(--nav-row-pad-y)); /* 52px：所有 pushed 页唯一行高 */
  --row-h: 52px;                      /* 列表/设置行最小高度 */
  --control-h: 44px;                  /* 输入、按钮的最小触控高度 */
  --touch-target: 44px;               /* 命中区扩展目标 */
  --gutter: 20px;                     /* 页面左右留白（保留既有 token） */

  /* 底部 chrome */
  --tabbar-h: 62px;
  --tabbar-inset: var(--sp-3);
  --fab-h: 50px;
  --fab-gap: var(--sp-3);
  --dock-gap: var(--sp-2);            /* 浮动坞底边距安全区（safe+8） */
  --chrome-h: 0px;                    /* 由 .app[data-chrome] 覆盖 */

  /* 阅读宽度 */
  --measure-read: 640px;
  --measure-form: 820px;
  --measure-page: 1120px;
  --measure-admin: 1440px;

  /* 层叠（与 tokens/semantic.css 同值；组件内部微层级用 --z-local-*） */
  --z-content: 0;
  --z-chrome: 20;
  --z-overlay: 140;
  --z-sheet: 150;
  --z-toast: 220;
  --z-system: 300;
  --z-dev: 900;

  /* 管理台几何 token 在 `admin/styles/base.css` 的 `--adm-*` 命名空间，不进入客户端 tokens.css。 */
}

/*
 * 视口回退：只认动态视口（dvh），不取 vh/dvh 较大值。
 * iOS 主屏 Web App 的 100vh 可能大于真实可视高度；取大值会把壳层撑出屏幕、
 * 裁掉底部 chrome。运行期再由 applyViewportHeightAnchor() 将可见视口矩形写入
 * --app-w/--app-h/--app-top/--app-left 并锚定生产壳层；无脚本时宽度/偏移缺省、
 * 高度回退到这里的 dvh 定义。
 */
@supports (height: 100dvh) {
  :root { --app-h: 100dvh; }
}
```

**表面底色 token（页面外底色）**

```css
:root {
  /* 页面外底色：系统顶部区域/under-page 的唯一颜色输入；根背景、theme-color、
     顶部取色元素与页面顶部同色带都消费它 */
  --surface-underpage: var(--p-null-bg-edge); /* 默认 = 主题渐变顶边色 */
  --surface-camera-bg: var(--p-surface-camera-bg);
  --surface-scan-bg: var(--p-surface-scan-bg);
}

/* 主题：纸面底线（styles/tokens/themes.css） */
:root[data-mood="studio"] { --surface-underpage: var(--p-st-bg-edge); }
:root[data-mood="dusk"]   { --surface-underpage: var(--p-dk-bg-edge); }

/* 表面基调：取景页覆盖为深色，顺序必须在主题映射之后 */
:root[data-surface="camera"] { --surface-underpage: var(--surface-camera-bg); }
:root[data-surface="scan"]   { --surface-underpage: var(--surface-scan-bg); }
```

`html` 背景只消费 `--surface-underpage`；`<meta name="theme-color">` 由
`useSurfaceTheme` 从同一 token 解析后同步（运行期单点，页面不写）。

### 4.2 与既有 token 的关系

- 既有 `--status-h` 只在**开发预览状态栏**与错误层使用；生产布局不再读取它。保留定义供模拟器使用；页面 CSS 不读取 `--status-h`。
- 既有 `--tab-h: 76px` 已标记 `@deprecated`，语义是旧壳层的「TabBar 总占位」，与新壳层的 `--tabbar-h + --tabbar-inset` 重复；旧规则迁移完后删除，只保留 §4.1 的 chrome token。
- 间距、圆角、字体不新增；布局 token 只表达「壳层几何」。
- 页面间距只允许使用 `--sp-1…--sp-12`、`--nav-h`、`--row-h`、`--control-h`、`--gutter`、`--measure-*`。

### 4.3 命名与使用规则

| 规则 | 说明 |
|------|------|
| 只有壳层/脚手架可以定义布局几何 | 页面 CSS 不出现 `height`、`grid-template-rows`、`position` 的页面级声明 |
| 安全区只以 `--safe-*` 出现 | 页面禁止 `env(safe-area-inset-*)` |
| 表面基调与系统 chrome 只在壳层写 | 页面禁止写 `theme-color`、`html/body` 背景或自行设置 `data-surface`；固定深色路由只在 `ROUTE_SURFACES` 登记，随阶段变化的取景表面用 `ScreenScaffold.surface` |
| 百分比高度只用于内容内部 | 页面根节点高度由网格决定，不写 `height: 100%` |
| 断点只在壳层/布局文件中 | `shell.css`、`responsive.css`、`layout-wide.css`、`tablet-navigation.css`、`admin/styles/*.css`；页面 CSS 不新增 `@media`，宽度适配用 `@container` 或壳层档位 |
| 不允许「补偿性负 margin」 | 需要抵消父级内边距时，改用网格或 `padding-inline` 对齐 |

### 4.4 断点表（事实来源）

设备档判定（`platform/device.ts`）与 CSS 宽度适配是两套机制：设备档决定端形态（phone / tablet / desktop）与导航表面，CSS 只按容器/窗口宽度做内容布局。

| 名称 | 条件 | 用途 | 位置 |
|------|------|------|------|
| phone | `.app` 容器 `< 700px` 或设备档为 phone | 单列、底部 TabBar、页面留白 20px | `shell.css`、`responsive.css`、`platform/device.ts` |
| content-wide | `.app` 容器 `≥ 700px` | 页面留白仍为 20px（单一 `--page-gutter`）、仪表盘两列起；宽屏舒适度靠内容列 `max-width` 居中 | `responsive.css`、`layout-wide.css` |
| content-900 | `.app` 容器 `≥ 900px` | 宽屏壳层细节（如 Toast 居中基准） | `wide-shell.css` |
| content-desktop | `.app` 容器 `≥ 1024px` | 设置页左侧轨道、列表行管理提示等桌面密度 | `layout-primitives.css` |
| tablet-window | 窗口 `≥ 760px` 且粗指针/standalone，或设备档为 iPad | 顶部标签栏、独立 Web App 全屏 | `tablet-navigation.css`、`platform/device.ts` |
| admin-window | `≤ 1279` / `1280–1439` / `≥ 1440` | 管理台侧栏/Inspector 折叠与列密度 | `admin/styles/*.css` |

> 设备档阈值（700 / 1100，结合 `pointer` 与 `display-mode`）只用于判定端形态，不与 CSS 容器查询档位一一对应。四个测试视口 390/834/1194/1440 是设备档的采样点，不是 CSS 断点。

---

## 5. 公共布局原语

原语放在 `apps/web/src/components/layout/`：结构性布局类集中在 `styles/layout-primitives.css`；`Stack` / `SheetSection` 的节奏规则在各自的 CSS Module 中，只读间距 token。页面禁止复制这些结构，也不得在本文件之外手写 margin/gap 拼同类节奏。

### 5.1 SettingsRow — 标签 + 值/控件

**用于**：家庭设置、物品规格、偏好、账号安全行。替代 `form-row + form-label + form-input` 与 `.list-row` 的混用。可编辑数据框的单位属于控件自身（框内后缀或滑杆读数），`SettingsRow` 不提供 `unit` 属性，不渲染行尾单位列。

```tsx
export interface SettingsRowProps {
  label: string;
  /** regular（默认）或 dependent（父开关下的子参数行）。 */
  variant?: "regular" | "dependent";
  /** 通用密度档：compact 只收紧行高，不改字号层级。 */
  density?: "regular" | "compact";
  /** 只读值；与 control 二选一或并用。 */
  value?: ReactNode;
  /**
   * 右侧控件（Switch、按钮、NumberStepper、SliderField 等及其组合）；dependent 形态可传
   * `(describedBy) => ReactNode`，把说明/错误 id 绑到控件的 aria-describedby。
   */
  control?: ReactNode | ((describedBy: string) => ReactNode);
  /** 辅助说明；也用于展示校验错误（配合 invalid）。 */
  description?: string | null;
  /** 校验失败：说明文字切换为危险色。 */
  invalid?: boolean;
  /** dependent 布局档：inline（标签与控件两列）或 stack（控件整行）。 */
  layout?: "inline" | "stack";
  /** dependent 父开关关闭时的解释；提供时说明替换为该句。 */
  disabledReason?: string | null;
  /** dependent 校验错误；替换说明并 role=alert。 */
  error?: string | null;
  /** dependent 是否禁用（父开关关闭或只读权限）。 */
  disabled?: boolean;
  testId?: string;
}
```

```tsx
<div
  className="settings-row"
  data-variant={variant === "dependent" ? "dependent" : undefined}
  data-layout={variant === "dependent" ? layout : undefined}
  data-density={density}
  data-invalid={invalid || Boolean(error) ? "1" : "0"}
  data-disabled={variant === "dependent" && disabled ? "1" : "0"}
>
  <span className="settings-row__label">{label}</span>
  <span className="settings-row__content">
    {value !== undefined && <span className="settings-row__value">{value}</span>}
    {resolvedControl}
  </span>
  {helpText && (
    <p
      className="settings-row__description"
      id={dependent ? helpId : undefined}
      role={error ? "alert" : undefined}
      data-tone={dependent ? helpTone : undefined}
    >
      {helpText}
    </p>
  )}
</div>
```

**规则**（实现以 `components/layout/SettingsRow.tsx` 与 `styles/layout-primitives.css` 为准）：

- 标签永不换行；标签过长时缩短文案，而不是允许折行。
- 行布局：`.settings-row` 的网格区域为 `"label content"` + 说明跨整行；dependent `inline` 为 `"label content"` / `"description description"` 两列，dependent `stack` 为 `"label"` / `"content"` / `"description"` 单列。
- 标签不带单位；单位由控件自身承载（`Input`/`NumberStepper` 的框内后缀、`QuantityStepper`/`DimensionGroup` 的框内单位、`SliderField` 的读数单位）。
- 值默认右对齐；说明/错误是**整行**（`grid-column: 1 / -1`），不落在控件列。
- `control` 接收 `describedBy` 时，渲染函数必须把说明/错误 id 绑到控件的 `aria-describedby`；父开关关闭时控件禁用、说明替换为禁用原因且值保留。
- 普通表单字段用 `FormField` + `Input`；`SettingsRow` 承载设置行标签与右侧控件（Switch、按钮、`NumberStepper`、`SliderField` 等）。
- `compact` 只收紧 `min-height` 与上下内边距，不改变标签/值字号层级。

### 5.1.1 SettingsRow 的 dependent 变体 — 父开关下的子参数行

**用于**：一个开关的数值参数（如「低库存提醒 → 低库存比例」「临期提醒 → 临期窗口」）。父行用 regular 的 `SettingsRow`，子行用同一组件的 `variant="dependent"`，二者构成一组（容器用 `field-group`/功能层分组类提供间距）。差异只用受控属性表达，不新增第二个行组件。

```tsx
export interface SettingsRowDependentProps {
  /** 行形态：dependent。 */
  variant: "dependent";
  label: string;
  /** inline：标签与控件两列；stack：控件整行（滑杆类）。 */
  layout?: "inline" | "stack";
  /** 正常说明/范围。 */
  description?: string;
  /** 父开关关闭时的解释；提供时说明替换为该句，控件应同时禁用。 */
  disabledReason?: string | null;
  /** 校验错误；替换说明并 role=alert。 */
  error?: string | null;
  disabled?: boolean;
  /** 控件渲染函数；`describedBy` 传给控件 `aria-describedby`。 */
  control: (describedBy: string) => ReactNode;
  testId?: string;
}
```

**规则**：

- 子行缩进 16 + 左侧 2px 引导线表达父子；不能只用「排在后面」暗示。
- 父开关关闭：控件禁用、说明替换为「开启…后可设置…」，**值保留**、不隐藏；只读角色的原因由栏目级 `permission-notice` 统一给出。
- `inline` 为 `label` / 控件两列，说明占整行；不设行尾单位列。`stack` 为 label 一行、控件整行、说明整行。
- 单位不写进 label；控件通过框内后缀、`aria-valuetext`（如「30 天」）或 `aria-describedby` 提供单位与读屏文本。
- 错误替换说明并与控件 `aria-describedby` 关联；控件自身的 clamp 保证范围合法，业务错误才在行下显示。
- `inline` 布局下步进器不拉伸为整行（宽度按内容、最小 132px）；`stack` 布局下控件占满整行。

### 5.2 FormField — 标签 + 控件 + 提示/错误

```tsx
export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  /** inline：左标签右控件（短标签、短输入）；stack：默认。 */
  layout?: "stack" | "inline";
  children: ReactNode;
}
```

```tsx
<div className="form-field" data-layout={layout}>
  <label className="form-field__label" htmlFor={htmlFor}>{label}</label>
  <div className="form-field__control">{children}</div>
  {error ? (
    <p className="form-field__error" id={`${htmlFor}-error`} role="alert">{error}</p>
  ) : (
    hint && <p className="form-field__hint">{hint}</p>
  )}
</div>
```

```css
.form-field { display: grid; gap: var(--sp-2); min-width: 0; }
.form-field__label { font: var(--t-footnote); color: var(--label-2); white-space: nowrap; }
.form-field__control { min-width: 0; }
.form-field__control :where(input, textarea, select) { width: 100%; min-width: 0; }
.form-field__hint { margin: 0; font: var(--t-caption); color: var(--label-3); overflow-wrap: anywhere; }
.form-field__error { margin: 0; font: var(--t-caption); color: var(--danger); overflow-wrap: anywhere; }
.form-field[data-layout="inline"] {
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: center;
  column-gap: var(--sp-4);
}
.form-field[data-layout="inline"] .form-field__hint,
.form-field[data-layout="inline"] .form-field__error { grid-column: 2; }
```

**规则**

- 标签与控件是上下两行（或 `inline` 两列），不再出现「标签 + `width:100%` 控件」的 flex 同行结构。
- 错误与提示只占一行，`overflow-wrap: anywhere`，不撑破卡片。
- `inline` 布局下 hint/error 位于控件列（`grid-column: 2`），只适合短控件；参数型字段（带范围/依赖说明）改用 `stack` 或 `SettingsRow` 的 dependent 变体（§5.1.1），避免说明夹在两行控件之间。label 不写单位；单位由输入框内的 `unit` 槽位承载。
- 输入控件继承 `--control-h`（≥44px）与 `--text-control`（16px）；字号不低于 16px，避免 iOS 聚焦缩放；角色与控件数值见[字体角色与控件系统](../../design/typography-and-controls.md)。

### 5.3 ChipsScroller — 横向选项

**用于**：分类、标签、容量档位、筛选项、最近录入。替代五套自定义横向滚动。

```tsx
export interface ChipsScrollerProps {
  /** 无障碍标签，例如「容量默认件位」。 */
  label: string;
  /** 内容放 Chip / Segmented__item。 */
  children: ReactNode;
  /** 边缘渐隐底色：页面背景用 --bg-0，卡片内用 --surface。 */
  fade?: "page" | "card";
  testId?: string;
}
```

```tsx
<div className="chips-scroller" data-fade={fade} role="group" aria-label={label}>
  <div className="chips-scroller__track" tabIndex={0}>{children}</div>
</div>
```

```css
.chips-scroller { position: relative; min-width: 0; --chips-fade: var(--bg-0); }
.chips-scroller[data-fade="card"] { --chips-fade: var(--surface); }
.chips-scroller__track {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  gap: var(--sp-2);
  align-items: center;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
  padding: var(--sp-1) var(--gutter);
  margin-inline: calc(var(--gutter) * -1);   /* 贴边滚动，首尾不裁 */
}
.chips-scroller__track::-webkit-scrollbar { display: none; }
.chips-scroller__track > * { scroll-snap-align: start; }
.chips-scroller::before,
.chips-scroller::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  width: var(--sp-5);
  pointer-events: none;
  z-index: 1;
}
.chips-scroller::before { left: 0; background: linear-gradient(90deg, var(--chips-fade), transparent); }
.chips-scroller::after { right: 0; background: linear-gradient(270deg, var(--chips-fade), transparent); }
```

**规则**

- 选项 ≤ 4 且总宽不溢出时用 `ChipsWrap`（`display:flex; flex-wrap:wrap; gap: var(--sp-2)`），不做横向滚动。
- 选项 ≥ 5 或宽度不定时用 `ChipsScroller`；禁止 `overflow: hidden` 裁切，禁止父级 `flex-wrap` 把整组挤出行外。
- 横向滚动容器必须有 `min-width: 0`；放在 grid 子项里时同时给父级 `min-width: 0`。
- `Segmented` 的滚动变体复用同一机制：

```css
.segmented {
  display: flex;
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.segmented__item { flex: none; }
```

### 5.4 CardSection — 标题 + 卡片区块

**用于**：家庭设置、物品详情、管理台分组。替代 `.settings-card + .setting-block + .section-header` 的三层拼装。

```tsx
export interface CardSectionProps {
  title: string;
  hint?: string;
  action?: ReactNode;
  variant?: "card" | "plain";
  children: ReactNode;
  testId?: string;
}
```

```tsx
<section className="card-section" data-variant={variant} data-testid={testId}>
  <header className="card-section__head">
    <h2 className="card-section__title">{title}</h2>
    {hint && <span className="card-section__hint">{hint}</span>}
    {action}
  </header>
  <div className="card-section__body">{children}</div>
</section>
```

```css
.card-section { display: grid; gap: var(--sp-3); min-width: 0; }
.card-section + .card-section { margin-top: var(--sp-6); }
.card-section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-3);
  min-width: 0;
}
.card-section__title { margin: 0; font: var(--t-title-3); min-width: 0; }
.card-section__hint { min-width: 0; font: var(--t-caption); color: var(--label-3); overflow-wrap: anywhere; }
.card-section__body {
  display: grid;
  gap: var(--sp-2);
  min-width: 0;
  padding: var(--sp-4);
  border-radius: var(--r-lg);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
}
.card-section[data-variant="plain"] .card-section__body {
  padding: 0;
  background: transparent;
  box-shadow: none;
}
```

### 5.5 ActionBar — 操作区（流末端）

**用于**：表单保存、批量结果、认证主操作、Sheet 底部按钮。替代四份 `.add-footer`。

表单页的保存操作由 `ActionDock` 的 `form` 变体（`ScreenScaffold.actionDock`）承载；ActionBar 承担其余页面与 Sheet 的流末端操作区。ActionBar 的语义位置是**页面阅读顺序的最后一块**，内容与 DOM 顺序不变：

- `inline`（默认）：作为滚动内容的最后一个子节点，随内容滚动；适用于内容流内的局部保存条与非页面级操作组。页面级表单保存使用 `ActionDock` 的 form 变体（`ScreenScaffold.actionDock`），不在内容流末尾重复保存区。
- `pinned`：同一个组件由脚手架安全区之上的透明浮动坞承载（DOM 仍在内容之后、不占网格行），视觉上浮起而非通栏固定条；用于内容短、主操作必须始终可见的页面（认证、安装、批量选择结果）。

```tsx
export interface ActionBarProps {
  primary: { label: string; onClick: () => void; busy?: boolean; disabled?: boolean; icon?: IconName };
  secondary?: { label: string; onClick: () => void; disabled?: boolean };
  /** inline（默认）：内容流最后一块；pinned：由脚手架浮动坞承载（安全区之上）。 */
  variant?: "inline" | "pinned";
  /** 附加说明（错误、离线原因）。 */
  notice?: ReactNode;
  testId?: string;
}
```

```tsx
<div className="action-bar" data-variant={variant} data-testid={testId}>
  {notice && <div className="action-bar__notice">{notice}</div>}
  <button className="btn btn--primary btn--lg btn--block" onClick={primary.onClick} disabled={primary.busy || primary.disabled}>
    {primary.busy ? "保存中…" : primary.label}
  </button>
  {secondary && (
    <button className="action-bar__secondary" onClick={secondary.onClick} disabled={secondary.disabled}>
      {secondary.label}
    </button>
  )}
</div>
```

```css
.action-bar {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-3) var(--gutter) var(--sp-3);
  min-width: 0;
}
/* 流末端：与上方内容留出节奏；底部安全区由滚动内容末端 padding 统一承担（§2.6） */
.action-bar[data-variant="inline"] {
  margin-top: var(--sp-6);
  padding-bottom: var(--sp-2);
}
/* 浮动坞内：不再叠加安全区，也不画通栏分隔线/底色（坞容器透明） */
.action-bar[data-variant="pinned"] {
  padding-bottom: var(--sp-2);
  background: transparent;
}
.action-bar__secondary {
  justify-self: center;
  min-height: var(--touch-target);
  padding: 0 var(--sp-4);
  color: var(--label-3);
  font: var(--t-caption);
}
.action-bar__notice { color: var(--danger); font: var(--t-caption); overflow-wrap: anywhere; }
```

**规则**

- 一页最多一个 ActionBar。`inline` 必须是滚动内容的最后一个子节点；`pinned` 必须由承载壳层提供（脚手架的 `actionBar` 行或 Sheet 的 `.sheet__foot`），不允许页面自己 `position: fixed/sticky`。
- 页面级底部操作区只提供唯一主操作，不重复取消/返回；表单页的取消/返回由顶部导航返回与未保存离开确认承担，弹层内取消保留在弹层页脚。
- `inline` 页面不得再为底部写 `padding-bottom` 魔数；底部安全区与固定呼吸由 `.screen__body` 的末端 padding 统一承担（§2.6）。
- `/add` 表单期使用 `AddItemActionDock`（`ActionDock` 的 form 变体）作为 `actionDock`；底部只保存，编辑态取消由顶部返回与离开守卫承担。
- `/new-cabinet` 的唯一保存主操作同样使用 `ActionDock` 的 form 变体；不重复底部取消，顶部返回在脏表单时确认离开。
- 认证、安装、批量结果使用 `pinned`，避免短内容下主按钮不在拇指区。
- 按钮下方不再手写 `env(safe-area-inset-bottom)`；底部安全区由滚动内容末端 padding 与浮动坞偏移统一提供。

### 5.6 Toolbar — 导航之下的工具行

**用于**：筛选、搜索、分段、批量选择模式提示。替代 `.notify-head + .notify-tabs`、`.item-lists-head`、`.cabinet-list-tools`。

```tsx
<div className="toolbar" role="toolbar" aria-label={label}>
  {children}
</div>
```

```css
.toolbar {
  display: grid;
  gap: var(--sp-2);
  min-width: 0;
  padding: var(--sp-2) var(--gutter);
  background: transparent;
}
.toolbar__row { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; flex-wrap: wrap; }
.toolbar__row > * { min-width: 0; }
```

- Toolbar 由脚手架第 3 行承载，不随内容滚动；若设计要求筛选条随内容滚走，把同一 `<Toolbar>` 放在 `.screen__body` 的第一个子节点，而不是另写 sticky。
- 批量选择模式改变 Toolbar 内容（选择计数 + 退出），不新增第二行。

### 5.7 Sheet — 底部面板

保留现有 API（`open/onClose/title/subtitle/detent`），修订容器与安全区：

| 项 | 规格 |
|----|------|
| 容器 | `.app__overlay`（设备壳）或 `.adm-console`（管理台）；不再 portal 到 `.app` 根 |
| 定位 | 绝对定位到覆盖层；`bottom: 0`，`max-height: 82%`（medium 68%） |
| 安全区 | `padding-bottom: calc(var(--sp-4) + var(--safe-bottom))`，只在此处消费一次 |
| 内部滚动 | 只允许 `.sheet__body` 纵向滚动；禁止横向滚动与嵌套纵向滚动 |
| 底部按钮 | 使用 `<ActionBar variant="pinned">` 放入 `.sheet__foot`，按钮不再单独加 margin |
| 关闭 | 遮罩、Esc、下拖手势三选一；关闭后焦点回到来源 |

```css
.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  max-height: 82%;
  padding-bottom: calc(var(--sp-4) + var(--safe-bottom));
  border-radius: var(--r-sheet) var(--r-sheet) 0 0;
  background: var(--surface);
  overflow: hidden;
}
.sheet__foot { padding: var(--sp-2) var(--sp-5) 0; background: var(--surface); }
```

### 5.8 Stack — 线性节奏（纵向/横向）

**用于**：页面与 Sheet 内容的**一组子项**排版。凡是「同方向排列、间距必须一致」的容器都用 `Stack`，不再手写 `display:flex + gap`。调用方只选语义 gap，不传像素、不传内联 spacing style。

```tsx
export type StackGap = "section" | "group" | "field" | "tight";
export type StackDirection = "vertical" | "horizontal";

export interface StackProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "span" | "button";   // 列表行/内联行需要非 div 宿主
  direction?: StackDirection;       // 默认 vertical
  gap: StackGap;                    // 必填：强制选择语义档
  wrap?: boolean;
  align?: "stretch" | "start" | "center" | "end" | "baseline";
  justify?: "start" | "center" | "end" | "between";
  grow?: boolean;                   // 子项等分主轴（操作按钮行）
  children: ReactNode;
}
```

| `gap` | 语义 | Token | 值 |
|---|---|---|---|
| `section` | 不同区块之间 | `--section-gap` | 24 |
| `group` | 组内字段/行之间 | `--form-row-gap` | 16 |
| `field` | 字段内部、紧邻控件 | `--field-label-gap` | 8 |
| `tight` | 同一行内的附属信息 | `--sp-1` | 4 |

不变量：

- 四档单调递增，**不新增档位、不接受任意像素**；需要新节奏时先改本表与 token。
- `Stack` 是自身间距的唯一来源：`components/layout/Stack.module.css` 用
  `.root[data-gap][data-direction] > * { margin: 0 }` 清零直接子项外边距，
  使 `.container-tip`、`.form-section`、浏览器默认段落 margin 等文档流间距不与 gap 叠加。
  因此放进 `Stack` 的内容不得再依赖自身 margin 表达组间节奏。
- `className` 只允许挂载调用方拥有的**视觉类**（底色/圆角/字体/拖拽态）；在其中写
  margin/gap 视为绕过框架，按 §7 禁止项处理。
- `as="button"` 会补 `type="button"`；行内文本用 `as="span"`，避免在 `<button>` 内
  生成块级元素。

### 5.9 SheetSection — Sheet 区块标题 + 内容

**用于**：Sheet（`layout/Sheet`）里的分区。`格位索引/收纳盒/物品` 这类小标题不再由页面各自复制标题样式与间距，而是交给 `SheetSection`：

```tsx
export interface SheetSectionProps {
  title: string;        // 区块标题（h2，caption-2 / label-3）
  aside?: ReactNode;    // 标题右侧补充信息（计数/范围），不是动作入口
  children: ReactNode;
  testId?: string;
}
```

- 标题 → 内容固定 `field` 档（8），由内部 `Stack` 提供；区块之间用父级 `Stack gap="section"`（24）。
- 标题语义为 `h2` 并以 `aria-labelledby` 关联区块，读屏能按 Sheet 内分区跳读。
- 区块不提供卡片表面与折叠；主操作必须放在内容里，标题右侧只放补充信息。

**Sheet 内容的推荐结构**（柜体页 `ContainerMoveSheet` / `CellDetailSheet` / `ContainerDetailSheet` 均按此组织）：

```tsx
<Stack gap="section">
  <Stack gap="field">{/* 搜索 + 分段等同一组工具 */}</Stack>
  <SheetSection title="格位索引">
    <Stack direction="horizontal" gap="field" wrap>{/* chips */}</Stack>
  </SheetSection>
  <Stack gap="group">{/* 分组；分组内标题→行 field，行间 tight */}</Stack>
</Stack>
```

边界：`FieldGroup` 仍是**表单/长页面**的分组原语（带大纲锚点与 FormGrid 语义），`SheetSection` 只服务 Sheet 内的信息分区；两者不得互相替代或在同一容器内混用两套标题字阶。

### 5.10 MediaStage — 展示媒体槽（固定比例）

**用于**：任何「主媒体」位：物品详情的照片/3D 同槽切换、未来的媒体预览。它把比例与填充收回到一个共享原语，解决同一槽位切换不同媒体时高度不一致的问题。

```tsx
export type MediaStageRatio = "4 / 3" | "3 / 2" | "1 / 1" | "16 / 9" | "3 / 4";

export interface MediaStageProps {
  children: ReactNode;        // 当前媒体（图片/3D），负责铺满槽位
  ratio?: MediaStageRatio;    // 固定比例，默认 "4 / 3"；页面不得传任意数值
  testId?: string;
  className?: string;         // 只挂调用方视觉类，不写尺寸/间距
}
```

- 槽位根声明 `aspect-ratio` 与 `overflow: hidden`；内部填充层绝对定位铺满，子媒体只负责视觉表面，不再声明自己的比例/固定高度。
- 只提供几何：卡片背景、圆角、材质仍由媒体内容的视觉 Module 承担；槽位本身不画设置控件。
- 展示导航（照片/3D 分段切换）放在槽位之外、与槽位同宽对齐；切换只替换槽内内容。
- 瞬时反馈（上传中/失败）作为槽位内的绝对定位浮标，不参与高度计算。

展示/设置/操作的分区规则见[三区分离 Pattern](../../design/patterns/display-settings.md)（PAT-ZONE-01）；页面不得把设置按钮、滑杆、色板放进媒体槽或其紧邻说明区。

### 5.11 既有基础组件的边界

`.list-row`、`.card`、`.chip`、`.section-header`、`PageState`、`EmptyState` 继续使用，但：

- `.list-row` 必须保证 `min-width: 0` 与文本省略策略（标题单行省略、副标题两行截断）；
- `.section-header` 的 `margin: 28px 2px 12px`（`controls.css:135-141`）属于页面节奏，迁入 `CardSection` 后不再由页面直接使用；
- `.chip` 的视觉高度 32px 不变，但命中区用 `::after` 扩展到 44px（§6.4）。

### 5.12 StatePanel — 六态状态面板与密度

**用于**：页面级七态中的非 ready 状态（由 `PageState` 包装）与 Sheet/卡片内嵌状态（`CardSection`、收纳盒详情等）。六态为 `loading`、`empty`、`error`、`offline-readonly`、`permission-denied`、`conflict`；`ready` 由内容自身承担。

```tsx
export interface StatePanelProps {
  kind: StatePanelKind;
  icon: IconName;
  title: string;
  description?: string;
  diagnostic?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  /** 仅 loading 生效：静默骨架（只有呼吸块 + 读屏播报）。 */
  silent?: boolean;
  /** regular（默认）保留页面级纵向展开；compact 用于 Sheet/卡片内嵌状态。 */
  density?: "regular" | "compact";
  testId?: string;
}
```

**规则**（实现以 `components/layout/StatePanel.tsx` 与 `StatePanel.module.css` 为准）：

- 根节点始终输出 `data-state` 与 `data-density`；静默 loading 额外输出 `data-silent="1"`。loading 用 `role="status"` + `aria-busy`，其余状态用 `role="alert"`；静默 loading 不渲染大标题，只用 `.sr-only` 播报。
- `density="regular"`（默认）保留页面级空态所需的 `min-height: min(46vh, 360px)`；`density="compact"` 去掉大块纵向最小高度，并以语义间距 token 收紧内边距，**不改变**六态图标色、骨架结构、动作按钮与读屏语义。
- 紧凑密度同样覆盖静默态，避免紧凑静默骨架继承静默态的大块最小高度。
- 页面级 `PageState` 保持 regular；嵌入 Sheet/卡片的空态（如收纳盒详情的「盒内物品」空态）传 `density="compact"`，不得在调用点写局部样式或另造空态组件。

### 5.13 共享内容网格

**用于**：把同组内容项按可用宽度排成多列，避免页面各自写 grid/flex 与断点。网格是 L1 布局原语类，页面只组合内容块，不新增页面名网格。

| 类 | 位置 | 行为 |
|---|---|---|
| `.media-grid` | `styles/content-blocks.css` | 媒体卡 / 内容卡网格；最小卡宽 148px，auto-fill，间距 `--sp-3` |
| `.room-grid` | `styles/content-blocks.css` | 房间卡网格；首页与空间页共用；最小卡宽 148px，auto-fill，间距 `--card-gap` |
| `.section-grid` | `styles/layout-primitives.css` | 多个 `CardSection` 并排；最小轨宽 280px，auto-fit，间距 `--section-gap`；网格内相邻 CardSection 的 margin 清零 |

- 三者都用 `minmax(min(100%, 最小宽度), 1fr)`，窄容器自然回落单列，不写固定列数或页面断点；
- 它们只决定列与间距；卡片的视觉、文字角色和交互仍由对应内容块负责；
- 页面不得覆盖这些选择器，也不得为某一页另建同职责网格；需要新的内容网格时先补本表，再供消费页复用。

---

## 6. 全局不变量

以下规则写入 `styles/layout-invariants.css`，在所有页面样式之前导入，页面不得覆盖。

### 6.1 尺寸与盒模型

```css
*,
*::before,
*::after { box-sizing: border-box; }

html, body, #root { height: 100%; margin: 0; padding: 0; }
html { background-color: var(--bg-1); }     /* 与 --bg-gradient 终止色一致，兜底不留色带 */
body {
  overflow: hidden;
  overscroll-behavior: none;
  background: transparent;
  color: var(--label);
  font: var(--t-body);
  -webkit-font-smoothing: antialiased;
}

:where(img, svg, video, canvas) { display: block; max-width: 100%; }
```

### 6.2 文本换行策略（中文）

```css
:where(p, li, dd, dt, figcaption, .text) { overflow-wrap: break-word; }

/* 单行省略：用于行标题、导航标题 */
.u-clamp-1 {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* 两行截断：用于位置路径、描述 */
.u-clamp-2 {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  min-width: 0;
}

/* 换行而非截断：用于标题与关键操作 */
.u-wrap { overflow-wrap: anywhere; }
```

**规则**

- 标签、按钮、导航标题：`white-space: nowrap` + 省略，绝不换成多行。
- 用户内容（名称、位置、备注）：允许换行，但必须有行数上限（列表 1–2 行，详情不限但加 `overflow-wrap: anywhere`）。
- 数字与单位不拆行：`white-space: nowrap` 包在同一个 `<span>` 内（例如 `1.3 件位`、`16.0 × 12.0 × 15.0 cm`）。
- 禁止 `word-break: break-all` 用于中文正文；只用于等宽 token（邀请链接、条码）。

### 6.3 溢出策略

```css
.screen__body { overflow-x: clip; }          /* 切断横向溢出，但保留 sticky 与焦点环 */

/* 允许横向滚动的唯一入口：滚动条、滚动链与吸附只在这里声明 */
[data-hscroll] {
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
}
[data-hscroll]::-webkit-scrollbar { display: none; }

/* 通栏横向列表：左右出血到屏幕边缘，首尾项与吸附落点回到页面 gutter */
[data-hscroll="bleed"] {
  max-width: none;
  margin-inline: calc(var(--gutter) * -1);
  padding-inline: var(--gutter);
  scroll-padding-inline: var(--gutter);
}
```

- `overflow: hidden` 只用于沉浸页内容与浮层；不用于页面根或 `.screen__body`。
- `overflow-x: clip` 不建立滚动容器，不影响 `position: sticky`；`hidden` 会。
- 横向溢出属于缺陷，不是靠裁剪隐藏：先修 `min-width: 0` 与换行策略，再考虑 `data-hscroll`。
- 原生滚动条必须隐藏：iOS 覆盖层横向条会压在卡片缩略图、图标与文字上；同时写
  `scrollbar-width: none` 与 `::-webkit-scrollbar { display: none }`（旧版 iOS 只认后者）。
- 吸附统一 `x proximity`，不用 `mandatory`：后者在没有交互意图时也会把初始位置与回弹位置
  强行吸到最近的项，页面会「自己偏一格」。
- 容器自身有 inline padding 时，`scroll-padding-inline` 必须与它相同：否则 `start`
  吸附会吃掉这段内边距，把首项贴到屏幕边缘、左右出血不对称。
- 通栏列表（`data-hscroll="bleed"`）的负边距与内边距只由共享规则承担；页面只声明
  `display` 与 `gap`，不得再写 `overflow-x`、`margin`、`padding`、`scroll-snap-*`。
  宽屏改成网格时在 L2 用 `overflow: visible` + `scroll-snap-type: none` 取消滚动语义。
- 吸附子项由内容块自己声明 `scroll-snap-align: start`（例如 `.media-card`）；容器不代替
  子项决定吸附点。

### 6.4 触控与焦点

```css
:where(button, a[href], input, select, textarea, [role="button"]) {
  touch-action: manipulation;
}

:where(.chip, .icon-circle, .nav-circle, .room-order-btn) {
  position: relative;
}
:where(.chip, .icon-circle, .nav-circle, .room-order-btn)::after {
  content: "";
  position: absolute;
  inset: max(0px, calc((var(--touch-target) - 100%) / 2));
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
:focus:not(:focus-visible) { outline: none; }

/* 列表行最小高度 */
.list-row, .settings-row { min-height: var(--row-h); }
```

### 6.5 网格/弹性子项

```css
/* 所有布局容器的直接子项默认允许收缩，避免 max-content 撑破容器 */
:where(.screen__body, .card-section__body, .toolbar__row, .action-bar) > * { min-width: 0; }
:where(.page-column) > * { min-width: 0; }
```

**规则**：任何 `display:flex`/`grid` 容器，只要子项包含文本或输入控件，必须在子项或容器上声明 `min-width: 0`；图片、图标、按钮等固定尺寸元素用 `flex: none`。

### 6.6 安全区只消费一次

```css
/* 唯一允许出现 env(safe-area-inset-*) 的文件：shell.css、layout-primitives.css、overlays.css */
/* 页面 CSS 中禁止出现；由布局契约工具 LAYOUT-003 检查 */
```

- 顶部：脚手架第 1 行。
- 底部：滚动脚手架的内容末端让位（`--screen-safe-bottom + --screen-bottom-gap`，有浮动 chrome / 浮动坞时再叠加浮层本体）、沉浸页的底部安全区网格行、Sheet 底部内边距。三者作用于不同场景，同一像素只由一处让位。
- 左右：壳层（顶栏、chrome、侧栏）。页面不加左右安全区。
---

## 7. 禁止项

以下写法一律禁止；每条对应 §9.2 的静态规则 ID，由 `node scripts/layout-contract.mjs` 检查（布局改动与迁移波次时运行，不在 `ops test` profile 内）。

| ID | 禁止写法 | 原因 | 替代 |
|----|----------|------|------|
| LAYOUT-001 | 页面 CSS 中 `position: fixed`（除 Sheet/Dialog/Toast 等浮层） | 相对视口定位，忽略壳层与安全区，滚动后错位 | `OverlayRoot` + 绝对定位；或脚手架行 |
| LAYOUT-002 | 页面 CSS 中 `padding-top` ≥ 24px 或 `padding-bottom` ≥ 40px 的字面量 | 魔数留白，随导航/chrome 变化失效 | 脚手架行 + `--sp-*` |
| LAYOUT-003 | 页面 CSS 中 `env(safe-area-inset-*)` | 安全区重复/遗漏的根源 | `--safe-*`（壳层提供） |
| LAYOUT-004 | 页面 CSS 选择 `.app`、`.screen`、`.navbar`、`.tabbar`、`.home-fab`、`.sheet` 或对 `.app` 使用 `:has()` | 页面反向修改壳层，耦合不可控 | 壳层 prop / `data-*` 变体 |
| LAYOUT-005 | 裸数字 `z-index` | 层叠无层级语义，同值冲突 | `--z-*` token |
| LAYOUT-006 | `height: 100vh` / `min-height: 100vh` | 移动端视口高度不等，底部断层 | `--app-h` |
| LAYOUT-007 | 页面新增 `overflow-y: auto/scroll` | 双滚动、滚动记忆失效 | `[data-scroll-root]` 唯一视口 |
| LAYOUT-008 | 页面直接渲染 `<NavBar>` 或自绘 TabBar | 导航留白与安全区各写一套 | `ScreenScaffold` 的 `title/onBack/navRight` |
| LAYOUT-009 | 在 TSX 内联样式里写布局（`position/top/left/right/zIndex/padding/margin`） | 布局逃逸出样式层，无法审计 | 类名 + token |
| LAYOUT-010 | 用户内容上的 `white-space: nowrap` 无省略/截断配套 | 文本溢出容器 | `.u-clamp-1` / `.u-clamp-2` |
| LAYOUT-011 | 页面根 `overflow: hidden`（沉浸页除外） | 内容不可达，焦点环被裁 | `.screen__body` + `overflow-x: clip` |
| LAYOUT-012 | 布局属性使用非 token 的 px（间距、圆角、高度、层叠） | 视觉节奏漂移 | `--sp-*`、`--r-*`、`--*-h`、`--z-*` |
| LAYOUT-013 | 页面 CSS 新增 `@media` / `@container` 断点 | 断点碎片化 | 壳层/布局文件（`shell.css`、`responsive.css`、`layout-wide.css`、`tablet-navigation.css`、`admin/styles/*`） |
| LAYOUT-014 | `!important` 用于布局收口 | 层叠不可预测 | 提高选择器职责边界、调整层归属或组件变体 |

**允许例外的文件**（检查白名单）：

```
apps/web/src/styles/shell.css
apps/web/src/styles/layout-primitives.css
apps/web/src/styles/overlays.css
apps/web/src/styles/layout-invariants.css
apps/web/src/styles/responsive.css
apps/web/src/styles/layout-wide.css
apps/web/src/app/pwa/update-prompt.css   （仅 --z-system）
apps/web/src/perf/PerformanceHud.tsx     （仅 --z-dev）
```

---

## 8. 页面覆盖与验收顺序

布局契约按壳层依赖覆盖页面：先让壳层、脚手架与布局原语成立，再逐页把页面根结构替换为 `ScreenScaffold`，最后用 §9 门禁验收。页面分域与依赖如下：

| 域 | 页面 | 依赖的布局能力 |
|---|---|---|
| 认证/引导 | `/onboarding`、`/join/:token` | auth 变体、ActionBar |
| 首页 | `/` | 壳层导航、PageHeader、Stack、CardSection、共享内容网格 |
| 空间/柜体 | `/spaces`、`/cabinets/:id`、`/rooms`、`/new-cabinet` | Tab、immersive 变体、ActionDock（form 变体）、FormField |
| 物品/添加 | `/items/:id`、`/add` | pushed 脚手架、ActionDock（form 变体）、FormField、OverlayRoot |
| 找物/扫码 | `/find`、`/scan` | Tab、immersive 变体、Toolbar |
| 提醒/收件箱/回收站 | `/notifications`、`/inbox`、`/trash` | Toolbar、ListRow、ActionBar |
| 家庭 | `/family` | SettingsRow、FormField、ChipsScroller、CardSection |
| 管理台/模型 | `/admin`、`/import` | 管理台壳层、Dialog、Toolbar、横向滚动容器 |
| 安装/PWA | `/install` | pushed 脚手架、ActionBar pinned |

每页统一按以下顺序迁移：

1. 用 `ScreenScaffold` 包住现有内容，删除页面自建的滚动容器、导航留白与 `.screen--*` 修饰类；
2. 把导航与页头换成脚手架 props；
3. 把底部操作换成 `ActionBar`，删除页面 footer 的固定定位与占位；
4. 用原语替换重复结构（设置行、表单字段、横向 chips、卡片区块）；
5. 删除命中 §7 禁止项的页面 CSS；
6. 运行 §9 的三层门禁并在目标设备档验收。

同一域内页面共享同一组原语；跨域只共享壳层、脚手架与门禁。页面迁移以域为批次推进，前一域的壳层与原语未稳定前不进入下一域。

## 9. 布局审查与验收

### 9.1 三层审查

| 层 | 触发 | 目标 | 产物/工具 |
|----|------|------|-----------|
| L1 静态布局契约 | 布局改动、迁移波次、发布前 | 禁止项零新增；魔数与越层选择器不进入代码 | `node scripts/layout-contract.mjs`（人读/`--json`/`--update-baseline`），棘轮基线 `scripts/layout-contract.baseline.json` |
| L2 运行时布局审查 | 布局改动、迁移波次 | 唯一滚动、无溢出、无遮挡、最后一项可达、安全区正确 | `node scripts/ui-layout-gate.mjs`（L1 + 已迁移页面滚动审查）或 `node tests/e2e/run.mjs --check scroll-audit`（局部：`SCROLL_AUDIT_PAGES=home,add`） |
| L3 视觉证据 | 发布前、布局改动 | 页面观感与上一版一致，差异可解释 | `node tests/e2e/run.mjs --check visual` 截图（写 `tests/e2e/test-results/`）+ 人工对照；迁移截图证据按进度记录归档 |

三层缺一不可：L1 阻止新的错误写法，L2 证明运行时正确，L3 捕捉「样式正确但视觉错位」的回归。**这些工具是布局验收工具，不在 `ops test` 的 profile 内**；`ops test` 的 unit 适配器承载布局不变量/壳层样式的单元测试，`e2e` 适配器当前执行 `smoke`/`isolation`/`bundle` 无凭据旅程。布局改动必须额外附 L1/L2 输出与 L3 截图作为验收证据（运行时检查不得用首屏截图替代）。

### 9.2 L1 静态布局契约

**运行入口**：`node scripts/layout-contract.mjs`（可选 `--json` 结构化输出、`--update-baseline` 收紧基线）；包装入口 `node scripts/ui-layout-gate.mjs` 会先运行 L1 再运行滚动审查。退出码：存在基线外新违规 → 1；只有基线条目 → 0。

**扫描范围**：`apps/web/src/**/*.css`、`apps/web/src/**/*.tsx`（只读，不改文件）。

**规则**（与 §7 一一对应）

| ID | 检测方式 | 例外 |
|----|----------|------|
| LAYOUT-001 | CSS 规则块内 `position:\s*fixed` | 浮层白名单文件；`.route-error-layer` |
| LAYOUT-002 | `padding-(top|bottom):\s*(\d+)px` 且数值 ≥ 阈值（top 24 / bottom 40） | 白名单；`--sp-*`/`var()` 不算 |
| LAYOUT-003 | `env\(\s*safe-area-inset` | 仅 shell/原语/浮层文件 |
| LAYOUT-004 | 选择器包含 `.app`、`.screen`、`.navbar`、`.tabbar`、`.home-fab`、`.sheet` 或 `:has(` | shell/原语/浮层/宽屏布局文件 |
| LAYOUT-005 | `z-index:\s*-?\d+` | 同上 |
| LAYOUT-006 | `(min-)?height:\s*100vh` | 无 |
| LAYOUT-007 | 页面 CSS 中 `overflow(-y)?:\s*(auto|scroll)` | `[data-hscroll]`、`.sheet__body`、管理台主区（`.adm-content`，布局层白名单文件） |
| LAYOUT-008 | TSX 中出现 `<NavBar`、`className="tabbar"`、`.home-fab` | `ScreenScaffold.tsx`、`DeviceShell.tsx`、`components/NavBar.tsx` |
| LAYOUT-009 | TSX <code v-pre>style={{ ... }}</code> 含 `position|top|left|right|bottom|zIndex|padding|margin` | 设计器/3D 坐标系内联（明确白名单） |
| LAYOUT-010 | `white-space:\s*nowrap` 规则块内无 `text-overflow|line-clamp|overflow` | 导航标题、数字/单位 |
| LAYOUT-011 | `.screen`/`.onboarding`/页面根 `overflow:\s*hidden` | immersive 变体 |
| LAYOUT-012 | 布局属性使用 `\d+px` 且不在 token 定义处 | 1px 边框、0、百分比；白名单 |
| LAYOUT-013 | 页面 CSS 出现 `@media`/`@container` | 三个布局文件 |
| LAYOUT-014 | `!important` 且属性属于布局（position/inset/width/height/margin/padding/z-index） | 无 |

**棘轮基线**：首次运行会把现有违规写入 `scripts/layout-contract.baseline.json`（`{ rule: [file:line...] }`）。门禁只对**基线之外的违规**报错；基线条目只能删除，不能新增。这样迁移可以分批推进，又不会让新代码继续累积。

**输出**

```text
LAYOUT CONTRACT  apps/web/src (214 files)
──────────────────────────────────────────────────────────────
LAYOUT-002  styles/notify/notify.css:9        padding-top: 64px  → 用脚手架导航行
LAYOUT-004  styles/add.css:39                 .add-screen .navbar 越层选择壳层
LAYOUT-005  features/model/model.css:446      z-index: 90       → var(--z-overlay)
LAYOUT-012  admin/styles/base.css:60          padding: 32px      → var(--sp-6)
──────────────────────────────────────────────────────────────
errors 4   warnings 0   baseline 37   new 4
```

- 退出码：`new errors > 0` → 1；仅 warnings → 0。
- `--json` 输出结构化结果，供 CI 注释与趋势统计。
- `--update-baseline` 只能由布局负责人执行，且必须在 PR 中说明每条基线的移除计划。

**实现要点**

```js
// layout-contract 检查适配器（算法示意；由 ops test 编排）
import { readFileSync } from "node:fs";
import { globSync } from "node:fs"; // 或使用项目已有的枚举脚本

const RULES = [
  { id: "LAYOUT-002", test: /\bpadding-(top|bottom)\s*:\s*(\d+)px/g, threshold: ... },
  // ...
];

for (const file of cssFiles) {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  for (const rule of RULES) {
    for (const match of text.matchAll(rule.test)) {
      const line = text.slice(0, match.index).split("\n").length;
      if (isAllowed(file, rule, match, lines[line - 1])) continue;
      violations.push({ rule: rule.id, file, line, snippet: lines[line - 1].trim() });
    }
  }
}
```

静态检查不解析完整 CSS AST 也能覆盖上述规则；若后续需要选择器级判断（LAYOUT-004），使用 `postcss` 解析规则块的前选择器，避免正则误伤注释。

### 9.3 L2 运行时布局审查

**运行入口**：`node tests/e2e/run.mjs --check scroll-audit`（局部可用 `SCROLL_AUDIT_PAGES=home,add`）或包装入口 `node scripts/ui-layout-gate.mjs [--full]`。审查实现位于 `tests/e2e/checks/scroll-audit.mjs` 与 `scripts/scroll-audit-*.mjs`，只经隔离浏览器启动器运行，同一时间只允许一个浏览器实例，所有上下文 `try/finally` 关闭。

审查遵循现有检查模块契约（`meta.name/title/heavy` 与 `run({ browser, baseUrl, mode, checker })`），复用 `harness.mjs` 的 `openPage/gotoApp/waitForAppSettled/screenshot` 与 `device-matrix.mjs` 的 `canonicalContext`。以下矩阵与断言是审查必须覆盖的范围；新增页面与设备档按此矩阵补入检查配置。

**矩阵**

| 范围 | 页面 | 设备档 | 滚动采样 | 截图 |
|------|------|--------|----------|------|
| `phone` | 全部共享页面与关键变体（清单以审查模块 `PAGES` 为准） | iPhone 390×844 @3 | 0 / 50% / 100% | 分段截图 |
| `pc` | 全部共享页面与关键变体 | PC 1440×900 @1 | 0 / 50% / 100% | 分段截图 |
| `tablet` | 8 个代表页（`/`、`/family`、`/add`、`/cabinets/:id`、`/inbox`、`/onboarding`、`/new-cabinet`、`/trash`） | iPad 竖 834×1194、横 1194×834 | 0 / 100% | 32 张 |
| `all` | 全部 | 四档 | 0 / 50% / 100% | ~144 张 |

代表页覆盖面：三种页面类型（tab/pushed/immersive）、表单、列表、工作台、认证。

**单页流程**

```js
async function auditPage(page, spec, profile) {
  await gotoApp(page, baseUrl, { path: spec.path, device: profile.device });
  await page.waitForSelector('[data-scaffold], [data-admin-console]');
  await waitForAppSettled(page, spec.settle ?? 900);

  // 0. 注入安全区：无刘海环境下的确定性复现
  await page.evaluate(({ top, bottom }) => {
    const root = document.querySelector('.app');
    root.style.setProperty('--safe-top', `${top}px`);
    root.style.setProperty('--safe-bottom', `${bottom}px`);
  }, { top: profile.safeTop, bottom: profile.safeBottom });
  await page.waitForTimeout(80);

  // 1. 结构断言
  const structure = await collectStructure(page);
  checker.check(`${spec.id}/${profile.key} 唯一滚动视口`, structure.scrollRoots.length === 1, ...);
  checker.check(`${spec.id}/${profile.key} 文档不滚动`, structure.documentScrollable === false, ...);
  checker.check(`${spec.id}/${profile.key} 导航不压首块`, structure.navBottom <= structure.firstBlockTop + 1, ...);

  // 2. 分段滚动 + 每段断言
  for (const stop of stops) {
    await page.evaluate(({ selector, ratio }) => {
      const el = document.querySelector(selector);
      el.scrollTop = (el.scrollHeight - el.clientHeight) * ratio;
    }, { selector: '[data-scroll-root]', ratio: stop.ratio });
    await page.waitForTimeout(180);
    const m = await measureViewport(page);
    checker.check(`${spec.id}/${profile.key}/${stop.label} 无横向溢出`, m.overflowX <= 1, ...);
    checker.check(`${spec.id}/${profile.key}/${stop.label} 无遮挡`, m.occluded.length === 0, ...);
    checker.check(`${spec.id}/${profile.key}/${stop.label} 文本不溢出`, m.textOverflow.length === 0, ...);
    await screenshot(page, `layout-${spec.id}-${profile.key}-${stop.label}.png`);
  }

  // 3. 底部安全区与末端可达：滚动中内容穿过安全区，静止态末端让位 = 浮层本体 + 安全区 + 16
  await scrollToContentSweepSafeBand(page, profile.safeBottom);
  const sweep = await measureSafeBand(page);
  checker.check(`${spec.id}/${profile.key} 滚动视口铺到视口真实底边`, sweep.bodyBottom >= sweep.viewportHeight - 1, ...);
  checker.check(`${spec.id}/${profile.key} 滚动中内容穿过底部安全区`, sweep.contentInBand > 0, ...);
  await page.evaluate(() => {
    const el = document.querySelector('[data-scroll-root]');
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(180);
  const end = await measureEnd(page);
  checker.check(`${spec.id}/${profile.key} 最后一个交互元素可达`, end.lastInteractiveBottom <= end.chromeTop + 1, ...);
  checker.check(`${spec.id}/${profile.key} 内容与底部 chrome 不相交`, end.contentBottom <= end.chromeTop + 1, ...);
  // expectedEndBottom = 视口底边 − 安全区 − 16 −（有浮动 chrome/坞时再加其本体高度）
  checker.check(`${spec.id}/${profile.key} 滚到底末端让位 = 浮层本体 + 安全区 + 16`, Math.abs(end.contentBottom - end.expectedEndBottom) <= 1, ...);
  checker.check(`${spec.id}/${profile.key} 应用覆盖视口`, end.appTop <= 1 && end.appBottom >= end.viewportHeight - 1, ...);
}
```

**断言清单**

| ID | 断言 | 判定方法 | 失败即 |
|----|------|----------|--------|
| A1 | 唯一滚动视口 | 所有 `overflow-y: auto/scroll` 且 `scrollHeight > clientHeight` 的可见元素，恰好一个且匹配 `[data-scroll-root]` | 双滚动/滚动缺失 |
| A2 | 文档不滚动 | `document.scrollingElement.scrollHeight <= innerHeight + 1` | body 滚动混入 |
| A3 | 无横向溢出 | 滚动根 `scrollWidth <= clientWidth + 1`；文档 `scrollWidth <= innerWidth + 1`；越界元素（`rect.right > root.right + 1`）不在 `[data-hscroll]` 内 | 容量 tabs 类问题 |
| A4 | 导航不压首块 | 导航 `rect.bottom <= 首个内容块 rect.top + 1`（首个内容块排除 `aria-hidden` 的占位行） | `/rooms` 类重叠 |
| A5 | 无遮挡 | 视口内每个可见、未禁用的交互元素，中心点 `elementFromPoint` 命中自身或祖先/后代；排除开发浮层与 `pointer-events:none` | TabBar/FAB 压按钮 |
| A6 | 末端可达 | 滚动到底后，最后一个可见交互元素 `rect.bottom <= chromeTop + 1`，且 `rect.top >= safeTop - 1` | 底部按钮不可点 |
| A7 | chrome/安全区不相交（静止态） | 到底时内容最后一块 `rect.bottom <= chromeTop + 1`；无底部 chrome 时上界为 `innerHeight - 安全区 - 16`（末端 padding = 安全区 + 16） | 内容被 chrome 覆盖 / 末端留白错误 |
| A8 | 安全区 | 注入 47/34 后：首块 `top >= 47 - 1`；滚动脚手架 `.screen__body` 底边 `>= innerHeight - 1`（铺到视口真实底边，不被安全区裁断）；滚动中途内容可出现在安全区带内；滚到底末端内容 `bottom = innerHeight - 34 - 16`（有浮动 chrome / 浮动坞时再减去其本体高度）；沉浸页保留底部安全区行且内容不进入 | 顶部裁切 / 底部被安全区裁断 / 末端贴边 |
| A9 | 背景断层 | `.app`（管理台为 `.adm-console`）的 `rect.top <= 1` 且 `rect.bottom >= innerHeight - 1`；`getComputedStyle(body).backgroundColor` 为透明或与 `--bg-1` 同色 | 底部露底色 |
| A10 | 键盘可达 | 视口高度改为 390×500（或 500×900）后重跑 A6/A7：浮动坞内 `pinned` 操作完整可见；`inline` 操作可滚动到达且不与安全区重叠 | 键盘遮挡保存 |
| A11 | 文本不溢出 | 导航标题、设置行标签、列表行标题：`scrollWidth <= clientWidth + 1` 且 `clientHeight <= lineHeight * 2` | 标签竖排/溢出 |
| A12 | 无页面级 fixed | 视野内 `position: fixed` 元素只允许出现在浮层根或开发白名单 | 页面自绘固定层 |

**遮挡测量的完整实现**

```js
async function measureOcclusion(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" &&
             s.display !== "none" && Number(s.opacity) > 0.05;
    };
    const describe = (el) =>
      `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).filter(Boolean).slice(0, 2).join(".")}`;
    const devSelector = ".device-switch, .stage__caption, .perf-hud, .home-indicator, .sync-indicator";

    return [...document.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')]
      .filter((el) => visible(el) && !el.disabled && !el.closest(devSelector))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit) return null;
        if (hit === el || el.contains(hit) || hit.contains(el)) return null;
        return {
          element: describe(el),
          label: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24),
          blocker: describe(hit),
          blockerPosition: getComputedStyle(hit).position,
          blockerZ: getComputedStyle(hit).zIndex,
        };
      })
      .filter(Boolean);
  });
}
```

**安全区注入的设备参数**

| 设备档 | `--safe-top` | `--safe-bottom` | 说明 |
|--------|--------------|-----------------|------|
| iPhone 竖屏 | 47 | 34 | 刘海 + Home 指示条 |
| iPhone 横屏 | 0 | 21 | 刘海在左；左右安全区另测（`--safe-left: 47`） |
| iPad | 24 | 20 | 状态栏与底部 |
| PC | 0 | 0 | 无安全区 |

**产物**

```json
// tests/e2e/test-results/layout-audit.json
{
  "profile": "iphone",
  "pages": [
    {
      "id": "family",
      "path": "/family",
      "findings": [
        {
          "rule": "A5",
          "stop": "100",
          "element": "button.settings-row__control",
          "label": "提醒默认",
          "blocker": "div.tabbar",
          "blockerPosition": "absolute",
          "blockerZ": "80"
        }
      ]
    }
  ]
}
```

截图命名：`layout-<page>-<profile>-<000|050|100>.png`，写入 `tests/e2e/test-results/`；知识型目录不保存运行时截图。

**稳定性**

- 统一 `reducedMotion: "reduce"` + `?still=1`，关闭转场与动画；
- 每次滚动后等待 180ms 或 `requestAnimationFrame` 两次；
- 页面数据使用 dev-preview 夹具，避免网络等待；
- 不重试失败断言，失败即记录（避免掩盖偶发遮挡）；
- 单浏览器串行，避免并行上下文争抢 GPU。

### 9.4 L3 视觉证据

| 项 | 规则 |
|----|------|
| 产物位置 | `tests/e2e/test-results/`（运行产物，不进知识文档）与 `docs/progress/` 下的进度证据目录 |
| 来源 | 生产构建 + 隔离 WebKit（`node tests/e2e/run.mjs --check visual`），避免开发设备框、模拟状态栏与性能 HUD 干扰 |
| 命名 | 页面 id + 设备档 + 滚动位置，不使用日期/轮次 |
| 覆盖 | 关键页面在 iPhone / iPad / PC 与滚动分段（0/50/100%）下的截图；管理台关键视图 |
| 对照 | 与上一版构建产物截图人工对照，或用截图哈希核对不变；差异必须解释，未解释即回退 |
| 定位 | 视觉证据只证明“与基线一致”，正确性由 L1/L2 与设计规格保证；截图不替代运行时断言 |

**不做逐像素自动门禁**：截图用于人工评审与进度证据，不新增像素阈值门禁；像素级基线只在需要时由专项任务建立，不作为合并阻断条件。**截图一致/零像素差异不证明 UI 正确、修复完成或设计质量**；页面正确性由设计审查、真实任务验收、真机状态矩阵与可访问性/尺寸/排版/交互检查保证（[UI 架构](./ui-architecture.md) §8.2.1、[设计系统实现契约](./design-system.md) §12.1.1）。

### 9.5 每页布局验收完成定义

| # | 检查项 | 证据 |
|---|--------|------|
| 1 | 页面根是 `ScreenScaffold`，无自绘导航/TabBar/固定操作条；底部动作在浮动坞 | 代码 review + L1 报表无本页新增违规 |
| 2 | 唯一滚动视口 `[data-scroll-root]`，`body` 不滚动 | L2 A1/A2 |
| 3 | 三端（390 / 834 / 1194 / 1440）无横向溢出、无元素越界 | L2 A3 + 截图 |
| 4 | 0/50/100% 滚动无遮挡，最后交互元素可达 | L2 A5/A6/A7 |
| 5 | 安全区注入（47/34）后顶部不裁；滚动视口铺到视口真实底边、滚动中内容穿过安全区、滚到底末端停在安全区之上 16pt（沉浸页保留安全区行） | L2 A8 |
| 6 | 底部 chrome 与内容不相交；FAB 不压内容 | L2 A7 + 手机截图 |
| 7 | 文本策略：标签单行、用户内容两行截断、数字不拆行 | L2 A11 + review |
| 8 | 页面样式不再命中 §7 禁止项（基线只减不增） | L1 layout-contract 报表 |
| 9 | 视觉与更新后的设计一致、与上一版对照差异可解释 | L3 截图对照 |
| 10 | 既有单测通过；涉及浏览器/3D 的改动附 e2e/render 证据 | `ops test` 对应 profile + 截图为证 |

### 9.6 每页验收项模板

```markdown
## <页面> 布局验收

- [ ] 结构：ScreenScaffold(kind=…, measure=…)，导航与底部浮动动作来自 props
- [ ] 滚动：唯一 [data-scroll-root]；0/50/100% 分段无异常
- [ ] 溢出：390/834/1194/1440 无横向溢出（含长名称、长位置、7 项 chips）
- [ ] 遮挡：A5 零命中失败；A6/A7 末端可达且不被 chrome 覆盖
- [ ] 安全区：47/34 注入后首块 top ≥ 47；滚动视口底边 ≥ innerHeight−1 且滚动中内容穿过安全区；滚到底末元素 bottom ≈ innerHeight−34−chrome−16；沉浸页保留底部安全区行
- [ ] 键盘：390×500 下浮动坞内 `pinned` 操作可见，`inline` 操作可滚动到达
- [ ] 文本：标签单行；名称/位置两行截断；数字与单位同行
- [ ] 静态布局契约：`node scripts/layout-contract.mjs` 无本页新增违规
- [ ] 视觉证据：phone/pc 关键分段截图已对照上一版，差异可解释
- [ ] 既有测试：页面单测 + 对应审查检查通过
```

### 9.7 与现有测试基座的集成

| 现有资产 | 用法 |
|----------|------|
| `scripts/ui-framework-check.mjs` | UI 框架硬门禁（层权/页面属性白名单/TSX DIY/共享组件注册表）；`ops test` 的 `ui-framework` 适配器与 pre-commit 钩子调用，默认严格模式 |
| `scripts/ui-framework.baseline.json` | 硬门禁用存量冻结：按文件/规则计数冻结既有违规，只降不升；门禁验收口径是新增 0 且基线不扩项，存量清零是独立迁移单元，不随功能页面波次扩张范围（见 [CSS 所有权](./css-ownership.md) §8） |
| `node tests/e2e/run.mjs --check style-contract` | 运行期样式契约：computed `font-size` ∈ 角色 token、导航行高/图标中心一致、间距 ∈ `--sp-*`、滚动容器无硬 1px 线（需真实 API/账号，未配置显式 SKIP） |
| `scripts/layout-contract.mjs` + `scripts/layout-contract.baseline.json` | L1 静态布局契约与棘轮基线；只允许删除基线条目 |
| `scripts/ui-layout-gate.mjs` | L1 + 滚动审查的统一包装入口；`--full` 跑全量页面（迁移验收/诊断） |
| `node tests/e2e/run.mjs --check scroll-audit` | 运行时滚动/遮挡审查；`SCROLL_AUDIT_PAGES` 限定局部页面 |
| `tests/e2e/harness.mjs` | `openPage/gotoApp/waitForAppSettled/screenshot`，不新写浏览器启动逻辑 |
| `tests/e2e/device-matrix.mjs` | 复用四档视口与 `canonicalContext`；安全区参数作为矩阵扩展（`safeTop/safeBottom`） |
| `apps/web/scripts/isolated-browser.mjs` | 唯一浏览器实例；禁止 `channel`/系统浏览器 |
| `tests/e2e/checks/visual-home.mjs` | 关键页视觉截图检查；产物写 `tests/e2e/test-results/` |
| `apps/web/src/app/shell/shell-styles.test.ts` 等壳层单元测试 | 断言脚手架行与安全区 token 存在，不用字符串锁定魔数 |
| 现有性能检查逻辑 | 3D/可拖拽页面的性能证据按 `ops test` 的 e2e/render 规则采集；软件渲染不代表目标硬件帧率 |

**运行方式**（布局验收工具；`ops test` 仍是唯一测试入口）：

```bash
node scripts/layout-contract.mjs       # L1 静态布局契约
node scripts/ui-layout-gate.mjs        # L1 + 已迁移页面的滚动审查
node scripts/ui-layout-gate.mjs --full # 全量页面滚动审查（迁移验收/诊断）
node tests/e2e/run.mjs --check visual  # 关键页视觉截图证据
node tests/e2e/run.mjs --check style-contract  # 运行期样式契约（需真实 API/账号）
node scripts/ui-framework-check.mjs   # UI 框架硬门禁严格模式（ops test 适配器以 --baseline 运行）
ops test --profile ci                  # 全仓 typecheck/lint/ui-framework/unit/site/secrets
```

---

## 10. 与既有文档的引用关系

本文不重复以下文档已有的规范细节，只在其上增加布局机器。实现者应先读对应章节，再按本文落地。

| 文档 | 本文引用 | 本文不重复 |
|------|----------|------------|
| [设计系统](../../design/03-design-system.md) | §1.3 间距/圆角/触控 44pt；§2.2 玻璃使用位置；§3.1 TabBar/NavBar/Sheet/Chips 的视觉规格；§4.8 长表单底部操作与三端布局；§4.12 缩略图 | 颜色、字体阶梯、玻璃六层结构、圆角公式、动效曲线、3D 视觉 |
| [交互规格](../../design/04-interaction-spec.md) | §1.1 壳层与页面类型；§1.2 路由清单；§2 各页面结构；§3 页面态；§5 可访问性；§6 交互层性能 | 页面信息架构、happy path、手势与文案 |
| [系统流程与状态](../../design/05-system-flows.md) | §2.1/§17 页面态词汇；§9.2 下拉刷新 | 失败策略、空态文案、权限文案 |
| [前端实现设计](./frontend.md) | §3.1 目录结构；§3.2 依赖方向；§3.5 功能复用；§4 路由与壳层；§14 可访问性；§15 测试门禁；§16 不变量 | DataSource、查询缓存、上传状态机、认证流程、包体预算 |
| [UI↔接口契约矩阵](./ui-contract-matrix.md) | §1 全局壳层与导航；§19 共享交互组件；§20 页面态覆盖；§21 不渲染清单 | 每个 UI 面到接口/缓存/权限的映射 |
| [三端平台架构](../platform-architecture.md) | §4 导航壳层矩阵；§7.2 平台差异（安全区处理属于壳层）；§7.4 能力矩阵；§7.5 功能复用 | 设备判定、端入口、跨壳层跳转规则 |
| [系统架构](../system-architecture.md) / [B/S 架构](../browser-server-architecture.md) | 分层与部署边界 | 服务端结构、部署拓扑 |
| [AGENTS.md](../../../AGENTS.md) | §4.1 三端共享与平台差异；§6 交付要求（固定/绝对定位不得遮挡可交互区域、性能门禁） | 工程规范全文 |

**引用原则**

- 视觉 token 只在 `tokens.css` 定义一次；本文 §4 只新增「布局几何」token，不复制颜色与字体。
- 页面类型与导航表面只在 `PRIMARY_NAV` 与 `route-table.ts` 定义；本文的 `ScaffoldKind` 是它们的投影，不构成第二份路由真相。
- 页面态文案只在 `page-state-copy.ts` 与 05 定义；脚手架只负责放置 `PageState`。
- 三端能力矩阵以 `platform-architecture.md` §7.4 为准；本文只描述布局差异。

---

## 11. 附录

### A. 迁移前检查清单（单页，10 分钟）

1. `grep -n "screen--\|NavBar\|add-footer\|position: fixed\|padding-top" <page>.tsx <page>.css`：列出需要删除的结构。
2. 在 390×844 下打开页面，DevTools 选中滚动容器，确认 `body` 不滚动、`.screen` 内只有一个滚动祖先。
3. 注入安全区：在控制台执行 `document.querySelector('.app').style.setProperty('--safe-top','47px')`，观察顶部是否被裁。
4. 先滚到中途确认内容可以穿过 Home 指示条区域（滚动视口铺到视口真实底边）；再滚到底检查最后一个按钮是否被 TabBar/FAB/浮动坞覆盖，静止态末端应停在安全区之上 16pt。
5. 搜索页面 CSS 中所有 `z-index`、`100vh`、`env(`、`:has(`，确认是否命中禁止项。
6. 记录页面的「首个内容块」与「最后一个交互元素」，作为运行时审查的选择器。

### B. 问题定位手册

| 症状 | 先看 | 常见根因 |
|------|------|----------|
| 顶部被裁 | `.screen` 第 1 行高度、`--screen-safe-top`、是否有页面自加 `padding-top` | 安全区未注入 / 页面覆盖导航行 |
| 底部空白/断层 | `.app` 高度、`data-chrome` 对应的 `--chrome-h`、`.screen__body` 末端 padding、`html` 背景色 | chrome 高度多算 46px / 100vh / 末端让位缺失 / 底色不一致 |
| 内容被底栏压 | `.screen__body` 末端 padding 是否叠加「浮层本体 + 安全区 + 呼吸」 | 浮动层未在内容末端让位 |
| 标签竖排 | `settings-row`/`form-field` 是否被页面 flex 规则覆盖 | `.form-row + width:100%` 结构 |
| 横向被裁 | 选项组是否 `nowrap` 且父级 `overflow:hidden` | 未用 `ChipsScroller` |
| 保存按钮在中间 | 是否是 `.add-footer` 类结构 | 操作区在滚动流内 |
| 返回后位置丢失 | 滚动容器是否 `[data-scroll-root]` | 页面自建滚动容器 |
| 弹层被底栏压 | 弹层是否挂在 `.app__overlay`、z 是否用 token | 页面内 fixed + 层叠上下文 |
| 键盘遮挡 | 页面类型与操作条变体：`pinned` 应常驻可见，`inline` 应能滚动到达 | 短表单误用 `inline`、操作条写死 `fixed`、或安全区重复 |

### C. 布局相关文件位置

| 关注点 | 文件 |
|--------|------|
| 壳层网格、安全区 token、chrome 浮层、层叠 | `apps/web/src/styles/shell.css` |
| 布局原语（SettingsRow/FormField/ChipsScroller/CardSection/ActionBar/Toolbar/Stack/SheetSection） | `apps/web/src/styles/layout-primitives.css` + `apps/web/src/components/layout/**`（Stack/SheetSection 的节奏在各自 CSS Module） |
| 命中区、截断、安全区唯一入口 | `apps/web/src/styles/layout-invariants.css` |
| 页面脚手架与壳层浮层根 | `apps/web/src/components/layout/ScreenScaffold.tsx`、`apps/web/src/app/shell/DeviceShell.tsx` |
| 顶部系统取色元素（零像素） | `apps/web/src/app/shell/TopEdgeColorSource.tsx` + `apps/web/src/styles/shell.css` 的 `.app-top-edge` |
| 布局 token 与断点注释表 | `apps/web/src/styles/tokens.css` |
| 宽度适配 | `apps/web/src/styles/responsive.css`、`layout-wide.css`、`tablet-navigation.css` |
| 管理台壳层 | `apps/web/src/admin/styles/base.css`、`shell.css` |
| 静态布局契约与基线 | `scripts/layout-contract.mjs`、`scripts/layout-contract.baseline.json` |
| 运行时滚动/遮挡审查 | `tests/e2e/checks/scroll-audit.mjs`、`scripts/scroll-audit-*.mjs`、`scripts/ui-layout-gate.mjs` |

### D. 术语对照

| 中文 | 英文/代码 | 说明 |
|------|-----------|------|
| 应用壳层 | App Shell | `.app` |
| 页面脚手架 | ScreenScaffold | 每路由一个 |
| 滚动视口 | Scroll Viewport | `[data-scroll-root]` |
| 底部 chrome | Bottom Chrome | TabBar/FAB 浮层（不占网格行，由内容末端让位） |
| 顶部安全区行 | Safe Top Row | 滚动脚手架第 1 行；底部安全区是内容末端内边距，沉浸页为最后一行 |
| 布局原语 | Layout Primitive | §5 各小节（行/字段/卡片/操作区/Sheet/Stack/SheetSection） |
| 布局契约 | Layout Contract | §9 三层审查 |
| 沉浸页 | Immersive Screen | 3D/扫码/相机 |
| 魔数留白 | Magic Padding | §7 禁止 |

---

> 本文描述当前有效的布局设计。实现与本文不一致时，以本文的结构约束与门禁为准；视觉取值冲突时以设计系统为准；路由与数据语义冲突时以前端实现设计与契约矩阵为准。



## 附录 A：布局缺陷诊断线索

| 症状 | 先检查 | 常见机制 | 对应约束 |
|---|---|---|---|
| 顶部内容被裁切 | 安全区行是否被消费；是否使用 `safe-area-inset-top` | 页面自行写顶部留白，壳层行被绕过 | §2 网格行、§3 脚手架 |
| 底部出现空白或断层 | 滚动视口高度来源；`.screen__body` 末端让位；body 背景与渐变终止色 | `100vh`/`100dvh` 混用；底部 chrome / 安全区未在内容末端让位 | §2.4、§2.6、§4 token |
| 浮动导航压住内容 | 内容是否落在滚动视口内；浮层根是否正确 | 浮动层脱离文档流且未预留空间 | §2.4、§2.6 |
| 返回后滚动位置丢失 | 滚动容器是否唯一且标记 `data-scroll-root` | 页面自建滚动容器或改名 | §2.6 |
| 标签竖排/按钮被挤扁 | 宽度策略、`min-width:0`、换行与截断 | 行内 flex 未声明收缩策略 | §5 原语宽度策略 |
| 分段控件/选项卡溢出 | 是否使用横向滚动容器 | 固定宽度 + `nowrap` 无滚动 | §5、§7 禁止项 |
| 保存按钮出现在内容中间 | 操作区是否进脚手架浮动坞或内容末端 | 操作区被放进滚动内容流 | §3 浮动坞 |
| 打开弹层后页面跳动 | 弹层是否挂载到浮层根；滚动锁策略 | 页面级 fixed 与 body 滚动锁冲突 | §2.5 浮层根、§7 |
| 键盘弹起遮住主按钮 | 浮动坞底边是否按可视高度/安全区调整 | 底部固定元素未消费键盘高度 | §2.4、§3 |
| 平板/桌面布局错位 | 设备档与壳层变体是否匹配 | 页面自行写断点与 gutter | §4 设备档、§2 网格 |
| 同类缺陷多页复现 | 门禁是否覆盖滚动、遮挡、溢出 | 只截首屏、只做字符串断言 | §9 三层门禁 |
| 修复后回归 | 基线是否被新增违规绕过 | 只更新截图基线、不修结构 | §9 门禁与基线规则 |

## 附录 B：页面布局验收清单

对每个页面，以下检查全部通过才算完成布局验收：

1. 页面根结构为唯一 `ScreenScaffold`，没有页面级滚动容器与固定定位 chrome。
2. 手机（含主屏安装）、平板、桌面三档均无顶部裁切、底部空白、横向溢出。
3. 滚动到底最后一项可达，TabBar/FAB/操作条不遮挡可交互内容。
4. 弹层、抽屉、键盘弹起与路由返回时，滚动位置与焦点符合规格。
5. 长标签、长数字、空状态与错误态不破坏布局。
6. 3D/扫码/相机等沉浸页使用 immersive 变体，安全区与浮层根正确。
7. §7 禁止项（魔数留白、页面级 fixed、重复导航实现等）为 0。
8. §9 的静态规则、运行时审查与视觉基线全部通过；基线变更有人审。
