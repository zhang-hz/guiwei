# 设计系统 — 归位 GUIWEI

本文位于设计层的系统层，回答「设计语言由哪些 token 与组件构成、它们如何被页面正确消费」；视觉方向见[02](./02-visual-directions.md)，页面结构与流程见[04](./04-interaction-spec.md)与[05](./05-system-flows.md)，字体数值、控件尺寸与排版规则的权威在[字体角色与控件系统](./typography-and-controls.md)，共享原语（Badge/Chip/Tag/Segmented/FilterBar/DataTable 等）的语义、API 与使用契约的权威在[共享 UI 原语语义](./components.md)，管理台专属契约见[06](./06-admin-console.md)，用户界面文案与术语见[UI 文案与术语规范](./ui-vocabulary.md)。token 分层、组件 API 与页面模式的实现契约见[设计系统实现契约](../architecture/implementation/design-system.md)。
> 参考实现：`apps/web/src/styles/tokens.css`（token 聚合入口）、`styles/glass.css`（玻璃）、`styles/components.css`（组件样式聚合入口）与 `apps/web/src/components/**`（组件）；3D：`apps/web/src/three/` 与 `apps/web/src/features/clay/`；模型内容渲染：`@guiwei/clay-render`。

---

## 1. 设计 Token

### 1.1 语义颜色（暖瓷方向，另两套见 `tokens.css`）

| Token | 值 | 用途 |
|-------|-----|------|
| `--bg-0/-bg-1` | `#F7F2E9 / #EAE1D0` | 页面背景基色 |
| `--bg-gradient` | 暖米白径向渐变 | 所有页面背景（顶部先以 `--surface-underpage` 平铺 12px、再 48px 过渡进入渐变，见下） |
| `--surface-underpage` | `#F7F2E9`（暖瓷方向） | 系统顶部区域取色 / 页面外底色 / 页面顶部同色带（三套主题各自解析；唯一颜色来源） |
| `--surface` | `#FFFDF8` | 内容层卡片/列表/表单 |
| `--surface-2/-3` | `#F5EFE4 / #ECE3D3` | 分组/次级/描边 |
| `--label` | `#211E19` | 主文字（近黑暖灰） |
| `--label-2/3/4` | 72% / 66% / 52% | 次级/三级/占位；四级只用于装饰与占位，不承载信息文字 |
| `--separator` | `rgba(70,57,40,.12)` | 分隔线 |
| `--field-border` | `rgba(70,57,40,.32)` | 输入框/下拉等控件边界；hover 加深，focus 交强调环 |
| `--accent` | `#9E4C26`（陶土橙） | 主按钮/选中/链接强调；白字与文字色均满足 AA |
| `--accent-strong` / `--accent-soft` | `#843A18` / `rgba(158,76,38,.13)` | 强调悬停/按下与强调底色 |
| `--link` | `#0057D8` | 系统链接（少用） |
| `--success/warning/danger` | `#36704A / #7C550C / #B03527` | 状态 |
| `--sage/ochre/slate/clay` | `#7D8F72 / #D2A24C / #6F8199 / #C9805C` | 内容插画与分类色 |
| `--label-on-solid` / `--label-on-warm` | `#FFFFFF / #FFF8EF` | 实底、深色玻璃、木作与强调底上的前景文字 |
| `--overlay-ink` / `--device-frame` / `--device-island` | `#1D1A16 / #0A0A0B / #050505` | 照片遮罩底、开发设备框、设备岛 |
| `--camera-accent` / `--camera-ink-bright` / `--camera-green` / `--camera-red` | `#F0B77A / #FFDCB0 / #A8C9A8 / #E0715F` | 相机/扫码沉浸表面（只属于该表面，不进入普通页面） |
| `--wood-frame` / `--wood-edge` / `--wood-body` / `--wood-handle` / `--wood-rod` | `#FBF7EF / #D9C9B2 / #CBB99F / #B5A28B / #B9A88F` | 柜体与收纳盒定义器的物理材质插画 |

> **顶部接缝**：iOS 主屏 Web App 的系统状态栏区域不属网页绘制面，系统只能从页面取得一种颜色。页面背景在顶部先用 `--surface-underpage` 平铺 12px，再用 48px 平滑过渡到 `--bg-gradient`，使系统顶部区域与页面首行同色；平铺区内不叠噪点。`camera`/`scan` 取景表面是整层实色，不参与过渡。实现边界见[UI 布局系统 §2.5](../architecture/implementation/ui-layout-system.md)。
>
> 玻璃 token（`--glass-*`）见 §2；三套方向（`data-mood`）只改这些变量与 3D 场景色板。
>
> **消费纪律**：页面/功能样式只引用语义 token，不写十六进制、`rgba()` 或字面 px 字号；不得用 `var(--token, #值)` 把缺失 token 藏成静默回退——缺 token 就补 token 或修正引用。一次性特殊值（设备框投影、材质噪点等）保留在 `src/styles/tokens/primitives.css` 对应分组并注释理由。完整分层与所有权规则见 [CSS 所有权与分层](../architecture/implementation/css-ownership.md)。

### 1.2 字体

品牌字体为自托管 **Noto Sans SC 可变字体**（OFL-1.1）。`@font-face` 由生成文件 `apps/web/src/styles/fonts.css` 声明，构建期随 `cssCodeSplit: false` 并入唯一 `style.css`；`tokens.css` 只声明消费顺序：

```
--font-ui: "Noto Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI",
           "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
--font-display: "Noto Sans SC", system-ui, -apple-system, BlinkMacSystemFont,
                "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
--font-number: "Noto Sans SC", system-ui, -apple-system, "Segoe UI", "PingFang SC",
               "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
--font-mono: "SF Mono", ui-monospace, "JetBrains Mono", Menlo, monospace;
```

`--font-number` 配合 `font-variant-numeric: tabular-nums` 使用，保证统计、倒计时、库存与时间等数值等宽（见 §1.5）。

字体角色由 [字体角色与控件系统](./typography-and-controls.md) §2 唯一定义：`--type-*` 把字号、行高、字重与字距绑定为一个角色，页面与组件只消费角色 token，不直接选字号。八级顺序为：

```
Display > Page title > Section + Dialog > Nav + Card
  > Body = Value = Control text > Label = Chip = Cell
  > Caption > Badge = Tab = Keycap（表头归 Badge 级）
```

