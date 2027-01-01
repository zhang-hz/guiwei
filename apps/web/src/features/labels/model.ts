/**
 * 标签模板与打印展示模型：尺寸/介质/版式派生、模板编辑纯函数、摘要与批量文案。
 *
 * 职责：
 * - 把模板 spec 的 dots 派生为 mm 展示、版式/介质文案、打印指引数值；
 * - 提供编辑器使用的不可变更新函数（只改 spec 数据，不碰服务端）；
 * - 汇总句子、批量预检 chips、分批照片（≤9/批）与记录重打门禁的纯计算。
 * - 位置打印选项文案/默认规则提示（单件 Sheet 与批量页共用，不作为长期设置）。
 *
 * 边界：
 * - 不做服务端校验（422 聚合错误由服务端权威）；本地快速校验只用于禁用保存按钮，
 *   提示仍以服务端结果为准；
 * - 不发起请求、不持有 React 状态。
 *
 * 依赖方向：本模块 → `@guiwei/shared` 常量/schema/DTO 与 `lib/datetime`；
 * 禁止依赖页面与数据层实现。
 */
import {
  DOTS_PER_MM as SHARED_DOTS_PER_MM,
  LABEL_SIZE_PRESETS,
  MEDIA_PRESETS,
  calibratedMmFromDots,
  nominalMmFromDots,
  printGuideMm,
  type BatchPreflightResponse,
  type CodesSummaryView,
  type LabelEntityType,
  type LabelEntityView,
  type LabelLayout,
  type LabelLocationPrint,
  type LabelMediaProfile,
  type LabelPrintView,
  type LabelTemplateKind,
  type LabelTemplateSpec,
  type LabelTemplateView,
  type LabelWarning,
} from "@guiwei/shared";

import { formatRelativeTime } from "../../lib/datetime";
import { PRINT_ACTION_TEXT, VARIANT_TEXT } from "../codes/model";

/** 203dpi：1mm = 8 dots（与共享纯函数同一常量）。 */
export const DOTS_PER_MM = SHARED_DOTS_PER_MM;

/** 打印指引的默认标签尺寸（mm）。 */
export const DEFAULT_LABEL_SIZE_MM = { width: 40, height: 30 } as const;

/** 批量选择上限（设计：一次 ≤100）。 */
export const BATCH_MAX_SELECTION = 100;

/** 照片打印每批上限（设计：≤9 张/批）。 */
export const BATCH_PHOTO_SIZE = 9;

/** 位置打印模式默认值：按位置规则自动解析。 */
export const LABEL_LOCATION_PRINT_DEFAULT: LabelLocationPrint = "auto";

/** 位置打印选项（单件 Sheet 与批量页共用；顺序固定）。 */
export const LABEL_LOCATION_PRINT_OPTIONS: readonly {
  readonly value: LabelLocationPrint;
  readonly label: string;
}[] = [
  { value: "auto", label: "默认" },
  { value: "off", label: "不打印位置" },
  { value: "full", label: "完整位置" },
  { value: "relative", label: "相对位置" },
];

/**
 * 位置打印选项的就地说明。
 *
 * @param locationEnabled 当前模板位置槽位是否启用；false 表示关闭。
 * @returns 默认规则说明；模板关闭位置字段时追加禁用原因。
 */
export function locationPrintHint(locationEnabled: boolean | undefined): string {
  const rule =
    "默认按当前位置自动选择：物品在收纳盒内打印相对位置，不在盒内不打印位置；收纳盒打印相对位置。只影响本次打印与预览。";
  return locationEnabled === false
    ? `${rule} 当前模板关闭了位置字段，位置不会打印，此选项不生效。`
    : rule;
}

/** 版式文案。 */
export const LAYOUT_TEXT: Record<LabelLayout, string> = {
  standard: "标准版式",
  minimal: "极简版式",
};

/** 模板种类文案。 */
export const TEMPLATE_KIND_TEXT: Record<LabelTemplateKind, string> = {
  item: "物品",
  container: "收纳盒",
};

/** dots → mm（1 位小数，四舍五入到 0.1mm）。 */
export function dotsToMm(dots: number): number {
  return Math.round((dots / DOTS_PER_MM) * 10) / 10;
}

