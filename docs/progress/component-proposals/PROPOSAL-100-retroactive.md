# 回溯准入提案：本轮新增共享组件与领域组合（PROPOSAL-100-retroactive）

- 日期：2026-11-30（Asia/Shanghai）
- 类型：组件准入提案（回溯整理；进度型文档，允许日期）
- 提案整理：agent-206（准入架构师，仅整理代码事实，未实现被评审组件）
- 作者归属：本轮实现波次（089–099）的组件实现者；本文由准入架构师从代码、提交与进度记录回溯整理
- 评审：`docs/progress/component-proposals/REVIEW-100-retroactive.md`（独立审查，评审人 ≠ 实现者）
- 关联规范：[组件准入规范](../../design/component-admission.md)、[共享组件注册表](../../design/component-registry.md)、[设计系统实现契约](../../architecture/implementation/design-system.md) §6.4

## 1. 范围与方法

回溯对象是组件准入制建立前已进入工作树、尚未经过「提案 → 独立评审 → Lead 批准」的新增组件。识别方法：

1. 扫描 `components/{ui,layout,fields,patterns}`（共享）与 `features/*/components/**`（feature 组件目录）中全部有 React 组件导出的文件；
2. 以「提交中新出现 + 工作树未提交新增」筛出本轮新增文件；
3. 对每个组件记录：导出、真实消费文件（JSX 引用或 import，排除出口文件/测试/自身）、是否拥有视觉样式、与既有 canonical 的职责重叠、是否存在反向依赖；
4. 按[准入规范](../../design/component-admission.md) §3/§4 判定申请状态。

真实消费方由脚本扫描 `apps/web/src` 源码得到（JSX 标签或 import 语句出现才算，注释提及不算）。

## 2. 组件清单与证据

### 2.1 共享目录新增（9 个文件 / 11 个导出）

| 文件 | 导出 | 真实消费文件数 | 视觉归属 | 与既有组件的重叠结论 | 申请状态 |
|---|---|---|---|---|---|
| `components/layout/Stack.tsx` | Stack | 19 | 零视觉（Module 只有方向/对齐/四档 token gap，无颜色字排） | 无同类堆叠原语；CardSection/FieldGroup 是语义区块，不替代线性节奏 | canonical |
| `components/layout/SheetSection.tsx` | SheetSection | 4 | 拥有共享视觉（caption 字阶、letter-spacing、label-3） | 与 SectionHeader（页面区块标题）、FieldGroup（表单分组）上下文不同：Sheet 内区块结构；4 个 Sheet 复用 | canonical |
| `components/layout/MediaStage.tsx` | MediaStage | 1（ItemMediaSwitch，已批准领域组合） | 零视觉（Module 只有比例/填充几何，无材质） | 与 MediaCard（可点媒体卡）、ItemPreview（媒体内容）职责不同：只提供固定比例槽 | canonical（零视觉结构原语例外） |
| `components/layout/ActionDock.tsx` | ActionDock | 3（ItemDetail、ContainerDetailSheet、FormActionDock） | 拥有共享视觉（`layout-primitives.css` 的 `.action-dock`） | 与 ActionBar（通栏操作行）分工：Dock 是悬浮主操作；与 FormActionDock 同 dock 角色 | canonical（吸收 FormActionDock） |
| `components/layout/FieldGroup.tsx` | FieldGroup、FormGrid | 4（FieldGroup）/ 2（FormGrid） | 拥有共享视觉（card-title 字阶、组内 gap、栅格） | 与 FormField（单字段容器）分工：分组/栅格 vs 字段；与 FieldGroup 语义的 form-section 手工拼装相比收敛了分组节奏 | canonical |
| `components/layout/FormOutline.tsx` | FormOutline | 2 | 拥有共享视觉（玻璃胶囊、44pt 行高、字阶） | 与 Toolbar（固定工具行）分工：吸顶 scroll-spy 大纲；NewCabinet 与 AddItemForm 两处复用 | canonical |
| `components/layout/FormActionDock.tsx` | FormActionDock | 2 | 拥有共享视觉（notice 字排、行排布） | 与 ActionDock 同角色：仅在其上叠加 notice + 文字次操作；form 脏/错误状态本属 FormPage 模板契约 | **deprecated（拒绝 canonical）** |
| `components/layout/DependentSettingRow.tsx` | DependentSettingRow | 1 | 拥有共享视觉（缩进引导线、label/value 字阶、禁用透明度） | 与 SettingsRow 同 row 角色：父开关子参数行是设置行变体，不是新行类型 | **deprecated（拒绝 canonical）** |
| `components/fields/DateField.tsx` | DateField | 1 | 拥有共享视觉（操作按钮焦点环/激活底、外壳排布） | 单消费视觉控件；日期控件可作为 FormField/字段族的受控变体，当前只有物品表单一个场景 | **deprecated（拒绝 canonical，冻结复评）** |

