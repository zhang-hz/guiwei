# 字体角色与控件系统 — 归位 GUIWEI

本文位于设计系统的排版与控件层，回答「一个字该用哪个角色、一个控件该是什么尺寸、表单与 Dialog 如何排整齐」；它是字体角色、控件清单与排版规则的唯一权威，组件外观与 token 见[设计系统](./03-design-system.md)，字体逻辑的推导与校验方法见[字体逻辑与排版校验](./typography-logic-review.md)。字体数值来源是 [`tokens.css`](../../apps/web/src/styles/tokens.css) 的 `--type-*` 角色 token；控件外观来源是 `fields.css`、`layout-primitives.css`、`controls.css`、`overlays.css`、`components/desktop/*.module.css` 与 `admin/styles/base.css`。页面如何放进壳层见[UI 布局系统](../architecture/implementation/ui-layout-system.md)。

---

## 1. 约束与原则

字号混乱的根因通常不是“某一页字体不好看”，而是同一语义在不同页面取了不同数值。常见漂移包括：

- 页面标题出现多种写法；
- 区块标题、卡片标题和表单分组标题互相借用；
- 表单标签与输入框字号在多个档位之间漂移；
- 序号、价格、条码等“短字段”被拉成整列宽，或因为前后缀而短一截；
- 管理台与客户端各自采用不同的绝对字号，导致两端不是同一套系统；
- 用缩小字号表达次要信息，导致同一屏出现 9–12px 的“注释地狱”。

本系统用四层约束消除这些漂移：

1. **角色唯一**：一个文本用途只对应一个 `--type-*` 角色，页面不得直接选字号。
2. **角色成对**：字号、行高、字重、字距同时由角色 token 给出，禁止只改其中一项。
3. **跨端同构 + 上下文矩阵**：客户端与管理台共用同一八级角色矩阵，但两者是不同阅读上下文：客户端正文基准 16px；管理台是桌面密集工作台，正文基准 14px、最小常规字号 11px，按 §2.3 的上下文矩阵取值，不引入新的中间档位。密度档只允许改行高、间距和表格行高，不改角色字号或字重。
4. **控件统一**：同类控件共享高度、内边距、圆角、字体、状态与对齐；页面只决定列宽和位置。
5. **字体族唯一**：正文、展示与数字统一消费品牌字体 `"Noto Sans SC"` 可变字体（OFL-1.1，三层受控加载见[设计系统](./03-design-system.md) §1.2）；页面与 feature 不写 `font-family`，等宽场景使用 `--font-mono` 系统栈，属于显式不统一边界。

一条硬规则：**页面/feature CSS 不写 `font-size`，也不写 `font: 16px/...`；文本层级统一消费角色 token**。例外只能来自 L1/L0 的共享实现。

---

## 2. 字体角色矩阵（唯一权威）

本节是字号、行高、字重与字距的唯一矩阵。一个文本用途只对应一个角色级别；客户端与管理台使用同一组角色、各自的上下文值，不允许再出现第二套字号或按页面单独放大/缩小。

### 2.1 八级角色表

| 级 | 角色（token） | 客户端 字号/行高/字重 | 管理台 字号/行高/字重 | 字距 | 使用位置 | 禁止场景 |
|---:|---|---|---|---|---|---|
| 1 | Display `--type-display` | 28 / 34 / 700 | 24 / 32 / 700 | -0.026em | 认证/引导页欢迎标题、品牌级大标题 | Tab 页页头、弹层标题、卡片标题 |
| 2 | Page title `--type-page-title` | 24 / 30 / 700 | 21 / 27 / 700 | -0.022em | Tab 页 `PageHeader`、详情页对象主标题、管理台页标题 | 弹层内二级区块、表格行、列表行 |
| 3 | Section + Dialog `--type-section-title`、`--type-dialog-title` | 18 / 24 / 600 | 16 / 22 / 600 | -0.014em | 页面区块 `CardSection`、Dialog/Sheet 标题与内部分区、空态标题 | 页面级标题、卡片标题、字段标签 |
| 4 | Nav + Card `--type-nav-title`、`--type-card-title` | 17 / 22 / 600 | 15 / 20 / 600 | -0.008em | 推入页导航标题、媒体卡/入口卡标题、表单分组标题 | 页面级标题；不得为长标题改字号 |
| 5 | Body + Value + Control `--type-body`、`--type-value`、`--type-control-text` | 16 / 23 / 400–500 | 14 / 20 / 400–500 | 0 | 正文、列表行主文本、只读事实值（500）、单行/多行输入、下拉、搜索框 | 表单标签、说明、表头；输入不以字号区分层级 |
| 6 | Label + Chip + Cell `--type-field-label`、`--type-chip`、`--type-table-cell` | 14 / 19 / 500 | 12 / 17 / 500 | 0.01em | 表单标签、设置行标签、筛选/标签 chip、表格数据单元格 | 输入值、区块标题、正文段落 |
| 7 | Caption `--type-caption` | 12 / 16 / 400 | 11 / 16 / 400 | 0.016em | 字段提示、错误说明、页头说明、时间与元信息、辅助正文 | 主操作、行标题、不可省略的关键事实 |
| 8 | Badge + Tab + Keycap `--type-badge`、`--type-tab`、`--type-table-header` | 12 / 14 / 600 | 11 / 16 / 600 | 0.02em | 状态徽标、计数、底部 TabBar、键帽、数据表表头 | 正文、字段值、主操作；键帽视觉行高 14，不把 11px 当作常规正文 |