/** mm → dots（整数；调用方负责范围校验）。 */
export function mmToDots(mm: number): number {
  return Math.round(mm * DOTS_PER_MM);
}

/** 尺寸展示：`40 × 30 毫米`。 */
export function sizeText(spec: Pick<LabelTemplateSpec, "size">): string {
  return `${formatMm(dotsToMm(spec.size.widthDots))} × ${formatMm(
    dotsToMm(spec.size.heightDots),
  )} 毫米`;
}

/** 毫米数字展示：整数不带小数，否则 1 位小数。 */
export function formatMm(mm: number): string {
  return Number.isInteger(mm) ? String(mm) : mm.toFixed(1);
}

/**
 * 打印指引宽高（mm，1 位小数）：由布局尺寸与校准 permille 派生（与服务端同一纯函数）。
 *
 * 不直接读 `media.print.widthMm/heightMm`：那是派生结果，读它会在草稿未同步时给出旧值。
 */
export function printGuideSize(spec: Pick<LabelTemplateSpec, "size" | "media">): {
  widthMm: number;
  heightMm: number;
} {
  return printGuideMm(spec.size, spec.media.print);
}

/**
 * 把尺寸与校准修正派生出的打印宽高写回 `media.print`（服务端要求二者一致，偏差 ±0.05mm）。
 *
 * 任何改变 `size` 或 permille 的本地编辑都必须经过本函数，否则保存/预览会 422。
 */
export function withDerivedPrintMm(spec: LabelTemplateSpec): LabelTemplateSpec {
  const guide = printGuideSize(spec);
  return {
    ...spec,
    media: {
      ...spec.media,
      print: { ...spec.media.print, widthMm: guide.widthMm, heightMm: guide.heightMm },
    },
  };
}

/** 介质提示：按纸张/材质给出可执行建议（不阻断；宽度与指引同源派生）。 */
export function mediaHints(spec: Pick<LabelTemplateSpec, "size" | "media">): string[] {
  const hints: string[] = [];
  const guide = printGuideSize(spec);
  hints.push(`需要 ${formatMm(guide.widthMm)} 毫米宽的标签纸。`);
  const media = spec.media;
  if (media.paper === "continuous") {
    hints.push("连续纸需要手动对齐纸缝；偏移偏大时先在汉码 App 做纸张学习。");
  }
  if (media.material === "synthetic") {
    hints.push("合成纸建议降低速度、提高浓度，换纸后先做纸张学习。");
  }
  return hints;
}

/** 模板默认来源文案：本次使用手动选择/家庭默认/系统默认。 */
export function templateSourceText(selected: LabelTemplateView | undefined): string {
  if (!selected) return "本次使用：系统默认";
  if (selected.system) return "本次使用：系统默认";
  if (selected.isDefault) return "本次使用：家庭默认";
  return "本次使用：手动选择";
}

/** 模板行摘要：版式 · 尺寸 · 默认标记。 */
export function templateSummary(template: LabelTemplateView): string {
  return `${TEMPLATE_KIND_TEXT[template.kind]} · ${LAYOUT_TEXT[template.spec.layout]} · ${sizeText(
    template.spec,
  )}`;
}

/** 从家庭模板列表解析默认模板（无默认时取系统模板）。 */
export function resolveDefaultTemplate(
  templates: readonly LabelTemplateView[],
  kind: LabelTemplateKind,
): LabelTemplateView | undefined {
  const sameKind = templates.filter((template) => template.kind === kind);
  return (
    sameKind.find((template) => !template.system && template.isDefault) ??
    sameKind.find((template) => template.system)
  );
}

/** 生成复制模板名：`名称 副本`、`名称 副本 2`…（家庭内唯一，长度 ≤60）。 */
export function copyTemplateName(baseName: string, existingNames: readonly string[]): string {
  const trimmed = baseName.trim() || "标签模板";
  const candidate = `${trimmed} 副本`.slice(0, 60);
  if (!existingNames.includes(candidate)) return candidate;
  for (let index = 2; index < 1000; index += 1) {
    const next = `${trimmed} 副本 ${index}`.slice(0, 60);
    if (!existingNames.includes(next)) return next;
  }
  return `${trimmed.slice(0, 52)} ${Date.now()}`;
}