### 2.2 feature 组件新增（11 个文件）

| 文件 | 导出 | 真实消费文件 | 视觉归属 | 反向依赖/越界 | 申请状态 |
|---|---|---|---|---|---|
| `features/item/components/ItemMediaSwitch.tsx` | ItemMediaSwitch | 1（ItemIdentity） | 零视觉（无 CSS 导入，组合 MediaStage + Segmented） | 无 | domain-composition |
| `features/item/components/AddItemActionDock.tsx` | AddItemActionDock | 1（AddItem 页面） | 零视觉（无 CSS 导入，组合 FormActionDock 推导状态文案） | 依赖的 FormActionDock 已被拒绝，需随其迁移 | domain-composition（带迁移条件） |
| `features/item/components/AddItemFormFields.tsx` | ItemUnitDateFields、ItemQuantityBatchFields、ItemLocationField、ItemNoteField | 1（AddItemForm） | feature 私有视觉（`AddItemFormFields.module.css`） | 无（不导入 screens 视觉模块） | domain-composition |
| `features/item/components/ItemActionsSection.tsx` | ItemActionsSection、ItemDangerSection | 1（ItemDetail） | feature 私有视觉（`features/item/item-actions.css`） | 无 | domain-composition |
| `features/item/components/ItemHistorySection.tsx` | ItemHistorySection | 1（ItemDetail） | feature 私有视觉（`features/item/item-actions.css`） | 无 | domain-composition |
| `features/item/components/UnitField.tsx` | UnitField | 1（AddItemFormFields） | feature 私有视觉（`UnitField.module.css`） | 无 | domain-composition |
| `features/model/components/ModelStage.tsx` | ModelStage | 2（ModelDetailPanel、ModelRunSheetParts） | feature 私有视觉（`ModelStage.module.css`） | 无（只依赖 ClayScene 与 Button） | domain-composition |
| `features/item/components/ItemIdentity.tsx` | ItemIdentity | 1（ItemDetail） | 拥有页面视觉（`import styles from components/screens/ItemDetail.module.css`） | **反向依赖页面视觉模块** | pending-merge（冻结） |
| `features/item/components/ItemModelMedia.tsx` | ItemModelMedia、ItemModelMediaView、ModelPreviewBoundary | 2（ItemDetail、ModelEditSheet） | 拥有页面视觉（`components/screens/ItemModel.module.css` + `features/item/model-panel.css`） | **反向依赖页面视觉模块；槽内自建状态徽标/失败态视觉** | pending-merge（冻结） |
| `features/item/components/ItemModelSummary.tsx` | ItemModelSummary、ItemModelSummaryView | 1（ItemDetail） | 拥有页面视觉（同上）+ 内联背景色块 | **反向依赖页面视觉模块；与 CardSection + SettingsRow 重复组合** | pending-merge（冻结） |
| `features/item/components/ModelEditSheet.tsx` | ModelEditSheet、ModelEditSheetBody | 1（ItemDetail） | 拥有页面视觉（`components/screens/ItemModel.module.css` + 页面级 `model-panel.css`） | **反向依赖页面视觉模块** | pending-merge（冻结） |

## 3. 申请理由（为什么不是「DIY 换名」）

### 3.1 canonical 申请