- 客户端正文基准为 16px；管理台是桌面密集工作台，正文基准 14px、最小常规字号 11px，按[字体角色与控件系统](./typography-and-controls.md) §2 的管理台上下文矩阵整体取值；密度档只改行高与间距，不改字号或字重。
- 移动端浏览器输入控件文字不低于 16px（防 iOS 聚焦缩放）；管理台按上下文缩放，仍不高于 Section title。
- 每个角色同时确定字号、行高、字重与字距；组件只消费 `--type-*` 与配对字距，不直接消费 `--t-*` 来「借字号」。
- 数值、控件清单、允许/禁止示例见[字体角色与控件系统](./typography-and-controls.md) §2–§4；原语语义分工见[共享 UI 原语语义](./components.md) §1–§3。

> **字体交付策略：单一字体族 + 三层受控加载。** 字体按用途切成 3 个互补的 `unicode-range` 分片，浏览器只下载当前页面文字真正命中的层：
>
> | 层 | 内容 | 加载时机 | `font-display` |
> |---|---|---|---|
> | core | 拉丁/数字/常用标点、词频前 300 汉字、首屏壳层与首页用字 | 构建期在入口 HTML 注入唯一字体 preload（首屏 1 请求） | `swap` |
> | ui | 产品静态文案（生产构建字符串）与 seed 数据中 core 未覆盖的字 | 命中 `unicode-range` 时按需加载 | `swap` |
> | ext | 词频 301–1500 中前两层未覆盖的常用字 | 命中 `unicode-range` 时按需加载 | `optional` |
>
> 硬约束：全站字体产物 ≤3 个文件且合计 ≤480 KiB；首屏字体 ≤1 请求 / ≤120 KiB woff2；单一字体族、首屏 preload 仅 1 个；禁止第三方远程字体与 `@fontsource` 全量分片。文件数/字节/preload 唯一性/文案覆盖由构建门禁强制（`pnpm fonts:build` 生成、`vite build` 校验），本文件不手抄实测字节；`unicode-range` 由生成器按子集字体真实 cmap 逐码位生成，避免声明范围与实际字形不一致。
>
> 显式不统一边界：彩色 emoji、`--font-mono` 等宽场景、词频前 1500 之外的生僻字（含用户自建名称中的生僻字）回退系统字体；字体加载失败或字符未覆盖时按回退栈渲染，不阻塞可用性。不使用 SF Symbols 字体（授权限制），图标全部自绘 SVG。

### 1.3 间距 / 圆角 / 栅格

- 间距：4 / 8 / 12 / 16 / 20 / 24 / 28 / 32 / 40 / 48（`--sp-1..12`）。
- 页面左右留白：20px（`--gutter`）；卡片内边距：16–18px。
- 圆角：8 / 12 / 16 / 22 / 28 / 34 / Sheet 36 / pill 999。
- **同心圆角公式**：内圆角 = max(0, 外圆角 − 内边距)；胶囊 = 高度/2。
- 触控目标 ≥ 44×44pt；列表行高 ≥ 48px（compact 列表 44px，视觉更小的操作胶囊用伪元素补足命中区）。命中区扩展只在 L1 `layout-invariants.css`：共享控件类统一覆盖，业务控件套 `.tap-target`（`::after` 被占用时 `.tap-target--before`），输入型控件套 `.tap-input`；页面不得自写 padding/min-height/伪元素补热区。
- 文本溢出按用途选择工具类：标题与关键操作不省略（`.u-wrap` 换行或缩短文案）；列表行副标题、KPI 说明、通知正文用 `.u-clamp-1` / `.u-clamp-2`，并在组件上提供 `title` 或 `aria-label` 承载完整文本；页面不得自写 `text-overflow` / `line-clamp`。

### 1.4 动效

| Token | 值 | 用途 |
|-------|-----|------|
| `--spring` | `cubic-bezier(.34,1.32,.64,1)` | 控件/选中态（约 260ms，轻微过冲） |
| `--ease-out` | `cubic-bezier(.22,.61,.36,1)` | 常规淡入/位移 |
| `--dur-fast/base/slow` | 170/280/420ms | 交互分级 |
| 门/抽屉动画 | 门 4/s 阻尼、抽屉 4/s 阻尼 | 3D 弹簧感 |

> 规则：**只动画 transform / opacity**，永不动画 `backdrop-filter`；`prefers-reduced-motion` 下移除飞行与形变，保留淡入淡出。

### 1.5 数据展示

所有页面共享同一套数据展示规则，避免同一数值在不同页面单位、精度与相对时间不一致（BR-409、NFR-502）。数值一律使用 `--font-number` + `tabular-nums`。

| 类型 | 存储/来源 | 展示规则 |
|------|-----------|----------|
| 尺寸 | 厘米（后端权威） | 带单位 `cm`；柜体三边 `宽 × 高 × 深 cm`；物品尺寸保留一位小数（如 `16.0 × 12.0 × 15.0 cm`） |
| 时间 | ISO-8601 UTC | 展示按家庭时区；相对时间阈值：<1 分钟「刚刚」、<60 分钟「N 分钟前」、<24 小时「N 小时前」、<7 天「N 天前」、≥7 天 `YYYY-MM-DD` |
| 有效期 | 自然日（家庭时区） | `YYYY-MM-DD`；提醒文案用「还有 N 天过期 / 已过期 N 天」，不用绝对日期推断 |
| 流水时间 | ISO-8601 UTC | 同一天内 `HH:mm`，跨天 `MM-DD HH:mm` |
| 件位 | 最多 1 位小数 | 统一单位「件位」；容量写作 `占用 / 配置容量 件位`；展示时整数不显示小数、非整数保留 1 位；进度条使用精确值；占用由共享函数折算（ADR-131、BR-304/307） |
| 库存数量 | 整数 + 单位 | `剩余 17 包 / 总量 24 包`；单位来自物品 `inventory.unit`，不与件位混用 |
| 金额 | 分 | 展示 `¥1,234.50`；不参与容量与库存计算 |
| 百分比/进度 | 0–100 整数 | 进度条与占用条取整数百分比；空数据不显示 0% 进度条 |
| 计数 | 整数 | 「N 件」「N 个柜子」「N 件位」；≥10000 使用千分位 |
| 家庭时区 | 家庭设置（IANA） | 未设置时回退 `Asia/Shanghai`；切换时区后时间重新渲染，不触发数据重排 |

**只读展示与可编辑数据框**：上表规定只读展示与格式化。可编辑数据框的单位必须显示在输入框内部（`Input` 的 `unit`、`NumberStepper`/`QuantityStepper` 的框内后缀、`DimensionGroup` 的三边 `cm`），字段 label 不带单位，框后、行尾与独立单位列不得重复单位。只读展示、统计、滑杆读数、单位定义/包装比例/规格自由文本不是数据框，可保留单位。

---

## 2. 玻璃材质规范（Liquid Glass 近似）

### 2.1 六层结构

