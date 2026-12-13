# Liquid Glass（iOS 26/27）设计语言与 Web 近似实现

> 定位：iOS Liquid Glass 设计语言与 Web/PWA 实现边界的外部事实研究。本文回答“原生材质的规则是什么、Web 能逼近到什么程度、哪些降级路径可靠”，为视觉与前端实现提供事实与边界；它不定义当前设计系统，具体 token 与组件以[设计系统](../design/03-design-system.md)为准。
>
> 当前设计采用“玻璃只用于功能层、三档强度（full/reduced/opaque）、同屏 backdrop-filter ≤3 层、3D HUD 不叠加模糊”的边界；这些是当前视觉规范的选择，不是 Apple 原生材质的全部能力。
>
> **标注约定**：【已验证】= 有 Apple 官方或权威一手来源支持；【推测】= 依据规范/经验/交叉推断，公开资料未给出确定结论，需真机验证。
> 所有结论附来源链接，链接清单见第 8 节。

## 0. 核心结论

1. **Liquid Glass 是「功能性浮层」材质，不是内容层材质**【已验证】。Apple HIG 明确：不要把 Liquid Glass 用在内容层；系统组件（Tab Bar、工具栏、Sheet、搜索栏）才是它的位置。当前设计据此把玻璃限制在 **Tab Bar / 顶部导航 / 搜索 / Sheet / 3D 画面上的 HUD 浮层**；**列表、物品卡片、表单**使用普通层级（实色/低透明度卡片）。
2. **两个变体必须分开实现**：`regular`（模糊 + 亮度调整，保证文字可读，绝大多数场景）与 `clear`（高透明，仅用于照片/视频/3D 等强视觉背景上，亮背景下需叠加 **35% 黑色压暗层**）【已验证】。
3. **Web 上不存在 Apple 官方 Liquid Glass API**【推测，检索未见任何官方 Web 实现/规范】。CSS WG 有提案（`backdrop-filter: offset()/falloff`，Issue #12316），**未落地**【已验证：提案存在；未落地为推测】。
4. **Safari 无法做真正的折射**：WebKit 工程师确认「加速滤镜（含 backdrop-filter）不能使用 SVG 滤镜」，`backdrop-filter: url(#feDisplacementMap)` 在 Safari 无效（Chromium 才支持）【已验证：WebKit Bug 297770 comment #1】。→ **不要把 SVG 折射作为主方案**；主方案是「backdrop-filter + 多层高光/内阴影 + 噪点 + 饱和度」的光学错觉（第 2、3 节）。
5. **`prefers-reduced-transparency` 在 Safari/iOS Safari 直到 27.2 都不支持**【已验证：caniuse】。→ 无障碍降级**不能依赖媒体查询**，必须做「应用内玻璃强度设置」（full/reduced/opaque）+ `prefers-reduced-motion`（Safari 长期支持）。
6. **性能是硬约束**：Apple 官方对原生实现的建议是「限制同屏 Liquid Glass 效果数量」【已验证：SwiftUI 文档】；Web 的 backdrop-filter 更贵。→ 预算：**同屏 ≤ 3 个 backdrop-filter 层**（Tab Bar 1 + 导航 1 + 可选浮层 1），模糊半径 12–20px，**永不动画 filter/blur**，只动画 transform/opacity。
7. **几何必须同心（concentric）**：外圆角 − 内边距 = 内圆角；胶囊 = 高度/2；Tab Bar 外层 30px → 选中胶囊 24px（padding 6px）【已验证：WWDC25 §356 明确 fixed/capsule/concentric 三类形状与算法】。
8. **iOS 27 给用户的不是新 API，而是「透明度滑杆」+ 深度/可读性修正**【已验证：媒体报道，WWDC26 后】。→ 当前设计提供语义同构的「玻璃强度」用户设置（默认 full、可选 reduced/opaque），并按家庭共享保存；PWA 无法读取系统滑杆值，只能应用内自管。

---

## 1. Apple Liquid Glass 设计语言（iOS 26 引入，iOS 27 演进）

### 1.1 定义与本质

