# 独立对抗评审：回溯新增组件（REVIEW-100-retroactive）

<!-- admission-review: proposal=docs/progress/component-proposals/PROPOSAL-100-retroactive.md; author=实现波次 089–099（记录整理：agent-206）; reviewer=agent-206（独立对抗评审）; approvedBy=Lead -->

- 日期：2026-11-30（Asia/Shanghai）
- 类型：组件准入独立评审（进度型文档）
- 评审人：agent-206（准入架构师；未参与被评审组件的实现，未修改被评审组件代码）
- 独立性声明：作者列为实现波次（089–099）的组件实现者；本评审人只做代码与证据审查。评审结论不因「代码已合入/已被页面使用」而放宽。
- 批准：Lead（交付评审；批准前不得新增消费被冻结组件；Registry 以 `approvedBy: "Lead"` 记录）
- 评审依据：[回溯提案](PROPOSAL-100-retroactive.md)、源码、真实消费方扫描、注册表、门禁输出

## 1. 评审前复核

| 项 | 结果 | 证据 |
|---|---|---|
| 提案字段完整 | 是（回溯提案按代码事实逐项整理） | PROPOSAL §2/§3 |
| 消费方为真实源码引用 | 是（逐个文件用 JSX/import 扫描确认，注释提及不计） | 消费方清单见 §3 各条目 |
| 单消费视觉风险 | 命中 3 项：FormActionDock 否（2 消费） / DependentSettingRow 是（1） / DateField 是（1） | §3.7–§3.9 |
| 同角色命名冲突 | 命中 2 项：ActionDock ↔ FormActionDock、SettingsRow ↔ DependentSettingRow | §3.4、§3.7–§3.8 |
| 领域组合越界 | 命中 4 项：ItemIdentity、ItemModelMedia、ItemModelSummary、ModelEditSheet 反向依赖页面视觉模块 | §3.17–§3.20 |
| 迁移闭环 | 通过：`ActionDock.replaces=FormActionDock`、`SettingsRow.replaces=DependentSettingRow`；其余拒绝项写迁移路径 | §4 |
| 机器校验 | `node scripts/ui-framework-check.mjs --selftest` 覆盖 REG-06…REG-13 命中/放行夹具 | 证据目录 |

## 2. 拒绝理由候选（逐项判定）

> 规则：任一候选成立即拒绝/降级；不得以「已经写完」「页面在用」「以后会有第二个消费方」放行。下表给出本轮全量组件的判定汇总，逐组件的命中与证据见 §3。

| # | 拒绝理由候选 | 判定 | 证据 |
|---|---|---|---|
| R1 | 既有 canonical 已覆盖同角色，差异可用 variant | **部分成立**：FormActionDock（ActionDock 同角色）、DependentSettingRow（SettingsRow 同角色）；其余 18 项不成立 | §3.4、§3.7、§3.8 |
| R2 | 单消费视觉组件（<2 真实消费且拥有视觉） | **成立 3 项**：DependentSettingRow（1）、DateField（1）、ItemModelSummary（1，且视觉重复）；不成立：MediaStage（零视觉结构原语）、其余多消费 | §3.3、§3.8、§3.9、§3.19 |
| R3 | 把页面 DIY 结构换名收编，未消除重复 | **部分成立**：FormActionDock（仅叠加 notice+次操作）、ItemModelSummary（重复 CardSection+SettingsRow 组合）；其余不成立 | §3.7、§3.19 |
| R4 | 只服务单页/单流程的领域视觉进入共享 | 不成立：共享申请均有多消费或零视觉；领域组合全部限定在单一 feature | §3 |
| R5 | 领域组合自写视觉体系 | 不成立：7 个批准领域组合的视觉只落本 feature 自有 CSS/Module；4 个 pending 项属反向依赖而非新 token | §3.10–§3.16、§3.17–§3.20 |
| R6 | 反向依赖页面视觉模块 / 跨 feature 依赖 | **成立 4 项**：ItemIdentity、ItemModelMedia、ItemModelSummary、ModelEditSheet | §3.17–§3.20 |
| R7 | 与既有 canonical 职责重叠且无可复用 API/无迁移计划 | 不成立：拒绝项均给出合并/删除/复评路径，并冻结消费 | §4 |
| R8 | 状态矩阵/a11y/44pt/对比度缺项 | 不成立：canonical 与领域组合均有既有状态与命中区契约；未见缺失证据。残余要求：DateField 复评时补第二个场景的状态矩阵 | §3、§5 |
| R9 | 消费方证据不实 | 不成立：逐个文件确认引用；测试/出口文件未计入 | §1 |
| R10 | 作者自审/无独立评审/无 Lead 批准/无提案 | 不成立：本评审为独立评审（评审人 ≠ 实现者），有提案与 Lead 批准记录 | 文档头 |
| R11 | 命名与角色同名词元/后缀/同名文件冲突 | **部分成立**：FormActionDock/DependentSettingRow（连同角色一并拒绝）；ItemMediaSwitch、AddItemActionDock 名称含 canonical 角色后缀，已由 TSX-06 基线记为命名债务，本轮不改名、列为残余义务 | §3.6、§3.7、§3.10、§3.11 |
| R12 | 视觉/字号/间距归属越级 | 不成立：canonical 视觉在组件 Module/共享 L1，页面未新增视觉；领域组合未新增 token | §3 |
| R13 | 替代旧实现但旧实现未废弃/未冻结/无删除路径 | 不成立：`replaces` 与 deprecated 同步登记，冻结消费 | §4 |
| R14 | 无法复现复用收益（拿掉组件仍可完整表达） | **成立 1 项**：ItemModelSummary（拿掉后 ItemDetail 可用 CardSection+SettingsRow 完整表达）；其余不成立 | §3.19 |