```
1. backdrop-filter: blur(26px) saturate(175%) brightness(1.04)   ← 散射
2. linear-gradient(180deg, fill .72 → .50)                      ← 顶部受光、底部变暗
3. ::before 1px rim 高光（顶部亮、两侧衰减、底部弱）              ← 厚度感
4. inset box-shadow（顶高光 + 底部暗边）                          ← 倒角
5. 多层低透明度外阴影（大负 spread）                              ← 悬浮感
6. 3% overlay 噪点 + 渐变填充                                     ← 消除「塑料感」
```

### 2.2 使用纪律（决定「像不像原生」）

- ✅ 使用位置：Tab Bar、顶部导航圆形按钮、搜索栏、底部 Sheet 头部、3D HUD、找物结果 HUD、滚动后的顶部导航行/固定页头行。
- 滚动玻璃：内容开始滚动后，导航行/固定页头行与工具行之上浮起一层连续的向下渐变液态玻璃——固定行保持高填充/高饱和材质，越过固定行下边界后在滚动视口顶端继续渐隐，透明度与模糊半径同时递减到 0，因此行底没有直边、被滚动视口裁切的内容也不会露出横切色带；出现/消失只过渡 opacity，不改变行高与内容位置；静态（未滚动）时顶部保持透明、不挂实时模糊，这是唯一的顶部状态化材质。
- ❌ 禁止位置：物品列表、表单、正文卡片、房间卡片（内容层一律实色 surface）。
- 同屏 `backdrop-filter` ≤ 3 层；列表项、滚动容器内元素禁止 blur。
- 3D canvas 上覆盖的 HUD 用「半透明实色 + 渐变 + 噪点」，避免大面积实时 blur（iOS 合成昂贵）。
- 暗色方向单独调参（填充更低、rim 更亮、阴影更深），不可复用亮色变量。
- `data-glass="full | reduced | opaque"` 三档；`opaque` 时移除 blur/噪点/rim，改实色 + 1px 描边。

### 2.3 关键 CSS（摘要，完整见文件）

```css
.glass {
  background: linear-gradient(180deg, var(--glass-top), var(--glass-bottom));
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-sat))
    brightness(var(--glass-bright));
  backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-sat))
    brightness(var(--glass-bright));
  box-shadow: inset 0 1px 0 var(--glass-specular), inset 0 0 0 1px var(--glass-rim),
    inset 0 -1px 0 var(--glass-edge-dark), var(--glass-drop-1), var(--glass-drop-2);
}
.glass::before { /* 1px rim：mask-composite exclude 渐变环 */ }
.glass::after  { /* 噪点 overlay */ }
```

> Safari 不支持 `backdrop-filter: url()` 的 SVG 折射（WebKit Bug 297770），因此产品层面明确「光学近似，不与原生 1:1」。

---

## 3. 组件规格

### 3.1 基础组件

| 组件 | 规格 | 代码 |
|------|------|------|
| **Tab Bar** | 浮动胶囊：外圆角 30 / 内 24（padding 6），高 50 + 底部 safe area；选中项玻璃胶囊 + 图标 pop（弹性）；4 个 Tab | `platform/shells/PhoneTabBar.tsx` + `.tabbar` |
| **NavBar** | 顶部 44×44 圆形玻璃按钮（左返回，右 1–2 个操作），居中标题使用 Nav title 角色（见[字体角色](./typography-and-controls.md) §2）+ 可选 Caption 副标题；标题与副标题收在 44pt 内容槽内，不把行撑高（行高契约见[布局系统](../architecture/implementation/ui-layout-system.md) §3） | `components/NavBar.tsx` |
| **搜索栏** | 胶囊 46px，图标 18，输入 ≥16px；聚焦时 accent 1.5px 环；语音按钮 34px；有值时出现清除圆钮 | `components/GlassSearch.tsx` |
| **Sheet** | 底部面板：圆角 36 顶、抓手 36×5、最大高度 82%（medium 68%）；玻璃遮罩；Spring 上滑 | `components/layout/Sheet.tsx` + `styles/overlays.css` |
| **按钮** | 高度 46 / 53（lg）/ 36（sm）；胶囊；primary（accent 实色）/ tint（accent-soft）/ ghost / glass；按下 scale .965 | `components/ui/Button.tsx` + `.btn` |
| **Chips 与只读 Tag** | 高 32、radius pill、水平内边距 13；交互 Chip 用于筛选/切换，必须输出 `aria-pressed` 与选中态（accent-soft + accent）；只读信息用 `Chip readOnly` 渲染 `<span>`（Tag 语义，不可聚焦、无按下态）。语义分工见[共享 UI 原语语义](./components.md) §3 | `components/layout/Chip.tsx` + `.chip` |
| **管理台同行内联控件** | 同一工具行的标签页 chip 与操作按钮共享高度/内边距/字号基准：compact 32、standard 36、comfortable 40；强调只通过颜色/字重表达，不通过尺寸。容器类 `.adm-inline-controls` | `.adm-inline-controls` |
| **列表** | 52px 行高，16px 内边距，13px 图标槽，分隔线左侧缩进 16px；箭头 16px | `components/layout/ListRow.tsx` + `.list-row` |
| **分段控件** | 玻璃胶囊容器 + 实色选中块（带阴影），外高 38 / 项 32；默认内容宽（`align="start"`），需要整行均分时才显式 `align="stretch"` | `components/layout/Segmented.tsx` |
| **滑杆** | 轨道 6px、accent 填充、26px 白色圆钮；比例/区间读数由 `SliderField` 承载 | `components/fields/SliderField.tsx` |
| **开关** | 51×31 胶囊、白色 27px 圆钮、开启 success 色 | `components/fields/Switch.tsx` |
| **Toast** | 底部玻璃胶囊 + accent 对勾圆点，2.6s 自动消失 | `components/Overlays.tsx` 的 `Toast` |
| **ItemPreview** | 详情/3D 场景使用的正交 3D 预览（120–260px），透明 canvas + 物品色径向背景 + 柔和椭圆投影；`frameloop="demand"`。列表/卡片缩略图用服务端图片，不用 WebGL（§4.12） | `components/ItemPreview.tsx` |
| **IsoCabinet** | 等距柜子 SVG 插画（5 种模板：衣柜/抽屉柜/吊柜/书架/鞋柜），用于房间卡与柜子卡 | `components/IsoCabinet.tsx` |
| **状态栏/Home 指示条** | 模拟 iOS 状态栏与底部指示条；`display-mode: standalone` 时自动隐藏 | `components/StatusBar.tsx` + `.home-indicator` |

### 3.2 状态与反馈组件