补充约束：

- **角色唯一**：`--type-*` 是页面/组件消费的唯一入口；上表之外没有第二个字号 token 拥有独立数值。`--t-*`、`--text-*`、`--leading-*` 是同一矩阵的底层语义名或兼容别名，值必须能追溯到上表。
- **兼容别名**：`title-2`、`callout`、`subhead`、`footnote`、`display-wide`、`caption-2` 只作为旧调用点的名称兼容，分别归并到 Section、Body、Label、Caption、Display、Caption 级别，不新增字号。
- **按钮**：`--type-button` 复用第 5 级的字号与行高，字重固定 600 作为动作强调；尺寸差异只由高度和内边距表达。
- **组件动作**：区块头动作（`SectionHeader` 的 `action`）使用 Button 角色，不借用 Label 或表头角色；总览数值（`StatBlock`）使用 Page title，标签使用 Caption；提醒空态标题使用 Value、说明使用 Caption。宽屏变体只改布局，不改这些角色。
- **键帽**：第 8 级中的 Keycap 使用 11/14/600（客户端 12/14/600）；键帽容器行高为 1，不把 11px 用作正文或说明。

### 2.2 层级与相邻关系

客户端只有七种字号、八级角色：Display 28 → Page title 24 → Section/Dialog 18 → Nav/Card 17 → Body/Value/Control 16 → Label/Chip/Cell 14 → Caption 12（与 Badge/Tab/Keycap 同字号、行高更紧）。

```
Display 28
  Page title 24
    Section title = Dialog title 18
      Nav title = Card title 17
        Body = Value = Control 16
          Label = Chip = Table cell 14
            Caption 12
            Badge = Tab = Keycap = Table header 12
```

规则：

- **正文与控件同字号**，避免“输入框比正文大一档”或“正文比输入框大”的随机差异；控件靠 44pt 高度、内边距和边框区分，而不是靠字号。
- **字段标签比控件小一档**，仍保持 14/500 的清晰度；禁止用 12px 的标签换取密度。
- **说明只有一档 Caption 12**。界面上的辅助信息不再使用低于 Caption 的字号，也不再用缩小字号表达层级；Caption、Badge、Tab、表头同字号，层级由行高、字重、颜色与位置表达。客户端不出现低于 Caption 的常规文案，管理台最小常规字号为 11px。
- **同一屏最多出现三个标题层级**：页面标题 / 一个区块层级 / 一个卡片或分组层级。不能同时出现页面标题、大区块、小区块、卡片标题、字段标签五层竞争。
- **管理台按上下文矩阵整体缩放**：同一角色切到管理台上下文值（见 2.3），不允许只改正文不改标题，也不允许只改标题不改正文。管理台最小常规字号为 11px；密度档只改行高、间距与表格行高，不改角色字号或字重。

### 2.3 上下文矩阵与 token 实现

客户端与管理台是同一矩阵的两个上下文，数值已由 §2.1 的「客户端」与「管理台」两列唯一给出，不再另设第三套表。管理台在 `.adm-console` 覆盖同一组角色 token；`apps/web/src/styles/tokens/primitives.css` 只声明八级原始值（`--p-fs-*` / `--p-lh-*`），`semantic.css` 把它们组合成 `--text-*` / `--leading-*` / `--t-*` / `--type-*`：

```css
/* 客户端（:root） */
--type-section-title: var(--t-title-3);
--tracking-role-section-title: var(--tracking-title-3);
--type-card-title: var(--weight-semibold) var(--text-headline)/var(--leading-headline) var(--font-ui);
--type-value: var(--weight-medium) var(--text-body)/var(--leading-body) var(--font-ui);
--type-button: var(--weight-semibold) var(--text-control)/var(--leading-control) var(--font-ui);
--type-table-cell: var(--weight-medium) var(--text-label)/var(--leading-label) var(--font-ui);
--type-table-header: var(--weight-semibold) var(--text-badge)/var(--leading-badge) var(--font-ui);
```

