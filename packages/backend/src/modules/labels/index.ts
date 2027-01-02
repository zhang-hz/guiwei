/**
 * 标签域后端模块入口（码生命周期 / 模板 / 打印记录 / 渲染端口）。
 *
 * 职责：导出 labels 模块对 API 层与其它后端模块的公共契约：三个服务、创建路径接入端口、
 * 实体/家庭只读端口接口、渲染端口、纯函数（字段快照/状态/renderKey/spec 校验）与领域错误。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（标签域）、§7.19（端点）；
 * `docs/architecture/implementation/backend.md` §3.2、§4.9（模块所有权与服务）。
 *
 * 依赖方向：labels 不导入 items/spaces/authFamily 的实现；实体与家庭数据经调用方实现的只读端口注入，
 * items/spaces/authFamily 只依赖本入口导出的 `LabelsTxPort` 类型。渲染实现（canvas/字体/PDF）位于
 * `./render/` 并由 API 组合根注入，本入口只导出端口类型。
 *
 * 关键不变量：码域五表只由本模块写；业务表只读（经端口）；渲染/预览/批量不写记录。
 */
export * from './render/index.js';
export {
  CodeService,
  type CodeServiceOptions,
} from './code-service.js';
export {
  TemplateService,
  type TemplateServiceOptions,
} from './template-service.js';
export {
  RenderService,
  type BatchRenderResult,
  type RenderServiceOptions,
  type SingleRenderResult,
} from './render-service.js';
export {
  PrintService,
  type PrintServiceOptions,
  type CreatePrintsResult,
  startOfZonedDay,
} from './print-service.js';
export {
  createLabelsTxPort,
  type LabelsIssueAndBindInput,
  type LabelsTxPort,
} from './tx-port.js';
export {
  LabelDomainError,
  type LabelFieldIssue,
} from './errors.js';
export type {
  LabelsMeta,
  LabelsScope,
  LabelTemplateResolver,
} from './service-types.js';
export {
  createLabelEntityReadPort,
  locationShortOf,
  type LabelContainerReadPort,
  type LabelEntityListFilter,
  type LabelEntityReadPort,
  type LabelEntityRow,
  type LabelFamilyReadPort,
  type LabelItemReadPort,
} from './entity-port.js';
export {
  LabelRenderError,
  type LabelGlyphCheckerPort,
  type LabelRenderFailureKind,
  type LabelRenderInput,
  type LabelRenderResult,
  type LabelRenderWarning,
  type LabelRendererPort,
} from './render-port.js';
export {
  computeBatchRenderKey,
  computePreviewKey,
  computeRenderKey,
} from './render-key.js';
export {
  buildLabelFields,
  displayWidth,
  fieldsSnapshotOf,
  slotGeometry,
  truncateToLines,
  type LabelFieldSlot,
  type LabelFieldValues,
  type LabelFieldsResult,
} from './fields.js';
export {
  defaultMediaProfile,
  matchedSizePreset,
  renderPrecheckIssues,
  specIssues,
  templateSpecIssues,
} from './spec-policy.js';
export {
  aggregatePrintRows,
  deriveCodePrintState,
  deriveContentUpdated,
  deriveEntityLabelState,
  emptyPrintSummary,
  isStuckNewer,
  printSummaryOf,
  summarizeLabelEntities,
} from './state.js';
export { entityFields, entityFieldsSnapshot, entityFieldValues } from './snapshot.js';
export {
  SYSTEM_TEMPLATE_NAMES,
  SYSTEM_TEMPLATE_NAMES_BY_SIZE,
} from './template-repository.js';
export {
  SERIAL_EXHAUSTED,
  MAX_SERIAL,
} from './code-repository.js';
export {
  decodeLabelCursor,
  encodeLabelCursor,
} from './pagination.js';