- **Stack**：替换的是页面里逐处 `margin-top`/`gap` 与自定义 flex 容器（17 个消费文件），收益是可枚举的四档语义节奏；不是给某个页面结构换名。没有旧组件文件需要 `replaces`（迁移对象是页面内联间距，不是组件）。
- **SheetSection**：4 个 Sheet 的区块标题此前各自手写 caption 字阶与间距；收敛后标题字阶与「标题→内容 8pt」只有一份。不是单 Sheet 专用结构。
- **MediaStage**：本轮物品详情的照片/3D 共用固定比例槽；此前由页面各自写 `aspect-ratio`/固定高度，切换媒体时高度跳动。组件只给几何，不承担媒体内容与设置动作，属于零视觉结构原语；真实消费方是已批准领域组合 `ItemMediaSwitch`，不是页面直用。
- **ActionDock**：详情页唯一悬浮主操作（编辑物品/容器动作）；与 ActionBar 职责不同（通栏 vs 悬浮单胶囊）。与 FormActionDock 同 dock 角色，**只保留 ActionDock 一个 canonical**。
- **FieldGroup/FormGrid**：物品新增/编辑与新建柜子三处表单共用分组与栅格；替换页面手工 `form-section` 分组。FieldGroup 与 FormGrid 同族不同职责（分组容器 vs 栅格）。
- **FormOutline**：AddItemForm 与 NewCabinet 两处长表单的吸顶分组导航；替换各自手写的滚动监听与锚点偏移。44pt 行高与 `scroll-margin-top` 是唯一契约。

### 3.2 领域组合申请

- **ItemMediaSwitch / AddItemActionDock**：零视觉，只做状态切换与文案推导，分别组合 MediaStage+Segmented 与 FormActionDock；不新建视觉体系。
- **AddItemFormFields / ItemActionsSection / ItemHistorySection / UnitField / ModelStage**：feature 私有视觉，样式只落在本 feature 自有 CSS/Module；组合的字段、卡片、按钮均来自已登记 canonical。

### 3.3 拒绝项说明（申请 canonical/共享化但未通过）

- **FormActionDock**：同角色第二 canonical；其 notice 状态行与「次操作 + 主操作」布局是 ActionDock 的变体与 FormPage 模板契约的组合，不应成为独立共享组件。
- **DependentSettingRow**：单消费视觉行组件，与 SettingsRow 同 row 角色；父子关系可由 SettingsRow 的 dependent 变体表达。
- **DateField**：单消费视觉控件；在出现第二个真实日期录入场景前不满足 canonical 门槛。
- **ItemIdentity / ItemModelMedia / ItemModelSummary / ModelEditSheet**：反向依赖 `components/screens/**` 页面视觉模块（feature → 页面反向依赖），其中 ItemModelSummary 还与 CardSection+SettingsRow 重复组合、含内联视觉色块；均不得作为领域组合进入注册表，冻结新增消费等待重构。

## 4. 迁移与冻结

| 组件 | 处置 | 冻结消费方 | 迁移路径 |
|---|---|---|---|
| FormActionDock | deprecated | AddItemActionDock、NewCabinet | 合并进 ActionDock form 变体（notice/secondary 作为受控属性），FormPage 承担状态契约；删除独立文件 |
| DependentSettingRow | deprecated | SettingsReminderFields | 并入 SettingsRow 的 dependent 变体 |
| DateField | deprecated | AddItemFormFields | 复评：第二个真实场景后重新提案，或并入 FormField 日期控件变体 |
| ItemIdentity | pending-merge | ItemDetail | 身份块视觉移入 feature 自有 Module 或下沉 DetailPage 身份块 canonical |
| ItemModelMedia | pending-merge | ItemDetail、ModelEditSheet | 状态徽标改 Badge、失败态改 StatePanel，媒体只铺满 MediaStage；视觉并入 item Module |
| ItemModelSummary | pending-merge | ItemDetail | 删除包装组件：摘要事实由 ItemDetail 用 CardSection/SettingsRow 组合 |
| ModelEditSheet | pending-merge | ItemDetail | SheetSection/FieldGroup/SliderField 承担结构，视觉并入 item Module，保留领域状态机 |

## 5. 门禁影响

- Registry 增加回溯审批元数据与领域组合/待合并登记；
- REG-06…REG-13 在 `scripts/ui-framework/component-admission.mjs` 落地，`--selftest` 覆盖命中/放行；
- `scripts/ui-framework/component-admission-snapshot.json` 冻结历史组件，上述 20 个文件不在快照内，必须走审批记录。