管理台在 `.adm-console` 覆盖同一组角色（`apps/web/src/admin/styles/base.css`）：

```css
.adm-console {
  --type-display: 700 24px/32px var(--font-display);
  --type-page-title: 700 21px/27px var(--font-display);
  --type-section-title: 600 16px/22px var(--font-display);
  --type-dialog-title: 600 16px/22px var(--font-display);
  --type-nav-title: 600 15px/20px var(--font-ui);
  --type-card-title: 600 15px/20px var(--font-ui);
  --type-body: 400 14px/20px var(--font-ui);
  --type-value: 500 14px/20px var(--font-ui);
  --type-control-text: 400 14px/20px var(--font-ui);
  --type-field-label: 500 12px/17px var(--font-ui);
  --type-chip: 500 12px/17px var(--font-ui);
  --type-table-cell: 500 12px/17px var(--font-ui);
  --type-caption: 400 11px/16px var(--font-ui);
  --type-table-header: 600 11px/16px var(--font-ui);
  --type-badge: 600 11px/16px var(--font-ui);
  --type-tab: 600 11px/16px var(--font-ui);
}
```

组件消费方式：

```css
.dialog-title {
  font: var(--type-dialog-title);
  letter-spacing: var(--tracking-role-dialog-title);
}
```

禁止：

```css
/* 禁止：跳过角色层 */
.page-title { font-size: 26px; letter-spacing: -0.3px; }

/* 禁止：只改字重/字距，破坏成对关系 */
.card-title { font: var(--type-card-title); letter-spacing: -0.02em; }

/* 禁止：后台密度改变字号，或在角色矩阵外另造字号 */
html[data-admin-density="compact"] .adm-table__cell { font-size: 12px; }
.adm-badge { font-size: 0.75rem; }
```

四层递归约束：

1. 同一页面：字号必须落在八级角色内，同一角色单值；不允许另造 13/15 档。
2. 弹层 vs 页面：Sheet/Dialog 标题使用第 3 级（客户端 18、管理台 16），不得用 Page title 与页面标题竞争；正文/标签/说明与页面同角色。
3. 弹层内部：同一角色单值；控件文字 = Body（客户端 16/23、管理台 14/20），说明 = Caption（客户端 12/16、管理台 11/16），禁止用更小字号代替说明。
4. 跨页面/跨端：客户端与管理台分别只取本节上下文矩阵中的值，不允许页面单独放大或按业务模块另设字号。

---

## 3. 控件类型清单（客户端 + 管理台）

控件外观只在 L1 定义。页面只能决定控件所在列宽、是否全宽、是否禁用，不得重写高度/字体/内边距/圆角。

下表列出的字号为客户端上下文值；管理台使用同一角色，按 §2.3 上下文矩阵缩放（如 Control 14/20、Label 12/17、Caption 11/16），不再逐表重复。

### 3.1 输入类

| 控件 | 类/入口 | 视觉高度 | 字体角色 | 内边距 / 圆角 | 状态与对齐 |
|---|---|---:|---|---|---|
| 单行文本 | `.form-input`、`.form-field__control input` | 44 | Control text 16/23 | `0 12px` / 12 | 左对齐；hover 描边加深；focus 强调色内描边 + 3px 外环；disabled 55% 不透明度；error 使用 danger 描边 |
| 数字 | 同上 + `inputMode="numeric/decimal"`；带单位时用 `Input` 的 `unit`；范围用 `Input` 的 `min`/`max` 透传原生约束 | 44 | Control text，等宽数字 | 同上 | 左对齐；表格/统计中数字右对齐并使用 `font-variant-numeric: tabular-nums` |
| 多行文本 | `.form-textarea` | min 96 | Control text 16/23 | `12px` / 12 | 顶对齐；`resize: vertical`；不因行数改变字号 |
| 下拉 | `.form-select`、`.form-field__control select` | 44 | Control text 16/23 | 右侧 12+24 箭头 / 12 | 左对齐；箭头由 L1 统一自绘 |
| 搜索框 | `.adm-filterbar__search`、搜索 bar | 44 | Control text 16/23 | `0 12px` / 12 | 图标 + 输入；`focus-within` 使用外环；占位文字使用 label-3 |
| 搜索选择器 | `SelectField` 触发面 | 44 触发面 | Control text | 12 / 12 | 弹层选项主文 Control 16，提示 Caption 12；搜索输入同一控件 |
| 日期/时间 | 原生 input + 输入控件基类 | 44 | Control text | `0 12px` / 12 | 不改原生日历图标；禁止自定义一套日期外观 |
| 前后缀字段 | `.field-affix` | 44 | 内部 Control 16；前缀/后缀 Caption 12 | `0 12px` / 12 | 外壳承担边框、焦点环与 `data-invalid`/`data-disabled` 状态；内部 input 无第二层边框。价格/单位/色板必须走这一外壳，可编辑数据框的单位留在框内 |
| 颜色 | `.field-affix` + `.field-affix__swatch` | 44 | Control text | 12 / 12 | swatch 20×20、圆角 6；色板不得浮在输入框左侧变成“两个控件” |