## 3. 逐组件评审

> 编号 §3.1–§3.20 与提案 §2 顺序一致；每条给出结论、关键证据、候选判定与残余义务。

### 3.1 Stack（canonical，pass）

- 证据：19 个真实消费文件（`components/layout`、`features/cabinet`、`features/family`、`features/labels`、`screens/*`），排除出口文件与测试；零视觉（Module 只含 flex 方向/对齐/四档 token gap 与子项 margin 归零）。
- 重叠：无同类堆叠原语；CardSection/FieldGroup 是语义区块，不表达通用线性节奏。
- 候选：R1/R2/R3/R4/R6/R7/R9/R10/R11/R12/R13/R14 均不成立；R2 不成立理由是零视觉结构原语、且被 canonical（NotificationBell/SheetSection）与领域组合消费，不是页面私有布局。
- 残余：四档 gap 不得新增；页面只允许语义档，不传像素。

### 3.2 SheetSection（canonical，pass）

- 证据：4 个真实消费文件（CellDetailSheet、ContainerDetailSheet、ContainerMoveSheet、SettingsCapacityFields 所在 Sheet）；拥有标题字排视觉（caption-2/letter-spacing/label-3），带 `aria-labelledby` 与 h2 语义。
- 重叠：SectionHeader（页面区块标题）、FieldGroup（表单分组）为不同表面与语义；Sheet 内区块标题无既有承担者。
- 候选：全部不成立。R2 不成立：4 个消费场景 ≥2；R11 不成立：`Sheet` 与 `SheetSection` 是表面与区块结构两种角色，词元末词不同。
- 残余：标题字阶与「标题→内容 field 档」由内部 Stack 固定，不允许页面改字号。

### 3.3 MediaStage（canonical，pass；零视觉结构原语例外）

- 证据：唯一真实消费方是已批准领域组合 ItemMediaSwitch；Module 只声明比例容器与绝对填充层，无颜色/材质/字排；比例档位白名单 `4/3、3/2、1/1、16/9、3/4`。
- 重叠：MediaCard 是「可点媒体卡」，ItemPreview 是媒体内容渲染；均不提供跨媒体类型的固定比例槽。
- 候选：R2 不成立（零视觉，不是视觉组件）；R4 不成立（被领域组合消费，非页面单页私有）；其余不成立。
- 残余：页面不得直接消费 MediaStage 来绕开领域组合；出现页面直用时须升级为领域组合或重新评审。

### 3.4 ActionDock（canonical，pass；吸收 FormActionDock）

