# 共享 UI 原语语义与 API 契约 — 归位 GUIWEI

本文位于设计层的组件语义层，回答「一个短标签该用哪个原语、每个原语承接什么语义、调用方通过哪些 props 表达状态、扩展如何保持兼容」；它是共享 UI 原语**语义分工与使用契约**的权威。视觉取值（颜色、字号、材质、几何）以[设计系统](./03-design-system.md)与[字体角色与控件系统](./typography-and-controls.md)为准，组件存在性、归属与禁止重复以[共享组件注册表](./component-registry.md)与[组件准入规范](./component-admission.md)为准，管理台壳层与视图结构以[管理台设计契约](./06-admin-console.md)为准。三层冲突时按此优先级解释。

## 1. 语义分工

每个原语只承载一类语义。用错原语不是外观问题：交互原语会让只读信息看起来可点，状态原语会让分类标签看起来像系统状态。

| 原语 | 只承载 | 不承载 | 入口 |
|---|---|---|---|
| `Badge` | 状态与固定短属性（在库/待审核/系统作用域/角色） | 用户可编辑的分类、标签；可点击动作 | `components/layout/Badge.tsx` |
| `Chip` | 可筛选、可切换的标签（选中态即筛选/切换状态） | 只读展示；导航页签 | `components/layout/Chip.tsx` |
| `Tag` | 只读的分类与标签展示 | 点击、切换、选中态 | `Chip` 的 `readOnly` 变体（渲染 `<span>`） |
| `Segmented` | 同一视图内的互斥切换 | 页签导航；筛选条件 | `components/layout/Segmented.tsx` |
| `FilterBar` | 桌面视图的搜索、筛选、排序、计数、唯一的清除入口与动作插槽 | 客户端移动筛选栏；按已加载行的客户端过滤 | `components/desktop/FilterBar.tsx` |
| `DataTable` | 桌面列表渲染与行交互事件转发 | 业务状态、筛选与选中集合；筛选栏职责 | `components/desktop/DataTable.tsx` |

规则：

- **状态用 Badge，筛选用 Chip，只读标签用 Tag。** 同一个值不应在目录卡里用 Badge、在详情里用 Tag；分类与用途一旦确定，全应用保持同一原语。
- **Tag 是只读语义，不是禁用状态。** 禁用表示「本来可操作、暂时不可」，只读表示「本来就不承载动作」；只读展示不用 disabled button 表达。
- **可筛选标签不得降级成只读。** 需要用户点按筛选时用 Chip 并维护选中态；不需要动作时用 Tag，不能保留可点外观再用 `title` 解释。
- **一个区域只有一个主操作。** 行内主按钮、行标题主操作与页面主操作分属不同层级，由布局与列配置表达（见 §5），不靠复制按钮样式。

## 2. Badge

### 2.1 契约

| prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `children` | `ReactNode` | 必填 | 状态短语，2–4 字最佳；状态必须由文字独立可读 |
| `tone` | `"neutral" \| "accent" \| "success" \| "warning" \| "danger" \| "muted"` | `"neutral"` | 只表达语义色，不承担层级或尺寸 |
| `dot` | `boolean` | `false` | 在文字前渲染状态点；颜色跟随 tone 的文字色，仅作强调 |
| `testId` | `string` | — | 稳定选择器 |

- 状态点带 `aria-hidden`：读屏只读状态文字，状态点不单独承载可访问信息。
- 状态点与文字同时出现；不允许「只有色点没有文字」的状态表达，也不允许用颜色作为唯一区分。
- 字号角色由 `--type-badge` 提供：客户端 12/14，管理台按上下文 token 整体缩放（11/16/600）。组件不覆盖字号、字重或高度。
- 高度固定 22，缩放不随表格行高变化；状态列在表格内不改字号。

### 2.2 禁止

- 用 Badge 展示分类、标签、计数之外的用户数据：分类与标签用 Tag。
- 在 Badge 上挂点击、菜单或链接：需要动作时用 `TableRowAction`/`Button`，状态本身不承担动作。
- 为不同页面复制一套 `.badge--*` 类或自造状态色：状态色只由共享视觉层提供。

## 3. Chip（筛选/切换）与 Tag（只读）

两者共享胶囊视觉，但语义与 DOM 不同：Chip 是交互元素，Tag 是只读文本。

