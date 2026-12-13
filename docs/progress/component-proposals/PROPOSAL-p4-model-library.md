# 准入提案：模型库 Web UI 领域组合（PROPOSAL-p4-model-library）

- 日期：2026-12-10（Asia/Shanghai）
- 类型：组件准入提案（进度型文档，允许日期）
- 提案人：impl-web-ui2（P4 模型库 Web UI 实现者）
- 评审：`docs/progress/component-proposals/REVIEW-p4-model-library.md`（独立对抗评审，评审人 ≠ 实现者）
- 关联规范：[组件准入规范](../../design/component-admission.md)、[共享组件注册表](../../design/component-registry.md)、[模型库页面设计](../../design/pages/models.md)

## 1. 背景与范围

P4 把已退役的旧模型库 UI（`features/model/**`、旧 `/admin/library` 6 页签、旧任务胶囊等）替换为统一模型库页面：
客户端 `/models`、`/import` 与管理台 `/admin/models`、`/admin/library` 共用同一套 feature 查询/写命令与组件。
本次只新增 **feature 内领域组合**（`features/model-library/components/**`），**不新增共享 canonical 组件**：
视觉全部消费既有共享 token/控件，模型库领域组件只组合共享原语并承载模型库语义。

## 2. 复用优先分析（为什么不是新增共享组件）

| 需求 | 复用结论 |
|---|---|
| 可点击模型卡片 | 复用共享 `MediaCard`（图片/占位/标题/说明/角标/点击），模型库只补分类与标签胶囊 |
| 状态徽标（作用域/模型状态/审核/target/run/batch） | 复用共享 `Badge` + `view-model` 的标签/色调映射，不再封装第二套 `*Badge` |
| 按钮与确认层 | 复用共享 `Button`、`ConfirmDialog`；页面不直写原生 button |
| 表单字段 | 复用共享 `Input`/`Textarea`/`FormField`（标签、提示、错误、a11y 关联） |
| 区块标题/卡片 | 复用共享 `SectionHeader`/`CardSection`/`Stack` |
| 页签/筛选/空错态 | 复用共享 `Segmented`/`Chip`/`StatePanel` |
| 详情/预览/运行/批次/发行链 | 领域组合，单 feature 消费（客户端页面或管理台对应视图） |

判定：以上领域组合均为“单 feature、只组合已登记共享能力、视觉落本 feature Module”，符合领域组合条件；
没有可复用的既有 canonical 能覆盖模型库语义（卡片的 current revision 投影、候选 revision 动作、Run 阶段、
发行链计划/Profile 缺口），因此登记为 `domain-composition` 而非新增 canonical。

## 3. 组件清单（申请登记）

| # | 文件（相对 `apps/web/src`） | 导出 | 真实消费方（同 feature 或页面） | 组合的已登记能力 |
|---|---|---|---|---|
| 1 | `features/model-library/components/ModelCatalog.tsx` | `ModelCatalogGrid`、`ModelCatalogTile` | `screens/ModelsScreen.tsx`、`features/model-library/components/ModelLibraryTabsView.tsx` | Badge、Chip、MediaCard |
| 2 | `features/model-library/components/ModelDetailPanel.tsx` | `ModelDetailPanel` | `screens/ModelsScreen.tsx` | Badge、Button、CardSection、SectionHeader、Stack |
| 3 | `features/model-library/components/ModelForms.tsx` | `ModelBatchForm`、`ModelCreateForm`、`ModelMetadataForm`、`ModelTargetForm` | `features/model-library/components/ClientModelFormSheets.tsx` | Button、Input、Textarea |
| 4 | `features/model-library/components/ImportModelForm.tsx` | `ImportModelForm` | `screens/ImportScreen.tsx` | Button、FormField、Input、Textarea |
| 5 | `features/model-library/components/ModelLibraryTabsView.tsx` | `ModelLibraryTabsView` | `screens/ModelsScreen.tsx` | Badge、Button、Segmented、StatePanel |
| 6 | `features/model-library/components/ClientModelFormSheets.tsx` | `ClientModelFormSheets` | `screens/ModelsScreen.tsx` | Sheet + 本 feature 表单（ModelCreateForm 等） |
| 7 | `features/model-library/components/ModelSafetyDialogs.tsx` | `DeleteModelDialog`、`PreviewConfirmDialog`、`PromoteModelDialog`、`PublishRevisionDialog` | `screens/ModelsScreen.tsx` | ConfirmDialog |
| 8 | `features/model-library/components/RevisionPreviewPanel.tsx` | `RevisionPreviewPanel` | `screens/ModelsScreen.tsx` | Badge、Button、CardSection、SectionHeader、Stack、Textarea |
| 9 | `features/model-library/components/RunPanel.tsx` | `RunPanel` | `screens/ModelsScreen.tsx` | Badge、Button、CardSection、SectionHeader、Textarea |
| 10 | `features/model-library/components/BatchPanel.tsx` | `BatchPanel` | `screens/ModelsScreen.tsx` | Badge、Button、CardSection、SectionHeader |
| 11 | `features/model-library/components/model-facts.tsx` | `DigestLabel`、`HealthCount`、`MetricFact` | `features/model-library/components/ModelDetailPanel.tsx`、`RevisionPreviewPanel.tsx`、`RunPanel.tsx` | Stack |
| 12 | `features/item/components/ModelBindingSheet.tsx` | `ModelBindingPanel` | `features/item/components/ModelEditSheet.tsx` | Badge、Button、RowButton、StatePanel |

视觉归属：均为 `domain`（模型库自有 Module CSS，`features/model-library/components/ModelLibrary.module.css`）；
没有跨 feature CSS、没有反向依赖 `components/screens/**`、没有内联视觉 style。

## 4. 非目标与边界

- 管理台专用组合（`admin/views/models/*`、`admin/views/library/ReleasePanels.tsx`、`admin/app/JobCancelAction.tsx`）
  属于管理台壳层，不在“共享组件/feature 组件”准入范围，不登记为领域组合。
- 不新增 `Badge`/`Button`/`Card`/`Row` 等第二套共享组件；模型库状态徽标直接消费共享 `Badge`。
- 不把模型库领域组合升级为 canonical：它们只服务模型库单 feature；若未来第二个 feature 需要，
  另行提案升级，不允许跨 feature 直接引用。

## 5. P2b 绑定契约适配补充（2026-12-10）

P2b 落地后物品绑定契约改为 `{modelId, revisionDigest, overrides?}`，`ItemDTO.model` 改为精确
`revisionDigest/currentRevisionDigest/manifestUrl/thumbUrl/resolvedStatus/unavailableReason`。
P4 恢复物品「绑定/更换/解除绑定」入口，新增领域组合 `ModelBindingPanel`（`features/item` 内），
从可见模型目录选择当前发布 revision 后调用新绑定 API；候选行只展示当前发布版本，不展示旧 revision
序号、回退链或占位模型。该组件登记为 `domain-composition`，消费方为同 feature 的 `ModelEditSheet`。
