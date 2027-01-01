#!/usr/bin/env node
/**
 * 组件准入数据（共享组件回溯审批记录 + 领域组合 + 未准入待合并清单）。
 *
 * 职责：为 `component-registry.mjs` 与 `component-admission.mjs` 提供唯一的准入数据源：
 * - `SHARED_ADMISSION`：本轮新增共享组件的回溯审批元数据（状态/视觉归属/批准人/评审引用/
 *   迁移替换关系/已审计消费方）；
 * - `LEGACY_SHARED_OVERRIDES`：存量共享组件的准入覆盖（只允许补充 `replaces` 这类迁移证据，
 *   不允许伪造审批）；
 * - `DOMAIN_COMPOSITIONS`：feature 层已批准的领域组合（零视觉或仅 feature 私有视觉）；
 * - `PENDING_MERGES`：回溯审查未通过、冻结新增消费、等待合并/复评的组件。
 *
 * 边界：只放数据与常量，不做 IO、不 import 其他规则模块；规则的判定逻辑在
 * `component-admission.mjs`，结构一致性在 `component-registry.mjs`。
 *
 * 依赖方向：被 `component-registry.mjs`、`component-admission.mjs` 与门禁入口消费；
 * 禁止依赖 React、业务源码或运行时。
 *
 * 关键不变量：
 * - 任何非存量组件的审批记录必须带真实评审文档引用（`reviewRef`），且评审文档的机器头
 *   是独立评审 + Lead 批准；
 * - 状态封闭：canonical（共享唯一实现）/ domain-composition（feature 私有组合）/
 *   deprecated（共享位已拒绝、冻结消费）/ pending-merge（未准入、冻结消费）；
 * - `consumers` 是准入时审计过的真实消费文件清单，冻结类组件的消费集合只减不增。
 */

/** 唯一批准角色；与评审文档机器头 `approvedBy` 必须一致（Lead 是阶段评审与准入批准者）。 */
export const ADMISSION_APPROVER = "Lead";

/** 准入知识文档（canonical 封闭、variant 优先、领域组合条件、违规处理）。 */
export const ADMISSION_DOC_PATH = "docs/design/component-admission.md";

/** 存量基线豁免记录的固定评审引用（不表示逐组件评审，只表示 grandfather 事实）。 */
export const GRANDFATHER_REVIEW_REF = `${ADMISSION_DOC_PATH}#6-存量基线豁免`;

/** 存量组件豁免基线快照（只含组件准入制建立前已存在的组件）。 */
export const ADMISSION_SNAPSHOT_PATH = "scripts/ui-framework/component-admission-snapshot.json";

/** 本轮（089–099 波次）新增组件回溯提案与独立对抗评审文档。 */
export const RETRO_PROPOSAL_REF = "docs/progress/component-proposals/PROPOSAL-100-retroactive.md";
export const RETRO_REVIEW_REF = "docs/progress/component-proposals/REVIEW-100-retroactive.md";

/** P4 模型库 Web UI 领域组合的提案与独立评审文档（Lead 批准）。 */
export const MODEL_LIBRARY_PROPOSAL_REF =
  "docs/progress/component-proposals/PROPOSAL-p4-model-library.md";
export const MODEL_LIBRARY_REVIEW_REF =
  "docs/progress/component-proposals/REVIEW-p4-model-library.md";

/** 共享组件准入状态（结构封闭）。 */
export const SHARED_ADMISSION_STATUS = Object.freeze({
  CANONICAL: "canonical",
  DEPRECATED: "deprecated",
});

/** 领域组合准入状态。 */
export const DOMAIN_ADMISSION_STATUS = Object.freeze({
  DOMAIN: "domain-composition",
  PENDING: "pending-merge",
});

/** 视觉归属：none=只表达结构/几何或纯组合；owned/domain=拥有视觉样式所有权。 */
export const VISUAL_OWNERSHIP = Object.freeze({
  NONE: "none",
  OWNED: "owned",
  DOMAIN: "domain",
});

/** 评审文档中组件级裁决的允许值。 */
export const ADMISSION_VERDICTS = Object.freeze(["pass", "reject", "merge", "delete"]);

/**
 * 本轮新增共享组件的回溯审批元数据（文件 → 元数据）。
 *
 * 约定：`consumers` 只列真实源码消费文件（排除 `index.ts` 出口、测试与组件自身）；
 * `replaces` 填写 `相对 apps/web/src 的路径#导出名`，表示本 canonical 吸收的旧实现。
 */