**单位入框（全局）**：所有可编辑数据框的单位必须显示在输入框内部，禁止在框后、行尾或独立列再出现一次。字段 label 只写用途，不带单位，也不写单位括号。

- 文本/数字输入用 `Input` 的 `unit`；整数参数用 `NumberStepper` 的 `unit`（`appearance="stepper"` 与 `"field"` 的单位都在控件框内）；数量用 `QuantityStepper`（透传单位给 `NumberStepper`）；三边尺寸用 `DimensionGroup`（长/宽/高各自框内 `cm`）。
- 单位与前缀等框内槽位统一走 `.field-affix`：`.field-affix__suffix` 取 `--label-2`，货币等前缀 `.field-affix__prefix` 保留 `--label-3`；外壳承担边框、焦点环与错误/禁用状态。
- 数值居中字段（`NumberStepper` 的 `field` 外观、柜体结构编辑器的本层容量）把单位及尾部动作作为不参与输入宽度分配的框内右侧覆盖层；数值中心以整个输入框为基准，不因单位或重置按钮偏移。
- 可访问性：`Input` 的单位后缀经 `aria-describedby` 关联到输入框；`NumberStepper` 的单位同时进入 `aria-valuetext`（如「30 天」）；滑杆读数保留单位，由控件读屏值提供。
- 只读展示、统计、滑杆读数、单位定义/包装比例/规格自由文本不是数据框，可保留单位。禁止把单位写成 label 后缀、行尾文本或独立的行尾单位列。

**整数输入编辑约定**：

- `NumberStepper` 以及同类的即时整数输入在聚焦编辑期间保留本地草稿：允许暂时为空、仅负号（仅 `min < 0`）与尚未进入 `[min, max]` 的中间数字；键入过程不 clamp、不补位、不以受控值覆盖草稿。
- 草稿当前已是 `[min, max]` 内整数时立即上报；键入路径不吸附 `step`。空串、越界与非数字草稿只更新本地草稿，失焦或 Enter 时才提交。
- 提交时：空串回落当前受控值；有限整数按 `[min, max]` 收敛并回显权威值；非法字符丢弃；只接受整数，小数与指数写法不保留；负号只在 `min < 0` 时允许。
- `NumberStepper` 的 −/+ 按钮与 ↑/↓、Home/End 仍按 `step` 网格或边界提交；外部 `value` 变化（表单重置、他人保存、切换选中）只在非编辑态同步草稿。
- 其他直接输入整数的字段（柜体结构本层容量、收纳盒叠放层/列/占位、标签模板宽高修正千分比、物品拆分数量、邀请有效期与使用次数）使用同一“本地草稿 + 失焦/Enter 提交”语义；允许空值的容量字段把空串解释为清空覆盖值。需要小数的字段（`DimensionGroup`、标签自定义尺寸）保留小数字符串草稿，不经过整数 stepper。

宽度规则：

- `full`：占满字段列，默认用于名称、备注、地址、尺寸等主字段。
- 两个等宽次字段：`grid-template-columns: repeat(2, minmax(0, 1fr))`，行间距 16。
- 短字段：价格、条码等使用 `--field-short-w: 252px`，两列各 252，最大宽度 `252×2+16 = 520`；在 520 宽右栏中恰好与整行齐边，宽对话框内仍保持短字段不拉满整行。
- `inline`：设置行的短值使用 `--field-inline-w: 160px`，标签与控件同一行时不会因值长短跳动。
- 不允许“同样两个字段一个 252px、一个 320px”，除非语义宽度差异已登记并测试。

### 3.2 选择与切换类