Liquid Glass 随 WWDC25 在 iOS 26 / iPadOS 26 / macOS 26 引入，官方定义是「结合玻璃光学属性与流体感的动态材质」，构成**独立于内容层之上的功能层（functional layer）**，用于控件与导航【已验证：[HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials)、[WWDC25 Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)、[Adopting Liquid Glass](https://developer.apple.com/documentation/TechnologyOverviews/adopting-liquid-glass)】。

核心不是「毛玻璃」，而是 **lensing（透镜化/折光）**：材质在边缘弯折、汇聚背景光线，从而在透明的同时产生边界与层次；旧材质（iOS 7 起的 blur）是「散射光」，Liquid Glass 是「实时弯折、塑形、汇聚光」【已验证，WWDC25 §219 原文：*"Where as previous materials scattered light, this new set of materials dynamically bends, shapes, and concentrates light in real time."*】。

光学的五要素（社区拆解，与官方描述一致）【已验证：[html-in-canvas 拆解](https://html-in-canvas.dev/liquid-glass-effect/)】：
1. Translucency + blur（透 + 模糊）
2. **Refraction / lensing**（背景位移，而不只是模糊）
3. Chromatic aberration（边缘轻微色散，RGB 偏移不同）
4. Specular light（方向性高光 + Fresnel 边缘 + 一圈亮 rim）
5. Motion（随触摸/转场轻微形变、波纹）

### 1.2 变体：regular / clear / tint / dimming

| 属性 | 规则 | 来源 |
|---|---|---|
| `regular` | 模糊 + 调整背景亮度以保可读性；绝大多数系统组件默认；文字多、易读性风险场景（Alert、Sidebar、Popover）用它 | HIG Materials【已验证】 |
| `clear` | 高透明，优先展示背景内容；仅用于浮在照片/视频等强视觉内容上的组件 | HIG Materials【已验证】 |
| clear 的压暗层 | 背景亮时建议加 **35% 不透明度的暗色压暗层**；背景本就很暗或使用 AVKit 自带压暗则不需要 | HIG Materials【已验证】 |
| `tint` | 给玻璃指定 tint 色（SwiftUI `.glassEffect(.regular.tint(.orange))`）表达强调/品牌；不等于给玻璃刷色块 | SwiftUI 文档【已验证】 |
| `interactive` | `.interactive()` 让自定义组件获得与系统按钮相同的触摸/指针响应（按下时玻璃「充能」、形变） | SwiftUI 文档【已验证】 |
| 禁止用途 | **不要在内容层使用 Liquid Glass**；自定义控件上「克制使用」，只给最重要的功能元素 | HIG Materials【已验证】 |
| 叠加/拥挤 | 不要堆叠多个玻璃元素；优先系统间距，避免控件互相遮挡 | Adopting Liquid Glass【已验证】 |
| 性能 | 「限制同屏 Liquid Glass 效果的数量」，过多容器/效果会掉帧 | SwiftUI *Applying Liquid Glass to custom views*【已验证】 |

> 设计含义：**玻璃层级 = 交互层级**。玻璃越多，界面越「贵」也越乱。当前设计把玻璃限制在 4 类位置：底部 Tab Bar、顶部导航/大标题背景、搜索栏、3D 视图上的 HUD/底部 Sheet。

### 1.3 形状与几何：fixed / capsule / concentric

WWDC25 §356 给出三类形状，是 Web 侧最值得照抄的硬规则【已验证】：
- **fixed**：固定圆角；
- **capsule**：圆角 = 高度 / 2（系统大量控件：滑块、开关、按钮、搜索栏、Tab Bar 的选中态）；
- **concentric（同心）**：子元素圆角 = 父容器圆角 − 内边距，使边缘「同心」；视图默认数学居中，必要时做少量光学偏移。

CSS 实现公式：
```
内圆角 = max(0, 外圆角 - gap)
胶囊内圆角 = 高度/2
TabBar: outer 30px, padding 6px → active pill radius 24px；图标容器 48×48 → radius 24（胶囊/圆）
卡片: 外 22px, 内 padding 12px, 内部小组件（缩略图/徽标）→ 10px
```

### 1.4 动效与物理

- **Materialize / dematerialize**：玻璃不是淡入淡出，而是**逐渐调制折光强度**出现/消失，保持光学完整性【已验证，WWDC25 §219】。Web 等价做法：包一层 `filter: blur()` + `opacity` + `scale` 的合成动画，或直接 opacity + 轻微 scale（不可动画 backdrop-filter 半径）。
- **即时响应**：交互时玻璃「瞬间 flex 并充能」；控件按下时元素可短暂「升起为玻璃」，静止态保持安静【已验证】。
- **形变合并（morph）**：多个玻璃形状靠近时可融合成一个（SwiftUI `GlassEffectContainer(spacing:)`），转场时 `matchedGeometry` / `materialize` 过渡；**关键：合并由容器 spacing 决定，形状距离 ≤ spacing 时融合**。Web 近似：用同一个 DOM 容器 + 共享 border-radius 过渡 + 选中指示器 `transform` 弹性移动，**不要**试图做真正的 metaball 融合（成本高、效果差）【推测/建议】。
- **弹簧参数**：Apple 弹簧语义（response/damping）没有官方 CSS 值；社区通行近似为 `cubic-bezier(0.34, 1.4, 0.64, 1)`（快出、轻微过冲、无明显回弹）；项目内统一 2 个 token：`--spring`（控件/选中态，~260ms）、`--spring-slow`（Sheet/大面板，~380ms）【推测，真机调参】。
- **reduced motion**：系统会「移除或修改」部分透明度与形变动画，系统组件自动适配，自定义元素必须自测【已验证，Adopting Liquid Glass】。

### 1.5 控件形态清单（Web 映射）

| 原生 | iOS 26/27 形态 | Web/PWA 对应 |
|---|---|---|
| Tab Bar | 浮动胶囊/圆角矩形，内容从下方穿过，选中项为胶囊指示器并变形 | 底部 fixed 胶囊 + `backdrop-filter` + safe-area padding |
| Toolbar / Navegation Bar | 滚动边缘出现 blur 渐隐（scroll edge effect），按钮为玻璃胶囊 | sticky 顶栏 + 顶部渐变遮罩 + 玻璃按钮 |
| Button | capsule 默认；`glass` / `glassProminent` / `tint` 样式；可 extra-large | 胶囊按钮，主按钮用 tint（品牌色）玻璃 |
| Search Field | 圆角搜索栏，聚焦后展开、出现取消按钮；可 `searchToolbarBehavior` 收进工具栏 | 胶囊输入框 + 聚焦展开/取消按钮滑入 |
| Sheet | 圆角玻璃面板从底部升起，内容可透过边缘感知 | 底部 Sheet + 玻璃头部 + `env(safe-area-inset-bottom)` |
| Sidebar | iOS 27 起延伸到窗口边缘、折射延续到下方、图标保色 | 平板/桌面端可选侧栏，玻璃背景 |

> 官方参考：[HIG Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)、[Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)、[Search fields](https://developer.apple.com/design/human-interface-guidelines/search-fields)、[Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)。

### 1.6 排版、颜色、暗色模式

- **字体**：SF Pro（iOS 系统默认）。WWDC25 §356：排版被「精炼得更有力」，关键场景（Alert、 onboarding）**加粗并左对齐**【已验证】。Web 侧用系统字体栈即可获得 SF（`-apple-system` / `system-ui`），**不要**从第三方 CDN 加载 SF Pro（Apple 字体授权不覆盖网页嵌入，且版权风险）【推测，授权建议】。
- **字号语义**（设计稿坐标，Web 可 1:1 用 pt≈px）：大标题 34/41 bold，标题 22/28，正文 17/22，辅助 15/20，Tab 标签 10/12 medium。
- **颜色**：iOS 26 调整了系统色在 Light/Dark/Increase Contrast 下的表现，以配合 Liquid Glass、改善色相区分【已验证，WWDC25 §356】。控件上「审慎用色」，用系统色或自定义色必须同时给 light/dark/increased-contrast 三套变体【已验证，Adopting Liquid Glass】。
- **暗色模式**：玻璃在深色背景上变暗、亮色背景上变亮（自适应亮度）【已验证，HIG Materials 图注】。Web 用 `prefers-color-scheme` + 独立的玻璃变量组（见 3.1 节），**不要**简单把白色半透明换成黑色半透明（会导致暗色下边缘发灰）。
- **App Icon**：iOS 26 起图标分层（`Icon Composer`），系统对图层施加反射/折射/阴影/模糊/高光；iOS 27 起把 Liquid Glass 图层直接做进图标画面，层次更深【已验证：Adopting Liquid Glass；iOS 27 部分见报道】。→ PWA `manifest.icons` 只需给 PNG，**不要**在图标里烘焙玻璃效果（系统不会用，且会脏）。

### 1.7 无障碍与 safe area

- **Reduce Transparency（降低透明度）**：系统设置开启后，玻璃透明度降低或变为实色；系统组件自动适配，自定义元素必须自测【已验证，HIG Materials / Adopting Liquid Glass】。
- **Increase Contrast（增强对比度）**：系统色与材质对比度提升，自定义色需提供三套变体【已验证】。
- **Reduce Motion（减弱动态效果）**：系统移除/修改部分形变动画【已验证】。
- **用户可选外观**：iOS 26.1 曾提供 Notification Center / 搜索栏等局部 **Clear/Tinted** 切换；iOS 27 升级为**系统级透明度滑杆（完全不透明 ↔ 完全透明）**，并修正深度与可读性、侧栏延伸至窗口边缘且折射延续、侧栏图标保色、图标增加 Liquid Glass 图层【已验证：媒体报道 [TOI 报道](https://timesofindia.indiatimes.com/technology/tech-news/apple-gives-liquid-glass-a-do-over-at-wwdc-2026-adds-a-transparency-slider-in-ios-27-and-macos-golden-gate/articleshowprint/131593381.cms)、[Yahoo/5 changes](https://tech.yahoo.com/ai/apple-intelligence/articles/5-biggest-liquid-glass-changes-174027965.html)；Apple 官方细节以 WWDC26 设计 session 文档为准】。
- **Safe area**：浮动 Tab Bar 必须在 `env(safe-area-inset-bottom)` 之上；顶部导航在 `env(safe-area-inset-top)` 之下；同时 `viewport-fit=cover` 才能拿到非 0 值【已验证：[WebKit: Designing Websites for iPhone X](https://webkit.org/blog/7929/designing-websites-for-iphone-x/)】。
- **Scroll edge effect**：内容滚到栏下方时，栏需要用 blur + 渐隐保证可读性；系统栏默认带此效果，自定义栏需显式实现（SwiftUI `scrollEdgeEffectStyle` / `safeAreaBar`）【已验证，Adopting Liquid Glass】。

### 1.8 iOS 27 演进——对 Web 实现的含义

- 系统级 **Liquid Glass 透明度滑杆**（用户可在完全不透明 ~ 完全透明之间连续调节）【已验证：媒体报道】。
- 增加**深度与分离感**、提升文字可读性；macOS 27「Golden Gate」同款调整；侧栏贴边 + 折射延续；App Icon 更立体【已验证：媒体报道】。
- WWDC26 Platforms State of the Union 提到设计「refinements」与更灵活的 UI 布局，但**未宣布面向 Web 的 Liquid Glass API**【已验证：SOTU 文本；Web 无 API 为 [推测]】。
- **实现含义**：玻璃强度必须是**运行时可变参数**（CSS 变量 + 用户设置 + 系统语义对齐），而不是写死在组件里；同时 PWA 无法读取系统滑杆值，只能应用内自管。

---

## 2. Web/PWA 逼近方案（可行性、边界、降级）

### 2.1 官方与标准现状

- **Apple 官方 Web 方案：不存在**【推测，检索 WWDC25/26、WebKit blog、developer.apple.com 未见】。WebKit 未提供 `-webkit-liquid-glass` 之类属性；Safari 自身的 Liquid Glass 工具栏是其原生 UI，不是 Web API。
- **CSS WG 提案**：Issue [#12316](https://github.com/w3c/csswg-drafts/issues/12316) 提议给 `backdrop-filter` 增加 `offset()`（按边缘位移采样，模拟折射）与 `falloff`（按边缘衰减）。**截至可核验的公开信息仍停留在讨论，无实现**【已验证：提案存在；未落地=推测】。
- **结论**：Web 只能做 **「光学错觉级」逼近**（blur + 亮度/饱和度 + 边缘高光 + 内阴影 + 噪点 + 轻微形变），无法做真实 per-pixel lensing。设计文档把 Web 方案定位为「近似」，不承诺与原生 1:1，并用设计语言（层次、几何、动效、排版）而非像素级光学来「显得像 iOS」。

### 2.2 三条技术路线（按性价比排序）

| 路线 | 做法 | 保真度 | 成本/风险 | 定位 |
|---|---|---|---|---|
| **A. 纯 CSS 分层玻璃**（主力） | `backdrop-filter: blur+saturate+brightness`，`::before` 做 1px rim 高光，inset box-shadow 做内阴影/顶高光，`::after` 叠噪点，半透明渐变填充 | 70–80% | 低；iOS Safari 支持良好 | **当前采用的基础方案**；设计 token 即产品视觉规范 |
| **B. SVG 位移折射** | `feTurbulence` + `feDisplacementMap` 位移背景 | +10% | **Safari 不支持 `backdrop-filter: url()`**（WebKitBug 297770），Firefox 也不支持；仅 Chromium 可用；静态、不能跟手 | 外部 Chromium 增强选项，`@supports` 内启用，Safari 静默回退 A；不作为主方案 |
| **C. WebGL / HTML-in-Canvas 实时折射** | 把背景绘制到 canvas，用 GLSL 做 dome 折射、Fresnel、chromatic aberration；HTML-in-Canvas（Chrome 157+ `drawElementImage`）可让玻璃下内容仍可点击 | 90%+ | 高：渲染循环、纹理上传、电量/发热、Safari 无 HTML-in-Canvas（只能截图层） | 外部高成本选项，仅适合本来就有 canvas 的场景或营销页；当前不用于 UI |

来源：【已验证】[html-in-canvas: Liquid Glass in CSS & WebGL](https://html-in-canvas.dev/liquid-glass-effect/)（Chromium-only url()、Safari 回退 blur、着色器要点）；【已验证】[WebKit Bug 297770](https://bugs.webkit.org/show_bug.cgi?id=297770)（Simon Fraser：*"Accelerated filters (including backdrop-filter) can't use SVG filters"*，状态 REOPENED；相关 bug 245510 仍 NEW）。

### 2.3 CSS 逼真的关键：把「玻璃」拆成 6 层

1. **backdrop 模糊 + 饱和度 + 轻微提亮**（`blur(16~20px) saturate(180%) brightness(1.05)`）——模拟散射。
2. **半透明填充渐变**（顶部略亮、底部略暗）：制造「光从上打下来」。
3. **1px rim 高光**（`::before` + `mask-composite: exclude`，或 `box-shadow: inset 0 0 0 1px`）：顶部最亮，向两侧衰减，底部很弱甚至偏暗——这是最容易被忽略、也最决定「像不像」的一层。
4. **内阴影**（`inset 0 1px 0 rgba(255,255,255,.45)` + `inset 0 -1px 0 rgba(0,0,0,.18)`）：让玻璃有厚度/倒角。
5. **外阴影**（多层、低不透明度、大负 spread）：悬浮感；**不要**用单层黑色大阴影（廉价主因）。
6. **噪点 + 暗角/色调**（噪点 3.5% overlay，保持微妙）：消除浏览器大面积模糊的「塑料均匀感」。
7. （可选）**边缘折射感**：用一层 `radial-gradient`/`linear-gradient` 的内描边 + 1–2px 的 `filter: blur(0.5px)` 叠层，或 Chromium 下用方案 B。

### 2.4 Safari/iOS 性能边界与降级策略

**已验证/规范层事实**
- `backdrop-filter` 会创建 **backdrop root**：祖先的 `filter`/`opacity`/`transform`/`mask` 会改变采样范围，导致「模糊不到该模糊的内容」；玻璃元素会创建 containing block 与 stacking context（[CSS Filter Effects 规范](https://drafts.fxtf.org/filter-effects-2/#backdrop-root)）【已验证，规范定义；具体到 Safari 的行为需真机复核】。
- Safari 需要 `-webkit-backdrop-filter`（旧版）；新版本无前缀（双写即可，无副作用）【推测/兼容写法】。
- `prefers-reduced-transparency` **Safari/iOS Safari 不支持（至 27.2）**；Chrome/Edge 118+ 支持；Firefox 113+ 默认关闭【已验证：[caniuse](https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency)】。
- `prefers-reduced-motion` Safari 长期支持【已验证，MDN】。

**经验/推测层（需真机测）**
- 大面积、高模糊半径、嵌套 backdrop-filter、以及滚动中 fixed 元素的 blur 是 iOS 掉帧主因；模糊半径 > 30px、同屏 > 3 层、滚动容器内每项都加 blur，都会显著耗电/掉帧【推测/社区共识，需用 iPhone 12 / SE 实测】。
- 不要在 backdrop-filter 上做过渡（`transition: backdrop-filter` 会逐帧重建模糊），只过渡 `transform`/`opacity`/`background`。
- 列表项（物品卡片）**不要**用 backdrop-filter：滚动时每帧重采样，且 HIG 也不允许内容层用 Liquid Glass → 视觉与性能双赢。
- 3D canvas 上叠 backdrop-filter 极贵（需要读回 canvas 纹理）；优先用「半透明纯色 + 渐变 + 噪点」HUD，或把玻璃 UI 画进 WebGL【推测，必须实测】。

**降级阶梯（从高到低）**
```
L3  Chromium-only: backdrop-filter + url(#lens) 位移      → @supports (backdrop-filter: url(#x)) 内启用
L2  Safari/主流:   backdrop-filter + 分层高光/阴影/噪点    → @supports (backdrop-filter: blur(1px))
L1  不支持 blur:   半透明实色（rgba .72~.86）+ 渐变 + 高光 rim（仍然好看，只是不「透」）
L0  用户关闭:      完全不透明、系统色背景、无 blur（无障碍/省电模式）
```

### 2.5 检测与「用户设置」设计

CSS 侧：
```css
/* 1) 能力检测 */
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { /* L2 */ }
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { /* L1 */ }

/* 2) 系统无障碍：Chrome/Edge 生效，Safari 无效果，保留无害 */
@media (prefers-reduced-transparency: reduce) { /* 降低玻璃 */ }
@media (prefers-reduced-motion: reduce) { /* 去形变，保留淡入淡出 */ }

/* 3) 应用内设置（Safari 唯一可靠路径）：根节点 data 属性 */
[data-glass="reduced"] .glass { --glass-alpha: .55; --glass-blur: 10px; }
[data-glass="opaque"]  .glass { backdrop-filter: none; background: var(--surface-opaque); }
[data-glass="opaque"]  .glass::before { display: none; }
```
JS 侧（参考 `useGlassPreferences`，见 3.5）：优先级 `用户显式设置 > prefers-reduced-transparency(若支持) > 设备性能分级(UA/内存/首次帧耗时采样) > 默认 full`。**一次设置写入本地偏好，并按家庭设置同步，保证跨设备一致**。

### 2.6 PWA 外壳必备项（iOS Safari / standalone）

| 项 | 做法 | 核验 |
|---|---|---|
| 视口铺满刘海 | `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">` | 【已验证】WebKit 官方 |
| safe area | `padding: env(safe-area-inset-top) ...`；Tab Bar 用 `padding-bottom: max(8px, env(safe-area-inset-bottom))`；内容底 padding `calc(64px + env(safe-area-inset-bottom))` | 【已验证】 |
| 独立模式 | `manifest.display: "standalone"`；`@media (display-mode: standalone)` 用于隐藏「安装」提示 | 【已验证，MDN/规范】 |
| 状态栏 | iOS 26+ 主屏 Web App 已废弃 `apple-mobile-web-app-status-bar-style`，`theme-color` 也不再作用于顶部区域；顶部颜色改由页面顶边 fixed 元素的 computed 背景色提供，系统据此收起顶部模糊。`black-translucent`（edge-to-edge）会让该机制整体失效，页面不要使用 | 【已验证，iOS 18 与 26+ 行为分界；机制见 [3D 与 PWA §4.5](./3d-and-pwa.md)】 |
| 底部安全区 | 键盘弹起时 Tab Bar 应隐藏/上移（`visualViewport` 监听）；输入框聚焦滚动 → 用 `scrollIntoView({block:'center'})` 或 fixed 底部按钮让位 | 【推测/经验，需真机】 |
| 滚动穿透 | `overscroll-behavior: none` 防止下拉刷新/橡皮筋影响悬浮栏 | 【已验证 CSS 属性】 |
| 点击高亮 | `-webkit-tap-highlight-color: transparent`；按钮 `touch-action: manipulation` 去掉 300ms 延迟 | 【已验证 CSS/事实标准】 |
| 图标/启动屏 | manifest 192/512 PNG + `apple-touch-icon` 180；启动屏用 `apple-touch-startup-image`（多尺寸）或接受系统生成 | 【已验证】 |
| 字体 | `-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "PingFang SC"`；正文 17px 起，输入框 **≥16px** 防 iOS 自动放大 | 【已验证/经验】 |

### 2.7 社区方案评估（参考，不建议直接依赖）

| 项目 | 评价 |
|---|---|
| [rdev/liquid-glass-react](https://github.com/rdev/liquid-glass-react)（React, MIT） | 最知名的 React 实现，SVG 位移 + 色散思路；**仅 Chromium/WebGL 路径保真**，Safari 退化；可作为代码参考，不建议作为核心依赖（体积、可控性）【已验证：仓库存在；Safari 表现=推测】 |
| [Specy/liquid-glass](https://github.com/Specy/liquid-glass) | WebGL 实现的玻璃折射示例，适合学习 shader 思路，非 UI 组件库【已验证：仓库存在】 |
| `simple-liquid-glass`（npm） | 小体积 CSS 方案，成熟度低【已验证：npm 页面存在】 |
| 结论 | 当前设计采用自研 `Glass` 基础组件与业务组件（第 3 节），CSS 变量可控、可降级、可 a11y；第三方库只作技术参考，不引入运行时依赖。 |

---

## 3. 参考实现配方

> 技术假设：React 18/19 + 纯 CSS（无 UI 库）。所有组件均可在 iOS Safari 26/27 独立 PWA 中运行；Chromium 自动增强。
> 只用了两种「层」：`--glass-*` 变量（设计 token）与 `.glass` 基类。

### 3.1 `glass.css`：设计 token + 玻璃基类（核心参考）

```css
/* ============ glass.css ============ */
:root {
  --sf: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui,
        "PingFang SC", "Helvetica Neue", sans-serif;

  /* 光学参数（regular 默认，暗色由 [data-theme="dark"] 覆盖） */
  --glass-blur: 20px;
  --glass-saturate: 180%;
  --glass-brightness: 1.05;
  --glass-fill-top: rgba(255, 255, 255, 0.16);
  --glass-fill-bottom: rgba(255, 255, 255, 0.06);
  --glass-fill-alpha: 0.10;
  --glass-specular: rgba(255, 255, 255, 0.72);
  --glass-rim: rgba(255, 255, 255, 0.20);
  --glass-edge-dark: rgba(0, 0, 0, 0.18);
  --glass-drop-1: 0 12px 32px -10px rgba(0, 0, 0, 0.42);
  --glass-drop-2: 0 2px 6px rgba(0, 0, 0, 0.16);
  --glass-noise: 0.035;

  --r-glass: 22px;
  --spring: cubic-bezier(0.34, 1.35, 0.64, 1); /* 近似 iOS 弹簧【推测，调参】 */
  --dur-fast: 160ms;
  --dur-base: 260ms;
  --dur-slow: 380ms;

  /* 系统表面（非玻璃内容层用） */
  --surface: #f2f2f7;
  --surface-elevated: #ffffff;
  --label: #1c1c1e;
  --label-2: rgba(60, 60, 67, 0.6);
}

:root[data-theme="dark"] {
  --glass-fill-top: rgba(255, 255, 255, 0.10);
  --glass-fill-bottom: rgba(255, 255, 255, 0.03);
  --glass-fill-alpha: 0.06;
  --glass-specular: rgba(255, 255, 255, 0.50);
  --glass-rim: rgba(255, 255, 255, 0.14);
  --glass-edge-dark: rgba(0, 0, 0, 0.45);
  --glass-drop-1: 0 14px 34px -10px rgba(0, 0, 0, 0.65);
  --surface: #000000;
  --surface-elevated: #1c1c1e;
  --label: #ffffff;
  --label-2: rgba(235, 235, 245, 0.6);
}

/* ---------- 玻璃基类：6 层结构 ---------- */
.glass {
  position: relative;
  isolation: isolate;                 /* 固定 backdrop root，避免祖先 filter 干扰 */
  border-radius: var(--r-glass);
  background:
    linear-gradient(180deg, var(--glass-fill-top), var(--glass-fill-bottom)),
    rgb(255 255 255 / var(--glass-fill-alpha));
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate))
    brightness(var(--glass-brightness));
  backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate))
    brightness(var(--glass-brightness));
  box-shadow:
    inset 0 1px 0 0 var(--glass-specular),   /* 顶部 specular 线 */
    inset 0 0 0 1px var(--glass-rim),        /* 整圈 rim */
    inset 0 -1px 0 0 var(--glass-edge-dark), /* 底部倒角变暗 */
    var(--glass-drop-1),
    var(--glass-drop-2);
}

/* rim 高光：1px 渐变环（顶部亮、两侧衰减、底部最弱） */
.glass::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1px;
  background:
    linear-gradient(180deg, var(--glass-specular), transparent 42%),
    linear-gradient(0deg, rgba(255, 255, 255, 0.08), transparent 34%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
          mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
          mask-composite: exclude;
  pointer-events: none;
  z-index: 2;
}

/* 噪点：消除大面积模糊的「塑料感」 */
.glass::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  opacity: var(--glass-noise);
  mix-blend-mode: overlay;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E");
  z-index: 1;
}

.glass > * { position: relative; z-index: 3; } /* 内容在伪元素之上 */

/* ---------- 变体 ---------- */
.glass[data-tone="clear"] {           /* 仅用于照片/视频/3D 之上 */
  --glass-blur: 10px;
  --glass-saturate: 130%;
  --glass-brightness: 1.02;
  --glass-fill-alpha: 0.04;
  --glass-rim: rgba(255, 255, 255, 0.30);
}
.glass__dim {                          /* clear 变体在亮背景上的 35% 压暗层 */
  position: absolute; inset: 0; border-radius: inherit;
  background: rgba(0, 0, 0, 0.35);
  z-index: 0; pointer-events: none;
}

/* ---------- 无障碍 / 降级 ---------- */
@media (prefers-reduced-transparency: reduce) { /* Chrome/Edge 生效 */
  .glass { --glass-blur: 8px; --glass-fill-alpha: 0.5; }
}
@media (prefers-reduced-motion: reduce) {
  .glass, .glass * { transition-duration: 1ms !important; animation-duration: 1ms !important; }
}
:root[data-glass="reduced"] .glass { --glass-blur: 10px; --glass-fill-alpha: 0.42; }
:root[data-glass="opaque"] .glass {
  -webkit-backdrop-filter: none; backdrop-filter: none;
  background: var(--surface-elevated);
  box-shadow: 0 0 0 1px var(--glass-rim), var(--glass-drop-2);
}
:root[data-glass="opaque"] .glass::before,
:root[data-glass="opaque"] .glass::after { display: none; }

@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass { background: rgb(255 255 255 / 0.86); }
  :root[data-theme="dark"] .glass { background: rgb(28 28 30 / 0.9); }
}
```

### 3.2 配方 A：玻璃卡片 `GlassCard.tsx`

```tsx
import type { CSSProperties, ReactNode } from "react";
import "./glass.css";

type Tone = "regular" | "clear" | "tinted";
type Props = {
  children: ReactNode;
  tone?: Tone;
  /** tint 颜色，仅 tone="tinted" 时使用，如 "255 149 0" */
  tint?: string;
  /** clear 变体在亮背景上是否加 35% 压暗层（HIG 建议） */
  dim?: boolean;
  interactive?: boolean;
  radius?: number;
  className?: string;
  style?: CSSProperties;
};

export function GlassCard({
  children, tone = "regular", tint, dim = false,
  interactive = false, radius, className = "", style,
}: Props) {
  const isTinted = tone === "tinted" && tint;
  return (
    <div
      className={`glass glass-card ${interactive ? "is-interactive" : ""} ${className}`}
      data-tone={tone}
      style={{
        ...(radius ? ({ "--r-glass": `${radius}px` } as CSSProperties) : null),
        ...(isTinted ? ({ background: `rgb(${tint} / 0.20)` } as CSSProperties) : null),
        ...style,
      }}
    >
      {tone === "clear" && dim && <span className="glass__dim" aria-hidden="true" />}
      <div className="glass-card__body">{children}</div>
    </div>
  );
}
```

```css
/* GlassCard 附加样式 */
.glass-card { padding: 16px; }
.glass-card__body { display: flex; flex-direction: column; gap: 10px; }
.glass-card.is-interactive {
  transition: transform var(--dur-fast) var(--spring), box-shadow var(--dur-base) ease;
  touch-action: manipulation;
  cursor: pointer;
}
.glass-card.is-interactive:active { transform: scale(0.975); }
.glass-card.is-interactive:focus-visible {
  outline: 2px solid rgb(0 122 255); outline-offset: 3px;
}
```

> 使用纪律（重要）：玻璃卡片只用于 **功能性/浮层场景**（3D 视图上的信息 HUD、悬浮摘要、空状态行动卡）；物品列表卡片改用 `--surface-elevated` 实色卡（HIG：内容层不用 Liquid Glass）。

### 3.3 配方 B：玻璃 Tab Bar `GlassTabBar.tsx`

```tsx
import { useEffect, useState } from "react";
import "./glass.css";
import "./glass-tabbar.css";

export type TabItem = { id: string; label: string; icon: React.ReactNode };
type Props = {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  /** 键盘弹起时自动隐藏，避免遮挡输入 */
  hideOnKeyboard?: boolean;
};

export function GlassTabBar({ items, value, onChange, hideOnKeyboard = true }: Props) {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (!hideOnKeyboard || !window.visualViewport) return;
    const vv = window.visualViewport;
    const onResize = () => setKeyboardOpen(vv.height < window.innerHeight - 120);
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, [hideOnKeyboard]);

  return (
    <nav
      className={`tabbar ${keyboardOpen ? "is-hidden" : ""}`}
      aria-label="主导航"
      style={{ paddingBottom: "max(10px, env(safe-area-inset-bottom))" }}
    >
      <div className="tabbar__glass glass" role="tablist">
        {items.map((it) => {
          const active = it.id === value;
          return (
            <button
              key={it.id}
              role="tab"
              aria-selected={active}
              className={`tabbar__item ${active ? "is-active" : ""}`}
              onClick={() => onChange(it.id)}
            >
              {active && <span className="tabbar__pill" aria-hidden="true" />}
              <span className="tabbar__icon" aria-hidden="true">{it.icon}</span>
              <span className="tabbar__label">{it.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
```

```css
/* glass-tabbar.css */
.tabbar {
  position: fixed;
  left: 0; right: 0; bottom: 0;
  z-index: 100;
  display: flex; justify-content: center;
  padding-inline: 16px;
  pointer-events: none;                 /* 让空白区域可点击下层 */
  transition: transform var(--dur-base) var(--spring), opacity var(--dur-fast) ease;
}
.tabbar.is-hidden { transform: translateY(120%); opacity: 0; }
.tabbar__glass {
  pointer-events: auto;
  --r-glass: 30px;                      /* 外圆角 30 */
  display: flex; gap: 4px;
  padding: 6px;                         /* → 内胶囊圆角 24（concentric） */
  width: min(100%, 420px);
  /* 原生 Tab Bar 更薄：模糊 24 + 填充更实，文字才清晰 */
  --glass-blur: 24px;
  --glass-fill-alpha: 0.14;
}
.tabbar__item {
  position: relative; flex: 1;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 3px; height: 52px;
  border: 0; background: none; cursor: pointer;
  color: var(--label-2);
  font: 500 10px/12px var(--sf);
  letter-spacing: 0.01em;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: color var(--dur-fast) ease;
  border-radius: 24px;                  /* 30 - 6 = 24 */
  z-index: 1;
}
.tabbar__item.is-active { color: var(--label); }
.tabbar__pill {                          /* 选中胶囊：略亮 + 内高光，随选中项滑动 */
  position: absolute; inset: 2px;
  border-radius: 22px;
  background: linear-gradient(180deg, rgba(255,255,255,.30), rgba(255,255,255,.10));
  box-shadow:
    inset 0 1px 0 rgba(255,255,255,.55),
    inset 0 0 0 1px rgba(255,255,255,.14),
    0 4px 10px -4px rgba(0,0,0,.30);
  z-index: -1;
  animation: pill-in var(--dur-base) var(--spring);
}
/* 真正的「滑动」请在父容器用 transform 驱动单个 pill（framer-motion layoutId 或自己算 offset），
   比每个 item 各自渲染 pill 更接近原生；此处示例取最简可用版本。 */
@keyframes pill-in { from { opacity: 0; transform: scale(.86); } to { opacity: 1; transform: none; } }
.tabbar__icon { font-size: 22px; line-height: 1; }
.tabbar__icon svg { width: 24px; height: 24px; display: block; }
.tabbar__item.is-active .tabbar__icon { animation: icon-pop var(--dur-base) var(--spring); }
@keyframes icon-pop { 0% { transform: scale(1); } 45% { transform: scale(1.12); } 100% { transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { .tabbar__pill, .tabbar__icon { animation: none !important; } }
```

> 原生细节：Tab Bar 图标 24–25px、标签 10px、总高约 49pt + 底部 safe area；**未选中态不要降太多不透明度**（原生约 60%，文字仍可读）；选中指示器是「有厚度的玻璃胶囊」而非纯色块。

### 3.4 配方 C：玻璃搜索栏 `GlassSearchField.tsx`

```tsx
import { useRef, useState } from "react";
import "./glass.css";
import "./glass-search.css";

type Props = {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  onSubmit?: (v: string) => void;
};

export function GlassSearchField({ value, onChange, placeholder = "搜索物品、柜子、位置", onSubmit }: Props) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={`search glass ${focused ? "is-focused" : ""}`} data-tone="regular">
      <span className="search__glyph" aria-hidden="true">
        {/* SF Symbol magnifyingglass 等价 SVG */}
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
          <path d="M16.5 16.5 21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </span>

      <input
        ref={inputRef}
        className="search__input"
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => { if (e.key === "Enter") onSubmit?.(value); }}
        aria-label="搜索"
      />

      {(value || focused) && (
        <button
          className="search__cancel"
          onClick={() => {
            if (value) { onChange(""); inputRef.current?.focus(); }
            else inputRef.current?.blur();
          }}
          aria-label={value ? "清除搜索" : "取消搜索"}
        >
          {value ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="10" fill="currentColor" opacity=".3" />
              <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          ) : "取消"}
        </button>
      )}
    </div>
  );
}
```

```css
/* glass-search.css */
.search {
  --r-glass: 999px;                    /* capsule：高度/2 */
  display: flex; align-items: center; gap: 8px;
  height: 44px; padding: 0 12px;
  --glass-blur: 18px;
  --glass-fill-alpha: 0.14;
  transition: transform var(--dur-base) var(--spring), box-shadow var(--dur-base) ease;
}
.search.is-focused { transform: scale(1.012); }        /* 聚焦轻微放大，不放大字号 */
.search__glyph { color: var(--label-2); display: flex; flex: none; }
.search__input {
  flex: 1; min-width: 0; height: 100%;
  border: 0; outline: 0; background: transparent;
  font: 400 17px/22px var(--sf);                       /* ≥16px 防 iOS 缩放 */
  color: var(--label);
  -webkit-appearance: none; appearance: none;
}
.search__input::placeholder { color: var(--label-2); }
.search__input::-webkit-search-cancel-button { display: none; } /* 用自绘取消按钮 */
.search__cancel {
  flex: none; border: 0; background: transparent;
  color: rgb(0, 122, 255);
  font: 400 16px/20px var(--sf);
  padding: 4px 2px; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  animation: cancel-in var(--dur-fast) var(--spring);
}
@keyframes cancel-in { from { opacity: 0; transform: translateX(6px); } to { opacity: 1; transform: none; } }
.search:focus-within {
  box-shadow:
    inset 0 1px 0 var(--glass-specular),
    inset 0 0 0 1.5px rgb(0 122 255 / .55),   /* 聚焦环：系统蓝 */
    inset 0 -1px 0 var(--glass-edge-dark),
    var(--glass-drop-1);
}
@media (prefers-reduced-motion: reduce) {
  .search, .search__cancel { transition: none; animation: none; }
}
```

### 3.5 配方 D（附）：`useGlassPreferences` —— 玻璃强度/无障碍状态

```ts
import { useEffect, useState } from "react";

export type GlassLevel = "full" | "reduced" | "opaque";

const canReduceTransparency =
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches === true;

export function useGlassPreferences() {
  const [level, setLevel] = useState<GlassLevel>(() => {
    const saved = localStorage.getItem("glass:level") as GlassLevel | null;
    if (saved) return saved;
    // 系统无障碍优先（仅 Chrome/Edge 会为 true）；Safari 恒为 false
    return canReduceTransparency ? "reduced" : "full";
  });
  const [reduceMotion, setReduceMotion] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );

  useEffect(() => {
    document.documentElement.dataset.glass = level;
    localStorage.setItem("glass:level", level);
    // 偏好同步由设置层处理：本地即时生效，写入家庭外观设置后跨设备一致。
  }, [level]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const cb = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
    mq.addEventListener("change", cb);
    return () => mq.removeEventListener("change", cb);
  }, []);

  return { level, setLevel, reduceMotion };
}
```

---

## 4. 「像原生、不像廉价毛玻璃」的细节清单

### 必须做到（缺一项就掉档）
1. **顶部 1px 高光 + 底部暗边**：光从上方来，玻璃有厚度。只有一层 `rgba(255,255,255,.2)` 边框 = 廉价。
2. **填充是渐变，不是均匀色**：顶部亮、底部暗（`linear-gradient(180deg, .16 → .06)`）。
3. **模糊之外必须提饱和 + 微提亮**：`saturate(180%) brightness(1.05)`；只做 blur 会发灰、发脏。
4. **外阴影多层、低不透明度、大负 spread**：`0 12px 32px -10px rgba(0,0,0,.42)` + 近距小阴影；单层大黑阴影 = 网页 PPT 感。
5. **几何同心**：`内圆角 = 外圆角 − padding`；胶囊控件用 `border-radius: 999px`；Tab Bar 30/24。
6. **文字对比度**：玻璃上主文字用 `--label`（近纯黑/纯白），次级用 60% 不透明度；不要用 30% 灰在玻璃上（HIG 明确：过淡的标签在材质上不可读）。
7. **噪点**：3%–5% `overlay` 噪点，消除「均匀塑料膜」；注意别用大颗粒（scale 1:1 的 160×160 tile）。
8. **只给功能层用玻璃**：内容层（列表/表单/正文）用实色 surface。玻璃泛滥 = 廉价的第一成因（HIG 原话：overusing 会分散对内容的注意）。
9. **数量预算**：同屏 backdrop-filter ≤ 3 层；列表项禁止。
10. **交互反馈**：按钮 `active` 时 `scale(.97)`（160ms）+ 高光增强；Tab 选中 pill 弹性位移（260ms，轻微过冲）；不要用线性 ease。
11. **暗色模式单独调参**：暗色下降低填充 alpha、提高 rim 亮度、加深外阴影；不能复用亮色变量。
12. **safe area / 独立模式**：Tab Bar 与 home indicator、导航与灵动岛/状态栏正确避让；`viewport-fit=cover`。

### 加分项（原生感的来源）
13. **滚动边缘效果**：内容滚到顶栏下方时，顶栏后方出现「模糊 + 渐隐」过渡（用 sticky 渐变遮罩 + blur 组合），而不是硬切。
14. **轻量色散/折射暗示**：Chromium 下 `@supports` 内加 `backdrop-filter: url(#lens)`（位移 8–20px、只作用于边缘带），Safari 回退。
15. **材质出现/消失用 materialize**：不做简单 fade，用 `blur 0→半径 + scale .96→1 + opacity` 的合成（250ms），并且只在出现时用（滚动中不触发）。
16. **方向性光照一致**：同界面所有玻璃高光都在顶部/左上、阴影在右下；不要各组件光照方向不一。
17. **Tint 克制**：只在主 CTA / 选中态使用品牌 tint，透明度 15%–25%，不要整块染色。
18. **Sheet 顶部手柄 + 内容从玻璃下穿过**：底部 Sheet 用 34×5 圆角手柄、玻璃头部 44px，内容滚动时头部保持玻璃。
19. **数字/标题排版**：大标题 34pt bold、左对齐、`letter-spacing: -0.02em`；iOS 26 起关键场景加粗左对齐。
20. **系统蓝聚焦环**：输入框聚焦用系统蓝 `rgb(0,122,255)` 1.5px，而不是品牌色（iOS 惯例）。

### 反模式（应避免）
- 玻璃上叠玻璃（玻璃卡片里再放玻璃按钮/玻璃输入框）；HIG 明确避免嵌套/拥挤。
- `backdrop-filter: blur(40px)` 大面积铺满全屏（性能 + 视觉都糊）。
- 纯白 8% 填充 + 0 边框 + 单层阴影 → 典型的「毛玻璃 UI Kit」廉价感。
- 对 `backdrop-filter` 做 transition/animation。
- 在 3D canvas 上堆多层 backdrop-filter。
- 用第三方字体/图标混搭 SF/SF Symbols 的度量（图标统一 24px 网格、1.5–2px 线宽、圆头端点）。

---

## 5. 当前设计中的玻璃边界

1. **单一材质实现**：`glass.css` 是玻璃材质的唯一实现，基础组件只消费 token，不各自复制模糊、填充、rim 与阴影参数；第三方玻璃库不作为运行时依赖。
2. **视觉 token 单一来源**：`--glass-*` 与 `--r-glass` 即视觉规范；设计文档引用变量名而不是散落色值，主题与玻璃档位只改变量。
3. **外观偏好**：`glassLevel` 取 `full` / `reduced` / `opaque`，默认 `full`；偏好按家庭共享保存，登录后下发、由壳层应用到根节点。它对应 iOS 27 透明度滑杆的语义，但值与系统滑杆不自动同步。
4. **3D 柜内 HUD**：3D canvas 上是强视觉背景，但当前 HUD 采用半透明实色 + rim + 噪点，不叠加 `backdrop-filter`；这不降低 3D 分辨率、抗锯齿或阴影，只避免 canvas 合成读回与额外模糊成本。
5. **性能验证**：同屏 backdrop-filter ≤3 层、列表项不使用模糊、不对 filter/blur 做动画；性能结论以 `ops test --profile e2e` 的画质/结构检查与目标设备遥测为准，不以低电量信号自动降档（Safari 无通用 Battery API）。
6. **评审关注点**：新增玻璃元素需回答“是否功能层、同屏第几层、降级后是什么、在亮/暗/高对比/降低透明度下是否可读”。

---

## 6. 关键事实核验表

| 事实 | 结论 | 核验/来源 |
|---|---|---|
| iOS 26 引入 Liquid Glass，作为功能层材质 | 是 | 已验证 · WWDC25 219 / HIG Materials |
| 存在 regular / clear 两个变体；clear 用于强视觉背景，亮背景加 35% 压暗 | 是 | 已验证 · HIG Materials |
| 内容层不应使用 Liquid Glass | 是 | 已验证 · HIG Materials |
| 同心几何：内圆角 = 外圆角 − padding；胶囊 = 高/2 | 是 | 已验证 · WWDC25 356 |
| 同屏玻璃效果数量影响性能（原生） | 是 | 已验证 · SwiftUI Applying Liquid Glass |
| iOS 27 加入系统级透明度滑杆 + 深度/可读性修正 | 是（媒体） | 已验证·媒体 · TOI / Yahoo / PCMag；Apple 官方细节以官方为准 |
| Apple 提供官方 Web Liquid Glass API | 否 | 推测（检索未见） |
| CSS WG 已有 liquid glass 提案（offset/falloff）但未落地 | 提案存在/未落地 | 已验证·Issue #12316；未落地=推测 |
| `backdrop-filter: url(#svgFilter)` Safari 可用 | **否**（加速滤镜不支持 SVG filter） | 已验证 · WebKit Bug 297770（Simon Fraser） |
| Chromium 支持 `backdrop-filter: url()` | 是 | 已验证 · html-in-canvas 实测说明 |
| Safari/iOS Safari 支持 `prefers-reduced-transparency` | **否**（至 27.2） | 已验证 · caniuse |
| Safari 支持 `prefers-reduced-motion` | 是 | 已验证 · MDN |
| `viewport-fit=cover` + `env(safe-area-inset-*)` 是 iOS PWA 全屏正确姿势 | 是 | 已验证 · WebKit blog（长期稳定） |
| `backdrop-filter` 受 backdrop root / 祖先 filter 影响 | 是（规范） | 已验证·规范；Safari 具体行为需实测 |

---

## 7. 公开资料未给出结论的边界

1. **iOS 27 透明度滑杆的系统值**：第三方 PWA 无法读取该值，`prefers-color-scheme` 之外没有可用的系统信号；当前只能应用内自管，无法声明“跟随系统滑杆”。
2. **iOS 27.2 之后的 Safari 是否加入 `prefers-reduced-transparency`**：caniuse 对 TP 版本未给结论；需真机 `matchMedia` 实测，代码同时保留应用内开关。
3. **WebKit 是否修复 backdrop-filter 的 SVG filter 限制**：Bug 245510 / 297770 均未关闭；设计不可依赖，需持续复查。
4. **iPhone 12 / SE 上的真实性能预算**：同屏 ≤3 层、模糊 12–20px 是经验值，需在真机 PWA standalone 模式跑帧率测试；软件渲染与桌面浏览器不能替代。
5. **3D canvas 上 backdrop-filter 的可行性**：`<canvas>` 作为背景时 WebKit 的采样行为/成本需原型实测（可能读回纹理导致卡顿）；当前设计已选择不叠加。
6. **触觉反馈**：Safari 无通用 Web Haptics API；玻璃按压“手感”只能靠视觉 + `:active` 动画补偿；iOS 27 Safari 是否新增触觉接口公开资料未给出结论。
7. **SF Pro / SF Symbols 的 Web 授权**：系统字体栈可避免授权问题，但无法保证 Android/桌面 Windows 的一致性；图标自绘 SVG 24px 网格，不嵌入 SF Symbols 字体。

---

## 8. 参考链接清单（按可信度分组）

### Apple 官方（一手，优先）
- HIG · Materials（Liquid Glass regular/clear、35% dimming、禁止内容层）：https://developer.apple.com/design/human-interface-guidelines/materials
- WWDC25 · Meet Liquid Glass（lensing、materialize、动效物理）：https://developer.apple.com/videos/play/wwdc2025/219/
- WWDC25 · Get to know the new design system（同心形状、排版、颜色、控件）：https://developer.apple.com/videos/play/wwdc2025/356/
- Adopting Liquid Glass（scroll edge effect、控件、图标、无障碍）：https://developer.apple.com/documentation/TechnologyOverviews/adopting-liquid-glass
- SwiftUI · Applying Liquid Glass to custom views（tint/interactive/container/morph/性能）：https://developer.apple.com/documentation/swiftui/applying-liquid-glass-to-custom-views
- SwiftUI · glassEffect(_:in:)：https://developer.apple.com/documentation/swiftui/view/glasseffect(_:in:)
- SwiftUI · GlassEffectContainer：https://developer.apple.com/documentation/swiftui/glasseffectcontainer
- HIG · Tab bars / Toolbars / Search fields / Sheets / Color：
  - https://developer.apple.com/design/human-interface-guidelines/tab-bars
  - https://developer.apple.com/design/human-interface-guidelines/toolbars
  - https://developer.apple.com/design/human-interface-guidelines/search-fields
  - https://developer.apple.com/design/human-interface-guidelines/sheets
  - https://developer.apple.com/design/human-interface-guidelines/color
- WWDC26 · Platforms State of the Union（设计 refinements 上下文）：https://developer.apple.com/videos/play/wwdc2026/102/

### iOS 27 事实（媒体）
- Times of India 透明度滑杆、深度/可读性、侧栏与图标变化：https://timesofindia.indiatimes.com/technology/tech-news/apple-gives-liquid-glass-a-do-over-at-wwdc-2026-adds-a-transparency-slider-in-ios-27-and-macos-golden-gate/articleshowprint/131593381.cms
- Yahoo Tech 5 biggest Liquid Glass changes in iOS 27 / macOS 27：https://tech.yahoo.com/ai/apple-intelligence/articles/5-biggest-liquid-glass-changes-174027965.html
- PCMag iOS 27 Liquid Glass slider：https://uk.pcmag.com/ios/166193/not-fan-of-liquid-glass-youll-love-new-ios-27-slider-apple-event

### Web 平台与规范（关键约束）
- WebKit Bug 297770（加速滤镜不支持 SVG filter，Simon Fraser 评论）：https://bugs.webkit.org/show_bug.cgi?id=297770
- WebKit Bug 245510（backdrop-filter: url() + feDisplacementMap 不支持）：https://bugs.webkit.org/show_bug.cgi?id=245510
- CSS WG Issue #12316（Liquid Glass CSS 提案 offset/falloff）：https://github.com/w3c/csswg-drafts/issues/12316
- W3C 邮件列表原文：https://lists.w3.org/Archives/Public/public-css-archive/2025Jun/0348.html
- caniuse · prefers-reduced-transparency（Safari 不支持）：https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency
- MDN · backdrop-filter：https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter
- MDN · prefers-reduced-motion：https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
- WebKit Blog · Designing Websites for iPhone X（safe-area / viewport-fit 原始出处）：https://webkit.org/blog/7929/designing-websites-for-iphone-x/
- CSS Filter Effects 2 · backdrop root：https://drafts.fxtf.org/filter-effects-2/#backdrop-root

### 社区实现（技术与库）
- html-in-canvas · Liquid Glass in CSS & WebGL（CSS/WebGL 两条路、Chromium-only url()、GLSL 要点）：https://html-in-canvas.dev/liquid-glass-effect/
- rdev/liquid-glass-react（React 实现，参考为主）：https://github.com/rdev/liquid-glass-react
- Specy/liquid-glass（WebGL 折射示例）：https://github.com/Specy/liquid-glass
- simple-liquid-glass（npm，小体积 CSS 方案）：https://socket.dev/npm/package/simple-liquid-glass

---

## 9. 边界与相关文档

当前设计把 Liquid Glass 限制在功能层，并以 `full`/`reduced`/`opaque` 三档、同屏 ≤3 层和 3D HUD 不叠加模糊为边界；具体 token、组件与页面规格以[设计系统](../design/03-design-system.md)、[视觉方向](../design/02-visual-directions.md)与[交互规格](../design/04-interaction-spec.md)为准。本文的原生事实与 Web 近似只作为这些设计的参考，不反向约束当前设计。