export const SHARED_ADMISSION = Object.freeze({
  /** 语义间距堆叠：零视觉结构原语，16+ 消费文件，批准为 canonical。 */
  "components/layout/Stack.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.CANONICAL,
    visual: VISUAL_OWNERSHIP.NONE,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#stack`,
    replaces: Object.freeze([]),
    consumers: Object.freeze([
      "components/layout/NotificationBell.tsx",
      "components/layout/SheetSection.tsx",
      "features/cabinet/components/CellDetailSheet.tsx",
      "features/cabinet/components/CellMovePicker.tsx",
      "features/cabinet/components/ContainerDetailSheet.tsx",
      "features/cabinet/components/ContainerMoveSheet.tsx",
      "features/cabinet/components/CreateContainerSheet.tsx",
      "features/cabinet/components/ItemGroupSheet.tsx",
      "features/cabinet/components/NewContainerSheet.tsx",
      "features/container/ContainerStackDesigner.tsx",
      "features/family/components/SettingsBasicFields.tsx",
      "features/family/components/SettingsBasicPanel.tsx",
      "features/family/components/SettingsCapacityFields.tsx",
      "features/family/components/SettingsReminderFields.tsx",
      "features/labels/components/LabelStatusRow.tsx",
      "screens/ItemDetail.tsx",
      "screens/NewCabinet.tsx",
      "screens/Notifications.tsx",
    ]),
  }),
  /** Sheet 内区块标题结构：拥有标题字排视觉、4 个真实消费文件，批准为 canonical。 */
  "components/layout/SheetSection.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.CANONICAL,
    visual: VISUAL_OWNERSHIP.OWNED,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#sheetsection`,
    replaces: Object.freeze([]),
    consumers: Object.freeze([
      "features/cabinet/components/CellDetailSheet.tsx",
      "features/cabinet/components/ContainerDetailSheet.tsx",
      "features/cabinet/components/ContainerMoveSheet.tsx",
      "features/family/components/SettingsCapacityFields.tsx",
    ]),
  }),
  /** 固定比例媒体槽：零视觉几何原语，仅被已批准领域组合消费，批准为 canonical。 */
  "components/layout/MediaStage.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.CANONICAL,
    visual: VISUAL_OWNERSHIP.NONE,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#mediastage`,
    replaces: Object.freeze([]),
    consumers: Object.freeze(["features/item/components/ItemMediaSwitch.tsx"]),
  }),
  /** 悬浮主操作坞：唯一 dock canonical，吸收本轮被拒的 FormActionDock。 */
  "components/layout/ActionDock.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.CANONICAL,
    visual: VISUAL_OWNERSHIP.OWNED,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#actiondock`,
    replaces: Object.freeze(["components/layout/FormActionDock.tsx#FormActionDock"]),
    consumers: Object.freeze([
      "features/cabinet/components/ContainerDetailSheet.tsx",
      "features/item/components/AddItemActionDock.tsx",
      "screens/ItemDetail.tsx",
      "screens/NewCabinet.tsx",
    ]),
  }),
  /** 表单分组与栅格：拥有标题字排视觉、FieldGroup 4 / FormGrid 2 个消费文件，批准为 canonical。 */
  "components/layout/FieldGroup.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.CANONICAL,
    visual: VISUAL_OWNERSHIP.OWNED,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#fieldgroup-formgrid`,
    replaces: Object.freeze([]),
    consumers: Object.freeze([
      "features/item/components/AddItemForm.tsx",
      "features/item/components/AddItemFormFields.tsx",
      "features/item/components/ItemInfoFields.tsx",
      "screens/NewCabinet.tsx",
    ]),
  }),
  /** 吸顶分组大纲：拥有字排/材质视觉、2 个真实消费文件，批准为 canonical。 */
  "components/layout/FormOutline.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.CANONICAL,
    visual: VISUAL_OWNERSHIP.OWNED,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#formoutline`,
    replaces: Object.freeze([]),
    consumers: Object.freeze([
      "features/item/components/AddItemForm.tsx",
      "screens/NewCabinet.tsx",
    ]),
  }),
  /** 日期控件：单消费视觉控件，未达到 canonical 的 ≥2 真实场景门槛，拒绝为 canonical。 */
  "components/fields/DateField.tsx": Object.freeze({
    status: SHARED_ADMISSION_STATUS.DEPRECATED,
    visual: VISUAL_OWNERSHIP.OWNED,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#datefield`,
    replaces: Object.freeze([]),
    consumers: Object.freeze(["features/item/components/AddItemFormFields.tsx"]),
    migration:
      "冻结新增消费；出现第二个真实消费场景（非同一表单的日期录入）后重新提案，或并入 FormField 的日期控件变体并删除独立组件。",
  }),
});

