# 共享组件注册表（UI 框架唯一清单）

本文是共享 UI 组件库的唯一权威清单：登记 `components/ui`、`components/layout`、`components/fields`、`components/patterns` 中允许存在的组件、所属能力族、准入状态、唯一职责与禁止重复规则；同时登记 feature 私有领域组合与未准入待合并组件。任何新增组件默认拒绝，必须经提案、独立对抗评审与 Lead 批准后才能出现在本表。

<!-- ui-framework-registry-fingerprint:2b74348a9796 -->

## 1. 准入规则（默认拒绝）

1. **canonical 封闭**：每个能力族只能有一个 canonical 实现；新组件先进[组件准入流程](./component-admission.md)，不是直接改本表。
2. **variant 优先**：同一角色的差异只能通过既有 canonical 的受控 variant（`variant`/`size`/`tone`/`data-*`）表达；新增同角色 canonical 由 `REG-10` 拒绝。
3. **单用途不共享**：只有 1 个真实消费场景的视觉组件不得成为 canonical（`REG-09`），只能作为 feature 私有领域组合（零视觉）或合并进既有 canonical。
4. **审批闭环**：非存量组件的 Registry 条目必须带 `status`/`approvedBy`/`reviewRef`/`replaces`/`consumers`；评审文档必须独立（作者 ≠ 评审人）、由 Lead 批准并给出组件级裁决，`REG-06`…`REG-08` 强制。
5. **冻结与迁移**：审查未通过的组件登记为 `deprecated` 或 `pending-merge`，冻结新增消费（`REG-11`），并按 `migration` 完成合并/删除后从本表移除。
6. **生成方式**：本文由 `node scripts/ui-framework-check.mjs --write-registry` 从 `scripts/ui-framework/component-registry.mjs` 生成；重命名/新增/删除/审批变化后必须重新生成，指纹不一致由 `REG-05` 拦截。

## 2. 共享组件（canonical / deprecated）

