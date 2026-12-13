# 独立对抗评审：P4 模型库 Web UI 领域组合（REVIEW-p4-model-library）

<!-- admission-review: proposal=docs/progress/component-proposals/PROPOSAL-p4-model-library.md; author=impl-web-ui2（P4 实现）; reviewer=Lead（独立对抗评审）; approvedBy=Lead -->

- 日期：2026-12-10（Asia/Shanghai）
- 类型：组件准入独立评审（进度型文档）
- 评审对象：`PROPOSAL-p4-model-library.md` 登记的 11 个 `features/model-library/components/**` 文件
- 独立性声明：评审人未参与被评审组件的实现；评审依据为提案、源码、真实消费方扫描与 UI 框架硬门禁输出。
- 批准：Lead（交付评审；Registry 以 `approvedBy: "Lead"` 记录）
- 关联规范：[组件准入规范](../../design/component-admission.md)、[共享组件注册表](../../design/component-registry.md)

## 1. 评审结论

**通过（domain-composition）**，并附执行义务：不得新增共享 canonical、不得跨 feature 引用、不得回退门禁基线。

| 判定项 | 结果 | 证据 |
|---|---|---|
| 是否为既有 canonical 可覆盖 | 否：卡片复用 `MediaCard`、徽标复用 `Badge`、表单复用 `Input`/`Textarea`；剩余为模型库语义组合 | 提案 §2、源码 import |
| 是否单 feature | 是：全部文件位于 `features/model-library/`，消费方为 `screens/ModelsScreen.tsx`、`screens/ImportScreen.tsx` 或同 feature 组件 | 提案 §3 |
| 是否只组合已登记能力 | 是：Badge/Chip/MediaCard/Button/CardSection/SectionHeader/Stack/Segmented/StatePanel/Sheet/ConfirmDialog/Input/Textarea/FormField + 本 feature 表单 | 提案 §3 |
| 视觉归属 | domain：仅导入本 feature `ModelLibrary.module.css`；无跨 feature CSS、无 `components/screens/**` 反向依赖、无内联视觉 style | 源码 + 门禁 REG-12 |
| 是否新增第二套共享组件 | 否：已删除 `badges.tsx`；状态徽标直接用共享 `Badge`；目录卡片标题/动作按钮均用共享组件 | 门禁 TSX-06 |
| 是否可被页面直接 DIY 替代 | 否：详情/预览/Run/批次/发行链需模型库读投影与动作编排；重复实现会造成状态机分叉 | 提案 §2 |
| 消费方真实性 | 是：JSX/import 扫描确认，注释提及不计 | 门禁 REG-07 消费方校验 |
| 迁移 | 不适用：新建领域组合，不是 canonical 替代 | — |

## 2. 逐组件裁决

<!-- admission-verdict: component=ModelCatalogGrid; verdict=pass -->
<!-- admission-verdict: component=ModelCatalogTile; verdict=pass -->
<!-- admission-verdict: component=ModelDetailPanel; verdict=pass -->
<!-- admission-verdict: component=ModelBatchForm; verdict=pass -->
<!-- admission-verdict: component=ModelCreateForm; verdict=pass -->
<!-- admission-verdict: component=ModelMetadataForm; verdict=pass -->
<!-- admission-verdict: component=ModelTargetForm; verdict=pass -->
<!-- admission-verdict: component=ImportModelForm; verdict=pass -->
<!-- admission-verdict: component=ModelLibraryTabsView; verdict=pass -->
<!-- admission-verdict: component=ClientModelFormSheets; verdict=pass -->
<!-- admission-verdict: component=DeleteModelDialog; verdict=pass -->
<!-- admission-verdict: component=PreviewConfirmDialog; verdict=pass -->
<!-- admission-verdict: component=PromoteModelDialog; verdict=pass -->
<!-- admission-verdict: component=PublishRevisionDialog; verdict=pass -->
<!-- admission-verdict: component=RevisionPreviewPanel; verdict=pass -->
<!-- admission-verdict: component=RunPanel; verdict=pass -->
<!-- admission-verdict: component=BatchPanel; verdict=pass -->
<!-- admission-verdict: component=DigestLabel; verdict=pass -->
<!-- admission-verdict: component=HealthCount; verdict=pass -->
<!-- admission-verdict: component=MetricFact; verdict=pass -->
<!-- admission-verdict: component=ModelBindingPanel; verdict=pass -->

## 3. 残余义务

1. 模型库领域组合不得被其他 feature 直接引用；跨 feature 需求必须先升级为 canonical 并重新走提案。
2. 管理台专用组合（`admin/views/models/*`、`admin/views/library/ReleasePanels.tsx`、`admin/app/JobCancelAction.tsx`）
   保持在管理台层，不进入共享/feature 准入范围。
3. UI 框架硬门禁（TSX-04/05/06、CSS-05、REG-06/07/03）必须保持 `--baseline` 无新增违规；
   禁止通过删除/放宽基线绕过。
4. 若后续新增导出（例如拆出新的模型库组件），视同新增组件，必须补充本提案与评审记录。
5. 物品绑定只指向模型当前发布 revision；旧绑定经服务端迁移桥解析。UI 不展示旧 revision 序号、
   回退链或占位模型；绑定失败保留原绑定。