| 控件 | 视觉高度 | 字体角色 | 圆角/间距 | 说明 |
|---|---:|---|---|---|
| 分段控件 `Segmented` | 外 38 / 项 32 | Chip 14/19 | pill，项间 2 | 2–4 个短选项；不得塞入 7 个长选项 |
| Chips | 32（有效命中区 44） | Chip 14/19 | pill，水平 13 | 筛选/标签；选中使用 accent-soft + accent；横向滚动用 `ChipsScroller` |
| 步进器 | 外≥44（视觉 38），按钮 30 | Value 16，tabular | pill / 圆钮 | 数字输入与 +/- 同组；按钮命中区 44；共享 `NumberStepper` 只接受整数，`appearance="stepper"` 保留 −/+，`field` 为直接输入框；数值输入居中（`field` 的输入占满整框，单位后缀绝对定位在框内右侧且不参与居中）；单位在框内；结构编辑器的分区宽/层高与柜体整体尺寸使用同一控件 |
| 滑杆 | 命中 44 | 不适用 | 轨道 6 / 拇指 26 | 只改轨道颜色与尺寸 token；不可压缩命中区 |
| 开关 | 51×31，命中 44 | 不适用 | pill | 开启 success；只用于布尔状态，不作为按钮 |
| 复选 | 视觉约 16 | 不适用 | 小圆角 | 表格内 15×15；有效命中区由行/标签扩大；必须可键盘操作 |
| 日期/周期选择 | 44 | Control 16 | 12 | 与普通输入同高同字 |

### 3.3 按钮、链接与徽标

| 类型 | 高度 | 字体角色 | 内边距 | 状态/对齐 |
|---|---:|---|---|---|
| Primary | 46 | Button 16/600 | `0 20px` | 实色 accent；hover 加深；active 缩放；disabled 45% 且不可点 |
| Secondary / tint | 46 | Button | `0 20px` | accent-soft 背景，accent 文字 |
| Ghost | 46 | Button | `0 20px` | 透明背景，accent 文字；用于低权重动作 |
| Danger | 46 | Button | `0 20px` | 仅破坏性主操作；danger-ghost 用于行内次要危险动作 |
| Icon | 44×44 | 不适用 | 0 | 必须有 `aria-label`；视觉圆 28–38 由内容决定 |
| Small | 36 | Button 16/600 | `0 15px` | 只缩小高度和内边距；文字字号不变；移动端命中区补到 44 |
| Large | 53 | Button | `0 20px` | 页面唯一主操作 |
| 链接 | 行高跟随正文 | Body（客户端 16/23、管理台 14/20） | 0 | accent/链接色；hover/focus 有下划线；不得缩小成 Caption |
| Badge | 22 | Badge 12/14/600（管理台 11/16/600） | `0 8px` | pill；状态色只调整前景/背景，不改字号 |

按钮横向对齐：表单/对话框底部右对齐；页面操作条主操作拉满，次操作居中；列表行内操作右对齐。同一操作区不得混用三种高度。

### 3.4 数据与容器类

| 组件 | 规格 | 字体角色 | 规则 |
|---|---|---|---|
| 表格表头 | 行高 32/36/40（随密度） | Table header 12/14/600（管理台 11/16/600） | 表头文字不换行；排序控件继承表头字号 |
| 表格行 | 36/44/52（随密度） | Table cell 14/19/500（管理台 12/17/500） | 名称列可提高字重；数字列右对齐 + tabular-nums；单元格不因行高改字号 |
| 卡片 | 内边距 16–18，圆角 22–28 | Card title 16/23，正文 Body/Caption | 卡片标题不超过 Section title；卡片内不再套一层“小标题” |
| Dialog | 440 / 720 / 980 / 1120 四档宽 | Dialog/Section title 客户端 18/24、管理台 16/22；Card-group 17/22 | 见 §4.4 |
| Sheet | 最大 82% 高（medium 68%） | Dialog title + Body | 标题、正文、操作与 Dialog 同角色 |
| Toast | 自适应 | Field label + Caption | 单行优先，不缩小字号 |
| 空态 | 居中 | Section title + Body + Caption | 一个事实 + 一个主要动作；不得堆插画 |
| 错误态 | 行内/整页二选一 | Section title / Caption | 原因可读、有重试；不得用更小字号或危险色代替说明 |
| 统计/KPI | 数值 24/28，等宽数字 | Value / Page title（按层级） | 数字与单位分开；正文标签使用 Caption |

控件有效命中区：移动端所有可点元素至少 44×44；视觉更小的按钮、chip、图标钮由 L1 `layout-invariants.css` 伪元素扩展到 44。页面不得自行加 `padding` 补命中区。

---

## 4. 版面规则

### 4.1 表单栅格

表单从“字段用途”而不是“剩余空间”决定宽度：

