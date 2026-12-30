/**
 * PrintCheckList：阻断/警告聚合清单与字段定位。
 *
 * 数据源：服务端 422 `errors[]`（LabelBlockingError）与 200 `warnings[]`（LabelWarning）；
 * 设计约束是「聚合全部阻断项、不得只显示首条」，本组件按字段分组展示。
 *
 * 边界：不做校验（服务端权威）；不决定保存按钮禁用（由编辑器读同一数据）；
 * 警告不阻断，只提示。
 */
import type { LabelBlockingError, LabelWarning } from "@guiwei/shared";

import { warningTexts } from "../model";
import styles from "./labels-feedback.module.css";

export interface PrintCheckListProps {
  /** 阻断项（服务端 422 errors[] 或批量预检 errors[]）。 */
  errors?: readonly LabelBlockingError[];
  /** 警告（服务端 200 warnings[]）。 */
  warnings?: readonly LabelWarning[];
  /** 额外警告文本（客户端/介质提示）。 */
  extraWarnings?: readonly string[];
  /** 空态文案；默认「检查通过」。 */
  okText?: string;
  /** 是否在无错误时也渲染通过态；默认 true。 */
  showOk?: boolean;
  testId?: string;
}

/**
 * 字段路径 → 用户可读槽位名。
 *
 * 服务端 path 形态为 `spec.fields.name`/`spec.media.print.widthMm`/`codeIds[0]` 等，
 * 这里按末段与包含关系兜底定位，避免只因路径带 `spec.` 前缀就失去定位。
 */
function fieldLabel(field: string | undefined): string | null {
  if (!field) return null;
  const batchMatch = /^codeIds\[(\d+)\]$/u.exec(field);
  if (batchMatch) return `第 ${Number(batchMatch[1]) + 1} 个标签`;
  const map: Record<string, string> = {
    name: "名称",
    location: "位置",
    meta: "附加信息",
    footer: "底部文字",
    separator: "分隔线",
    size: "尺寸",
    media: "介质与校准",
    layout: "版式",
    format: "规格版本",
    dpi: "分辨率",
  };
  const tail = field.split(".").pop() ?? field;
  if (map[tail]) return map[tail];
  if (field.includes("media")) return "介质与校准";
  if (field.includes("fields")) return "字段";
  return null;
}

/** 渲染校验清单。 */
export function PrintCheckList({
  errors = [],
  warnings = [],
  extraWarnings = [],
  okText = "检查通过",
  showOk = true,
  testId = "print-check-list",
}: PrintCheckListProps) {
  const warningList = [...warningTexts(warnings), ...extraWarnings];
  const hasAnything = errors.length > 0 || warningList.length > 0;

  if (!hasAnything && !showOk) return null;

  return (
    <div className={styles.checkList} data-testid={testId}>
      {!hasAnything && (
        <p className={styles.sheetStatus} role="status">
          {okText}
        </p>
      )}
      {errors.length > 0 && (
        <section className={styles.checkSection} role="alert" aria-live="polite">
          <h3 className={`${styles.checkTitle} ${styles.checkTitleError}`.trim()}>
            有 {errors.length} 项需要先调整
          </h3>
          <ul className={styles.checkItems}>
            {errors.map((error, index) => {
              const slot = fieldLabel(error.field);
              return (
                <li key={`${error.code}-${index}`}>
                  {error.message}
                  {slot && <span className={styles.checkField}>（{slot}）</span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {warningList.length > 0 && (
        <section className={styles.checkSection} aria-live="polite">
          <h3 className={`${styles.checkTitle} ${styles.checkTitleWarn}`.trim()}>
            可以导出，有 {warningList.length} 条提醒
          </h3>
          <ul className={styles.checkItems}>
            {warningList.map((text, index) => (
              <li key={`${text}-${index}`}>{text}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