| 组件 | 规格 |
|------|------|
| 页面状态骨架 `skeleton` | surface 色块 + shimmer；列表 6–10 行、卡片 3–6 块；3D 页面先 poster；骨架不阻塞输入；**导航等待态不写加载文案**：已有上一屏时保留上一屏，首次加载只显示中性骨架（加载语义只留给读屏） |
| 空状态 `empty-state` | 空心图标 + 一句事实 + 一个行动按钮；不堆插画、不使用感叹号 |
| 错误状态 `error-state` | 标题句 + 可读原因 + 重试/替代；有旧内容时不用整页，改顶部细条 |
| 顶部细条 `banner` | 最小高 32pt，图标 + 标题 + 可换行说明 + 可选动作；视觉统一为 warning 提示底色（不按 `role` 变色），`role` 只负责读屏语义；视觉由共享 `Banner` 的组件私有 Module 提供；用于「离线 · 只读」「同步中」「同步失败 · 重试」「家庭注销冷静期」 |
| 权限禁用态 | `aria-disabled` + 可聚焦；图标/文字降饱和而非整体灰化；点击 Toast/内联原因，不隐藏入口 |
| 冲突条 `conflict-bar` | 「家人刚修改过」+ 修改者/时间 + 「重新加载 / 保留我的修改（重做）」；「重新加载」与关闭（=放弃）都需二次确认 |
| 任务进度卡 `task-card` | 任务名 + 状态（排队中/处理中/完成/失败/已取消）+ 步骤进度 + 时间 + 重试/取消 |
| 上传照片网格 `photo-grid` | 缩略 88pt；状态描边：uploading 进度环 / processing 转圈 / failed 红描边 / done 无；主图角标「主图」 |
| 照片图集 `photo-gallery` | 主图 4:3 + 多图时缩略条叠在主图底部；编辑动作不常驻——右上角半透明「管理照片」按钮或长按主图打开照片管理 Sheet；点击主图只放大查看 |
| 提醒/通知行 `notify-row` | 类型图标 + 标题 + 说明 + 时间/剩余天数 + 行操作（去处理 / 忽略 / 标为已读） |
| 待归位/回收站行 `resource-row` | 名称 + 原位置路径或删除时间 + 剩余天数 + 行操作（归位 / 恢复 / 彻底删除）；柜子行只有恢复（彻底删除为 P1 边界） |
| 批量结果面板 `bulk-result` | 成功 N / 失败 M / 改为待归位 K + 失败原因；失败项可重试 |
| 状态徽标 `badge` | 只承载状态与固定短属性：在库/借出/遗失、临期/过期、模型作用域（系统/家庭）、模型发布状态（草稿/已发布/不可用）、审核状态（待审核/已通过/已拒绝）、生成状态（排队中/生成中/待审核/失败/已取消）、角色徽标。高度 22、胶囊；字号取 Badge 角色（客户端 12/14/600、管理台 11/16/600）；状态由文字独立可读，颜色只作辅助，可用状态点强调；分类与用户标签不用 Badge（用 Tag）。契约见[共享 UI 原语语义](./components.md) §2 |
| 时间线 `timeline` | 图标节点 + 动作 + 关键值 + 操作者 + 时间；44pt 行高；默认最近 20 条 |
| 批次行 `lot-row` | 批次号 + 到期日 + 数量 + 过期警示；末行「添加批次」 |
| 模型目录卡 `model-catalog-tile` | 一模型一卡：4:3 媒体槽 + 作用域 Badge + 发布状态 Badge + 名称两行 + “分类 · 更新时间”一行 + 最多 2 个只读标签与“+N”；整卡可点，卡内无筛选与写操作；结构见[模型库页面设计](./pages/models.md) §4.2 |
| 工作台行 `workbench-row`（客户端行卡 / 管理台表格） | 作用域、当前版本、候选审核状态、活跃生成/运行与更新时间；行内唯一主操作随状态派生，治理动作在详情危险区；表格列宽策略见[共享 UI 原语语义](./components.md) §6 |
| 模型详情 `model-detail` | 客户端全屏 Sheet / 管理台 1120 居中 Dialog，内容同构：预览第一（五视图 + 可选 3D）、当前版本、审核材料、公开元数据、折叠技术详情、折叠危险区；工作台摘要不进入详情；见[模型库页面设计](./pages/models.md) §4.5 |
| 版本预览 `revision-preview` | 精确版本的五视图、测量、版本向量、运行时配置与评价证据；审核动作仅管理者可见，审核通过不发布；内容不可用或渲染失败显示明确原因，不渲染占位几何 |

### 3.3 管理台组件

管理台视觉规格见[管理台设计契约](./06-admin-console.md) §3–§6。基础控件复用共享样式与组件（`.btn`/`.chip`/`.badge`/`Segmented`/`Switch` 等）；桌面通用组件（表格、筛选栏、对话框、Inspector、命令面板、快捷键帮助、键帽）放 `src/components/desktop/`，视觉在组件私有 `*.module.css`、跨组件共用浮层在 `src/styles/desktop.css`，PC 端页面同样可复用；管理台只拥有 `adm-*` 壳层布局样式（`src/admin/styles/base.css`、`shell.css`）。命名不使用 `mgmt-*` / `manage-*` 旧前缀。

| 组件/区域 | 规格 |
|------|------|
| 壳层侧栏 `.adm-sidebar` | 248pt 深灰 `#1c1b19`；品牌 + 分组（工作台 / 库存 / 数据与团队 / 运维）+ 底部账号卡（家庭名 + 角色 + 返回应用） |
| 壳层标题行 `.adm-header` | 面包屑 + 标题 + 计数 + 全局动作（命令/密度/帮助/导出）；批量、筛选与视图主操作在视图工具栏或页头动作区；样式由管理台布局承担 |
| 数据表 `DataTable` | 行高按密度 36/44/52pt；`sizing` 列宽策略（fill/content/fixed）与 `titleTone` 行标题主操作；选中行左侧陶土指示条；排序箭头；游标分页；空/加载/错误态复用 §3.2 |
| 筛选栏 `FilterBar` | 搜索框、筛选 chips/select、排序、结果计数、生效筛选可移除 chips、唯一“清除筛选”与视图动作插槽；控件描边消费 `--field-border` |
| Inspector `Inspector` | 360pt 右栏；缩略图、名称/状态、库存、批次摘要、位置面包屑、最近入库、历史入口、编辑/3D/标记待归位；模型详情不使用 Inspector |
| 命令面板 `CommandPalette` | ⌘K / Ctrl+K 居中玻璃浮层；分组（视图/操作）+ 键帽提示 + ↑↓/Enter/Esc |
| 对话框 `Dialog` | 居中大面板（柜子定义最大 1120、物品编辑 980、模型详情 1120）；左表单 / 右事实与预览；Esc 关闭；保存后留在当前视图 |
| 模型库行/卡 | 作用域徽标 + 名称 + 当前版本 + 候选审核状态 + 活跃生成/运行；行内唯一主操作，删除与提升在详情危险区；相同组件复用于客户端工作台；见[模型库页面设计](./pages/models.md) §4.4 |
| 系统集发行物 | 系统集导出（模型数/运行时配置/发行摘要/缺口）与四步导入 stepper（选择/粘贴 → 校验/预演 → 确认 → 结果）；资产暂存属于导入准备；应用前展示计划摘要与影响计数，失败整包保持原状态 |
| 运行时状态 | 当前 RuntimeProfile、目录版本、模型计数与模型库健康；预检缺口阻塞切换，最终确认后原子切换，失败整体回滚；只读健康不提供历史 |
| 商品目录行 | 缩略 + 名称/品牌/分类 + 条码 + 建议库存/位置；动作按作用域：家庭商品编辑/停用、系统商品只读、第三方目录只读 + 删除缓存 |
| 导入导出卡 | 三个页签：导出任务（进度 / 完成 / 7 天到期）+ 当前筛选 CSV 导出 + CSV 导入（本地预检 → 预览 → 应用，owner/admin；真实 API 需运维/CLI 提供 `fileId`）+ 系统集发行物 |