| 能力族 | 组件（导出） | 准入状态 | 视觉归属 | 审批/评审 | 消费文件数 | 唯一职责 |
|---|---|---|---|---|---|---|
| 按钮与点击触发 | `Button` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 104 | 填充/描边/幽灵/危险/文字链按钮的唯一公共入口；三档尺寸与 loading/disabled 契约。 |
| 按钮与点击触发 | `IconButton` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 8 | 纯图标按钮的唯一入口；视觉尺寸 28/34/40，命中区由 L1 扩到 44。 |
| 按钮与点击触发 | `LinkButton` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 25 | 行内文字链式动作的唯一入口（行尾“查看/管理”等次级动作）。 |
| 按钮与点击触发 | `TableRowAction` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 8 | 表格/列表行内 28px 动作的唯一形态；命中区由 L1 扩到 44。 |
| 按钮与点击触发 | `RowButton` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 12 | 整行/整卡可点按钮的唯一入口；四种固定布局，替代页面自拼原生按钮行（`className=row`）。 |
| 按钮与点击触发 | `ChipButton` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 7 | 胶囊切换按钮的唯一入口（筛选项/视图选择/预检项）；aria-pressed 状态由组件维护。 |
| 卡片与内容块 | `CardSection` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 19 | 标题 + 卡片区块的唯一结构；替代 section-header + settings-card 手工拼装。 |
| 卡片与内容块 | `MediaCard` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 服务端缩略图 + 名称 + 位置的可点媒体卡唯一实现。 |
| 卡片与内容块 | `RoomCard` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 房间插画 + 名称 + 柜子数的可点卡片唯一实现。 |
| 卡片与内容块 | `ActionTile` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 图标 + 标签的行动瓦片唯一实现（拍照/扫码/新建等入口）。 |
| 卡片与内容块 | `StatBlock` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 数值 + 标签的统计块唯一实现（家庭/空间概览）。 |
| 媒体展示槽 | `MediaStage` | canonical（已批准） | 零视觉（结构/几何/纯组合） | 评审（私有进度记录） | 2 | 展示区主媒体的固定比例槽唯一实现；只提供比例 + 填充几何，不渲染状态/设置动作。 |
| 行与设置项 | `ListRow` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 14 | 列表行原语（行首视觉 + 主体 + 尾部动作）的唯一实现。 |
| 行与设置项 | `SettingsRow` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 12 | 标签 + 值/控件的设置行唯一实现（含父开关下 dependent 子参数行与两列布局）；标签不换行、控件右侧可收缩，不提供行尾单位列，单位由控件自身承载。 |
| 行与设置项 | `ReminderRow` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 3 | 色点 + 标题/说明的提醒行唯一实现，可选尾部控件。 |
| 切换器与选项 | `Segmented` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 22 | 视图内切换的唯一公共入口（三层页签中的 Segmented 层）。 |
| 切换器与选项 | `Chip` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 14 | 筛选/分类标签的唯一公共入口（三层页签中的 Chips 层）。 |
| 切换器与选项 | `ChipsScroller` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 7 | 横向选项（≥5 或宽度不定）的唯一样式与滚动入口。 |
| 切换器与选项 | `Switch` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 7 | 开关状态的唯一公共入口（iOS 风格拨动开关）。 |
| 切换器与选项 | `Checkbox` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 受控勾选的唯一公共入口。 |
| 切换器与选项 | `Radio` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 1 | 受控单选的唯一公共入口。 |
| 状态与反馈 | `StatePanel` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 8 | 七态（loading/empty/error/offline-readonly/permission-denied/conflict 等）的唯一呈现入口。 |
| 状态与反馈 | `Badge` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 16 | 短状态标签的唯一公共入口；tone 只取语义色。 |
| 状态与反馈 | `Banner` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 26 | 页面顶部细条提示（离线只读/能力边界/反馈结果）的唯一实现。 |
| 页头与区块标题 | `PageHeader` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 4 | tab 页固定页头的唯一结构（display 标题 + caption + 工具槽）。 |
| 页头与区块标题 | `SectionHeader` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 5 | 区块标题 + 可选单个文字动作的唯一结构。 |
| 底部与操作区 | `ActionBar` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 22 | 整行底部操作区的唯一实现（跨页主/次操作）。 |
| 底部与操作区 | `ActionDock` | canonical（已批准） | 拥有共享视觉 | 评审（私有进度记录） | 4 | 悬浮胶囊操作入口的唯一样式与布局；form 变体承担表单页唯一主操作 + 文字次操作 + 原因 notice。 |
| 面板与确认层 | `Sheet` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 44 | 底部面板的唯一公共入口（detent/标题/动作槽）。 |
| 面板与确认层 | `SheetSection` | canonical（已批准） | 拥有共享视觉 | 评审（私有进度记录） | 5 | Sheet 内区块标题 + 内容的唯一间距结构（field 档 gap）。 |
| 面板与确认层 | `ConfirmDialog` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 15 | 确认表面原语；仅供 ConfirmFlow 内部组合，不从 layout/index 暴露给页面。 |
| 面板与确认层 | `ConfirmFlow` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 7 | 确认流程模板（触发 → 确认层 → pending → 失败内联 → 关闭）的唯一入口。 |
| 面板与确认层 | `AccountMenu` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 1 | 账号菜单浮层的唯一实现。 |
| 面板与确认层 | `NotificationBell` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 1 | 通知入口（铃铛 + 未读徽标）的唯一实现。 |
| 表单控件与字段 | `FormField` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 38 | 标签 + 控件 + 提示/错误的唯一字段容器；错误不改变字段几何。 |
| 表单控件与字段 | `FieldGroup`、`FormGrid` | canonical（已批准） | 拥有共享视觉 | 评审（私有进度记录） | 8 | 表单分组与双列网格的唯一结构（分组标题/说明/错误摘要槽）。 |
| 表单控件与字段 | `FormOutline` | canonical（已批准） | 拥有共享视觉 | 评审（私有进度记录） | 2 | 表单吸顶分组大纲的唯一实现（44pt 吸顶高度与锚点对齐）。 |
| 表单控件与字段 | `SelectField` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 3 | 受控单选（可搜索 combobox 变体）的唯一入口。 |
| 表单控件与字段 | `SliderField` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 带数值读数的比例/区间滑杆唯一入口（可选快捷档位）。 |
| 表单控件与字段 | `NumberStepper` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 8 | 受控整数控件的唯一入口；支持 `appearance="stepper"`（− / 数值 / +）与 `appearance="field"`（直接输入），`unit` 在控件框内显示并用于 `aria-valuetext`。 |
| 表单控件与字段 | `Input` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 6 | 受控单行文本输入的唯一公共入口；可选 `unit` 在框内显示。 |
| 表单控件与字段 | `Textarea` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 4 | 受控多行文本输入的唯一公共入口。 |
| 表单控件与字段 | `SearchField` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 5 | 列表/目录页搜索框的唯一公共入口。 |
| 表单控件与字段 | `DateField` | deprecated（拒绝 canonical，冻结消费） | 拥有共享视觉 | 评审（私有进度记录） | 1 | 日期字段的唯一入口；只接受 YYYY-MM-DD 字符串契约并保留原生日期选择器。 |
| 表单控件与字段 | `ColorPicker` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 3 | 颜色选择的唯一入口（常驻 8 色 + 更多颜色分组 + 无颜色；不提供任意取色）。 |
| 表单控件与字段 | `TagEditor` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 标签编辑器的唯一入口（chips + 输入 + Enter/逗号添加，去重与上限由调用方传入）。 |
| 表单控件与字段 | `StatusField` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 1 | 可写状态下拉 / 只读状态展示的唯一入口；二次确认由调用方状态机决定。 |
| 表单控件与字段 | `QuantityStepper` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 非库存型物品数量的唯一入口；数量控件单位在框内显示（经 `NumberStepper`），库存型数量只读并引导到库存卡。 |
| 表单控件与字段 | `DimensionGroup` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 长/宽/高（cm）三边同填或同空的唯一尺寸组；三边单位各自在框内。 |
| 表单控件与字段 | `PackagingEditor` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 包装计量链编辑器的唯一入口（外/内/基础单位与换算）。 |
| 表单控件与字段 | `SpecRows` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 规格行编辑器的唯一入口（表头 + 可增删行，最多 20 行）。 |
| 页面骨架与结构原语 | `ScreenScaffold` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 25 | 页面唯一允许的根结构（安全区/导航/工具栏/唯一滚动视口/操作行）。 |
| 页面骨架与结构原语 | `Stack` | canonical（已批准） | 零视觉（结构/几何/纯组合） | 评审（私有进度记录） | 27 | 语义间距堆叠的唯一结构（section/group/field/tight 四档 gap，禁止页面写像素 gap）。 |
| 页面骨架与结构原语 | `Toolbar`、`ToolbarRow` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 6 | 导航之下、滚动区之上的固定工具行唯一结构（筛选/搜索/分段）。 |
| 页面骨架与结构原语 | `SetupGuide` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 2 | 编号步骤引导块的唯一结构（开始使用/安装步骤）。 |
| 页面骨架与结构原语 | `ShellChromeProvider` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 1 | 壳层 chrome 状态（表面/操作区/任务胶囊/滚动）唯一上下文；页面不得自持。 |
| 页面模板 | `ListPage` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 列表/网格页模板（标题 + 工具行 + 内容 + 七态槽位）。 |
| 页面模板 | `DetailPage` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 详情页模板（页头 + 身份块 + 分区内容 + 可选操作区 + 七态槽位）。 |
| 页面模板 | `FormPage` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 表单/表单式流程页模板（脚手架 + 分组字段 + 底部操作区 + 七态槽位）。 |
| 页面模板 | `SettingsPage` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 设置页模板（页头 + 分区页签 + SettingsRow 分组 + 七态槽位）。 |
| 页面模板 | `AdminView` | canonical（存量豁免） | 拥有共享视觉 | 存量豁免 | 0 | 管理台视图薄模板（header + 筛选 + 表格/内容 + Inspector/Dialog + 批量条槽位）。 |