/**
 * 存量共享组件的准入覆盖：只允许补充 `replaces` 迁移证据，不得修改审批人或状态。
 * 被覆盖条目的批准元数据仍是「存量基线豁免」。
 */
export const LEGACY_SHARED_OVERRIDES = Object.freeze({
  /** 设置行 canonical：吸收被拒绝的从属设置行。 */
  "components/layout/SettingsRow.tsx": Object.freeze({
    replaces: Object.freeze(["components/layout/DependentSettingRow.tsx#DependentSettingRow"]),
  }),
});

/**
 * 已批准的领域组合（feature 私有）：必须是单一 feature 所有、只组合既有 canonical
 * （或本 feature 已批准的领域组合）、不拥有跨 feature 视觉体系、不反向依赖页面视觉模块。
 *
 * `visual: "none"` 表示零视觉（无任何 CSS 导入）；`visual: "domain"` 表示视觉只落在
 * 本 feature 自己的样式文件（组件 Module 或本 feature CSS），不得导入 `components/screens/**`。
 */
export const DOMAIN_COMPOSITIONS = Object.freeze([
  Object.freeze({
    file: "features/item/components/ItemMediaSwitch.tsx",
    exports: Object.freeze(["ItemMediaSwitch"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.NONE,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#itemmediaswitch`,
    composes: Object.freeze(["MediaStage", "Segmented"]),
    consumers: Object.freeze(["features/item/components/ItemIdentity.tsx"]),
  }),
  Object.freeze({
    file: "features/item/components/AddItemActionDock.tsx",
    exports: Object.freeze(["AddItemActionDock"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.NONE,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#additemactiondock`,
    composes: Object.freeze(["ActionDock"]),
    consumers: Object.freeze(["screens/AddItem.tsx"]),
  }),
  Object.freeze({
    file: "features/item/components/AddItemFormFields.tsx",
    exports: Object.freeze([
      "ItemUnitDateFields",
      "ItemQuantityBatchFields",
      "ItemLocationField",
      "ItemNoteField",
    ]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#additemformfields`,
    composes: Object.freeze([
      "FieldGroup",
      "FormField",
      "FormGrid",
      "DateField",
      "QuantityStepper",
      "UnitField",
    ]),
    consumers: Object.freeze(["features/item/components/AddItemForm.tsx"]),
  }),
  Object.freeze({
    file: "features/item/components/ItemActionsSection.tsx",
    exports: Object.freeze(["ItemActionsSection", "ItemDangerSection"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#itemactionssection`,
    composes: Object.freeze(["CardSection"]),
    consumers: Object.freeze(["screens/ItemDetail.tsx"]),
  }),
  Object.freeze({
    file: "features/item/components/ItemHistorySection.tsx",
    exports: Object.freeze(["ItemHistorySection"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#itemhistorysection`,
    composes: Object.freeze(["CardSection", "Button"]),
    consumers: Object.freeze(["screens/ItemDetail.tsx"]),
  }),
  Object.freeze({
    file: "features/item/components/UnitField.tsx",
    exports: Object.freeze(["UnitField"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#unitfield`,
    composes: Object.freeze(["FormField"]),
    consumers: Object.freeze(["features/item/components/AddItemFormFields.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelCatalog.tsx",
    exports: Object.freeze(["ModelCatalogGrid", "ModelCatalogTile"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modelcatalog`,
    composes: Object.freeze(["Badge", "Chip", "MediaCard"]),
    consumers: Object.freeze(["features/model-library/components/ModelLibraryTabsView.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelDetailPanel.tsx",
    exports: Object.freeze(["ModelDetailPanel"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modeldetailpanel`,
    composes: Object.freeze(["Badge", "Button", "CardSection", "SectionHeader", "Stack"]),
    consumers: Object.freeze(["features/model-library/components/ModelLibraryOverlays.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelForms.tsx",
    exports: Object.freeze([
      "ModelBatchForm",
      "ModelCreateForm",
      "ModelMetadataForm",
      "ModelTargetForm",
    ]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modelforms`,
    composes: Object.freeze(["Button", "Input", "Textarea"]),
    consumers: Object.freeze(["features/model-library/components/ClientModelFormSheets.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelGenerationForm.tsx",
    exports: Object.freeze(["ModelGenerationForm"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modelgenerationform`,
    composes: Object.freeze(["Button", "FormField", "Input", "Textarea"]),
    consumers: Object.freeze(["features/model-library/components/ClientModelFormSheets.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelLibraryTabsView.tsx",
    exports: Object.freeze(["ModelLibraryTabsView"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modellibrarytabsview`,
    composes: Object.freeze(["Badge", "Button", "Segmented", "StatePanel"]),
    consumers: Object.freeze(["screens/ModelsScreen.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ClientModelFormSheets.tsx",
    exports: Object.freeze(["ClientModelFormSheets"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#clientmodelformsheets`,
    composes: Object.freeze([
      "ModelBatchForm",
      "ModelCreateForm",
      "ModelMetadataForm",
      "ModelTargetForm",
      "Sheet",
    ]),
    consumers: Object.freeze(["screens/ModelsScreen.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelSafetyDialogs.tsx",
    exports: Object.freeze([
      "DeleteModelDialog",
      "PreviewConfirmDialog",
      "PromoteModelDialog",
      "PublishRevisionDialog",
    ]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modelsafetydialogs`,
    composes: Object.freeze(["ConfirmDialog"]),
    consumers: Object.freeze(["features/model-library/components/ModelLibraryConfirmDialogs.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/RevisionPreviewPanel.tsx",
    exports: Object.freeze(["RevisionPreviewPanel"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#revisionpreviewpanel`,
    composes: Object.freeze([
      "Badge",
      "Button",
      "CardSection",
      "SectionHeader",
      "Stack",
      "Textarea",
    ]),
    consumers: Object.freeze(["features/model-library/components/ModelLibraryOverlays.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/RunPanel.tsx",
    exports: Object.freeze(["RunPanel"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#runpanel`,
    composes: Object.freeze(["Badge", "Button", "CardSection", "SectionHeader", "Textarea"]),
    consumers: Object.freeze(["features/model-library/components/ModelLibraryOverlays.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/BatchPanel.tsx",
    exports: Object.freeze(["BatchPanel"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#batchpanel`,
    composes: Object.freeze(["Badge", "Button", "CardSection", "SectionHeader"]),
    consumers: Object.freeze(["features/model-library/components/ModelLibraryOverlays.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/model-facts.tsx",
    exports: Object.freeze(["DigestLabel", "HealthCount", "MetricFact"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modelfacts`,
    composes: Object.freeze(["Stack"]),
    consumers: Object.freeze([
      "features/model-library/components/ModelDetailPanel.tsx",
      "features/model-library/components/RevisionPreviewPanel.tsx",
      "features/model-library/components/RunPanel.tsx",
    ]),
  }),

  Object.freeze({
    file: "features/model-library/components/ModelLibraryOverlays.tsx",
    exports: Object.freeze(["ModelLibraryOverlays"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modellibraryoverlays`,
    composes: Object.freeze([
      "Sheet",
      "ActionBar",
      "Segmented",
      "Stack",
      "Input",
      "Button",
      "ModelDetailPanel",
      "RevisionPreviewPanel",
      "RunPanel",
      "BatchPanel",
    ]),
    consumers: Object.freeze(["screens/ModelsScreen.tsx"]),
  }),
  Object.freeze({
    file: "features/model-library/components/ModelLibraryConfirmDialogs.tsx",
    exports: Object.freeze(["ModelLibraryConfirmDialogs"]),
    feature: "model-library",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modellibraryconfirmdialogs`,
    composes: Object.freeze([
      "ConfirmDialog",
      "DeleteModelDialog",
      "PreviewConfirmDialog",
      "PromoteModelDialog",
      "PublishRevisionDialog",
    ]),
    consumers: Object.freeze(["screens/ModelsScreen.tsx"]),
  }),

  Object.freeze({
    file: "features/item/components/ModelBindingSheet.tsx",
    exports: Object.freeze(["ModelBindingPanel"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${MODEL_LIBRARY_REVIEW_REF}#modelbindingpanel`,
    composes: Object.freeze([
      "Badge",
      "Button",
      "RowButton",
      "SearchField",
      "Stack",
      "StatePanel",
    ]),
    consumers: Object.freeze(["features/item/components/ModelEditSheet.tsx"]),
  }),

  /** 条码商品对话框：catalog 私有的查询结果表面，只组合 Sheet/ActionBar。 */
  Object.freeze({
    file: "features/catalog/components/BarcodeProductSheet.tsx",
    exports: Object.freeze(["BarcodeProductSheet"]),
    feature: "catalog",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: "docs/progress/component-proposals/REVIEW-barcode-product-sheet.md#barcodeproductsheet",
    composes: Object.freeze(["Sheet", "ActionBar"]),
    consumers: Object.freeze(["screens/Scan.tsx", "screens/AddItem.tsx"]),
  }),

  /** 标签位置打印选项：零视觉领域组合，只组合字段、堆叠与胶囊按钮。 */
  Object.freeze({
    file: "features/labels/components/LabelLocationPrintControl.tsx",
    exports: Object.freeze(["LabelLocationPrintControl"]),
    feature: "labels",
    status: DOMAIN_ADMISSION_STATUS.DOMAIN,
    visual: VISUAL_OWNERSHIP.NONE,
    approvedBy: ADMISSION_APPROVER,
    reviewRef:
      "docs/progress/component-proposals/REVIEW-label-location-print-control.md#labellocationprintcontrol",
    composes: Object.freeze(["FormField", "Stack", "ChipButton"]),
    consumers: Object.freeze([
      "features/labels/components/LabelsSheet.tsx",
      "features/labels/components/BatchFilters.tsx",
    ]),
  }),

]);

/**
 * 未准入待合并清单：回溯审查未通过、不为 UI 库提供能力、冻结新增消费的组件。
 *
 * `migration` 是唯一的退出路径：合并进 canonical / 重构为领域组合 / 删除；完成前
 * 任何新文件消费这些组件都会被门禁拒绝。
 */
export const PENDING_MERGES = Object.freeze([
  Object.freeze({
    file: "features/item/components/ItemIdentity.tsx",
    exports: Object.freeze(["ItemIdentity"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.PENDING,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#itemidentity`,
    consumers: Object.freeze(["screens/ItemDetail.tsx"]),
    migration:
      "反向依赖 components/screens/ItemDetail.module.css（feature → 页面视觉模块）。重构：把身份块视觉移入 features/item 自有 Module 或下沉为 DetailPage 的身份块 canonical，再重新提案。",
  }),
  Object.freeze({
    file: "features/item/components/ItemModelMedia.tsx",
    exports: Object.freeze(["ItemModelMedia", "ItemModelMediaView", "ModelPreviewBoundary"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.PENDING,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#itemmodelmedia`,
    consumers: Object.freeze([
      "screens/ItemDetail.tsx",
      "features/item/components/ModelEditSheet.tsx",
    ]),
    migration:
      "反向依赖 components/screens/ItemModel.module.css，并在槽内自建状态徽标/失败态视觉。重构：状态徽标改用 Badge、失败态改用 StatePanel，媒体内容只铺满 MediaStage；视觉并入 item 自有 Module 后复评。",
  }),
  Object.freeze({
    file: "features/item/components/ModelEditSheet.tsx",
    exports: Object.freeze(["ModelEditSheet", "ModelEditSheetBody"]),
    feature: "item",
    status: DOMAIN_ADMISSION_STATUS.PENDING,
    visual: VISUAL_OWNERSHIP.DOMAIN,
    approvedBy: ADMISSION_APPROVER,
    reviewRef: `${RETRO_REVIEW_REF}#modeleditsheet`,
    consumers: Object.freeze(["screens/ItemDetail.tsx"]),
    migration:
      "反向依赖 components/screens/ItemModel.module.css 与页面级 model-panel.css；393 行的领域 Sheet 同时承担视觉与交互。重构：SheetSection/FieldGroup/SliderField 承担结构，视觉并入 item 自有 Module，仅保留领域状态机后再提案。",
  }),
]);

/** 回溯审查覆盖的所有组件文件（快照生成时排除，避免被 grandfather 豁免绕过审批）。 */
export const ADMISSION_REVIEWED_FILES = Object.freeze([
  ...Object.keys(SHARED_ADMISSION),
  ...DOMAIN_COMPOSITIONS.map((entry) => entry.file),
  ...PENDING_MERGES.map((entry) => entry.file),
]);