/** 尺寸预设 id → 展示名。 */
export function presetSizeText(presetId: string): string {
  const preset = LABEL_SIZE_PRESETS.find((item) => item.presetId === presetId);
  if (!preset) return "自定义";
  return `${formatMm(dotsToMm(preset.widthDots))} × ${formatMm(
    dotsToMm(preset.heightDots),
  )} 毫米`;
}

/** 介质预设 type（共享常量元素）。 */
export type MediaPreset = (typeof MEDIA_PRESETS)[number];

/**
 * 与当前尺寸「标称毫米」一致的介质预设。
 *
 * 服务端要求介质预设与 `size` 一致（`spec-policy`），编辑器下拉只列这些预设，
 * 避免选到 45×30 介质配 40×30 尺寸、保存/预览才 422。
 *
 * @param size 布局尺寸（dots）。
 * @returns 匹配的介质预设（可能为空：自定义尺寸没有对应预设）。
 */
export function mediaPresetsForSize(size: {
  widthDots: number;
  heightDots: number;
}): readonly MediaPreset[] {
  const widthMm = nominalMmFromDots(size.widthDots);
  const heightMm = nominalMmFromDots(size.heightDots);
  return MEDIA_PRESETS.filter(
    (preset) =>
      Math.abs(preset.widthMm - widthMm) < 0.05 && Math.abs(preset.heightMm - heightMm) < 0.05,
  );
}

/**
 * 当前 spec 的介质预设是否与尺寸一致（`custom` 不约束）。
 *
 * @returns 不一致时返回用户可读原因；一致/自定义返回 null。
 */
export function mediaPresetMismatchText(spec: LabelTemplateSpec): string | null {
  if (spec.media.presetId === "custom") return null;
  const matching = mediaPresetsForSize(spec.size);
  if (matching.some((preset) => preset.presetId === spec.media.presetId)) return null;
  return "介质预设与标签尺寸不一致，请换成匹配的介质预设（或选「自定义」）。";
}

/** 介质预设展示名：`45 × 30 毫米缝标`。 */
export function mediaPresetText(preset: MediaPreset): string {
  return `${formatMm(preset.widthMm)} × ${formatMm(preset.heightMm)} 毫米缝标`;
}

/**
 * 介质预设 → spec.media 派生值（保持校准修正与备注）。
 *
 * `print.widthMm/heightMm` 存的是「指引实际输入值」，因此要按既有 permille 把预设标称毫米
 * 换算成校准后数值；否则换介质后保存会被服务端判为宽高不一致。
 */
export function mediaForPreset(media: LabelMediaProfile, presetId: string): LabelMediaProfile {
  const preset = MEDIA_PRESETS.find((item) => item.presetId === presetId);
  if (!preset) return { ...media, presetId: "custom", };
  return {
    ...media,
    presetId: preset.presetId,
    paper: preset.paper,
    print: {
      ...media.print,
      widthMm: calibratedMmFromDots(
        Math.round(preset.widthMm * DOTS_PER_MM),
        media.print.widthCorrectionPermille,
      ),
      heightMm: calibratedMmFromDots(
        Math.round(preset.heightMm * DOTS_PER_MM),
        media.print.heightCorrectionPermille,
      ),
    },
  };
}

/**
 * 选择介质预设（编辑器）：同步介质档案并按当前尺寸重算打印宽高。
 *
 * 打印宽高是派生值，不能沿用上一预设的毫米数；否则选「自定义」或换预设后保存会被
 * 服务端判“打印宽度应为…”。校准修正保留。
 *
 * @param spec 当前 spec。
 * @param presetId 目标介质预设 id（含 `custom`）。
 * @returns 新 spec（不修改入参）。
 */
export function applyMediaPreset(spec: LabelTemplateSpec, presetId: string): LabelTemplateSpec {
  return withDerivedPrintMm({ ...spec, media: mediaForPreset(spec.media, presetId) });
}

/** 不可变更新模板 spec（编辑器唯一提交形状；服务端仍整体校验）。 */
export function updateSpec(
  spec: LabelTemplateSpec,
  patch: (current: LabelTemplateSpec) => LabelTemplateSpec,
): LabelTemplateSpec {
  return patch(spec);
}