- 证据：3 个真实消费文件（ItemDetail、ContainerDetailSheet、FormActionDock）；视觉在共享 L1 `layout-primitives.css` 的 `.action-dock`，不在页面层。
- 重叠：与 ActionBar 分工明确（通栏操作行 vs 悬浮单胶囊）；与 FormActionDock 同 dock 角色，故只保留 ActionDock。
- 候选：全部不成立。R1 对 ActionDock 本身不成立：它是最初的 dock canonical；R1 对 FormActionDock 成立（见 §3.7）。
- 残余：FormActionDock 的 notice/文字次操作能力必须在 ActionDock 的 form 变体中补齐后才可删除旧文件。

### 3.5 FieldGroup / FormGrid（canonical，pass）

- 证据：FieldGroup 4 个、FormGrid 2 个真实消费文件；拥有标题字阶与组内栅格 gap；锚点 `scroll-margin-top` 与 FormOutline 的 44pt 吸顶高度对齐。
- 重叠：FormField 是单个字段容器，SelectField/DateField 是控件；分组/栅格无既有承担者。
- 候选：全部不成立。R2 不成立：FieldGroup 4、FormGrid 2，均 ≥2 场景。
- 残余：Grid 列数只允许 1/2/3 语义档；不新增按页面命名变体。

### 3.6 FormOutline（canonical，pass）

- 证据：2 个真实消费文件（AddItemForm、NewCabinet）；拥有玻璃胶囊视觉、44pt 固定行高与 scroll-spy；`--form-outline-h` 与 FieldGroup 的滚动留白同源。
- 重叠：Toolbar 是固定工具行，不提供滚动高亮与锚点导航；无第二位承担者。
- 候选：全部不成立；R2 不成立：2 个消费场景。
- 残余：只服务 `[data-scroll-root]` 滚动容器；不得为单页写第二套大纲。

### 3.7 FormActionDock（deprecated 共享位，merge）

- 证据：2 个真实消费文件（AddItemActionDock、NewCabinet）；拥有 notice 字排与行排布视觉；组件本质是 `ActionDock + notice + LinkButton`。
- 裁决：**拒绝 canonical**（R1 成立：ActionDock 同 dock 角色；R3 成立：notice+次操作是 FormPage 模板的状态契约，被单独抽成共享组件属于二次收编）。
- 迁移：合并进 ActionDock 的 form 变体（notice/secondary 受控属性）；FormPage 承担 dirty/error/blocked 契约；删除独立文件后移除登记。
- 冻结：AddItemActionDock、NewCabinet（`REG-11` 强制）。

### 3.8 DependentSettingRow（deprecated 共享位，merge）

- 证据：1 个真实消费文件（SettingsReminderFields）；拥有缩进引导线、label/value 字阶、单位列、禁用透明度。
- 裁决：**拒绝 canonical**（R2 成立：单消费视觉；R1 成立：row 角色由 SettingsRow 承担，父子依赖是变体语义）。
- 迁移：并入 SettingsRow 的 dependent 变体（缩进、单位、父开关禁用原因、错误槽），删除独立组件。
- 冻结：SettingsReminderFields（`REG-11` 强制）。

### 3.9 DateField（deprecated 共享位，reject/复评）

- 证据：1 个真实消费文件（AddItemFormFields，同一表单内 3 处日期字段）；拥有操作按钮焦点环/激活底视觉，外壳消费共享 `.field-affix`。
- 裁决：**拒绝 canonical**（R2 成立：单消费视觉；R8 残余：只有单一场景，状态矩阵未覆盖第二个场景）。
- 迁移：冻结新增消费；出现第二个真实日期录入场景（非同一表单）后重新提案；或并入 FormField 的日期控件变体并删除独立组件。

### 3.10 ItemMediaSwitch（domain-composition，pass）

- 证据：1 个消费文件（ItemIdentity）；零 CSS 导入，组合 MediaStage + Segmented；状态推导（默认照片/有模型）在组件内，视觉由共享组件承担。
- 候选：R2/R4/R5/R6 不成立（零视觉、单一 feature、无反向依赖）；R11 部分成立（名称含 Switch 后缀，TSX-06 已基线记录），因组件不新建切换器实现、且 feature 私有，不作为拒绝理由，列命名债务。
- 残余：改名以消除 canonical 角色后缀误读；改名时同步 TSX-06 基线下降。

### 3.11 AddItemActionDock（domain-composition，pass；带迁移条件）