### 3.1 Chip 契约

| prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `children` | `ReactNode` | 必填 | 标签文案；短词，长文案先缩短 |
| `readOnly` | `boolean` | `false` | Tag 语义：渲染 `<span>`，不可聚焦、无 `aria-pressed`、忽略 `onClick` |
| `onClick` | `() => void` | — | 交互态的点击/切换动作 |
| `active` | `boolean` | `false` | 交互态的选中状态，透传为原生 `aria-pressed` |
| `disabled` | `boolean` | — | 交互态暂不可操作；必须能解释原因（`title` 或行内说明） |
| `tone` | `"plain" \| "tinted" \| "accent"` | `"plain"` | 筛选标签的语义色调 |
| `icon` | `IconName` | — | 前置图标；只做辅助识别 |
| `title` / `testId` | `string` | — | 补充说明与稳定选择器 |

交互约束：

- 交互态渲染原生 `<button type="button">`，**始终**输出 `aria-pressed`（布尔值），选中态不靠 `.is-active` 类或颜色单独表达。
- 同一组筛选 chip 的选中语义互斥或可叠加由业务决定；组件只保证每个 chip 的 pressed 状态真实。
- 无 `onClick` 且未声明 `readOnly` 的调用是历史兼容路径（渲染 disabled button），仅用于尚未迁移的展示位；新代码一律用 `readOnly`。
- 命中区由 L1 统一扩到 44pt，组件不写内边距补命中区。

### 3.2 Tag（`readOnly`）语义

Tag 的 DOM 是 `<span class="chip chip--readonly" data-readonly="true">`：无 tabindex、无按钮角色、无按下反馈；保留 `--field-border` 1px 描边与 `--surface-2` 底色，几何比交互 Chip 紧凑（见 §3.3）。

- 分类、标签、作用域等只读信息用 `<Chip readOnly>`；需要提示完整文本时传 `title`。
- 卡片内标签最多 2 个，多出的用 `+N` 只读标签合并展示；标签组不换行撑高卡片（N 由调用方计算，仍用同一只读样式渲染）。
- 只读标签不承载点击：即使外层卡片整卡可点，标签自身也不得成为筛选入口；筛选入口放在卡片外或详情内。
- 只读标签的图标只作识别，不表达状态。

### 3.3 尺寸与字号：状态/标签/筛选三套几何

三者共用胶囊语言，但尺寸对应各自的语义与命中要求，不互相借用：

| 原语 | 高度 | 水平内边距 | 字号角色 | 用途与几何来源 |
|---|---:|---:|---|---|
| `Badge` | 22 | 8 | `--type-badge` | 状态；高度固定，不随行高与上下文缩放变化 |
| Tag（`Chip readOnly`） | 约 21 / 23（自动） | 8 | `--type-table-cell` | 只读分类与标签；高度由「Label/Cell 行高 + 2px 上下内边距」派生，无固定高度 token，不承担点击目标 |
| Chip（筛选/切换） | 32 | 13 | `--type-chip` | 可点筛选与切换；高度取 `--chip-h`，L1 把命中区扩到 44pt |

- Tag 高度随字号角色联动：管理台 Label/Cell 12/17 + 4px 内边距 = 21px，客户端 14/19 + 4px = 23px；字号与框高不允许各自独立写死，避免出现「外框比标题行还大」的标题级标签。
- Tag 宽度由内容与内边距决定，超长文本由调用方在 `title` 中保留完整值；标签不做多行，也不为放下长文本放大字号。
- 筛选 Chip 的 32px 是可点控件的视觉高度，不用于只读标签；Tag 不使用 44pt 命中区扩展，因为它不承载动作。
- 字号只取八级角色矩阵中的 Label/Cell 级：页面与 feature 不写 `font-size`，组件不新增字号档位；Tag 文本不得使用标题级字号。
- 管理台筛选栏的筛选 chip 与分段项共用同一字号角色，只通过容器排布决定宽度。

## 4. Segmented

### 4.1 契约

| prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `options` | `readonly { value, label, icon? }[]` | 必填 | 2–4 个短选项；不塞入长选项或 7 个以上选项 |
| `value` | `string` | 必填 | 受控选中值 |
| `onChange` | `(value) => void` | 必填 | 选中变化；键盘切换同样触发 |
| `align` | `"start" \| "stretch"` | `"start"` | 宽度策略：默认收在内容宽，`stretch` 才占满容器 |
| `testIdPrefix` / `ariaLabel` | `string` | — | 锚点前缀与页签组可访问名称 |

- 容器是 `role="tablist"`，选项是 `role="tab"`，选中态只用 `aria-selected` 表达；roving tabindex 保证 Tab 只停在当前项。
- 方向键在组内循环并自动切换选中内容，`Home`/`End` 跳到首/末项；页面不再自绘 tablist。
- `align="start"` 是默认：分段控件作为 flex/grid 子项时不会被拉成整行空药丸；需要等分整行时才显式 `stretch`。
- 导航页签、底部 TabBar 与筛选条件不属于 Segmented：导航由壳层承担，筛选由 Chip 承担。

## 5. FilterBar

### 5.1 契约

| prop | 类型 | 说明 |
|---|---|---|
| `search` | `{ value, onChange, onSubmit?, placeholder?, label?, submitLabel? }` | 受控搜索；回车或搜索按钮提交，视图写 URL 并重置游标 |
| `filters` | `readonly FilterBarFilter[]` | 筛选维度：`select`（默认）或 2–5 个快捷 `chips`；`value` 为空串表示默认值 |
| `sort` | `{ value, options, onChange, label? }` | 服务端排序；组件不排序已加载行 |
| `count` | `{ total, loaded?, label? }` | 结果计数；默认文案按服务端总数与已加载数生成 |
| `activeFilters` | `readonly { id, label, onRemove }[]` | 生效筛选的可移除 chips；提供时覆盖自动派生 |
| `hasActiveFilters` | `boolean` | 筛选态判定覆盖；用于 URL 深链产生、但不在筛选控件中体现的条件 |
| `onReset` / `resetDisabled` | `() => void` / `boolean` | 唯一全量清除入口与禁用态 |
| `actions` / `tools` / `batchBar` | `ReactNode` | 右侧视图动作、排序左侧工具与批量条插槽 |
| `testId` / `ariaLabel` | `string` | 根锚点与筛选区可访问名称 |

生效筛选规则：

- 未传 `activeFilters` 时，从 `filters` 的当前值自动派生 chips：仅 `value !== ""` 的维度出现，文案为「维度：当前选项」，移除动作把该维度重置为默认值。
- 传 `activeFilters` 时完全以调用方为准：搜索词、URL 深链筛选或跨控件组合条件由视图显式提供，组件不猜测。
- 无生效筛选时「清除筛选」隐藏；筛选态由 `hasActiveFilters`、自动派生的生效筛选、非空搜索词与 `resetDisabled === false` 共同判定。
- **全栏只保留一个全量清除入口**：生效筛选 chip 的移除按钮只移除单项，不再提供第二个「重置/清空」按钮；批量条与视图动作不算清除入口。

### 5.2 视觉与可访问性

- 搜索框与下拉的描边消费 `--field-border`（对比度 ≥3:1），hover 消费 `--field-border-hover`，focus 环消费 accent；不得用分隔线色伪装输入框边框。
- 筛选区使用 `role="search"` 与可访问名称；计数变化用 `aria-live="polite"`；生效筛选容器以 `role="group"` + 「生效筛选」命名。
- 移除 chip 的可访问名称必须含完整条件（「移除筛选：房间：次卧」），不能只读一个 × 图标。
- 控件一字排开时允许换行；主操作靠右，不因换行落到下一行左侧形成第二套起点。
- 筛选一律走服务端；组件不提供「按已加载行客户端过滤」能力，避免两套筛选语义。

## 6. DataTable

### 6.1 列宽策略

列定义新增 `sizing`，缺省时保持既有行为，其他管理台表格不需要改动：

| `sizing` | 网格轨道 | 用途 |
|---|---|---|
| `"fill"` | `minmax(minWidth ?? 140px, 1fr)` | 主列/名称列吃掉剩余宽度 |
| `"content"` | `fit-content(maxWidth ?? minWidth ?? 200px)` | 状态、角色等短字段：按内容宽排布并收口上限（状态列 ≤120） |
| `"fixed"` | `width`（数字按 px、字符串原样）；无 `width` 时用 `minWidth` | 更新时间列固定 120、右对齐 |
| 缺省 | 有 `width` 用显式宽度，否则按 `minWidth ?? 140px` 吃剩余宽度 | 既有调用保持原列宽 |