/**
 * 切换尺寸预设（同步介质预设与打印宽高）。
 *
 * `size-30x40` 是极简版式专用纸：切到该尺寸时同步版式为 minimal，避免标准版式
 * 排不下内容后被服务端判不可用；切回其它尺寸不自动恢复标准版式（由用户显式选择）。
 */
export function applySizePreset(spec: LabelTemplateSpec, presetId: string): LabelTemplateSpec {
  const preset = LABEL_SIZE_PRESETS.find((item) => item.presetId === presetId);
  if (!preset) return spec;
  const mediaPreset = `media-${preset.presetId.replace("size-", "")}-gap`;
  const nextMedia = MEDIA_PRESETS.some((item) => item.presetId === mediaPreset)
    ? mediaForPreset(spec.media, mediaPreset)
    : spec.media;
  const next = withDerivedPrintMm({
    ...spec,
    size: { widthDots: preset.widthDots, heightDots: preset.heightDots },
    media: nextMedia,
  });
  return preset.presetId === "size-30x40" ? applyLayout(next, "minimal") : next;
}

/** 自定义尺寸（dots 整数；mm 输入已由调用方换算，范围由服务端校验）。 */
export function applyCustomSize(
  spec: LabelTemplateSpec,
  size: { widthDots: number; heightDots: number },
): LabelTemplateSpec {
  return withDerivedPrintMm({
    ...spec,
    size: {
      widthDots: Math.round(size.widthDots),
      heightDots: Math.round(size.heightDots),
    },
    media: { ...spec.media, presetId: "custom" },
  });
}

/**
 * 更新打印校准修正（permille）：同步重算 `media.print.widthMm/heightMm`。
 *
 * 校准值只影响打印指引与校验，不参与渲染字节/renderKey（服务端口径）。
 */
export function updatePrintCalibration(
  spec: LabelTemplateSpec,
  patch: Partial<
    Pick<LabelMediaProfile["print"], "widthCorrectionPermille" | "heightCorrectionPermille">
  >,
): LabelTemplateSpec {
  const print = { ...spec.media.print, ...patch };
  const guide = printGuideMm(spec.size, print);
  return {
    ...spec,
    media: {
      ...spec.media,
      print: { ...print, widthMm: guide.widthMm, heightMm: guide.heightMm },
    },
  };
}

/** 切换版式；minimal 时强制关闭不支持的槽位（UI 不静默，保存前会在表单解释）。 */
export function applyLayout(spec: LabelTemplateSpec, layout: LabelLayout): LabelTemplateSpec {
  if (layout === "standard") return { ...spec, layout };
  return {
    ...spec,
    layout,
    fields: {
      ...spec.fields,
      location: { ...spec.fields.location, enabled: false },
      meta: { ...spec.fields.meta, enabled: false },
      footer: { ...spec.fields.footer, enabled: false },
      separator: false,
    },
  };
}

/** 槽位键（编辑器可编辑的字号/行数槽位）。 */
export type SpecFieldKey = "name" | "location" | "meta" | "footer";

/** 设置槽位开关（name 必开；minimal 下 location/meta/footer 不可开）。 */
export function setFieldEnabled(
  spec: LabelTemplateSpec,
  field: SpecFieldKey,
  enabled: boolean,
): LabelTemplateSpec {
  if (field === "name") return spec;
  if (spec.layout === "minimal" && enabled) return spec;
  const current = spec.fields[field];
  if ("maxLines" in current) {
    return {
      ...spec,
      fields: { ...spec.fields, [field]: { ...current, enabled } },
    };
  }
  return { ...spec, fields: { ...spec.fields, [field]: { ...current, enabled } } };
}

/** 设置槽位字号（pt，0.5 步进；范围由服务端校验）。 */
export function setFieldSize(
  spec: LabelTemplateSpec,
  field: SpecFieldKey,
  sizePt: number,
): LabelTemplateSpec {
  const current = spec.fields[field];
  return { ...spec, fields: { ...spec.fields, [field]: { ...current, sizePt } } };
}

