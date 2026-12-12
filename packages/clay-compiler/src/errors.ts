/**
 * Clay 领域错误码注册表与 issue 构造工具。
 *
 * 职责：集中定义全部 `CLAY_*` 领域错误码（与设计文档 §7.3 一一对应），并提供
 * `issue()/errorIssue()/warningIssue()` 与 `hasError()`，保证 issue 形态、路径与提示稳定。
 *
 * 约束：新增错误码必须先加入本注册表（CI 校验代码中出现的 `CLAY_*` ⊆ 注册表）；
 * 消息面向 AI/用户可读，不包含宿主堆栈、SQL 或上游原文。
 */
import type { ClayIssue, ClaySeverity } from './types.js';

/** 领域错误码全集（按阶段分组）。 */
export const CLAY_CODES = Object.freeze({
  // precheck
  sourceEmpty: 'CLAY_SOURCE_EMPTY',
  sourceTooLarge: 'CLAY_SOURCE_TOO_LARGE',
  sourceInvalidCharset: 'CLAY_SOURCE_INVALID_CHARSET',
  // parse / transpile
  syntaxError: 'CLAY_SYNTAX_ERROR',
  transpileFailed: 'CLAY_TRANSPILE_FAILED',
  // lint（AST 白名单）
  importForbidden: 'CLAY_IMPORT_FORBIDDEN',
  importNamespaceForbidden: 'CLAY_IMPORT_NAMESPACE_FORBIDDEN',
  importAliasForbidden: 'CLAY_IMPORT_ALIAS_FORBIDDEN',
  importNameUnknown: 'CLAY_IMPORT_NAME_UNKNOWN',
  jsxTagForbidden: 'CLAY_JSX_TAG_FORBIDDEN',
  jsxMemberTagForbidden: 'CLAY_JSX_MEMBER_TAG_FORBIDDEN',
  jsxTextForbidden: 'CLAY_JSX_TEXT_FORBIDDEN',
  jsxSpreadForbidden: 'CLAY_JSX_SPREAD_FORBIDDEN',
  jsxPropUnknown: 'CLAY_JSX_PROP_UNKNOWN',
  identifierForbidden: 'CLAY_IDENTIFIER_FORBIDDEN',
  propertyForbidden: 'CLAY_PROPERTY_FORBIDDEN',
  useForbidden: 'CLAY_USE_FORBIDDEN',
  colorLiteral: 'CLAY_COLOR_LITERAL',
  stringLiteralForbidden: 'CLAY_STRING_LITERAL_FORBIDDEN',
  recursionForbidden: 'CLAY_RECURSION_FORBIDDEN',
  paramsInvalid: 'CLAY_PARAMS_INVALID',
  defaultExportMissing: 'CLAY_DEFAULT_EXPORT_MISSING',
  budgetAstNodes: 'CLAY_BUDGET_AST_NODES',
  budgetAstDepth: 'CLAY_BUDGET_AST_DEPTH',
  budgetHelpers: 'CLAY_BUDGET_HELPERS',
  // sandbox eval
  evalTimeout: 'CLAY_EVAL_TIMEOUT',
  evalOom: 'CLAY_EVAL_OOM',
  evalFailed: 'CLAY_EVAL_FAILED',
  evalEmpty: 'CLAY_EVAL_EMPTY',
  evalNotSerializable: 'CLAY_EVAL_NOT_SERIALIZABLE',
  evalCrashed: 'CLAY_EVAL_CRASHED',
  sandboxUnavailable: 'CLAY_SANDBOX_UNAVAILABLE',
  sandboxPermissionDenied: 'CLAY_SANDBOX_PERMISSION_DENIED',
  // normalize（IR 结构规范化）
  irInvalid: 'CLAY_IR_INVALID',
  irKindInvalid: 'CLAY_IR_KIND_INVALID',
  irFieldInvalid: 'CLAY_IR_FIELD_INVALID',
  irNumberInvalid: 'CLAY_IR_NUMBER_INVALID',
  irTransformInvalid: 'CLAY_IR_TRANSFORM_INVALID',
  irColorMissing: 'CLAY_IR_COLOR_MISSING',
  irColorInvalid: 'CLAY_IR_COLOR_INVALID',
  irPaletteInvalid: 'CLAY_IR_PALETTE_INVALID',
  irSegmentsInvalid: 'CLAY_IR_SEGMENTS_INVALID',
  irRadiusInvalid: 'CLAY_IR_RADIUS_INVALID',
  irTooLarge: 'CLAY_IR_TOO_LARGE',
  irDefaulted: 'CLAY_IR_DEFAULTED',
  // gates（IR 硬门禁：预算/尺寸/几何有效性）
  budgetNodes: 'CLAY_BUDGET_NODES',
  budgetDepth: 'CLAY_BUDGET_DEPTH',
  budgetParts: 'CLAY_BUDGET_PARTS',
  budgetTriangles: 'CLAY_BUDGET_TRIANGLES',
  geometryInvalid: 'CLAY_GEOMETRY_INVALID',
  sizeDeviation: 'CLAY_SIZE_DEVIATION',
  // determinism / version
  determinismFailed: 'CLAY_DETERMINISM_FAILED',
  serializeFailed: 'CLAY_SERIALIZE_FAILED',
  versionUnsupported: 'CLAY_VERSION_UNSUPPORTED',
  // input / runtime
  inputInvalid: 'CLAY_INPUT_INVALID',
  kitRuntimeMissing: 'CLAY_KIT_RUNTIME_MISSING',
  kitRuntimeInvalid: 'CLAY_KIT_RUNTIME_INVALID',
} as const);

/** 领域错误码联合类型。 */
export type ClayErrorCode = (typeof CLAY_CODES)[keyof typeof CLAY_CODES];

/** 构造一条 issue。 */
export function issue(
  severity: ClaySeverity,
  code: ClayErrorCode,
  path: string,
  message: string,
  extra: { readonly hint?: string; readonly meta?: Readonly<Record<string, string | number | boolean>> } = {},
): ClayIssue {
  return {
    severity,
    code,
    path,
    message,
    ...(extra.hint === undefined ? {} : { hint: extra.hint }),
    ...(extra.meta === undefined ? {} : { meta: extra.meta }),
  };
}

/** 构造 error issue。 */
export function errorIssue(
  code: ClayErrorCode,
  path: string,
  message: string,
  extra?: { readonly hint?: string; readonly meta?: Readonly<Record<string, string | number | boolean>> },
): ClayIssue {
  return issue('error', code, path, message, extra ?? {});
}

/** 构造 warning issue。 */
export function warningIssue(
  code: ClayErrorCode,
  path: string,
  message: string,
  extra?: { readonly hint?: string; readonly meta?: Readonly<Record<string, string | number | boolean>> },
): ClayIssue {
  return issue('warning', code, path, message, extra ?? {});
}

/** 是否存在 error 级 issue。 */
export function hasError(issues: readonly ClayIssue[]): boolean {
  return issues.some((entry) => entry.severity === 'error');
}

/** 全部已注册错误码集合（CI 校验用）。 */
export const CLAY_ERROR_CODES: readonly string[] = Object.freeze(Object.values(CLAY_CODES));
