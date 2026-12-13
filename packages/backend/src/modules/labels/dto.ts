/**
 * 标签域 DTO 装配（仓储行 → 共享契约视图）。
 *
 * 职责：把 code/binding/template/print 仓储行映射为 `@guiwei/shared` 的 DTO 形状
 * （CodeView/CodeDetailView/LabelPrintView/LabelTemplateView 等），集中处理日期 ISO 化、
 * `canReprint/disabledReason` 派生与系统模板标记，避免各服务重复拼装。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §7.3（关键 DTO）、
 * §10.7（历史重打门禁）。
 *
 * 边界：纯映射，不查库、不判断家庭归属；输入必须是已按家庭过滤的行。
 *
 * 关键不变量：
 * - 所有时间输出 ISO-8601 UTC 字符串；可空时间输出 null；
 * - `canReprint=false` 时 `disabledReason` 必有值，且 retired 优先于 entity_missing；
 * - `template.system = family_id === null`。
 */
import type {
  BindingView,
  CodeRetiredReason,
  CodeState,
  LabelCodeSummary,
  LabelEntityType,
  LabelPrintView,
  LabelTemplateView,
} from '@guiwei/shared';

import type { BindingRow, CodeRow } from './code-repository.js';
import type { PrintRow } from './print-repository.js';
import type { TemplateRow } from './template-repository.js';

/** 时间列 → ISO 字符串（可空）。 */
export function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/**
 * 码行 → 码摘要（实体列表行内嵌）。
 *
 * @param code 码行。
 * @returns 共享码摘要。
 */
export function toCodeSummary(code: CodeRow): LabelCodeSummary {
  return {
    id: code.id,
    code: code.code,
    state: code.state as CodeState,
    retiredAt: isoOrNull(code.retired_at),
    retiredReason: code.retired_reason as CodeRetiredReason | null,
  };
}

/**
 * 绑定行 → 绑定历史视图。
 *
 * @param binding 绑定行。
 * @returns 绑定视图。
 */
export function toBindingView(binding: BindingRow): BindingView {
  return {
    id: binding.id,
    entityType: binding.entity_type as LabelEntityType,
    entityId: binding.entity_id,
    entityNameSnapshot: binding.entity_name_snapshot,
    boundAt: binding.bound_at.toISOString(),
    unboundAt: isoOrNull(binding.unbound_at),
    closeReason: binding.close_reason as BindingView['closeReason'],
  };
}

/**
 * 模板行 → 模板视图。
 *
 * @param template 模板行。
 * @returns 模板视图（系统模板 `system=true`、`familyId=null`）。
 */
export function toTemplateView(template: TemplateRow): LabelTemplateView {
  return {
    id: template.id,
    familyId: template.family_id,
    kind: template.kind,
    name: template.name,
    spec: template.spec,
    isDefault: template.is_default,
    system: template.family_id === null,
    createdAt: template.created_at.toISOString(),
    updatedAt: template.updated_at.toISOString(),
  };
}

/**
 * 记录行 → 记录视图（含重打门禁）。
 *
 * @param row 记录行（含码串与操作者名）。
 * @param input 码状态与实体存在性（存在 / 回收站软删 / 已硬删）。
 * @returns 共享记录视图。
 */
export function toPrintView(
  row: PrintRow,
  input: {
    readonly codeState: CodeState;
    readonly entityState: 'present' | 'soft_deleted' | 'missing';
  },
): LabelPrintView {
  const disabledReason =
    input.codeState === 'retired'
      ? 'retired'
      : input.entityState === 'soft_deleted'
        ? 'entity_deleted'
        : input.entityState === 'missing'
          ? 'entity_missing'
          : null;
  return {
    id: row.id,
    code: row.code,
    codeId: row.code_id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityNameSnapshot: row.entity_name_snapshot,
    templateId: row.template_id,
    templateNameSnapshot: row.template_name_snapshot,
    templateSnapshot: row.template_snapshot,
    fieldsSnapshot: row.fields_snapshot,
    variant: row.variant,
    widthDots: row.width_dots,
    heightDots: row.height_dots,
    renderKey: row.render_key,
    rendererVersion: row.renderer_version,
    createdAt: row.created_at.toISOString(),
    actorName: row.actor_name,
    canReprint: disabledReason === null,
    disabledReason,
  };
}