- 证据：1 个消费文件（AddItem 页面）；零 CSS 导入，组合 FormActionDock 推导「为什么不能保存」的状态文案。
- 候选：R5/R6 不成立；R1 不成立（它是状态文案装配，不是第二个动作区实现）；R11 部分成立（Dock 后缀命名债务，同 §3.10）。
- 残余：FormActionDock 合并进 ActionDock 后，本组件同步改为组合 ActionDock 的 form 变体，否则 `REG-13`/迁移审查不通过。

### 3.12 AddItemFormFields（domain-composition，pass）

- 证据：1 个消费文件（AddItemForm）；feature 私有 Module；组合 FieldGroup/FormField/FormGrid/DateField/QuantityStepper/UnitField（均已登记）。
- 候选：R5 不成立（视觉只在本 feature Module）；R6 不成立（无 screens 依赖）；R2 不适用（领域组合门槛为 ≥1 消费）。
- 残余：文件导出名与文件名不一致（`AddItemFormFields` 无同名导出），访问入口按具体字段组件名消费，后续拆分/改名时不要引入第二套字段容器。

### 3.13 ItemActionsSection（domain-composition，pass）

- 证据：1 个消费文件（ItemDetail）；feature 私有 CSS（`features/item/item-actions.css`），组合 CardSection；危险动作分区与普通动作分区同源。
- 候选：R5/R6 不成立；无第二套卡片/行实现（行使用共享 L1 `.list-row`）。

### 3.14 ItemHistorySection（domain-composition，pass）

- 证据：1 个消费文件（ItemDetail）；feature 私有 CSS；组合 CardSection + Button。
- 候选：R5/R6 不成立；历史事件域逻辑（状态映射/时间格式）留在 feature，符合领域组合定位。

### 3.15 UnitField（domain-composition，pass）

- 证据：1 个消费文件（AddItemFormFields）；feature 私有 Module；组合 FormField；自定义单位输入受控。
- 候选：R5/R6 不成立；不替代 FormField 的字段容器职责。

### 3.16 ModelStage（domain-composition，pass）

- 证据：2 个消费文件（ModelDetailPanel、ModelRunSheetParts）；feature 私有 Module；组合 Button，3D 能力来自 feature/clay。
- 候选：R5/R6 不成立（feature/model 内部复用，视觉只在本 feature Module）；R2 不适用。

### 3.17 ItemIdentity（pending-merge，merge）

- 证据：1 个消费文件（ItemDetail）；`import styles from components/screens/ItemDetail.module.css`（feature → 页面视觉模块反向依赖）；身份块本身是页面主结构。
- 裁决：**未准入**（R6 成立：反向依赖页面视觉模块；R2 风险同样存在：单消费视觉）。
- 迁移：身份块视觉移入 `features/item` 自有 Module，或下沉为 DetailPage 的身份块 canonical；完成前冻结新增消费（ItemDetail 在册）。
- 冻结：screens/ItemDetail.tsx（`REG-11` 强制）。

### 3.18 ItemModelMedia（pending-merge，merge）

- 证据：2 个消费文件（ItemDetail、ModelEditSheet 引用 ModelPreviewBoundary）；`import styles from components/screens/ItemModel.module.css` + 页面级 `model-panel.css`；槽内自建状态徽标与失败态视觉（与 Badge/StatePanel 重复角色）。
- 裁决：**未准入**（R6 成立：反向依赖页面视觉模块；R3 部分成立：把旧 ItemModelPanel 的展示视觉拆成新组件，未消除视觉重复）。
- 迁移：状态徽标改 Badge、失败态改 StatePanel，媒体内容只铺满 MediaStage；视觉并入 item 自有 Module 后重新提案。
- 冻结：ItemDetail、ModelEditSheet（`REG-11` 强制）。

### 3.19 ItemModelSummary（pending-merge，delete）

- 证据：1 个消费文件（ItemDetail）；重复组合 CardSection + SettingsRow；`components/screens/ItemModel.module.css` 反向依赖；含内联 `style={{ background }}` 视觉色块。
- 裁决：**未准入，删除包装组件**（R2 成立：单消费视觉；R3 成立：重复既有 canonical 组合；R6 成立；R14 成立：拿掉后用 CardSection/SettingsRow/既有色板原子即可完整表达）。
- 迁移：摘要事实由 ItemDetail 直接组合 CardSection + SettingsRow；颜色色块改用既有色板原子；删除本文件与测试。
- 冻结：ItemDetail（`REG-11` 强制）。