| 字段类型 | 宽度 | 示例 |
|---|---|---|
| 主字段 | 整行（100% 列宽） | 名称、备注、地址、尺寸组 |
| 次字段 | 两列等宽 `1fr 1fr` | 分类/品牌、厂家/型号、颜色/状态 |
| 短字段对 | 两列各 `--field-short-w`，最大宽度 `2×252+16` | 价格/条码、日期/数量 |
| 行内短值 | `--field-inline-w`（160） | 设置行的阈值、数量 |

- 标签始终在控件上方，形成“标签 → 控件 → 提示/错误”的固定行结构；标签与控件间距 8，控件与提示间距 8。label 只写用途，不带单位或单位括号；可编辑数据框的单位显示在框内。
- 同一行的字段顶部对齐；有 hint 与无 hint 的字段不为对齐而补空白。
- 错误和 hint 占用同一位置，错误出现时替换 hint；不得让错误文字字号小于 13。
- 禁止用 flex 把标签和输入挤在同一行导致中文标签竖排；需要标签左置时使用 `FormField layout="inline"` + 固定标签列。
- 禁止给单个 input 写 `max-width` 或行内宽度；宽度由字段/栅格语义决定。

### 4.2 间距节奏

只允许四档组间距：**8 / 12 / 16 / 24**。

| 用途 | 值 |
|---|---:|
| 标签 → 控件 | 8 |
| 控件 → 提示/错误 | 8 |
| 同一行相邻字段 | 16 |
| 字段组内同一语义的字段 | 16 |
| 字段组 → 下一字段组 | 24 |
| 卡片内边距 | 16（紧凑）/ 18（常规） |
| 卡片间距 | 12 |
| 区块间距 | 24 |
| Dialog 左右栏间距 | 32 |
| 页面左右留白 | 20（手机）/ 容器自适应（宽屏） |

不等于以上值的 `10/14/20/22/28` 不再作为组间距新增；它们只能作为组件直径、图标或既有视觉尺寸存在，不能承担排版节奏。

### 4.3 标题与内容对齐

- 页面标题与页面内容左边缘对齐；页头右侧动作与内容右边缘对齐。
- 区块标题与卡片内容左边缘对齐；标题右侧的说明/动作与内容右边缘对齐。
- 表单标签左对齐；只读事实值右对齐；同类值的数字列右对齐。
- 左右两栏之间不靠“把标题放大”制造分区：用 18 的 Section title、24 的分组间距与 1px 分隔线建立秩序。
- 卡片内部的标题不得跨出卡片边框；长标题允许两行，但不得缩小字号或使用省略号隐藏关键操作。
- 表格中名称列左对齐、数字列右对齐、状态列居中；表头与列体使用同一列模板。

### 4.4 Dialog 版面

| 档位 | 最大宽度 | 典型用途 |
|---|---:|---|
| sm | 440 | 确认/危险操作 |
| md | 720 | 常规表单 |
| lg | 980 | 单栏编辑 |
| xl | 1120 | 双栏详情/编辑 |

- 头部：上下 24/16，左右 24；标题 Dialog title（客户端 18/24、管理台 16/22），副标题 Caption（客户端 12/16、管理台 11/16）。
- 主体：内边距 24；内容区是唯一滚动区；左右栏各自可滚动时高度必须一致。
- 双栏：`repeat(2, minmax(0, 1fr))`，列间距 32；左右等宽。不得用 1.02/0.98 之类的随机比例。
- 左栏对象名使用 Dialog title 级别（18/600），区块标题 18/600，字段标签 14/500，事实值 16/500。
- 右栏顶部是 Section title（如“编辑物品”）+ 一个 Caption 说明；内部表单分组标题 16/600；每组前用 1px 分隔线与 24 上间距。
- 页脚：右对齐，间距 8，上下 16/24；主操作在右、取消/关闭在左；危险操作不与主操作同色。
- 不得在 Dialog 内再放一个完整页面标题；不得用 28/30 的 Display 字号作为弹层标题。

**物品编辑 Dialog 的固定结构**：

```
Dialog title：物品详情（18/600）
  ├─ 左栏：对象名（18/600）
  │    ├─ 库存（Section 18）→ 正文 16 / 值 16
  │    ├─ 规格（Section 18）→ 标签 14 + 值 16
  │    └─ 位置、标签与备注（Section 18）
  └─ 右栏：编辑物品（Section 18）
       └─ 基本信息（Card title 16）：
            ├─ 名称全宽
            ├─ 价格/条码各 252 等宽（与行网格齐边）
            ├─ 分类/品牌、厂家/型号、颜色/状态两列等宽
            └─ 尺寸整行
```

