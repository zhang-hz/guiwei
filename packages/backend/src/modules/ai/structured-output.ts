/**
 * 结构化输出提取：把模型返回的文本收敛为可校验的 JSON 值。
 *
 * 职责：容忍模型在 JSON 前后附带 Markdown 代码块或少量说明文字；不修复字段、不猜测语义，
 * 字段契约仍由共享 schema 校验，失败按降级处理并记录安全诊断（不记录正文）。
 *
 * 背景：`response_format=json_object` 下 DeepSeek 会把无法识别为 JSON 的片段替换为空格，
 * 但实际输出仍可能带代码块围栏（不同网关/代理行为不一致）；解析层做最小容错可避免把
 * 已符合契约的草稿误判为降级。
 */

/** 代码块围栏：```json ... ``` 或 ``` ... ```（允许大小写与前后空白）。 */
const FENCED_JSON = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu;

/**
 * 从模型文本中提取 JSON 值。
 *
 * @param text Provider 返回的原始文本。
 * @returns 解析后的 JSON 值；无法解析时返回 null（由调用方降级并记录诊断）。
 * @remarks 只做「去围栏 → 整体解析 → 截取首个 `{` 到末个 `}`」三级最小容错，
 * 不做字段改名或类型转换，避免把非法输出伪装成合法草稿。
 */
export function extractJsonValue(text: string): unknown | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const fenced = FENCED_JSON.exec(trimmed);
  const candidate = fenced?.[1] === undefined ? trimmed : fenced[1].trim();
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start < 0 || end <= start) {
      return null;
    }
    try {
      return JSON.parse(candidate.slice(start, end + 1)) as unknown;
    } catch {
      return null;
    }
  }
}
