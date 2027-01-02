/**
 * PrintGuideSheet：在汉码 App / 桌面系统里打印的指引（动态尺寸 + 介质档案）。
 *
 * 职责：把模板 spec 派生的宽高（含校准修正）与介质提示变成可执行步骤；
 * iPhone 为主路径（照片打印 ≤9 张/批或文档打印），桌面为 PDF 备用；
 * 提供「复制清单」与常见问题折叠。
 *
 * 边界：不发起打印/分享（分享动作在 LabelsSheet/批量页）；不承诺一键直连打印机。
 */
import { useState } from "react";
import type { LabelTemplateSpec } from "@guiwei/shared";

import { Sheet } from "../../../components/layout/Sheet";
import { DEFAULT_LABEL_SIZE_MM, formatMm, mediaHints, printGuideSize } from "../model";
import styles from "./labels-feedback.module.css";
import { Button } from "../../../components/ui";

/** 指引平台上下文。 */
export type PrintGuideContext = "iphone" | "desktop" | "batch";

export interface PrintGuideSheetProps {
  open: boolean;
  onClose: () => void;
  /** 模板 spec（含介质档案）；null 时用默认 60×40。 */
  spec: LabelTemplateSpec | null;
  context?: PrintGuideContext;
  /** 复制成功回调（Toast 由调用方决定）。 */
  onCopied?: () => void;
}

/** 常见问题（介质/尺寸/清晰度）。 */
const FAQS: ReadonlyArray<{ question: string; answer: string }> = [
  { question: "打出来偏大或偏小", answer: "按实测尺寸把模板介质档案里的宽/高修正一次（最多两次），再重新生成。" },
  { question: "内容被裁掉或拉伸", answer: "在汉码 App 里确认「排列」为等比、关闭裁剪，清晰度选最高。" },
  { question: "扫不出来或发糊", answer: "改用高清图片 → 提高浓度 → 降低速度；仍不行就改用 PDF 文档打印。" },
  { question: "无法输入标签宽高", answer: "换用文档打印（多页 PDF），或在桌面用 PDF 按实际尺寸打印。" },
];

/** 渲染打印指引。 */
export function PrintGuideSheet({
  open,
  onClose,
  spec,
  context = "iphone",
  onCopied,
}: PrintGuideSheetProps) {
  const [copied, setCopied] = useState(false);
  const size = spec
    ? printGuideSize(spec)
    : { widthMm: DEFAULT_LABEL_SIZE_MM.width, heightMm: DEFAULT_LABEL_SIZE_MM.height };
  const hints = spec ? mediaHints(spec) : ["需要 60 毫米宽的标签纸。"];
  const steps =
    context === "desktop"
      ? [
          "1 打开下载好的 PDF，选择标签打印机（HPRT HM-T260L）。",
          `2 纸张设为 ${formatMm(size.widthMm)} × ${formatMm(size.heightMm)} 毫米，缩放 100%，无边距。`,
          "3 关闭页眉页脚与「适合页面」，份数先填 1 试打一张。",
        ]
      : [
          "1 打开汉码 App → 应用 → 照片打印或文档打印。",
          `2 选这张图或 PDF，标签宽 ${formatMm(size.widthMm)}、高 ${formatMm(size.heightMm)}（毫米）。`,
          "3 排列选等比、裁剪关、清晰度最高，连接打印机后份数 1 打印。",
        ];

  const copyList = async () => {
    const text = [
      context === "desktop" ? "归位标签桌面打印" : "归位标签在汉码 App 里打印",
      ...steps,
      ...hints,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      onCopied?.();
    } catch {
      // 剪贴板不可用时保持静默降级：用户仍可手动照步骤操作。
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={context === "desktop" ? "在桌面上打印" : "在汉码 App 里打印"}
      subtitle="标签是纯黑白纸面，按实际尺寸打印即可"
      testId="print-guide-sheet"
    >
      <div className={styles.guideBody} data-testid="print-guide-body">
        <p className={styles.guideSize}>
          标签宽 {formatMm(size.widthMm)}、高 {formatMm(size.heightMm)}（毫米）
        </p>
        <ol className={styles.guideSteps}>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <ul className={styles.guideList}>
          {hints.map((hint) => (
            <li key={hint}>{hint}</li>
          ))}
        </ul>
        <p className={styles.guideHint}>
          如尺寸有偏差，按测量结果把宽/高修正一次（最多两次）；仍偏就改用 PDF 文档打印。
        </p>
        <Button variant="tint" block testId="print-guide-copy" onClick={() => void copyList()}>
          {copied ? "清单已复制" : "复制清单"}
        </Button>
        <details className={styles.guideFaq}>
          <summary>常见问题</summary>
          {FAQS.map((faq) => (
            <div key={faq.question}>
              <p className={styles.guideHint}>{faq.question}</p>
              <p>{faq.answer}</p>
            </div>
          ))}
        </details>
      </div>
    </Sheet>
  );
}
