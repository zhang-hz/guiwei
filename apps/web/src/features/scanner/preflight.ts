/**
 * 标签扫码本地预检（识别降噪，不产生信任）。
 *
 * 职责：把相机/手输得到的原始文本分为「归位标签」与「不是归位标签」两类；
 * 只有归位标签才允许发 `POST /codes/resolve`。服务端会用同一纯函数重新解析，
 * 客户端预检只减少无效请求，不能替代服务端权威。
 *
 * 边界：
 * - 不发起请求、不跳转、不打开外链、不记录原文；
 * - 不校验码是否属于本家庭（服务端权威）；
 * - 手输分支只做规范化 + canonical 正则 + 校验位，不涉及 URL/origin。
 *
 * 依赖方向：本模块 → `@guiwei/shared/pure`；被 `/scan/code` 页面与测试消费，
 * 不依赖页面、相机或数据层。
 */
import { parseCodeQrPayload, parseHandLabelCode } from "@guiwei/shared/pure";

/** 本地预检结论。 */
export type ScanPreflight =
  | { readonly kind: "label"; readonly code: string }
  | {
      readonly kind: "not_label";
      /** 用户可读提示（不展示原始 URL/开发术语）。 */
      readonly message: string;
      /** 稳定原因分类，供页面决定是否展示「可以换一个二维码/输入标签码」。 */
      readonly reason: "foreign" | "invalid";
    };

/** 扫码原文（URL 形态）预检：origin/路径严格匹配当前部署 + 码串合法。 */
export function preflightScannedText(raw: string, origin: string): ScanPreflight {
  const parsed = parseCodeQrPayload(raw, origin);
  if (parsed.ok) return { kind: "label", code: parsed.code };
  return {
    kind: "not_label",
    reason: "foreign",
    message: "不是归位标签。可以换一个二维码，或输入标签码。",
  };
}

/**
 * 手输文本预检：规范化后必须满足 canonical 形态与校验位。
 *
 * @param raw 输入框原文。
 * @returns 合法码串（canonical）或本地错误提示；提示不区分具体字符位置。
 */
export function preflightManualCode(raw: string): ScanPreflight {
  if (raw.trim().length === 0) {
    return { kind: "not_label", reason: "invalid", message: "请输入标签码。" };
  }
  const parsed = parseHandLabelCode(raw);
  if (parsed.ok) return { kind: "label", code: parsed.code };
  return {
    kind: "not_label",
    reason: "invalid",
    message: "编码不完整或格式不正确，请核对标签上的 17 位标签码。",
  };
}

/** 预检结论是否为可提交的归位标签。 */
export function isLabelPreflight(result: ScanPreflight): result is { kind: "label"; code: string } {
  return result.kind === "label";
}
