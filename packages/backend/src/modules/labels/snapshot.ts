/**
 * 实体字段值装配与快照生成（服务端唯一入口，供列表/详情/预览/记录共用）。
 *
 * 职责：把实体只读投影 + 家庭名 + 模板 spec 折算为 `LabelFieldsSnapshot` 与不阻断警告，
 * 并按位置打印模式（默认/不打印/完整/相对）派生 location 槽位；保证「列表 contentUpdated 判定」
 * 「stuck 克隆」「渲染输入」使用的是同一份字段口径。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码）。
 *
 * 边界：不做数据库访问、不判断状态；输入必须是已归属当前家庭的实体投影。
 *
 * 关键不变量：
 * - `auto`：物品在任一收纳盒中（顶层盒或子盒）解析为 relative，否则为 off；收纳盒恒为 relative；
 * - `off` 位置为 null 且不产生“位置为空，已隐藏该行”警告；显式 full/relative 在无有效放置时
 *   位置为 null 并保留该警告；
 * - `full` = 房间 · 柜体 · 可读格位 · 容器链（由外到内）；`relative` 若有容器祖先则从最外层
 *   收纳盒开始（子盒只作路径片段、不能作根），否则与 `full` 相同；实体自身名称不入路径；
 * - 无有效放置（物品/容器无格位或父链未落位）时任何模式都不输出位置；
 * - 位置原始文本使用 ` · ` 分隔，由 `buildLabelFields` 收紧为快照内的 `·`；
 * - meta 文本：槽位开启时 container 为已知中文色名（未知/空颜色为 null）、item 为家庭名；关闭时 null；
 * - footer 取 spec 静态文本（关闭或空为 null）；shortCode 必须传 canonical 码串；
 * - 同输入 → 同快照（renderKey/内容更新判定稳定）。
 */
import {
  LabelLocationPrint,
  containerColorLabel,
  type LabelFieldsSnapshot,
  type LabelTemplateSpec,
} from '@guiwei/shared';

import type { LabelEntityRow } from './entity-port.js';
import {
  buildLabelFields,
  sameFieldContent,
  type LabelFieldValues,
  type LabelFieldsResult,
} from './fields.js';

/** 已解析的位置打印模式（`auto` 已落到 off/relative）。 */
export type ResolvedLabelLocationPrint = Exclude<LabelLocationPrint, 'auto'>;

/** 标签位置分隔符（与实体位置短路径一致；字段快照内收紧两侧空格）。 */
const LOCATION_SEPARATOR = '·';

/**
 * 解析位置打印模式。
 *
 * @param entity 实体投影（判断是否在收纳盒中）。
 * @param requested 请求模式；缺省 `auto`。
 * @returns `off`/`full`/`relative`（不会是 auto）。
 * @remarks `auto` 只按放置决定：物品在任一收纳盒（顶层盒或子盒）为 relative，不在盒内为 off；
 * 收纳盒恒为 relative。无有效落位不改变解析结果，位置文本由 {@link entityLocationText} 置空。
 */
export function resolveLabelLocationPrint(
  entity: LabelEntityRow,
  requested: LabelLocationPrint = 'auto',
): ResolvedLabelLocationPrint {
  if (requested !== 'auto') return requested;
  if (entity.entityType === 'container') return 'relative';
  return entity.containerId !== null || entity.containerChain.length > 0 ? 'relative' : 'off';
}

/**
 * 生成位置槽位原始文本（未截断、未收紧分隔）。
 *
 * @param entity 实体投影（已含可读格位与容器祖先链）。
 * @param resolved 已解析的位置打印模式。
 * @returns 位置文本；`off` 或无有效放置返回 null。
 * @remarks 完整位置只含祖先容器，不含实体自身；相对位置有容器祖先时从最外层收纳盒开始，
 * 无容器祖先时从房间开始。格位文案与实体行/扫码共用 `formatCellLabel` 的结果。
 */
export function entityLocationText(
  entity: LabelEntityRow,
  resolved: ResolvedLabelLocationPrint,
): string | null {
  if (resolved === 'off') return null;
  if (entity.cellLabel === null || entity.cellLabel.length === 0) return null;
  const chain = entity.containerChain.filter((name) => name.length > 0);
  if (resolved === 'relative' && chain.length > 0) return chain.join(` ${LOCATION_SEPARATOR} `);
  const prefix: string[] = [];
  if (entity.roomName !== null && entity.roomName.length > 0) prefix.push(entity.roomName);
  if (entity.cabinetName !== null && entity.cabinetName.length > 0) prefix.push(entity.cabinetName);
  prefix.push(entity.cellLabel);
  return [...prefix, ...chain].join(` ${LOCATION_SEPARATOR} `);
}

/**
 * 构造槽位字段值。
 *
 * @param entity 实体投影（名称/位置/颜色）。
 * @param familyName 家庭名称（item 的 meta；未启用时忽略）。
 * @param spec 生效模板 spec（决定 meta/footer 是否启用与文本）。
 * @param code 该实体当前/历史码串（短码）。
 * @param locationPrint 位置打印模式；缺省 `auto`。
 * @returns 槽位字段值（未截断）。
 */
export function entityFieldValues(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
  locationPrint: LabelLocationPrint = 'auto',
): LabelFieldValues {
  const resolved = resolveLabelLocationPrint(entity, locationPrint);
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
    location: entityLocationText(entity, resolved),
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
 * @param locationPrint 位置打印模式；缺省 `auto`。
 * @returns 快照与警告。
 */
export function entityFields(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
  locationPrint: LabelLocationPrint = 'auto',
): LabelFieldsResult {
  const resolved = resolveLabelLocationPrint(entity, locationPrint);
  return buildLabelFields(spec, entityFieldValues(entity, familyName, spec, code, locationPrint), {
    suppressEmptyLocationWarning: resolved === 'off',
  });
}

/**
 * 只取快照。
 *
 * @param entity 实体投影。
 * @param familyName 家庭名称。
 * @param spec 生效模板 spec。
 * @param code 码串。
 * @param locationPrint 位置打印模式；缺省 `auto`。
 * @returns 字段快照。
 */
export function entityFieldsSnapshot(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
  locationPrint: LabelLocationPrint = 'auto',
): LabelFieldsSnapshot {
  return entityFields(entity, familyName, spec, code, locationPrint).snapshot;
}

/**
 * 判断实体当前内容是否与一条历史字段快照一致（容忍打印时使用的位置打印模式）。
 *
 * @param entity 实体投影。
 * @param familyName 家庭名称。
 * @param spec 历史记录中的模板快照。
 * @param code 码串。
 * @param previous 历史记录字段快照。
 * @returns 任一可选位置打印模式重算后内容一致返回 true。
 * @remarks 打印记录不保存位置打印模式；按全部可选模式（auto/off/full/relative）重算当前快照，
 * 任一是历史快照的等价内容（分隔符归一后）即视为未更新。历史模式引入前写下的旧位置文本
 * 不属于当前任一模式，会判为已更新。
 */
export function entityContentMatchesAnyLocationPrint(
  entity: LabelEntityRow,
  familyName: string,
  spec: LabelTemplateSpec,
  code: string,
  previous: LabelFieldsSnapshot,
): boolean {
  return LabelLocationPrint.options.some((locationPrint) =>
    sameFieldContent(previous, entityFieldsSnapshot(entity, familyName, spec, code, locationPrint)),
  );
}