> 无障碍：所有图标按钮带 `aria-label`；Tab 使用 `role="tab"`；Sheet/对话框 `role="dialog"` + `aria-modal`；对比度按 WCAG AA；玻璃三档 + reduced-motion 全覆盖；禁用态必须可被读屏识别并关联原因。

---

## 4. 3D 视觉规范

### 4.1 Clay 材质（所有物品统一）

```ts
<meshStandardMaterial color={item.color} roughness={0.86} metalness={0} />
```
- 无贴图；AO 烘焙进顶点色；无烘焙资产时用软光 + 接触阴影近似。
- 颜色槽：物品与收纳盒共用常驻 8 色与常用色，并各自以「更多颜色」分组承载物品设计色或收纳盒柔和色；全部有中文色名且不提供任意 HEX/自定义取色；旧自定义值保留并在选择器当前槽显示「自定义颜色」。模型实例覆盖颜色保留 10 色低饱和预设（`MODEL_OVERRIDE_COLORS`），每件物品独立覆盖。
- 造型语言：圆角、略夸张比例、简洁细节；不做写实纹理；同屏风格统一。
- 尺寸：参数化生成器按真实尺寸（cm）映射；用户可 60%–170% 缩放。

### 4.2 柜体

- **参数化生成**：由结构 JSON（分区/层板/抽屉/门）实时生成几何，不依赖外部资产。
- 柜体材质：奶白/浅木/胡桃三档（跟随视觉方向）；层板木色；把手金属/木色。
- 开门：铰链门向外 98°，门板在打开时降为 14% 透明（关闭时 92% 实色）——既保留「开门」动作，又不遮挡内部。
- 抽屉：抽出 40% 深度，内盘与物品一起前移；关闭时隐藏内部。

### 4.3 光照与相机

| 项 | 规范 |
|----|------|
| 相机 | 正交相机（微缩感），方位角 23°、仰角 19°；初始 fit 按柜体尺寸自适应；OrbitControls 限制 ±33° 方位、极角 49°–81° |
| 主光 | 暖白方向光 2.05（左上方），1024 阴影贴图，紧包围盒 |
| 补光 | 冷色方向光 0.62（右后方）+ hemisphere |
| 环境 | 自建 Lightformer 环境（128 resolution），不用外部 HDR |
| 地台 | 圆形沙盘底座，半径按柜体宽度自适应；接触阴影 ContactShadows |
| 色调 | ACESFilmic tone mapping，exposure 1.02，sRGB |
| 找物高亮 | 格位框 accent 脉冲 + 物品浮起 + 光环；相机 820ms 内飞行到目标 |

### 4.4 性能预算

- 正交相机；单 Canvas；原生 DPR 最高 2；列表缩略图使用服务端图片（§4.6），`frameloop="demand"` 仅用于详情与 3D 场景。
- 柜内场景目标 ≤ 150k 面 / ≤ 60 draw calls；交互场景约 15 个物品 + 参数化柜体。
- 不做实时 SSAO/DOF/后处理；阴影 1 个方向光；页面不可见时暂停渲染。
- 模型内容为 Clay Scene IR v2：几何由 15 类基础形状组合，Source 编译期与 IR 节点/三角面有预算；客户端与后台渲染共用 `@guiwei/clay-render`，无 GLB/LOD/外部网格资产，也不承诺几何引擎或高保真 CAD。

---

### 4.5 收纳盒 3D 规范（系统化）

| 项 | 规格 |
|----|------|
| 外形 | 托盘结构（底 + 四壁）+ 后沿铰链盖子；不做实心盒，保证打开后能看到内容物 |
| 开盖 | 盖子绕后沿 X 轴旋转 -112°，阻尼 3.4/s；关闭时盒子上方显示「N 件」CanvasTexture 徽标 |
| 叠放 | 顶层容器使用 `layer / column / units` 的 2.5D 布局：同层按 units 归一化宽度，层高按格位高度均分；支持并排、1 托 2、2 托 1、1 托 4、2 × 2 与自定义层；总高不超过格位高度 86%，单盒最小高 0.8 |
| 排布预设 | 格位详情「叠放方式」chips：并排 / 1 托 2 / 2 托 1 / 1 托 4 / 2 × 2；一键重排当前格位的收纳盒 |
| 层调整 | 收纳盒详情显示「第 N 层 · 占 N 列」，提供上一层 / 下一层；拖动列表排序只调整同层顺序 |
| 子盒 | 父盒打开后，子盒在父盒内部可见，可继续打开；最多一层嵌套 |
| 内容物 | 打开后盒内物品网格排布，缩放到盒内尺寸的 68%；可点击进入详情 |
| 选中反馈 | 点击层重映射到柜体 z=0 平面；`event.delta > 8px` 不触发点击（避免拖拽误触） |

### 4.6 性能策略（3D）