约束：

- 数字列右对齐并消费 `font-variant-numeric: tabular-nums`；时间列固定 120 并右对齐。
- `pin: "right"` 的固定列必须能确定宽度：显式 `width`，或 `sizing: "content"` + `maxWidth`；表头覆盖层与真实列同源计算，不出现第二个操作表头。
- 表格最小宽度、横向滚动、密度与粘性表头由组件承担；视图只给列定义、行渲染与事件。

### 6.2 行标题主操作 tone

`DataTableColumn.titleTone` 由列配置行标题的语义色，组件不猜测业务语义：

| 取值 | 含义 |
|---|---|
| `"default"` | 行标题主操作的默认强调（标题字重） |
| `"primary"` | 该行唯一的主动作（如查看/继续/发布入口） |
| `"danger"` | 破坏性主操作（如确认删除），仅当该行动作本身就是破坏性时使用 |

- 提供 `titleTone` 即标记该列为行标题列；不提供的列保持普通 Table cell 角色，不引入额外强调。
- 行标题的强调只由列配置表达，视图不再为同一语义各写强调类；同一行最多一个 `primary`。
- 行内次要动作与治理动作仍用 `TableRowAction` 与行菜单，不因行标题主操作而复制按钮样式。

### 6.3 通用约束

- 表格只有一套状态源：筛选、排序、选中集合由视图持有，`DataTable` 只渲染与转发事件。
- `role="table"` 语义、`aria-sort`、`aria-selected`、行焦点与键盘（`Enter` 打开、`Space` 勾选、`Shift+F10` 行菜单）由组件负责；单元格内容复用 Badge/Tag/进度条等共享原语。
- 空态、加载骨架、错误态由视图传入或复用共享空态/页面状态；表格内不再渲染第二套空态视觉。

## 7. 兼容与迁移

- 扩展 props 全部可选，现有调用点的 DOM、类名与事件约定不变；不了解视觉落点的视图无需修改。
- 只读展示的迁移路径：disabled Chip / 纯文本标签 → `Chip readOnly`；只读信息不要继续用 disabled button。
- Tag 几何只由 `.chip--readonly` 承担：`readOnly` 调用方不需要新增 props；筛选 Chip 的 32px 点击高度不受影响。标签行容器如需与标题对齐，用父级 flex 居中而不是把 Tag 重新写成 32px。
- `Segmented` 的默认宽度从「容器决定」收敛为「内容宽」：原本依赖整行宽度的位置显式传 `align="stretch"`。
- `FilterBar` 的 `onReset`/`resetDisabled` 调用约定不变；「清除筛选」按筛选态自动显隐，URL 深链筛选需要在视图侧补充 `activeFilters` 或 `hasActiveFilters`，否则会被判定为无筛选。
- `DataTable` 的缺省列宽逻辑不变；只有显式声明 `sizing`/`titleTone` 的列使用新策略。
- 语义变化先更新本文，再更新页面与 feature 的调用；视觉取值只改共享层，不在页面或 feature 复制第二套。

## 8. 禁止清单

- 用 Badge 表达分类/标签，或用 Tag 表达状态。
- 只读信息使用可点 Chip/disabled button，再靠 `title` 解释不可点。
- Segmented 承载导航页签、筛选条件或超长选项；默认让分段控件被容器拉成整行。
- FilterBar 出现第二个全量清除入口；筛选控件使用分隔线色边框。
- 视图私算表格列宽、在单元格里自造第二套徽标，或绕过 DataTable 直接拼网格。
- 用颜色单独表达状态或选中（必须在文字、`aria-pressed`/`aria-selected` 中有等价语义）。

相关文档：[设计系统](./03-design-system.md) · [字体角色与控件系统](./typography-and-controls.md) · [管理台设计契约](./06-admin-console.md) · [模型库页面设计](./pages/models.md) · [共享组件注册表](./component-registry.md) · [组件准入规范](./component-admission.md) · [设计系统实现契约](../architecture/implementation/design-system.md) · [UI 契约矩阵](../architecture/implementation/ui-contract-matrix.md)