/** 设置名称/位置最大行数。 */
export function setFieldMaxLines(
  spec: LabelTemplateSpec,
  field: "name" | "location",
  maxLines: number,
): LabelTemplateSpec {
  const current = spec.fields[field];
  return { ...spec, fields: { ...spec.fields, [field]: { ...current, maxLines } } };
}

/** 设置名称/位置对齐。 */
export function setFieldAlign(
  spec: LabelTemplateSpec,
  field: "name" | "location",
  align: "left" | "center",
): LabelTemplateSpec {
  const current = spec.fields[field];
  return { ...spec, fields: { ...spec.fields, [field]: { ...current, align } } };
}

/** 设置 footer 静态文本（≤24 显示列由服务端校验；这里只裁剪长度）。 */
export function setFooterText(spec: LabelTemplateSpec, text: string): LabelTemplateSpec {
  return { ...spec, fields: { ...spec.fields, footer: { ...spec.fields.footer, text } } };
}

/** 设置分隔线（minimal 下强制关闭）。 */
export function setSeparator(spec: LabelTemplateSpec, separator: boolean): LabelTemplateSpec {
  return { ...spec, fields: { ...spec.fields, separator: spec.layout === "minimal" ? false : separator } };
}

/** 介质档案更新（不含 print 的深层字段）。 */
export function updateMedia(
  spec: LabelTemplateSpec,
  patch: Partial<Omit<LabelMediaProfile, "print">> & {
    print?: Partial<LabelMediaProfile["print"]>;
  },
): LabelTemplateSpec {
  const { print, ...rest } = patch;
  return {
    ...spec,
    media: {
      ...spec.media,
      ...rest,
      print: { ...spec.media.print, ...(print ?? {}) },
    },
  };
}

/**
 * 本地快速阻断检查（仅用于禁用保存/预检按钮与就地提示）。
 *
 * @returns 本地可判定的问题文本；服务端 422 `errors[]` 才是权威。
 */
export function localSpecIssues(spec: LabelTemplateSpec): string[] {
  const issues: string[] = [];
  if (spec.layout === "minimal") {
    if (spec.fields.location.enabled || spec.fields.meta.enabled) {
      issues.push("极简版式只显示名称和短码，位置与附加信息需要关闭。");
    }
    if (spec.fields.footer.enabled || spec.fields.separator) {
      issues.push("极简版式不支持底部文字和分隔线。");
    }
  }
  if (spec.fields.footer.enabled && spec.fields.footer.text.trim().length === 0) {
    issues.push("底部文字已开启，请填写内容或关闭它。");
  }
  if (spec.media.print.widthMm <= 0 || spec.media.print.heightMm <= 0) {
    issues.push("标签宽高需要大于 0 毫米。");
  }
  const mediaIssue = mediaPresetMismatchText(spec);
  if (mediaIssue) issues.push(mediaIssue);
  return issues;
}

/** 警告文案去重后给用户看（服务端 warnings；不阻断）。 */
export function warningTexts(warnings: readonly LabelWarning[]): string[] {
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const warning of warnings) {
    const text = warning.message.trim();
    if (text.length === 0 || seen.has(text)) continue;
    seen.add(text);
    texts.push(text);
  }
  return texts;
}

/** 摘要句：`N 件物品、M 个收纳盒还没有打印标签。` / 完成态。 */
export function summarySentence(summary: CodesSummaryView | undefined): string {
  if (!summary) return "正在了解标签情况…";
  const pendingItems = summary.byType.item.noCode + summary.byType.item.unprinted;
  const pendingContainers = summary.byType.container.noCode + summary.byType.container.unprinted;
  if (summary.total === 0) return "还没有物品和收纳盒。新建后会自动生成标签码。";
  if (pendingItems === 0 && pendingContainers === 0) {
    return "都贴好了。新建的物品和收纳盒会自动生成标签码。";
  }
  const parts: string[] = [];
  if (pendingItems > 0) parts.push(`${pendingItems} 件物品`);
  if (pendingContainers > 0) parts.push(`${pendingContainers} 个收纳盒`);
  return `${parts.join("、")}还没有打印标签。`;
}

