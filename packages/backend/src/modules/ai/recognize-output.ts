/**
 * 拍照识别输出契约与归一：系统/用户提示、可空字段补齐与结构防御。
 *
 * 职责：把 `RecognizedDraft` 的字段契约写进提示，并把模型常见的省略/包裹/自然语言建议
 * 归一为共享 schema 可校验的形状；识别流程、Provider 调用与用量记账仍在 `ai-service.ts`。
 *
 * 边界：不调用 Provider、不读写数据库、不决定可用性或配额；不篡改模型给出的真实字段值。
 *
 * 依赖方向：`@guiwei/shared` 的 `RecognizedDraft` 字段语义；禁止依赖路由/模型库。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.10；
 * `docs/architecture/implementation/ai-results-contract.md`。
 */

/**
 * 识别系统提示：字段名必须与共享 `RecognizedDraft` 完全一致。
 *
 * @remarks 模型（实测 DeepSeek Flash）在只给自然语言字段名时会自行翻译键名（如「名称」），
 * 导致服务端 schema 校验失败并把可用识别结果整体判为失败。这里把 JSON 字段契约写进提示，
 * 并在 {@link normalizeRecognizedDraft} 补齐可空字段，避免把「字段缺失」误判为「识别失败」。
 */
export const RECOGNIZE_SYSTEM_PROMPT = [
  '你是家庭收纳助手。根据照片识别物品，只输出一个 JSON 对象，不要输出 Markdown、解释或多余文本。',
  '字段名必须严格使用以下英文键（不得翻译成中文，不得改名，不得增删字段）：',
  '{"name":string|null,"category":string|null,"color":string|null,',
  '"sizeCm":[number,number,number]|null,"specs":[{"label":string,"value":string}],',
  '"packaging":null,"tags":string[],"confidence":number,',
  '"locationSuggestion":null,"warnings":string[]}',
  'sizeCm 为厘米 [长,宽,高]；无法判断的字段用 null；specs/tags/warnings 无内容时用空数组；',
  'locationSuggestion 必须固定输出 null（位置建议由服务端计算，不要输出文字建议）；',
  'confidence 为 0–1；不臆造品牌、型号与规格。',
].join('\n');

/** 识别用户提示（与系统提示配合，明确字段契约）。 */
export const RECOGNIZE_USER_PROMPT =
  '识别照片中的物品，按系统提示的英文字段输出 JSON：名称、分类、颜色、尺寸(cm)、规格、标签、置信度与警告。';

/** `RecognizedDraft` 中可空字段：模型省略时补 null，不伪造内容。 */
const NULLABLE_DRAFT_FIELDS = [
  'name',
  'category',
  'color',
  'sizeCm',
  'packaging',
  'locationSuggestion',
] as const;

/**
 * 归一识别输出：解包单元素 `items` 包裹，并为模型省略的可空字段补 null。
 *
 * @param raw Provider 返回 JSON 解析结果。
 * @returns 供 `RecognizedDraft.safeParse` 校验的对象；非对象原样返回由 schema 拒绝。
 */
export function normalizeRecognizedDraft(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return raw;
  }
  const record = raw as Record<string, unknown>;
  const items = record['items'];
  if (Array.isArray(items) && items.length === 1 && typeof items[0] === 'object' && items[0] !== null) {
    return normalizeRecognizedDraft(items[0]);
  }
  const draft: Record<string, unknown> = { ...record };
  for (const field of NULLABLE_DRAFT_FIELDS) {
    if (draft[field] === undefined) {
      draft[field] = null;
    }
  }
  for (const field of ['specs', 'tags', 'warnings'] as const) {
    if (draft[field] === undefined) {
      draft[field] = [];
    }
  }
  // 模型偶尔把「建议位置」输出成自然语言字符串；服务端契约只接受结构化引用，
  // 字符串无法安全落位，按「无建议」处理（不丢名称/分类等真实识别结果）。
  const locationSuggestion = draft['locationSuggestion'];
  if (
    locationSuggestion !== null &&
    (typeof locationSuggestion !== 'object' ||
      Array.isArray(locationSuggestion) ||
      !('roomId' in locationSuggestion) ||
      !('cabinetId' in locationSuggestion))
  ) {
    draft['locationSuggestion'] = null;
  }
  return draft;
}