| 策略 | 参数 |
|------|------|
| 按需渲染 | `frameloop="demand"`；相机/门/抽屉/盒盖/状态变化时 `invalidate()`；静止时 0 次绘制 |
| 阴影 | `shadowMap.autoUpdate = false`（场景静态只烘一次）；物品不投影 |
| 接触阴影 | `ContactShadows frames={1} resolution={256}` |
| 环境反射 | `Environment frames={1} resolution={64}` |
| 像素 | 原生 DPR ≤ 2；正交相机；画质档位显式且用户可见，不静默降低 DPR/抗锯齿/阴影 |
| 合成 | 3D 页面上实时 backdrop-filter ≤ 2 层 |
| 几何 | 参数化柜体 + 低模 clay 物品；单个方向光阴影贴图 1024；不做后处理 |
| 缩略图 | 列表/卡片缩略图消费服务端生成的内容寻址图片 URL，不创建 WebGL 上下文（ADR-148） |
| 性能口径 | 空闲 60fps；GPU 拖拽 60fps+；同屏 WebGL 上下文 1；记录渲染器类型，软件渲染只验证结构不变量与 draw call，不代表目标硬件帧率 |

> 扩展点：静态柜体合并 draw call、LOD 与烘焙 AO 属于可选优化，必须质量无损并用 draw call/帧时间验证（AGENTS.md §6）。

### 4.7 容量与排序组件

| 组件 | 规格 |
|------|------|
| 容量只读 | 容量以只读文本与说明呈现（`占用 / 配置容量 件位`）；不绘制容量条；超出时用共享提示条说明；只提示，不阻止写入 |
| 占用估算 | 每 3 件折算 1 件位、集合封顶 4 件位；结果最多 1 位小数（如 1.3 件位），展示时整数不带小数、非整数保留 1 位；配置容量来自柜体/层/格位/收纳盒，由共享纯函数计算（ADR-131、BR-304/307） |
| 收纳盒行 | 共享列表行（`ListRow` + `RowButton`）：拖拽手柄、名称、`第 N 层 · 占用 / 配置容量 件位` 与开合状态；行尾用共享 `Chip` 开合、共享 `IconButton` 上移/下移；不使用自绘色点与卡面 |
| 拖拽反馈 | 列表行随原生拖拽触发重排，不另绘私有拖拽卡面；叠放编辑器的拖拽视觉保留在专用编辑器内 |
| 超出配置容量 | 列表行仍可点击；用共享提示条显示超出件位与占用值，不置灰、不阻止 |
| 搜索框 | 高 44pt 圆角 14pt，与分组 segmented 同区域，`glass--thin` segmented 高 28pt |

### 4.8 大屏适配：iPad 横屏 / 竖屏 / PC

| 场景 | 规则 |
|------|------|
| iPad 横屏（≥~1000 内容宽） | 左侧持久侧边栏（品牌、导航、添加、搜索、3D 沙盘入口、成员、快捷键）；首页内容按共享响应式网格排布（最近归位与房间按可用宽度自动分列；快捷 / 提醒 / 总览按 DOM 顺序在共享区块网格中并排，窄容器回到单列，所有区块在所有宽度都可见）；空间 2×2 房间分区；找物/家庭两列；隐藏底部 TabBar |
| iPad 竖屏（~830 宽） | **不使用侧边栏**；顶部浮动标签栏（图标 + 文字 + 添加按钮，glass 胶囊，高度 52pt），内容为多列仪表盘；推入页面使用自身导航栏 |
| 导航共用 | TabBar / iPad 顶部标签栏 / iPad 侧边栏都消费 `platform/navigation.ts` 的 `PRIMARY_NAV`；iPhone 底栏、iPad 顶栏、iPad 侧栏只是同一导航的不同表面 |
| 设备预览 | `.stage[data-device="ipad-landscape"]` / `.stage[data-device="ipad-portrait"]` 使用 1194×834 / 834×1194 外框；桌面右上角三档切换；旧 `device=ipad` 兼容为横屏 |
| 真机 | `@media (display-mode: standalone) and (min-width: 760px)` 全屏、隐藏设备框；粗指针设备按宽高比自动判定横竖屏 |
| PC 应用 | 全屏无设备框；复用 iPad 横屏的侧栏 + 宽屏页面布局；用于桌面浏览器操作 3D / 物品 / 添加等共享页面 |
| PC 管理台 | `/admin` 在设备壳之外全屏渲染：≥1280 为左栏 248 + 内容 + 360 Inspector（模型详情改用 1120 居中 Dialog）；1024–1279 Inspector 改为右侧覆盖抽屉；表格行高按密度 36/44/52、KPI 卡 3 列 |
| PC 编辑对话框 | 居中大面板：柜子定义最大 1120、物品编辑 980；左表单 / 右事实与预览；标签左对齐，数字输入与 stepper 维持 36–38px 触达高度；Esc 关闭、保存后留在管理台 |
| 柜体/收纳盒可视化编辑器 | 正视图使用暖木色内框与层板线；拖拽手柄常态低调、hover/drag 显示 accent；选中层用 accent 内描边；柜体编辑器由分区头、舞台与检查器组成，检查器提供类型/格位/容量，以及分区宽/层高的直接尺寸字段（整数 cm，单位在输入框内）；手机 280px、PC 320px 高度；手柄允许键盘方向键微调 |
| 长表单底部操作 | 唯一保存主操作由 `ScreenScaffold.actionDock` 的 ActionDock（form 变体）承载；坞高实测写入 `--screen-dock-h`，滚动内容末端留出空间，避免遮挡隔板、拖拽手柄与材质选项。推入式表单的取消/返回由顶部返回与未保存离开确认承担，底部不重复取消 |
| 叠放视觉编辑器 | 层从下到上排列；盒子按 units 弹性宽度；拖动改变 layer/column，右侧手柄改 units；新层为虚线投放区；手机触达宽度 ≥18px |
| 布局技术 | `.app { container-type: size; container-name: app }` + `@container app` 与 `.app--<profile>` 双保险；iPhone / iPad / PC 共用组件，只在平台壳层与容器层面重排 |

### 4.9 库存与商品参数组件

| 组件 | 规格 |
|------|------|
| 库存卡 `inventory-card` | 剩余量 24pt/700 + `/ 总量 单位`；6pt 进度条（低库存转 `--warning`）；低库存徽标「该补货了」 |
| 快捷动作 | 取用（主按钮）/ 补货；单位跟随 `inventory.unit`；展示页不提供盘点/阈值等设置入口 |
| 批次区 `lot-list` | 批次行按到期日升序；过期行警示色 + 「已过期 N 天」；末行「添加批次」 |
| 临期徽标 | 临期（30 天内）`--warning`「还有 N 天过期」；过期 `--danger`「已过期 N 天」 |
| 盘点 `stocktake` | 实盘数量（可按批次录入）+ 备注；差额写 adjust 流水；不允许负库存 |
| 规格表 `SpecRows` | 表头（名称/值/操作）+ 可增删行；行高 11pt 上下 padding，左侧标签 `--label-2`、右侧值右对齐；视觉在 `components/fields/SpecRows.module.css` |
| 流水 `stock-log` | 「操作 数量 · 备注」+ 时间与操作人；物品详情最多展示最近 5 条，管理台 Inspector 完整分页；视觉在 `components/screens/ItemDetail.module.css` |
| 低位提醒 | 首页补货提醒、物品详情、管理台共用 `isLowStock()`；阈值 = `lowThreshold ?? max(1, total × 0.25)` |