/** 摘要中「内容有更新」的数量（批量默认筛选文案）。 */
export function contentUpdatedCount(summary: CodesSummaryView | undefined): number {
  return summary?.contentUpdated ?? 0;
}

/** 实体行状态筛选文案。 */
export const PRINT_FILTER_TEXT: Readonly<Record<string, string>> = {
  unprinted: "未打印",
  contentUpdated: "内容有更新",
  exported: "已导出",
  stuck: "已贴好",
  noCode: "无码",
  retired: "已停用",
};

/** 批量预检 chips 文案。 */
export function preflightChips(preflight: BatchPreflightResponse | null | undefined): {
  printable: number;
  needsAdjust: number;
  skipped: number;
  text: string;
} {
  if (!preflight) {
    return { printable: 0, needsAdjust: 0, skipped: 0, text: "未预检" };
  }
  const { printable, needsAdjust, skipped } = preflight.counts;
  return {
    printable,
    needsAdjust,
    skipped,
    text: `可打印 ${printable} / 需调整 ${needsAdjust} / 跳过 ${skipped}`,
  };
}

/** 客户端可选性（批量页勾选门禁）：只有 active 码且不在回收站的实体可选。 */
export function isSelectableEntity(row: Pick<LabelEntityView, "code" | "entityDeleted">): boolean {
  return row.code?.state === "active" && !row.entityDeleted;
}

/** 实体行选中禁用原因（回收站软删实体先说明可恢复，不当作“无码”）。 */
export function selectionDisabledReason(
  row: Pick<LabelEntityView, "code" | "printState" | "entityDeleted">,
): string | null {
  if (row.entityDeleted) return "在回收站，恢复后可打印。";
  if (row.code?.state === "active") return null;
  if (row.printState === "retired") return "需要换新码后才能打印";
  return "还没有标签码，生成后才能打印";
}

/** 批量页类型筛选值（与页面筛选一致；`all` 混合物品与收纳盒）。 */
export type BatchEntityFilter = "all" | LabelTemplateKind;

/** 批量页范围筛选值（对应 `printState` 查询；`all` 不传）。 */
export type BatchScope = "unprinted" | "contentUpdated" | "all";

/**
 * 批量页当前模板解析：按类型筛选解析该 kind 的默认模板。
 *
 * 混合筛选（`all`）取物品模板：一次批量只能用同一模板，收纳盒行因此不可选，
 * 需要用户切到「收纳盒」筛选后单独批量——与生成端「整单同一模板」判定一致。
 */
export function resolveBatchTemplate(
  templates: readonly LabelTemplateView[],
  filter: BatchEntityFilter,
): LabelTemplateView | undefined {
  return resolveDefaultTemplate(templates, filter === "container" ? "container" : "item");
}

/** 批量行与当前模板类型是否不一致（不一致的行不可勾选，避免预检/生成口径分裂）。 */
export function batchRowTemplateMismatch(
  row: Pick<LabelEntityView, "entityType">,
  template: Pick<LabelTemplateView, "kind"> | undefined,
): boolean {
  return Boolean(template && row.entityType !== template.kind);
}

/** 批量行不可选原因（类型与当前模板不一致时解释「按类型分开批量」）。 */
export function batchRowDisabledReason(
  row: LabelEntityView,
  template: Pick<LabelTemplateView, "kind"> | undefined,
): string | null {
  const base = selectionDisabledReason(row);
  if (base) return base;
  if (!template || !batchRowTemplateMismatch(row, template)) return null;
  return `当前是${TEMPLATE_KIND_TEXT[template.kind]}模板，${entityNoun(
    row.entityType,
  )}要切到对应类型分开批量。`;
}

/** 预检结果是否可生成：全部选中项 printable 才允许生成（与生成端 422 同判定）。 */
export function preflightAllPrintable(
  preflight: BatchPreflightResponse | null | undefined,
  expected: number,
): boolean {
  if (!preflight || expected <= 0) return false;
  const { printable, needsAdjust, skipped } = preflight.counts;
  return printable === expected && needsAdjust === 0 && skipped === 0;
}

