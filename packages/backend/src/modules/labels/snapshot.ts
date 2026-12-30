/**
 * 实体字段值装配与快照生成（服务端唯一入口，供列表/详情/预览/记录共用）。
 *
 * 职责：把实体只读投影 + 家庭名 + 模板 spec 折算为 `LabelFieldsSnapshot` 与不阻断警告，
 * 保证「列表 contentUpdated 判定」「stuck 克隆」「渲染输入」使用的是同一份字段口径。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码）。
 *
 * 边界：不做数据库访问、不判断状态；输入必须是已归属当前家庭的实体投影。
 *
 * 关键不变量：
 * - location 来自 `locationShortOf`：物品在盒内取盒名、在格位取可读格位，待归位为 null；
 * - meta 文本：槽位开启时 container 为已知中文色名（未知/空颜色为 null）、item 为家庭名；关闭时 null；
 * - footer 取 spec 静态文本（关闭或空为 null）；shortCode 必须传 canonical 码串；
 * - 同输入 → 同快照（renderKey/内容更新判定稳定）。
 */
import { containerColorLabel, type LabelFieldsSnapshot, type LabelTemplateSpec } from '@guiwei/shared';

import type { LabelEntityRow } from './entity-port.js';
import { locationShortOf } from './entity-port.js';
import { buildLabelFields, type LabelFieldValues, type LabelFieldsResult } from './fields.js';

/**
 * 构造槽位字段值。
 *
 * @param entity 实体投影（名称/位置/颜色）。
 * @param familyName 家庭名称（item 的 meta；未启用时忽略）。
 * @param spec 生效模板 spec（决定 meta/footer 是否启用与文本）。
 * @param code 该实体当前/历史码串（短码）。
 * @returns 槽位字段值（未截断）。
 */
export function entityFieldValues(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
): LabelFieldValues {
  const meta = spec.fields.meta.enabled
    ? entity.entityType === 'container'
      ? containerColorLabel(entity.color ?? null)
      : familyName.length === 0
        ? null
        : familyName
    : null;
  const footer = spec.fields.footer.enabled && spec.fields.footer.text.length > 0 ? spec.fields.footer.text : null;
  return {
    name: entity.name,
    location: locationShortOf(entity),
    meta,
    footer,
    shortCode: code,
  };
}

/**
 * 生成实体字段快照（含警告）。
 *
 * @param entity 实体投影。
 * @param familyName 家庭名称。
 * @param spec 生效模板 spec。
 * @param code 码串。
 * @returns 快照与警告。
 */
export function entityFields(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
): LabelFieldsResult {
  return buildLabelFields(spec, entityFieldValues(entity, familyName, spec, code));
}

/**
 * 只取快照。
 *
 * @param entity 实体投影。
 * @param familyName 家庭名称。
 * @param spec 生效模板 spec。
 * @param code 码串。
 * @returns 字段快照。
 */
export function entityFieldsSnapshot(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
): LabelFieldsSnapshot {
  return entityFields(entity, familyName, spec, code).snapshot;
}