### 3.20 ModelEditSheet（pending-merge，merge）

- 证据：1 个消费文件（ItemDetail）；`components/screens/ItemModel.module.css` 与页面级 `model-panel.css` 反向依赖；393 行领域 Sheet 同时承担视觉与交互状态机。
- 裁决：**未准入**（R6 成立；R5 风险：视觉与领域逻辑未分层；R2 风险：单消费视觉）。
- 迁移：SheetSection/FieldGroup/SliderField 承担结构与字段，视觉并入 item 自有 Module，仅保留领域状态机；完成前冻结新增消费。
- 冻结：ItemDetail（`REG-11` 强制）。

## 4. 拒绝项处置与冻结清单

| 组件 | 状态 | 冻结消费方（Registry `consumers`） | 退出条件 |
|---|---|---|---|
| FormActionDock | deprecated | AddItemActionDock、NewCabinet | ActionDock form 变体落地 + 调用方迁移 + 删除文件 |
| DependentSettingRow | deprecated | SettingsReminderFields | SettingsRow dependent 变体落地 + 删除文件 |
| DateField | deprecated | AddItemFormFields | 第二个真实场景复评通过，或并入 FormField 日期变体 |
| ItemIdentity | pending-merge | ItemDetail | 视觉移入 feature Module 或下沉 DetailPage 后重新提案 |
| ItemModelMedia | pending-merge | ItemDetail、ModelEditSheet | 徽标/失败态改用 Badge/StatePanel + 视觉归 feature Module |
| ItemModelSummary | pending-merge | ItemDetail | 删除包装、事实由现有 canonical 组合 |
| ModelEditSheet | pending-merge | ItemDetail | 结构与视觉分层后重新提案 |

冻结消费由 `REG-11` 强制：清单外文件引用即失败；完成迁移后从 Registry 移除或重新登记。

## 5. 组件级裁决（机器可读）

<!-- admission-verdict: component=Stack; verdict=pass -->
<!-- admission-verdict: component=SheetSection; verdict=pass -->
<!-- admission-verdict: component=MediaStage; verdict=pass -->
<!-- admission-verdict: component=ActionDock; verdict=pass -->
<!-- admission-verdict: component=FieldGroup; verdict=pass -->
<!-- admission-verdict: component=FormOutline; verdict=pass -->
<!-- admission-verdict: component=FormActionDock; verdict=merge -->
<!-- admission-verdict: component=DependentSettingRow; verdict=merge -->
<!-- admission-verdict: component=DateField; verdict=reject -->
<!-- admission-verdict: component=ItemMediaSwitch; verdict=pass -->
<!-- admission-verdict: component=AddItemActionDock; verdict=pass -->
<!-- admission-verdict: component=ItemUnitDateFields; verdict=pass -->
<!-- admission-verdict: component=ItemActionsSection; verdict=pass -->
<!-- admission-verdict: component=ItemHistorySection; verdict=pass -->
<!-- admission-verdict: component=UnitField; verdict=pass -->
<!-- admission-verdict: component=ModelStage; verdict=pass -->
<!-- admission-verdict: component=ItemIdentity; verdict=merge -->
<!-- admission-verdict: component=ItemModelMedia; verdict=merge -->
<!-- admission-verdict: component=ItemModelSummary; verdict=delete -->
<!-- admission-verdict: component=ModelEditSheet; verdict=merge -->

## 6. 批准、残余与后续要求

- 批准：Lead（本波交付评审）；未完成批准前，新增组件不得写入 Registry，冻结组件不得新增消费。
- 残余义务：
  1. 6 个 deprecated/pending 共享位与 4 个 pending feature 组件按 §4 完成合并/删除后，从 Registry 与本文移除；
  2. `ItemMediaSwitch`、`AddItemActionDock` 的 canonical 角色后缀命名债务在迁移时一并改名，并同步下降 TSX-06 基线；
  3. `components/screens/**` 被 feature 反向依赖的存量面（另有 29 个历史文件）不在本波处理，后续按同一准入规则逐项清理，不得新增；
  4. 下一轮任何新组件必须走提案 + 本模板评审，禁止先合后补。
- 评审结论：本轮 20 个组件中 **13 个通过（6 canonical + 7 领域组合）**、**7 个拒绝（3 个共享位 deprecated + 4 个 feature pending-merge）**。