/** 照片分批：每批 ≤9 张，按顺序切分（N=0 返回空数组）。 */
export function photoBatches(codeIds: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < codeIds.length; index += BATCH_PHOTO_SIZE) {
    batches.push(codeIds.slice(index, index + BATCH_PHOTO_SIZE));
  }
  return batches;
}

/** 批次进度文案：`第 1/3 批，共 9 张`。 */
export function photoBatchText(batchIndex: number, batchTotal: number, size: number): string {
  return `第 ${batchIndex + 1}/${batchTotal} 批，共 ${size} 张`;
}

/** 选择数量提示（>100 时拒绝全选）。 */
export function selectionLimitText(total: number, selected: number): string | null {
  if (selected > BATCH_MAX_SELECTION) return "一次最多 100 个标签，请分批打印。";
  if (total > BATCH_MAX_SELECTION) return "结果超过 100 个，请缩小筛选后再全选。";
  return null;
}

/** 打印记录行摘要：动作 · 变体 · 模板名（不出现「分享分享记录」这类重复词）。 */
export function printRecordSummary(record: LabelPrintView): string {
  return `${PRINT_ACTION_TEXT[record.action]} · ${VARIANT_TEXT[record.variant]} · ${
    record.templateNameSnapshot
  }`;
}

/** 打印记录操作者：服务端未记录操作者（触发器/系统写入）时显示「系统」。 */
export function printRecordActor(record: LabelPrintView): string {
  const name = record.actorName?.trim();
  return name && name.length > 0 ? name : "系统";
}

/** 打印记录时间（相对时间 + 家庭时区）。 */
export function printRecordTime(iso: string, timeZone?: string): string {
  return formatRelativeTime(iso, timeZone ? { timeZone } : {});
}

/**
 * 记录重打禁用原因（null 表示可重打）。
 *
 * `entity_deleted` 是回收站软删：恢复实体后可以重打；`entity_missing` 是硬删，只能查看快照。
 */
export function reprintDisabledReason(record: LabelPrintView): string | null {
  if (record.canReprint) return null;
  if (record.disabledReason === "retired") return "标签已停用，不能重打；请换新码。";
  if (record.disabledReason === "entity_deleted") {
    return `对应${record.entityType === "item" ? "物品" : "收纳盒"}在回收站，可恢复后重打。`;
  }
  if (record.disabledReason === "entity_missing") {
    return `对应${record.entityType === "item" ? "物品" : "收纳盒"}已删除，不能重打。`;
  }
  return "这条记录暂时不能重打。";
}

/** 实体类型文案。 */
export function entityNoun(entityType: "item" | "container"): string {
  return entityType === "item" ? "物品" : "收纳盒";
}

/** 打印记录时间范围（对应服务端列表 `range` 参数）。 */
export type LabelRecordRange = "all" | "today" | "7d";

/**
 * 打印记录时间范围选项。
 *
 * @remarks 顺序把默认值「最近 7 天」放首位；「全部」保留为显式切换项，功能不删减。
 */
export const LABEL_RECORD_RANGE_OPTIONS: readonly {
  readonly value: LabelRecordRange;
  readonly label: string;
}[] = [
  { value: "7d", label: "最近 7 天" },
  { value: "today", label: "今天" },
  { value: "all", label: "全部" },
];

/**
 * 打印记录默认时间范围：最近 7 天。
 *
 * @remarks 记录行长期追加且不做用户删除，默认展示全部历史会让首屏与请求都不必要地变大；
 * 默认收窄到 7 天，用户仍可显式切换到「全部」。
 */
export const LABEL_RECORD_DEFAULT_RANGE: LabelRecordRange = "7d";

/** 打印记录筛选状态（实体/动作默认全部）。 */
export interface LabelRecordFilterState {
  readonly range: LabelRecordRange;
  readonly entityType: LabelEntityType | "all";
  readonly action: "all" | "exported" | "shared";
}

/**
 * 打印记录筛选初始状态：时间范围取 {@link LABEL_RECORD_DEFAULT_RANGE}，实体/动作不过滤。
 *
 * @returns 不可变初始筛选状态（组件用 `useState` 持有）。
 */
export function createLabelRecordFilterState(): LabelRecordFilterState {
  return { range: LABEL_RECORD_DEFAULT_RANGE, entityType: "all", action: "all" };
}