### 4.10 扫码取景与条码商品对话框

取景是 `/scan`（商品条码）与 `/scan/code`（标签码）共享的沉浸表面；两者只共享取景、相机权限与失败外壳，解码后的业务分支与结果表面各自独立：标签码使用 `/scan/code` 的结果卡（[code-scan-result.md](./pages/code-scan-result.md)），商品条码只使用「条码商品」对话框（[scan-barcode.md](./pages/scan-barcode.md)）。

| 项 | 规格 |
|------|------|
| 取景 | 全屏深色背景（接近原生相机），四角取景框线，扫描线上下往返；顶部关闭 + 手电筒；底部相册 / 手动输入条码；权限拒绝、不支持与桌面无相机时仍保留手输 |
| 解码命中 | 立即打开「条码商品」对话框并停止相机；不经过识别中结果页或商品结果卡中间层 |
| 对话框表面 | 手机全宽底部 Sheet（圆角 36、抓手），平板/桌面居中 Dialog、最大宽 560；暖白实色内容层、背景压暗；同一内容组件跨尺寸复用 |
| 条码区 | 顶部按解码值重绘 EAN-13 / EAN-8 / UPC 图形 + 等宽数字 + 制式；图形恒黑、底恒白、保留静区，不裁切、不拉伸、不叠装饰；数字与图形同时可读 |
| 表格 | 三列表格「名称 / 品牌 / 厂家」；列头使用 Caption 角色、值使用 Body 角色；空值「—」；行高 ≥44；不使用缩略图、卡片或规格网格 |
| 操作 | 底部唯一主按钮：命中「确认生成物品」，未收录/目录不可用/失败「手动生成物品」；关闭是次级文字或图标动作 |
| 状态 | 查询中（表格骨架 + 主按钮禁用）、命中、未收录/不可用（三行「—」）、失败（可读原因 + 手动生成）；自动重试在状态区显示「正在重试」，失败后不出现「再次查询」 |
| 色彩 | 取景背景 `#0d0c0b`；对话框暖白 `--surface`；主按钮陶土渐变、白字；条码黑/白对比 ≥7:1；失败文案用 `--label-2`，不用红色铺底 |
| 禁止 | 除条码、三列表格与主按钮外的商品信息块（图片、规格、库存、位置、分类标签）；商品结果卡；第三方来源名、接口名与错误码 |

### 4.11 PC 管理台

管理台视觉契约的权威描述见[管理台设计契约](./06-admin-console.md) §3–§6；本节只列区域规格摘要。

| 区域 | 规格 |
|------|------|
| 侧边栏 `.adm-sidebar` | 248pt 深灰 `#1c1b19`；品牌 + 分组（工作台：总览 / 库存：物品·低库存·柜子·收纳盒·分类与标签·借还 / 数据与团队：商品目录·模型工作室·导入导出·成员 / 运维：运维中心·任务·审计·存储·设置）+ 底部账号卡（家庭名 + 角色 + 返回应用） |
| 标题行 `.adm-header` + 筛选栏 `.adm-filterbar` | 面包屑 + 标题 + 计数；检索框 + 筛选（房间/分类/低库存/状态/待归位）+ 排序 + 全局动作 |
| KPI | 总览 KPI（物品/房间/柜子/低库存/待归位/临期），数字 28pt/700，附一句派生说明 |
| 表格 | 行高按密度 36/44/52；`sizing` 列宽策略与 `titleTone` 行标题主操作；选中行左侧陶土指示条；排序箭头；游标分页；空/加载/错误态复用 §3.2 |
| Inspector | 360pt 右侧栏：缩略图、名称/状态、库存、批次摘要、位置面包屑、最近入库、历史入口、编辑/3D/标记待归位；模型详情使用 1120 居中 Dialog |
| 命令面板 | ⌘K / Ctrl+K 玻璃浮层；搜索框 + 分组（视图/操作）+ 键帽提示 + ↑↓/Enter/Esc；可搜索物品与动作 |
| 键盘体系 | G 序列切视图（o 总览 / i 物品 / l 低库存 / c 柜子 / b 收纳盒 / n 分类与标签 / r 借还 / p 商品目录 / s 模型工作室 / d 导入导出 / m 成员 / y 运维中心 / j 任务 / a 审计 / t 存储 / , 设置）、J/K 选行、Space 勾选、Enter 打开、E 编辑、⌘E 导出当前筛选、? 帮助、Esc 逐层关闭 |
| 批量操作 | 选中后工具栏出现「已选 N 件」；批量移动（房间→柜子→格位，容量只提示）、标记待归位、移入回收站（二次确认）；结果面板逐项展示成功/失败/跳过 |
| 行交互 | 单击选中并打开 Inspector；Shift 点击范围选择；⌘/Ctrl 点击追加；右键菜单：编辑 / 在 3D 查看 / 移动 / 待归位 / 删除 |
| 密度 | 紧凑 36 / 标准 44 / 舒适 52 三档，只影响行高与间距，不改变字体角色；持久化到管理台独立偏好键（localStorage `guiwei-admin`），可通过标题行或设置视图切换 |
| 商品目录 | 家庭商品浏览与编辑/停用；系统商品只读；第三方目录只读 + 删除缓存（admin、二次确认、If-Match、审计）；不提供第三方编辑、合并或恢复；合并与批量导入导出为首版边界 |
| 模型工作室 | 模型库工作台：目录与工作台共用一套组件；一模型一卡目录；当前发布版本、候选审核状态与活跃生成/运行；管理动作含生成新版本、审核、发布、编辑元数据、提升、硬删除；详情为预览优先的居中 Dialog；不提供发布历史、目录快照、回滚、取消发布或下架 |
| 系统集发行物 | 在导入导出“系统集”页签：导出当前系统集、四步导入预演与应用；展示计划与冲突/缺口，不展示发行记录或回滚 |
| 运行时状态 | 在运维中心运行时状态区：当前 RuntimeProfile、目录版本、模型库健康与受控切换；预检缺口阻塞切换，不展示多版本并存或回退 |
| 运维中心 | 只读展示备份、发布版本、证书、系统、运行时状态与最近操作；owner 可提交固定低风险队列（备份/校验/清理/证书续期）；升级部署、恢复、演练、回滚与任意命令只有 CLI 文案，没有 Web 入口 |
| 首版边界 | 任务/审计/存储视图为运维组只读/取消数据看板（死信重放无 HTTP 端点，走运维 CLI 或来源视图）；CSV 上传端点、商品目录批量治理为边界能力；导入导出视图的 CSV 预检/预览/应用由运维/CLI 提供 `fileId` 后执行；问题中心只保留设计契约，不渲染问题页 |
| 鉴权 | 仅家庭 owner/admin 可进入；未认证由会话门引导登录（`next=/admin`）；editor/viewer 显示权限不足整页说明（05 §4.6） |