### 4.5 表格

- 表头高度 32/36/40，行高 36/44/52，由管理台密度决定；表头到表体之间没有额外 gap。
- 表头字号固定（客户端 12/14/600、管理台 11/16/600），表体固定（客户端 14/19/500、管理台 12/17/500）；密度变化不改变字号，只改变行高与上下内边距。
- 单元格水平内边距 12（首末列 16），数字列右对齐且等宽数字。
- 状态徽标 22/11，不因行高放大。
- 表格横向滚动只发生在表体容器内；不允许页面级横向滚动。
- 空态占表格主体高度（≥220），标题 18、说明 Caption 13、一个行动。

### 4.6 ActionDock / ActionBar 与空态

- 表单页的唯一主操作由 `ActionDock` 的 `form` 变体承载（`ScreenScaffold.actionDock` 的浮动坞）；ActionBar 承担其他页面/Sheet 的流末端操作区，`pinned` 由脚手架安全区之上的浮动坞承载（不画固定条带），`inline` 放在内容末端。
- 主操作使用 Button 16/600，占满可用宽度（`btn--block`）；次操作使用无底色文本或 ghost，高度 44。页面级底部操作区不重复取消/返回：推入式表单的取消/返回由顶部导航返回与未保存离开确认承担，弹层内取消留在弹层页脚。
- 空态/错误态复用 `PageState` 或共享空态组件：标题 18、正文 16、说明 12、一个主操作。
- 不把“空”交给一行更小的灰色说明；没有数据时给出原因与可执行动作。

### 4.7 允许 / 禁止示例

允许：

```tsx
<Input label="重量" value={weight} unit="kg" hint="最多保留一位小数" onChange={setWeight} />

<NumberStepper
  label="临期窗口"
  value={days}
  min={0}
  max={180}
  unit="天"
  onChange={setDays}
/>

// 带货币前缀的复合字段仍使用共享 `.field-affix`，单位留在框内
<FormField label="价格" hint="按元填写，最多两位小数">
  <div className="field-affix">
    <span className="field-affix__prefix">¥</span>
    <input className="field-affix__input" />
    <span className="field-affix__suffix">元</span>
  </div>
</FormField>
```

禁止：

```tsx
// 单位在框后/行尾或 label 里，字段没有框内单位槽位
<FormField label="临期窗口（天）">
  <div>
    <NumberStepper label="临期窗口" value={days} min={0} max={180} onChange={setDays} />
    <span>天</span>
  </div>
</FormField>

// 价格前后缀各占一个 flex 子项，导致输入框实际可视宽度比同列小
<div className="price-row">
  <span>¥</span>
  <input style={{ width: 180 }} />
  <span>元</span>
</div>
```

允许：

```css
.adm-form__row--short {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, var(--field-short-w)));
  max-width: calc(var(--field-short-w) * 2 + var(--form-row-gap));
}
```

禁止：

```css
/* 页面私改字号、私造短输入宽度 */
.admin-page input { font-size: 13px; }
.price-input { max-width: 160px; }
```

---

## 5. 客户端与管理台的一致性

| 维度 | 客户端 | 管理台 | 是否共享 |
|---|---|---|---|
| 字号角色 | `--type-*` 第 1–8 级 | 同角色矩阵的管理台上下文值 | 是 |
| 表单控件 | `fields.css` | `fields.css` | 是 |
| 按钮/chip/badge | `controls.css` / `primitives.css` | 同左 | 是 |
| 页面标题 | 第 2 级 Page title | 同角色（§2.1 管理台列） | 是（按上下文矩阵取值） |
| Dialog/Sheet 标题 | 第 3 级 Section + Dialog | 同角色 | 是（按上下文矩阵取值） |
| 正文/只读值 | 第 5 级 Body / Value | 同角色 | 是（按上下文矩阵取值） |
| 说明文字 | 第 7 级 Caption | 同角色 | 是（按上下文矩阵取值） |
| 表格 | 无 | 第 8 级表头 / 第 6 级单元格 | 管理台专用数据角色 |
| 密度 | 屏幕宽度决定布局 | 行高 36/44/52、间距可切档 | 仅几何；字号不变 |
| 页面边缘 | 20px gutter | 24px 内容内边距 | 平台布局，不改变角色 |

管理台的表格、Inspector、Dialog 不拥有独立字号体系；其文字仍从同一角色矩阵取值，按 §2.3 的上下文矩阵整体缩放。管理台只能额外拥有“行高/间距/列宽”的密度变量，密度不改变字号或字重。

