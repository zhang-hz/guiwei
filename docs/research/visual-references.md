# 视觉参考与命名

> 定位：iOS 原生视觉规格、微缩沙盘案例与命名资料的外部事实研究。本文回答“原生规格如何量化、沙盘感从哪里来、三个视觉方向与命名候选各是什么”，为视觉设计提供参考；它不定义当前设计系统，当前方向、token 与组件以[视觉方向](../design/02-visual-directions.md)与[设计系统](../design/03-design-system.md)为准。
>
> 项目语境：家庭收纳管理 PWA（iOS 26+，iPhone 为主，iPad/桌面自适应）；产品基调为苹果原生 + 微缩模型沙盘感的液态玻璃；柜体级 3D 为无贴图 clay 风格；面向中国家庭。
>
> 标注约定：【已验证】= 有 Apple 官方 / 权威来源支持；【推测】= 经验判断或交叉推断，需真机/设计稿核对。
> 配套文档：[`liquid-glass.md`](./liquid-glass.md)（材质与 Web 实现）、[`3d-and-pwa.md`](./3d-and-pwa.md)（外部 3D 方案与平台能力）、[`scan-import-apps.md`](./scan-import-apps.md)（外部扫描能力）。
> 链接清单见第 6 节。

---

## 0. 核心结论

1. **把「iOS 规格」变成可复制的 token 表**：字号用 HIG 的 11 级体系（17 正文 / 11 最小），safe area 用机型表（灵动岛机 59+34pt，刘海机 47+34pt），系统色用 iOS 26 统一色的 RGB 值（systemBlue 已从 #007AFF 变为 **#0088FF**），其余尺寸做「设计稿量取 + 真机截图」二次校准。
2. **沙盘感的来源不是模型细节，而是光照 + 材质 + 尺度**：单方向柔和主光（左上 45°）+ 大面积柔光环境 + 无贴图单色 clay 材质（粗糙度高、无高光锐点）+ 微缩比例暗示（低视角、浅景深、接触阴影、桌面上「底座」边缘）。
3. **玻璃与沙盘的关系是「玻璃是取景框，沙盘是被看的东西」**：玻璃只出现在框（Tab Bar/顶栏/Sheet/HUD），3D 沙盘永远在玻璃下面、不被玻璃元素遮挡主体；两者共用同一光源方向（玻璃高光也在左上）。
4. **三个视觉方向**：A 暖瓷（当前默认）、B 冷光 Studio（清透模式 / iPad 与桌面备选）、C 暮色 Dusk（深色模式基础）。三套方向只用「背景色 + clay 主色 + 强调色 + 光照强度 + 玻璃强度」五项区分，组件结构完全一致。
5. **命名资料**：产品名为「归位 · GUIWEI」；「归格 / Tuck」作为正式商标候选，保留「归位」作为 slogan 语义。备选「一格 / Nook」「拾间 / Stow」。
6. **微文案按 iOS 中文习惯**：动词开头、不用感叹号、不卖萌、错误文案给「下一步」；中文用「你」不用「您」；按钮 2–4 字；数字与中文间空格；句末用全角句号，省略号用「…」。

---

## 1. iOS 26/27 原生 UI 可量化规格（Web 复刻用）

> 说明：iOS 里 1pt = 1 CSS px（@3x 屏上 3 设备像素）。Web 直接按 pt 数值写 px，系统字体栈自动取 SF，视觉误差主要来自字体渲染（macOS/iOS 的 SF 与 Windows 字体不同），**最终以 iPhone 真机截图叠加比对为准**。

### 1.1 状态栏 / safe area（按机型，竖屏 pt）【已验证】

| 机型族 | safe area 顶部（含状态栏/刘海/灵动岛） | 底部（Home Indicator） | 典型机型 |
|---|---|---|---|
| Home 键机型 | 20 | 0 | iPhone 8 / SE 2 / SE 3 |
| 刘海机型（早期） | 44 | 34 | iPhone X / XS / XR / 11 Pro |
| 刘海机型（11–16e） | 47–50 | 34 | iPhone 11 / 12 / 13 / 14 / 16e（12 mini、13 mini 为 50） |
| **灵动岛机型** | **59** | **34** | iPhone 14 Pro 起，含 15 / 16 / 17 全系 |
| iPhone Air | 62 | 34 | iPhone Air |