> 消费文件数是生成时快照，用于判断“是否真有第二个消费点”；canonical 的双场景门槛与冻结消费集合由 `component-admission.mjs` 的 `REG-09`/`REG-11` 强制。

### 2.1 已拒绝 canonical（冻结新增消费，等待合并/删除）

- **DateField**（`components/fields/DateField.tsx`）：冻结新增消费；出现第二个真实消费场景（非同一表单的日期录入）后重新提案，或并入 FormField 的日期控件变体并删除独立组件。

## 3. feature 私有领域组合（已批准）

| feature | 文件 | 导出 | 视觉归属 | 审批/评审 | 组合的已登记能力 | 消费文件 |
|---|---|---|---|---|---|---|
| item | `features/item/components/ItemMediaSwitch.tsx` | `ItemMediaSwitch` | 零视觉（结构/几何/纯组合） | Lead 评审（私有进度记录） | `MediaStage`、`Segmented` | `features/item/components/ItemIdentity.tsx` |
| item | `features/item/components/AddItemActionDock.tsx` | `AddItemActionDock` | 零视觉（结构/几何/纯组合） | Lead 评审（私有进度记录） | `ActionDock` | `screens/AddItem.tsx` |
| item | `features/item/components/AddItemFormFields.tsx` | `ItemUnitDateFields`、`ItemQuantityBatchFields`、`ItemLocationField`、`ItemNoteField` | feature 私有视觉 | Lead 评审（私有进度记录） | `FieldGroup`、`FormField`、`FormGrid`、`DateField`、`QuantityStepper`、`UnitField` | `features/item/components/AddItemForm.tsx` |
| item | `features/item/components/ItemActionsSection.tsx` | `ItemActionsSection`、`ItemDangerSection` | feature 私有视觉 | Lead 评审（私有进度记录） | `CardSection` | `screens/ItemDetail.tsx` |
| item | `features/item/components/ItemHistorySection.tsx` | `ItemHistorySection` | feature 私有视觉 | Lead 评审（私有进度记录） | `CardSection`、`Button` | `screens/ItemDetail.tsx` |
| item | `features/item/components/UnitField.tsx` | `UnitField` | feature 私有视觉 | Lead 评审（私有进度记录） | `FormField` | `features/item/components/AddItemFormFields.tsx` |
| model-library | `features/model-library/components/ModelCatalog.tsx` | `ModelCatalogGrid`、`ModelCatalogTile` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Chip`、`MediaCard` | `features/model-library/components/ModelLibraryTabsView.tsx` |
| model-library | `features/model-library/components/ModelDetailPanel.tsx` | `ModelDetailPanel` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Button`、`CardSection`、`SectionHeader`、`Stack` | `features/model-library/components/ModelLibraryOverlays.tsx` |
| model-library | `features/model-library/components/ModelForms.tsx` | `ModelBatchForm`、`ModelCreateForm`、`ModelMetadataForm`、`ModelTargetForm` | feature 私有视觉 | Lead 评审（私有进度记录） | `Button`、`Input`、`Textarea` | `features/model-library/components/ClientModelFormSheets.tsx` |
| model-library | `features/model-library/components/ModelGenerationForm.tsx` | `ModelGenerationForm` | feature 私有视觉 | Lead 评审（私有进度记录） | `Button`、`FormField`、`Input`、`Textarea` | `features/model-library/components/ClientModelFormSheets.tsx` |
| model-library | `features/model-library/components/ModelLibraryTabsView.tsx` | `ModelLibraryTabsView` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Button`、`Segmented`、`StatePanel` | `screens/ModelsScreen.tsx` |
| model-library | `features/model-library/components/ClientModelFormSheets.tsx` | `ClientModelFormSheets` | feature 私有视觉 | Lead 评审（私有进度记录） | `ModelBatchForm`、`ModelCreateForm`、`ModelMetadataForm`、`ModelTargetForm`、`Sheet` | `screens/ModelsScreen.tsx` |
| model-library | `features/model-library/components/ModelSafetyDialogs.tsx` | `DeleteModelDialog`、`PreviewConfirmDialog`、`PromoteModelDialog`、`PublishRevisionDialog` | feature 私有视觉 | Lead 评审（私有进度记录） | `ConfirmDialog` | `features/model-library/components/ModelLibraryConfirmDialogs.tsx` |
| model-library | `features/model-library/components/RevisionPreviewPanel.tsx` | `RevisionPreviewPanel` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Button`、`CardSection`、`SectionHeader`、`Stack`、`Textarea` | `features/model-library/components/ModelLibraryOverlays.tsx` |
| model-library | `features/model-library/components/RunPanel.tsx` | `RunPanel` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Button`、`CardSection`、`SectionHeader`、`Textarea` | `features/model-library/components/ModelLibraryOverlays.tsx` |
| model-library | `features/model-library/components/BatchPanel.tsx` | `BatchPanel` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Button`、`CardSection`、`SectionHeader` | `features/model-library/components/ModelLibraryOverlays.tsx` |
| model-library | `features/model-library/components/model-facts.tsx` | `DigestLabel`、`HealthCount`、`MetricFact` | feature 私有视觉 | Lead 评审（私有进度记录） | `Stack` | `features/model-library/components/ModelDetailPanel.tsx`、`features/model-library/components/RevisionPreviewPanel.tsx`、`features/model-library/components/RunPanel.tsx` |
| model-library | `features/model-library/components/ModelLibraryOverlays.tsx` | `ModelLibraryOverlays` | feature 私有视觉 | Lead 评审（私有进度记录） | `Sheet`、`ActionBar`、`Segmented`、`Stack`、`Input`、`Button`、`ModelDetailPanel`、`RevisionPreviewPanel`、`RunPanel`、`BatchPanel` | `screens/ModelsScreen.tsx` |
| model-library | `features/model-library/components/ModelLibraryConfirmDialogs.tsx` | `ModelLibraryConfirmDialogs` | feature 私有视觉 | Lead 评审（私有进度记录） | `ConfirmDialog`、`DeleteModelDialog`、`PreviewConfirmDialog`、`PromoteModelDialog`、`PublishRevisionDialog` | `screens/ModelsScreen.tsx` |
| item | `features/item/components/ModelBindingSheet.tsx` | `ModelBindingPanel` | feature 私有视觉 | Lead 评审（私有进度记录） | `Badge`、`Button`、`RowButton`、`SearchField`、`Stack`、`StatePanel` | `features/item/components/ModelEditSheet.tsx` |
| catalog | `features/catalog/components/BarcodeProductSheet.tsx` | `BarcodeProductSheet` | feature 私有视觉 | Lead 评审（私有进度记录） | `Sheet`、`ActionBar` | `screens/Scan.tsx`、`screens/AddItem.tsx` |
| labels | `features/labels/components/LabelLocationPrintControl.tsx` | `LabelLocationPrintControl` | 零视觉（结构/几何/纯组合） | Lead 评审（私有进度记录） | `FormField`、`Stack`、`ChipButton` | `features/labels/components/LabelsSheet.tsx`、`features/labels/components/BatchFilters.tsx` |