### 4.12 照片与缩略图

| 项 | 规格 |
|----|------|
| 列表/卡片缩略图 | 消费服务端生成的内容寻址图片 URL（展示图 1:1，可 `object-fit: cover`）；不创建 WebGL 上下文（ADR-148） |
| 详情 3D 预览 | 仅物品详情与 3D 场景创建 WebGL；透明背景 + clay 材质；`frameloop="demand"` |
| 照片图集 | 主图 4:3 圆角 16，多图时缩略条（44pt 方形）叠在主图底部；「主图」角标；每物品主图 + 附图合计 ≤10 张；默认不显示成排编辑按钮，设主图/重拍/删除/添加收进照片管理 Sheet（半透明小按钮或长按主图打开）；无图占位（surface + 图标 + 「添加照片」） |
| 上传网格 | 88pt 方形；状态：uploading 进度环 / processing 转圈 / failed 红描边 + 重试 / done 无角标 |
| 加载失败 | 显示占位图 + 「图片加载失败」；不阻塞其他照片与页面操作 |
| 尺寸建议 | 主图 ≥ 1200px 长边；服务端重编码为展示图与缩略图；前端不读原图 EXIF |

## 5. 图标与插画

- 图标一律 24×24 viewBox、1.8px 圆角描边、`currentColor`；共 50+ 个（见 `lib/icons.tsx`）。
- 语义对齐 SF Symbols：home / grid / sparkle / users / mic / camera / cube / scan / door / drawer / pin / faceid / qr / shield 等。
- 品牌标记：圆角方形陶土渐变 + 等距柜子线稿（`Logo` 组件 / `favicon.svg`）。
- 房间与柜子卡片使用等距 SVG 插画（`IsoCabinet`），保持「模型屋」的统一视觉语言。

---

## 6. 实现映射

| 设计资产 | 参考实现 |
|----------|----------|
| 字体角色矩阵、控件清单、表单栅格与 Dialog 版面 | [字体角色与控件系统](./typography-and-controls.md)；实现 `src/styles/tokens/semantic.css`（`--type-*`）与生成的 `src/styles/fonts.css` |
| 颜色/字体/间距/圆角/动效/数据展示/三方向 token | `src/styles/tokens/{primitives,semantic,themes,components}.css`（兼容入口 `src/styles/tokens.css`；分层契约见[设计系统实现契约](../architecture/implementation/design-system.md) §2） |
| 基础重置、设备外框、状态栏、safe area | `src/styles/base.css` |
| 玻璃材质与三档降级 | `src/styles/glass.css` |
| 组件样式（按钮/列表/Sheet/Segmented/滑杆/开关/表单控件等） | `src/styles/components.css`（聚合入口）及其子文件、`src/components/**/*.css` |
| 页面样式与自适应（空间/找物/家庭/3D/物品/添加/导入/引导；首页只消费共享组件与布局原语） | `src/styles/screens.css`、`responsive.css`、`layout-wide.css`、`tablet-navigation.css`、`src/styles/<page>.css` |
| 功能层样式（捕获流程 / 柜体浏览 / 容量与柜内列表 / 收纳盒 / 库存 / 可视化编辑器 / 模型库） | 各 feature 的私有 Module CSS（`src/features/**/*.module.css`）与共享能力样式文件（`src/styles/*.css`）；所有权与文件清单见[CSS 所有权与分层规范](../architecture/implementation/css-ownership.md) |
| 共享桌面组件样式（浮层/对话框/表格/筛选/Inspector/键帽） | `src/components/desktop/*.module.css`、跨组件浮层骨架 `src/styles/desktop.css` |
| CSS 分层与文件所有权（L0–L4） | [CSS 所有权与分层规范](../architecture/implementation/css-ownership.md) |
| 管理台壳层布局样式（`.adm-*`：侧栏/标题行/内容滚动根/状态栏） | `src/admin/styles/base.css`、`shell.css` |
| 共享桌面组件（表格/筛选栏/对话框/Inspector/命令面板/快捷键帮助/键帽） | `src/components/desktop/` |
| 管理台视图与壳层 | `src/admin/app/`、`src/admin/views/` |
| 3D 场景与柜体生成 | `src/three/Scene.tsx` |
| 模型内容渲染 | `@guiwei/clay-render`（Clay Scene IR v2 → Three.js）；客户端包装见 `src/features/clay/ClayScene.tsx` |
| 3D 场景色板（随视觉方向切换） | `src/three/palettes.ts` |
| 领域模型、容量与布局纯函数 | `src/data/model.ts` |
| 图标 / 品牌标记 | `src/lib/icons.tsx` |

## 7. 边界与扩展点

- 暗色方向由 `dusk` 主题提供，通过外观偏好显式选择；不跟随 `prefers-color-scheme` 自动切换。为其他主题追加暗色变体属于扩展点。
- 打印标签/二维码、更多视觉方向、业务图标补齐属于扩展点，新增时沿用现有 token 与组件规格。
- 系统字号缩放（Dynamic Type）属于扩展点：当前使用固定语义字号，扩展点在角色 token 层，不逐页改字号。
- 动效以本文与[交互规格](./04-interaction-spec.md)的文字规格为准，不另立视频资产。
- PWA 图标与启动屏按平台要求补齐，视觉标记与品牌标记一致。
- 模型视觉只承诺 15 类基础形状的组合与近似，不承诺几何引擎、高保真 CAD 或外部网格导入；质量门禁不通过时显示显式状态，不用占位几何伪装成功。

相关文档：[字体角色与控件系统](./typography-and-controls.md) · [共享 UI 原语语义](./components.md) · [UI 文案与术语规范](./ui-vocabulary.md) · [交互规格](./04-interaction-spec.md) · [系统流程与状态](./05-system-flows.md) · [管理台设计契约](./06-admin-console.md) · [设计系统实现契约](../architecture/implementation/design-system.md) · [UI 架构](../architecture/implementation/ui-architecture.md) · [UI 布局系统](../architecture/implementation/ui-layout-system.md)。