来源：Screen Specs 机型表（数据来自 App Store 应用内目录）【已验证：[burakkose.me](https://burakkose.me/apps/screen-specs/iphone-safe-area-insets/)】。
Web 用法：`padding-top: env(safe-area-inset-top)`，但**不要假设 59**，以 `env()` 为准；测试至少覆盖「灵动岛 / 刘海 / 无刘海」三档。桌面/Android 浏览器 `env()` 为 0，用 `max(44px, env(...))` 兜底设计稿一致性【推测，建议】。

### 1.2 字号体系（iOS 默认 Dynamic Type，pt / 行高）【已验证：HIG Typography】

| Text Style | 字号 | 行高 | 字重 | 加粗（Emphasized）时 |
|---|---|---|---|---|
| Large Title | 34 | 41 | Regular | Bold |
| Title 1 | 28 | 34 | Regular | Bold |
| Title 2 | 22 | 28 | Regular | Bold |
| Title 3 | 20 | 25 | Regular | Semibold |
| Headline | 17 | 22 | Semibold | Semibold |
| Body | 17 | 22 | Regular | Semibold |
| Callout | 16 | 21 | Regular | Semibold |
| Subheadline | 15 | 20 | Regular | Semibold |
| Footnote | 13 | 18 | Regular | Semibold |
| Caption 1 | 12 | 16 | Regular | Medium |
| Caption 2 | 11 | 13 | Regular | Semibold |

- iOS 默认正文 **17pt**，最小可读 **11pt**（HIG 明示）【已验证】。
- 字重建议：只用 **Regular / Medium / Semibold / Bold**，避免 Ultralight / Thin / Light（HIG 明示，小字尤其不可读）【已验证】。
- 字距（tracking/tracking 为负，字号越大越负）【推测：按 SF 光学尺寸经验值，HIG 有 Tracking values 表，建议从该表抄】：
  - 34pt：`letter-spacing: -0.4px`（≈ -0.012em）
  - 28pt：`-0.3px`；22pt：`-0.25px`；20pt：`-0.2px`
  - 17pt：`-0.15px`（≈ -0.009em）；15pt：`-0.1px`
  - 13pt / 11pt：`0`～`+0.05px`
- Web 落地：正文用 17px/22px，Tab 标签 10px，按钮 17px；**输入框 ≥16px** 防 iOS 自动放大。

### 1.3 导航栏（Nav Bar）【部分推测，需设计稿量取】

| 形态 | 高度 | 标题 | 说明 |
|---|---|---|---|
| 内联标题（Inline） | 44pt（不含状态栏） | Title2 22pt Semibold，居中 | 标准工具/内容页 |
| 大标题（Large Title） | 约 96pt（44 导航 + 52 大标题区，不含状态栏） | Large Title 34pt Bold，左对齐，随滚动折叠为内联 | 首页/柜子列表页 |
| 大标题滚动 | 折叠阈值约 52pt；折叠时透明度/模糊渐显 | — | 用 IntersectionObserver 或 scroll 位置驱动 |
| 返回按钮 | 高 44pt，图标 17–20pt，文字 17pt | — | 玻璃胶囊/hover 态可选 |

【推测】"96pt"为设计稿通行值，iOS 26 浮动/玻璃导航栏可能有 ±4pt 变化；可在 Figma 的 iOS 26 官方 UI Kit 上量取后写 token。
Web 实现：顶栏 `min-height: 44px`，大标题区 `padding-top: 4px; height: 52px`；滚动时用 0→1 插值折叠；顶栏背景用 `scroll edge effect`（blur + 顶部渐变）而不是硬背景。

### 1.4 Tab Bar（iOS 26 起为「浮动胶囊」，Web 复刻重点）【结合已验证结构 + 推测尺寸】

| 属性 | 值 | 核验 |
|---|---|---|
| 形态 | 浮动胶囊（左右留 16pt 边距，悬浮在内容上方），可随滚动「最小化」 | 【已验证】iOS 26 系统 Tab Bar 为浮动胶囊（WWDC25）；具体最小化交互=【推测】 |
| 内容高度（非最小化） | 约 56–62pt（经典 Tab Bar 为 49pt） | 【推测】需截图量取 |
| 图标 | SF Symbols，24–25pt；线宽与字重匹配 | 【已验证：HIG Iconography/Tab bars 惯例】数值 24-25 为【推测】 |
| 标签 | 10pt（SF Pro Text Medium），选中态为同色，未选中约 60% 不透明度 | 10pt 【已验证：HIG 典型值】；60% 为【推测】 |
| 底部间距 | `env(safe-area-inset-bottom)`（灵动岛机 34pt）之上再留 8–10pt | 【已验证】safe area |
| 外/内圆角 | 外 30pt，选中胶囊 24pt（padding 6pt）＝同心公式 | 【已验证：concentric 规则】数值为设计选择 |
| 选中指示器 | 玻璃胶囊，随选中项弹性滑动（260ms，轻微过冲） | 【推测：参考 iOS 动效，需真机比对】 |
| 内容区底部 padding | `calc(64px + env(safe-area-inset-bottom))` | 建议值 |

### 1.5 搜索栏（Search Field）【部分推测】

| 属性 | 值 | 核验 |
|---|---|---|
| 高度 | 经典 UISearchBar 36pt；iOS 26 玻璃搜索栏更大，建议 **44pt** | 36pt【已验证·UIKit 惯例】；44pt【推测】 |
| 形状 | 胶囊（radius = 高/2） | 【已验证：capsule 形状规则】 |
| 字号 | 17pt；占位符用 `secondaryLabel`（亮色 rgba(60,60,67,.6) / 暗色 rgba(235,235,245,.6)） | 【推测：沿用 iOS 18 值】 |
| 聚焦行为 | 聚焦后右侧「取消」出现、输入区轻微扩展；键盘弹起时 Tab Bar 隐藏 | 【推测：参考 iOS 搜索栏行为】 |
| 图标 | SF Symbol `magnifyingglass` 17pt，颜色 secondaryLabel | 【已验证：SF Symbols 存在】 |

### 1.6 Sheet（底部卡片）【部分推测】

| 属性 | 值 | 核验 |
|---|---|---|
| 经典 Sheet 圆角 | 10pt（iOS 13–18） | 【推测：UIKit 默认，未逐版本核实】 |
| iOS 26 玻璃 Sheet 圆角 | 约 28–34pt（视觉明显更圆，需截图量取） | 【推测】 |
| 抓手（Grabber） | 36 × 5pt，圆角 2.5pt，居中，距顶 5pt | 【推测：UIKit 默认值】 |
| 头部高度 | 44–56pt（含标题/关闭按钮） | 【推测】 |
| 背景 | regular 玻璃 + 顶部 1px 高光；内容可透过边缘感知 | 【已验证：材质规则见 liquid-glass.md】 |
| 高度档位 | .medium（约 50% 屏高）/ .large（全屏）；自适应用 detent | 【已验证：UISheetPresentationController 概念】 |

### 1.7 按钮与控件尺寸【已验证最小点击目标，其余推测】

| 控件 | 高度 | 说明 |
|---|---|---|
| **最小可点击目标** | **44 × 44pt** | 【已验证：HIG pointer/touch 目标规范】 |
| 小按钮（compact） | 28–34pt | 【推测】 |
| 常规按钮 | 44pt，胶囊，左右 padding 16–20pt，字号 17pt Semibold | 【推测】 |
| 大按钮（prominent CTA） | 50pt | 【推测】 |
| Extra Large（iOS 26 新增控件尺寸） | 56–60pt | 【推测：Adopting Liquid Glass 提到控件新增 extra-large 尺寸选项，具体值需量取】 |
| 开关（Toggle） | 51 × 31pt | 【已验证：UIKit 默认】 |
| 图标按钮 | 44 × 44pt 热区，图标 17–24pt | 【推测/规范组合】 |
| 控件圆角 | 胶囊（高/2）或 12–16pt | 【已验证：capsule/concentric 规则】 |

### 1.8 间距与栅格（参考 token）【推测：设计惯例，需设计稿确认】

| token | 值 | 用途 |
|---|---|---|
| 页面左右边距 | 16pt（紧凑 20pt） | 内容对齐；玻璃浮层左右 16pt |
| 4pt 基准栅格 | 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 | 全部尺寸取 4 的倍数 |
| 卡片内 padding | 16pt；组内 gap 10–12pt | 物品卡、柜格卡 |
| 列表行最小高 | 44pt；双行 60–72pt | 设置、物品列表 |
| 分区间距 | 24–32pt | 首页 section |
| 圆角层级 | 8 / 12 / 16 / 22 / 28 / 34 / capsule | 小徽标/缩略图/卡片/玻璃面板/Sheet |
| 同心公式 | 子圆角 = max(0, 父圆角 − 间距) | 【已验证：WWDC25 356】 |
| 留白比例 | 内容区「60% 内容 / 30% 负空间 / 10% 装饰」；3D 场景单屏主体占 45–60% | 沙盘构图建议 |

### 1.9 系统色（iOS 26「统一系统色」RGB，light / dark）【已验证：HIG Color 规格图注】

> iOS 26 起 Apple 统一了各平台系统色（HIG 称 "unified system colors"），**systemBlue 等值已与 iOS 18 不同**。HIG 同时明确：文档色值仅供设计参考，运行时可能微调，**不要硬编码**——Web 侧只能硬编码，因此建议把下表作为 token 初值并随 iOS 大版本复核。

| 颜色 | Light（R,G,B / HEX） | Dark（R,G,B / HEX） | 用途建议 |
|---|---|---|---|
| Blue（主强调） | 0,136,255 / `#0088FF` | 0,145,255 / `#0091FF` | 主按钮、链接、聚焦环 |
| Green | 52,199,89 / `#34C759` | 48,209,88 / `#30D158` | 成功、已归位 |
| Red | 255,56,60 / `#FF383C` | 255,66,69 / `#FF4245` | 删除、错误 |
| Orange | 255,141,40 / `#FF8D28` | 255,146,48 / `#FF9230` | 提醒、待处理 |
| Yellow | 255,204,0 / `#FFCC00` | 255,214,0 / `#FFD600` | 警示、快到期 |
| Pink | 255,45,85 / `#FF2D55` | 255,55,95 / `#FF375F` | 分类标签备选 |
| Purple | 203,48,224 / `#CB30E0` | 219,52,242 / `#DB34F2` | 分类标签 |
| Indigo | 97,85,245 / `#6155F5` | 109,124,255 / `#6D7CFF` | 分类标签 |
| Teal | 0,195,208 / `#00C3D0` | 0,210,224 / `#00D2E0` | 分类标签 |
| Cyan | 0,192,232 / `#00C0E8` | 60,211,254 / `#3CD3FE` | 分类标签 |
| Mint | 0,200,179 / `#00C8B3` | 0,218,195 / `#00DAC3` | 分类标签 |
| Brown | 172,127,94 / `#AC7F5E` | 183,138,102 / `#B78A66` | 木质/家居分类 |

**Increased Contrast（增强对比度）变体**（HIG 同页提供，可读到的公开值）【已验证】：
Light：Red `#E9152D`、Pink `#E7124D`、Purple `#B02FC2`、Teal `#008198`、Yellow `#A16A00`；Dark 示例 Purple `#EA8DFF`。其余颜色建议直接从 HIG Color 页取三套值或使用「加深/提高亮度」规则近似。

**背景/文本语义色（沿用 iOS 18 体系，iOS 26 未逐值核实）**【推测】：

| token | Light | Dark | 用途 |
|---|---|---|---|
| label | `#000000` | `#FFFFFF` | 主文本 |
| secondaryLabel | `rgba(60,60,67,.60)` | `rgba(235,235,245,.60)` | 次要文本/Tab 未选中 |
| tertiaryLabel | `rgba(60,60,67,.30)` | `rgba(235,235,245,.30)` | 占位/禁用 |
| separator | `rgba(60,60,67,.29)` | `rgba(84,84,88,.65)` | 分隔线 |
| systemBackground | `#FFFFFF` | `#000000` | 页面底 |
| secondarySystemBackground | `#F2F2F7` | `#1C1C1E` | 卡片/内容层（**非玻璃**） |
| tertiarySystemBackground | `#FFFFFF` | `#2C2C2E` | 卡片内嵌层 |
| systemGray（1–6） | `#8E8E93` `#AEAEB2` `#C7C7CC` `#D1D1D6` `#E5E5EA` `#F2F2F7` | `#8E8E93` `#636366` `#48484A` `#3A3A3C` `#2C2C2E` `#1C1C1E` | 灰阶/骨架屏 |

> HIG 颜色使用纪律【已验证】：同色不同义要避免；自定义色必须提供 light/dark/increased-contrast 三套；**Liquid Glass 默认无固有颜色**，取背景色；上色要克制，主 CTA 用背景上色（stained glass），文字/图标上色只用于状态强调；大面积彩色背景时 Tab Bar/工具栏用单色（monochrome）。

### 1.10 SF 字重、字距与 Web 字体栈【已验证原则 + 推测映射】

- 字体：iOS 系统字体为 **SF Pro**；HIG 明确「**不要在 App 内嵌系统字体**」，用 API 取【已验证】。Web 同理：用系统字体栈，不要打包 SF Pro 字体文件（授权风险 + 体积）。
- 字体栈（参考）：
  ```css
  --sf: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display",
        system-ui, "PingFang SC", "Helvetica Neue", Arial, sans-serif;
  ```
- 字重：优先 400 / 500 / 600 / 700；标题用 700（Large Title）或 600（Title2/3）；正文 400。
- 字距：见 1.2；另有规则【推测】：同界面只用一套字距规则，中文不加字距（PingFang 已含），只对拉丁/数字加；数字场景用 `font-variant-numeric: tabular-nums`（列表数字对齐）。
- SF Symbols 对应 Web：自绘 SVG 统一 24×24 网格、1.5–2px 线宽、圆头端点；**不要**把 SF Symbols 字体嵌进网页（授权）【已验证：Apple 字体/SF Symbols 授权仅限 Apple 平台 App，网页嵌入不合规——链接见 6 节】。

### 1.11 动效时长参考（glass 与沙盘统一）【推测：需真机调参】

| 场景 | 时长 | 缓动 |
|---|---|---|
| 按钮按下/抬起 | 120–160ms | `cubic-bezier(.34,1.35,.64,1)`（轻微过冲） |
| Tab 选中指示器滑动 | 240–280ms | 同上（弹簧感） |
| 玻璃浮层出现（materialize） | 220–280ms | blur 0→半径 + scale .96→1 + opacity |
| Sheet 升起 | 320–400ms | 弹簧/阻尼 |
| 页面转场 | 300–380ms | 系统式左右滑/淡入 |
| 沙盘镜头移动 | 500–800ms | ease-out（惯性收尾） |
| `prefers-reduced-motion` | 全部降为 ≤1ms 或纯透明度 | — |

---

## 2. 三个视觉方向

> 三个方向共用同一套组件与玻璃 token（见 liquid-glass.md 的 `glass.css`），差异只在「背景色 + clay 主色 + 强调色 + 光照强度 + 玻璃强度」五项。当前默认方向为暖瓷；方向切换只改变量，不改组件结构。

### 方向 A · 暖瓷 Warm Porcelain（默认）

| 维度 | 规格 |
|---|---|
| 关键词 | 晨光、奶油陶土、微缩模型屋、瓷釉玻璃 |
| 背景 | 暖米白渐变 `#FCFAF4 → #F4EEE2 → #E9DFCD`，叠加 3% 纸感噪点 |
| 内容层 | 暖白卡片 `#FFFDF8` + 低对比投影；内容层不用玻璃 |
| clay 主色 | 奶白柜体 + 木色层板 + 低饱和暖色物品 |
| 强调色 | 陶土橙 `#BC6034`（按钮/链接/选中态）；辅助鼠尾草绿、赭黄、灰蓝、藕紫 |
| 光照 | 暖主光 + 冷天光补光；圆形沙盘地台 |
| 玻璃 | 暖白半透明（fill .72→.50）+ 28px 模糊 + 顶部 1px 高光 + 暖色 rim |
| 字体 | 自托管 Noto Sans SC 可变字体（OFL-1.1，三层受控加载；emoji/等宽/生僻字回退系统字体） |
| 适用 | iPhone 主场景、家庭共享、找物、录入 |
| 风险 | 暖色过多会「旧」——用大留白、强层级、系统蓝/绿做冷点平衡 |

### 方向 B · 冷光 Studio（清透模式 / iPad 与桌面备选）

| 维度 | 规格 |
|---|---|
| 关键词 | 苹果工作台、清透、理性、白盒模型 |
| 背景 | 冷白 `#FFFFFF → #EEF1F6 → #DFE4ED` |
| 内容层 | 纯白卡片 + 细腻灰阶；玻璃偏「清玻璃」 |
| clay 主色 | 白蜡木/浅灰柜体 + 冷调低饱和物品 |
| 强调色 | 系统蓝 `#0A6CFF`（iOS 26 系统蓝 #0088FF 的近似实现色） |
| 光照 | 偏冷主光 + 强环境反射 |
| 玻璃 | 清玻璃，填充更低、rim 更明显 |
| 适用 | iPad、桌面端批量整理；白天强光环境；清洁感品牌叙事 |
| 风险 | 过冷会失去家庭温度；3D 物品对比度较低 |

### 方向 C · 暮色 Dusk（深色方向）

| 维度 | 规格 |
|---|---|
| 关键词 | 夜晚、胡桃木、琥珀光、沉浸 3D |
| 背景 | 深棕黑 `#2C2419 → #1A1611 → #0D0B08` |
| 内容层 | 深胡桃色卡片 + 低对比描边 |
| clay 主色 | 深木色柜体 + 暖琥珀内打底光；物品颜色成为唯一高饱和来源 |
| 强调色 | 琥珀 `#F0A35E`（按钮/高亮）；文字暖白 |
| 光照 | 暖琥珀底光 + 冷色轮廓光 |
| 玻璃 | 深色玻璃（fill .62→.50）+ 更强的 rim 高光与暗部阴影 |
| 适用 | 夜间使用、3D 沉浸浏览、iPad 横屏 |
| 风险 | 暗色下信息密度高时易疲劳；需要单独调对比度与玻璃参数 |

### 方向对比

| 维度 | 暖瓷 | 冷光 | 暮色 |
|---|---|---|---|
| 家庭温度 | ★★★★★ | ★★★ | ★★★ |
| 3D 沙盘氛围 | ★★★★★ | ★★★★ | ★★★★★ |
| 白天可读性 | ★★★★★ | ★★★★★ | ★★ |
| 夜间舒适 | ★★★ | ★★ | ★★★★★ |
| 与 iOS 26 玻璃气质一致 | ★★★★★ | ★★★★★ | ★★★★ |
| 品牌差异化 | ★★★★（暖但有辨识度） | ★★★（像系统 App） | ★★★★★ |
| 实现成本 | 低（同一套 token） | 低 | 中（需单独调玻璃与 3D 光照） |

三个方向共用结构、栅格与组件；当前默认暖瓷，冷光作为清透模式 / iPad 与桌面工作台备选，暮色作为完整深色模式的基础。新增主题沿用同一 token 扩展点。

---

## 3. 微缩沙盘 / clay 3D / 玻璃 UI 参考案例

> 每个案例给「可借鉴的具体点」，配色 hex 除标注外为**从宣传图取色的近似值**【推测，非官方色板】。

### 3.1 Tiny Glade（Pounce Light）——**沙盘感的第一参照**

- 形态：程序化生成的中世纪小庭院，玩家像搭积木一样「刷」出建筑；画面是典型「桌面微缩景观 + 柔光」。
- 可借鉴：
  - **单色 clay 材质 + 极低高频细节**：墙面、屋顶都是纯色块，靠 AO 和阴影出体积 → 我们的柜内物品同理，无贴图更高级。
  - **暖色 light + 冷色 shadow**：主光暖白，阴影偏蓝紫，画面不脏。
  - 近似色板（宣传图取色，近似）：奶油石墙 `#EFE6D8`、鼠尾草绿 `#8FA98B`、陶土屋顶 `#C97B63`、天空 `#BFD8E6`、深绿植被 `#5E7A5A`、暖阳 `#FFF1D6`。
  - **低视角（约 30–35° 俯角）+ 浅景深 + 轻微边缘光**：让模型有「桌上摆件」的尺度感。
  - 动效：镜头缓慢环绕、建造时元素「柔和升起 + 轻微过冲」。
- 反面提醒：Tiny Glade 的画面「甜」来自低对比 + 高饱和粉彩，**在玻璃 UI 上会互相打架**；我们只借「材质/光照/尺度」，不借它的粉彩饱和。
- 链接：[Tiny Glade Steam](https://store.steampowered.com/app/2198150/Tiny_Glade/) · [官方 itch](https://pounce-light.itch.io/tinyglade)

### 3.2 Monument Valley（ustwo）——**几何 + 粉彩 + 不可能建筑**

- 可借鉴：
  - **等距/正交投影 + 纯几何体**：柜内物品与柜格可用同一套几何语言（圆柱、圆角盒、截角），减少「写实建模」需求。
  - 色板（社区色彩研究/取色近似）：珊瑚 `#E8735A`、奶油 `#F6E7D8`、深青 `#1B4B5A`、紫 `#7A5B8C`、芥末黄 `#E9B44C`。
  - **每屏一个主色 + 两个中性色**，靠色相区分关卡 → 我们可映射为「每个房间/柜子一个主题色」。
  - 留白：主体占屏 40–55%，大面积同色天空/地面。
- 借法建议：**只用于分类色/房间主题色/插画**，主界面仍保持 iOS 中性色，避免过度游戏化。
- 链接：[Monument Valley 官网](https://www.monumentvalleygame.com/) · [色彩研究参考](https://www.behance.net/gallery/60199415/A-color-study-on-Monument-Valley)

### 3.3 Unpacking（Witch Beam）——**「收纳」题材的视觉与情感参考**

- 可借鉴：
  - **物品即叙事**：每件物品有归属房间/位置，收纳动作本身是内容 → 我们的「物品-柜格-房间」数据模型与交互应围绕「放进去」的满足感设计。
  - 视觉：**低饱和暖色 + 柔光 + 极简室内透视**；没有复杂纹理，靠色块与阴影。
  - 近似色板：暖木 `#C89B6D`、米白 `#F3EAD9`、灰蓝 `#8FA3B0`、暗红 `#A05A4A`、橄榄 `#7D8A5C`。
  - 反馈：放置正确的「轻快确认音 + 微动效」（我们可借鉴动效节奏，不做音效依赖）。
- 链接：[Unpacking Steam](https://store.steampowered.com/app/1135690/Unpacking/) · [官网](https://unpackinggame.com/)

### 3.4 Townscaper（Oskar Stålberg）——**程序化「点击生成」的快乐**

- 可借鉴：
  - **点击即生成、无失败**：交互成本极低，适合收纳 PWA 的「快速放物品」；
  - 程序化几何 + 纯色材质 + 柔和 AO，室内外一致；
  - 近似色板：赭石 `#D9A066`、奶油 `#F2E3C9`、水青 `#7FB6B0`、珊瑚 `#E8735A`、深棕 `#6B4F3A`；
  - **构图**：俯视 45°，水面/地面作为留白底。
- 链接：[Townscaper 官网](https://www.townscapergame.com/) · [Steam](https://store.steampowered.com/app/1291340/Townscaper/)

### 3.5 IKEA Kreativ（IKEA）——**房间 3D 化 + 导购的产品级参考**

- 能力：用 iPhone 扫描房间生成可编辑 3D 场景（Kreativ Scene），在 App/网页里替换家具、看搭配效果；有「App 内 vs 浏览器」两套体验。
- 可借鉴：
  - **扫描→3D 场景→编辑**的三段式 UX 是外部参考；当前柜体由结构化参数与模板生成，不走扫描链路；
  - 真实房间 → 风格化渲染之间的取舍：IKEA 走写实，我们走 clay 风，**但同样需要「干净的几何 + 正确的尺度」**；
  - 产品文案保守、任务导向（不卖萌）。
- 链接：[IKEA Kreativ 官方说明](https://www.ikea.com/us/en/customer-service/knowledge/articles/a6fd8d36-b079-46bd-af63-e429217eff4d.html) · [IKEA Kreativ](https://www.ikea.com/us/en/planners/ikea-kreativ/)

### 3.6 Apple Freeform / 家庭 App（Apple）——**「原生玻璃 UI + 无限画布」**

- 可借鉴：
  - **玻璃工具栏浮在浅色画布/内容之上**，工具按钮是圆形玻璃胶囊，选中态有 tint；
  - 大面积留白 + 极简工具条（Freeform 的画布感可直接用于「家的平面/柜格视图」）；
  - 家庭 App 的「房间/设备卡片」层级：卡片 = 内容层（实色），导航/工具 = 玻璃层 → 与我们的层级纪律一致。
- 链接：[Apple Freeform](https://www.apple.com/freeform/) · [Apple 家庭 App](https://www.apple.com/home-app/)

### 3.7 参考速查表

| 参考 | 借什么 | 不借什么 | 我们的映射 |
|---|---|---|---|
| Tiny Glade | 单色 clay + 暖光冷影 + 微缩俯角 + 柔光 | 粉彩高饱和 | 3D 柜内渲染基线 |
| Monument Valley | 几何体 + 每屏一主色 + 留白 | 不可能空间/游戏化 | 房间/柜体主题色 |
| Unpacking | 收纳叙事 + 低饱和暖色 + 放置反馈 | 像素风细节 | 交互反馈/情感设计 |
| Townscaper | 点击生成 + 程序化纯色材质 | 建筑玩法 | 快速添加物品的爽感 |
| IKEA Kreativ | 扫描→3D→编辑的流程 | 写实渲染 | 空间 3D 化参考（外部） |
| Apple Freeform/家庭 | 玻璃工具栏 + 内容层纪律 | — | 整体 UI 层架构 |

---

## 4. 命名候选与「归位」评估

> 评估维度：语义贴合（收纳/归属/格）、好记（2 字、常用字）、不土（不土味/不幼稚）、图标可做（几何/可符号化）、可注册性（商标/域名，**需法务查重，本文不构成结论**）、中英对应。

| # | 中文名 | 英文名 | 一句话 tagline | 理由 | 风险/备注 |
|---|---|---|---|---|---|
| 1 | **归格** | **Tuck** | 一物一格，各归其位。 | 继承「归位」的「归」资产；「格」= 柜格/网格/一格，和 3D 柜内可视化天然对应；两字，好记，不幼稚；图标 = 一个圆角格 + 归位箭头/小房子，极好做 | 「归格」为生造词，需商标查重；英文 Tuck 有「塞好/收好」含义，短而温暖 |
| 2 | **一格** | **Nook** | 每件东西，都有一格。 | 极简、口语化、天然对应「一格一格」的柜格；Nook=壁角/舒适角落，与家相关 | 普通名词，商标/域名冲突概率高；图标容易被误读为「表格 App」 |
| 3 | 拾间 | Stow | 把家，拾掇成喜欢的样子。 | 「拾」= 收拾，「间」= 房间；谐音「时间」，有文艺感；不土 | 读音与「时间」混淆，口头传播成本略高；Stow 偏工具感 |
| 4 | 纳屋 | Haven | 家的每一件，都有去处。 | 「纳」= 收纳，「屋」= 家；直白温暖；英文 Haven=避风港，情感好 | 「纳屋」略像日式民宿/杂货品牌；Haven 常见词，重名多 |
| 5 | 定所 | Settle | 万物有定所。 | 文案感强、高级、有东方感；「定所」= 安放之处 | 不够亲切，长辈/儿童认知成本高；作为 App 名偏文学 |
| — | 归位（产品名） | —（英文弱） | 每件东西，都回到它的位置。 | 语义最准、最口语、最好懂 | 英文名难对应（Put Back / Home 均不理想）；重名风险高 |

### 当前命名结论

1. **产品名与界面使用「归位 · GUIWEI」**，slogan 为「每件东西，都有位置。」；「归位」同时作为动词化表达（如「归位一下」）。
2. **「归格 / Tuck」作为正式商标候选**：保留「归位」的语义血缘，加「格」强化柜格/网格/3D 柜内的产品结构；英文 Tuck 短、动词、温暖。
3. 备选 **「一格 / Nook」**（更轻、更贴收纳动作）；文艺向备选 **「拾间 / Stow」**。
4. 商标（第 9/42 类）查重、App Store 重名检索、`.app` / `.cn` 域名与社交账号检索属于外部法务与品牌流程；本文只记录候选与语义，不构成可注册性结论。

---

## 5. 中文微文案语气规范（iOS 风格）

### 5.1 规则

| 规则 | 要求 | 反例 → 正例 |
|---|---|---|
| 人称 | 用「你」，不用「您」；不用「亲」 | 您可以在设置中关闭 → 你可以在设置中关闭 |
| 语气 | 平静、具体、可执行；不卖萌、不感叹、不催 | 太棒了！！收纳完成啦～ → 已归位 |
| 开头 | 动词/名词开头，短句 | 我们建议您可以尝试一下 → 试试搜索 |
| 按钮 | 2–4 字动词短语；同一屏按钮语义不重复 | 立即开始使用吧 → 开始使用 |
| 错误 | 发生了什么 + 怎么办（必要时加原因）；不甩锅用户 | 出错了！ → 无法载入内容。请检查网络后重试。 |
| 权限 | 先说明「用在哪 + 数据怎么处理」，再请求；拒绝后给替代路径 | 请允许访问相机 → 允许访问相机，拍摄物品照片并添加。照片只用于识别与记录。 |
| 空状态 | 说明现状 + 给一个明确动作 | 空空如也~ → 还没有柜子。添加第一个柜子，开始整理。 |
| 标点 | 中文全角；句末用句号；省略号用「…」；中英文/数字间加空格 | 共3件物品 → 共 3 件物品 |
| 数字 | 阿拉伯数字；百分比用 %；时间用中文（今天/昨天） | 三天前 → 3 天前 |
| 长度 | 标题 ≤ 12 字，说明 ≤ 2 行；不用「请」堆叠（一屏最多一次） | 请您点击下方按钮添加 → 添加 |
| 大小写 | 英文/专名按官方写法（iPhone、iOS、USB-C） | iphone → iPhone |

### 5.2 空状态（3 条）

1. **还没有柜子。** 添加第一个柜子，开始整理。
2. **这个柜子还是空的。** 把物品放进来，或从模板开始搭建。
3. **没有找到相关物品。** 试试更短的关键词，或换个房间看看。

### 5.3 错误（3 条）

1. **无法载入内容。** 请检查网络后重试。（右下角：重试）
2. **保存失败。** 你的修改还在，请稍后重试。
3. **无法识别这件物品。** 换一张照片，或手动添加。

### 5.4 权限（3 条）

1. **允许访问相机**，拍摄物品照片并添加。照片只用于识别与记录，不会上传到公开空间。
2. **允许访问照片**，从相册选择物品照片。
3. **允许发送通知**，在物品到期或整理提醒时通知你。可随时在设置中关闭。

### 5.5 语气对照（Do / Don't）

| Do | Don't |
|---|---|
| 已归位 | 归位成功啦！ |
| 添加物品 | 点我添加物品哦 |
| 删除「冬被」？删除后不可恢复。 | 真的要删掉吗？？ |
| 无法连接网络 | 网络开小差了 |
| 稍后再说 | 下次一定 |
| 识别中… 约需 1 分钟 | 正在努力处理中，请耐心等待… |

> 品牌语气一句话：**「像一个话不多、但很会收纳的朋友」**——说清楚、给下一步、不评判。

---

## 6. 链接清单

### Apple 官方（一手）
- HIG · Typography（字号/字重/默认 17pt、最小 11pt、Dynamic Type）：https://developer.apple.com/design/human-interface-guidelines/typography
- HIG · Layout（safe area、视觉层级、控件与内容区分）：https://developer.apple.com/design/human-interface-guidelines/layout
- HIG · Color（iOS 26 统一系统色、Increased Contrast、Liquid Glass color 规则）：https://developer.apple.com/design/human-interface-guidelines/color
- HIG · Materials（Liquid Glass regular/clear、35% dimming、禁止内容层）：https://developer.apple.com/design/human-interface-guidelines/materials
- Adopting Liquid Glass（控件尺寸、extra-large、scroll edge effect、无障碍）：https://developer.apple.com/documentation/TechnologyOverviews/adopting-liquid-glass
- WWDC25 · Get to know the new design system（concentric 同心形状、capsule、排版/颜色调整）：https://developer.apple.com/videos/play/wwdc2025/356/
- HIG · Buttons / Tab bars / Search fields / Sheets / Toolbars：
  - https://developer.apple.com/design/human-interface-guidelines/buttons
  - https://developer.apple.com/design/human-interface-guidelines/tab-bars
  - https://developer.apple.com/design/human-interface-guidelines/search-fields
  - https://developer.apple.com/design/human-interface-guidelines/sheets
  - https://developer.apple.com/design/human-interface-guidelines/toolbars
- SF Symbols（图标）：https://developer.apple.com/sf-symbols/
- Apple Fonts（SF Pro 下载/授权说明）：https://developer.apple.com/fonts/

### 机型规格（第三方）
- iPhone safe-area insets 全机型表：https://burakkose.me/apps/screen-specs/iphone-safe-area-insets/

### 视觉参考
- Tiny Glade（Steam）：https://store.steampowered.com/app/2198150/Tiny_Glade/ · itch：https://pounce-light.itch.io/tinyglade
- Monument Valley：https://www.monumentvalleygame.com/ · 色彩研究：https://www.behance.net/gallery/60199415/A-color-study-on-Monument-Valley
- Unpacking：https://store.steampowered.com/app/1135690/Unpacking/ · https://unpackinggame.com/
- Townscaper：https://www.townscapergame.com/ · https://store.steampowered.com/app/1291340/Townscaper/
- IKEA Kreativ：https://www.ikea.com/us/en/planners/ikea-kreativ/ · App/Web 区别：https://www.ikea.com/us/en/customer-service/knowledge/articles/a6fd8d36-b079-46bd-af63-e429217eff4d.html
- Apple Freeform：https://www.apple.com/freeform/ · Apple 家庭 App：https://www.apple.com/home-app/
- cozyme 游戏色板合集（参考）：https://thecozygamingnook.com/cozy-games-with-pastel-color-palettes-only/

### 配套文档
- [`liquid-glass.md`](./liquid-glass.md)：材质、Web 实现、玻璃代码配方
- [`3d-and-pwa.md`](./3d-and-pwa.md)：外部 3D 方案、clay 渲染参考与 PWA 能力
- [`scan-import-apps.md`](./scan-import-apps.md)：外部扫描能力（背景）

---

## 7. 边界

- 标注【已验证】的尺寸/颜色来自 Apple HIG 与机型规格表；标注【推测】的数值需在 iOS 26/27 真机或 Figma 官方 UI Kit 上量取校准。
- 本文是视觉参考与外部事实，不是当前设计系统；当前视觉方向、token、组件与页面规格以[视觉方向](../design/02-visual-directions.md)、[设计系统](../design/03-design-system.md)与[交互规格](../design/04-interaction-spec.md)为准。
- 三个方向与命名资料只描述可选空间；与当前设计文档冲突时，以设计文档为准。