## 4. 未准入待合并（冻结新增消费）

| 文件 | 导出 | 裁决 | 原因与迁移去向 | 冻结消费方 |
|---|---|---|---|---|
| `features/item/components/ItemIdentity.tsx` | `ItemIdentity` | 拒绝（pending-merge） | 反向依赖 components/screens/ItemDetail.module.css（feature → 页面视觉模块）。重构：把身份块视觉移入 features/item 自有 Module 或下沉为 DetailPage 的身份块 canonical，再重新提案。 | `screens/ItemDetail.tsx` |
| `features/item/components/ItemModelMedia.tsx` | `ItemModelMedia`、`ItemModelMediaView`、`ModelPreviewBoundary` | 拒绝（pending-merge） | 反向依赖 components/screens/ItemModel.module.css，并在槽内自建状态徽标/失败态视觉。重构：状态徽标改用 Badge、失败态改用 StatePanel，媒体内容只铺满 MediaStage；视觉并入 item 自有 Module 后复评。 | `screens/ItemDetail.tsx`、`features/item/components/ModelEditSheet.tsx` |
| `features/item/components/ModelEditSheet.tsx` | `ModelEditSheet`、`ModelEditSheetBody` | 拒绝（pending-merge） | 反向依赖 components/screens/ItemModel.module.css 与页面级 model-panel.css；393 行的领域 Sheet 同时承担视觉与交互。重构：SheetSection/FieldGroup/SliderField 承担结构，视觉并入 item 自有 Module，仅保留领域状态机后再提案。 | `screens/ItemDetail.tsx` |