---

## 6. 实现映射与门禁

| 规则 | 实现位置 |
|---|---|
| 角色 token 与字距 | `apps/web/src/styles/tokens/primitives.css`、`semantic.css`；管理台上下文矩阵在 `admin/styles/base.css` |
| 页面标题 | `components/layout/PageHeader.tsx` + `styles/page-head.css` |
| 表单字段/标签/字段组 | `components/layout/FormField.tsx` + `styles/layout-primitives.css` |
| 输入/下拉/多行/前后缀 | `styles/fields.css` |
| 数据框单位槽位 | `components/fields/Input.tsx`（`unit`）、`components/layout/NumberStepper.tsx`（`unit`）、`components/fields/QuantityStepper.tsx`、`components/fields/DimensionGroup.tsx`；视觉在 `styles/fields.css` 的 `.field-affix` |
| 按钮/chip/badge/列表 | `styles/controls.css`、`styles/primitives.css` |
| Sheet/分段/滑杆/开关/Toast | `styles/overlays.css` |
| Dialog/Inspector/命令面板 | `components/desktop/Dialog.tsx`、`Inspector.tsx` + 各自 `.module.css`（命令面板浮层在 `styles/desktop.css`） |
| 数据表/筛选栏 | `components/desktop/DataTable.tsx`、`FilterBar.tsx` + 各自 `.module.css` |
| 管理台壳层/视图 | `admin/styles/base.css`、`shell.css`、`views/*.css` |
| 物品编辑字段 | `admin/views/items/ItemEditorFields.tsx` |

排版契约分为静态单元测试与运行时视觉证据两层；测试入口仍只有 `ops test`，不维护独立测试注册表：

- **静态角色与几何契约**：以单元测试形式存在（`styles/typography-*.test.ts`、`styles/font-policy.test.ts`、`styles/hit-truncation.test.ts`、`components/ui/button-contract.test.ts` 等），随 `ops test` 的 unit 适配器在 `ci` profile 执行，覆盖 token 映射、严格层级、页面/feature 无任意 `font-size`、输入 44/16、字距成对、表单与 Dialog 几何和控件高度。
- **字体生成物校验**：`vite build` 的字体插件与 `tools/fonts/verify-fonts.mjs` 校验字体文件数/字节/`unicode-range`/preload/主 CSS 预算，由 `ops test` 的 site 适配器重放。
- **运行时视觉证据**：隔离浏览器通过 `node tests/e2e/run.mjs --check visual` 等检查采集截图与布局/遮挡断言（`tests/e2e/test-results/`），用于评审对照；这些检查模块不在 `ops test` 的 e2e 适配器内（该适配器执行 smoke/isolation/bundle），证据随改动附上。软件渲染只用于结构与视觉不变量，不代表目标硬件帧率。截图与像素对照只用于发现非预期变化，**不证明 UI 正确、修复完成或设计质量**；正确性以 Page Spec、设计审查、真实任务验收、真机状态矩阵与可访问性/尺寸/排版/交互验收为准。
- **完整阻断**：`ops test --profile release` 在 tag 上重跑全部检查；`ops ci` 只在 GitHub 不可用时做构建兜底，不作为测试通过依据。

新增控件或页面时：

1. 先查本文角色表，确定唯一角色；
2. 再查 L1 是否已有同类控件；
3. 只写布局（列宽、顺序、间距使用 8/12/16/24）；
4. 把角色/几何测试放进既有测试文件，随 `ops test` 的 unit 适配器执行；
5. 需要实测 computed 值时用隔离浏览器截图/审查工具取证，不靠肉眼判断字号。

## 7. 边界

- 动态字体缩放（Dynamic Type）属于 P1 边界：首版固定语义字号；扩展点在角色层，只需缩放角色 token，不逐页改字号。
- 3D HUD/相机取景属于沉浸表面，可使用第 8 级 Badge/Tab/Keycap（客户端 12/14、管理台 11/16；键帽 11/14/600），不得把该密度带回表单或正文。
- 数据可视化中的坐标轴、图例可以使用专门的图表 token，但不能把图例字号用作界面元信息。
- 打印标签/条码的大号数字属于领域组件，使用 `--font-number` 与显式图表/打印规格，不进入本角色矩阵。

相关文档：[设计系统](./03-design-system.md) · [字体逻辑与排版校验](./typography-logic-review.md) · [UI 布局系统](../architecture/implementation/ui-layout-system.md) · [设计系统实现契约](../architecture/implementation/design-system.md) · [CI 测试体系](../architecture/operations/ci-test-strategy.md)。