## 5. 共享目录边界

| 目录 | 允许内容 | 不允许内容 |
|---|---|---|
| `components/ui` | 按钮与点击触发的唯一实现 | 卡片、表单字段、页面专属组件 |
| `components/layout` | 页面骨架、内容块、行、切换器、状态、反馈、字段容器、面板、结构原语 | 业务数据获取、路由判断、页面专属变体 |
| `components/fields` | 受控输入控件与字段编辑器 | 按钮族、页面布局、业务校验规则 |
| `components/patterns` | 五类页面模板与确认流程 | 具体页面内容、单页专用结构 |
| `features/<feature>/components` | 该 feature 私有的领域组合（零视觉或 feature 私有视觉）与未准入待合并组件 | 跨 feature 复用、第二套共享能力、反向依赖页面视觉模块 |

## 6. 门禁映射

| 规则 | 拦截内容 |
|---|---|
| `REG-01` | 共享目录出现未登记组件文件 |
| `REG-02` | 已登记共享组件新增未登记导出 |
| `REG-03` | 注册表登记的文件已不存在或不再导出组件 |
| `REG-04` | 共享组件 CSS Module 无组件导入（死样式/雷同样式残留） |
| `REG-05` | 本文件缺失或注册表指纹不一致（未重新生成） |
| `REG-06` | 新增组件文件/导出既不在存量快照、也没有准入记录（未审批即出现） |
| `REG-07` | 准入记录缺字段、批准人不是 Lead、申报消费方不存在或未真实引用 |
| `REG-08` | reviewRef 缺失/文档不可解析/作者自审/批准角色不符/组件级裁决不符 |
| `REG-09` | canonical 组件拥有视觉却只有 1 个真实消费场景 |
| `REG-10` | 新增 canonical 与既有 canonical 同角色（命名/导出/目录）且未声明 replaces |
| `REG-11` | deprecated / pending-merge 组件被冻结清单外文件新消费 |
| `REG-12` | 领域组合越界：自写视觉、跨 feature 视觉、反向依赖页面视觉模块、组合未登记能力 |
| `REG-13` | 迁移闭环缺失：replaces 指向仍生效 canonical，或废弃组件没有迁移/复评说明 |
| `TSX-06` | 页面/功能层新建第二套共享组件（命名后缀规则） |

## 7. 存量基线豁免

存量组件（`scripts/ui-framework/component-admission-snapshot.json` 快照内、约 161 个组件文件）只豁免“逐组件重新提案”，不豁免结构规则；不在快照内的组件一律走准入流程，不得加入快照。快照由维护者用 `--write-admission-snapshot` 一次性生成，变更需 Lead 批准。

审批链、评审文档机器头、领域组合条件与违规处理见[组件准入规范](component-admission.md)；层权与属性白名单见[CSS 所有权规范](../architecture/implementation/css-ownership.md)；准入前审查要求见[设计系统实现契约](../architecture/implementation/design-system.md) §6.4。
