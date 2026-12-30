/**
 * 管理台导入页签 · 失败行原因区块。
 *
 * 职责：应用结果为部分/全部失败时，用共享 `SectionHeader` 标出失败行，并逐行展示
 * 服务端返回的原因；`adm-exchange__failed` / `adm-exchange__issues` 与 `role="alert"`
 * 保持既有呈现。
 *
 * 边界：只做失败行的直接渲染，不重新计算导入统计、不筛选/排序/重试失败行；无失败行
 * 时不渲染任何节点。
 *
 * 依赖方向：依赖共享布局原语、`AdminExchange.module.css` 与 `./model` 的失败行类型；
 * 不依赖 `ImportTab` 的请求状态，也不进入共享组件库。
 */
import { SectionHeader } from "../../../components/layout";
import styles from "../../../components/screens/AdminExchange.module.css";
import type { ImportFailedRow } from "./model";

/**
 * 失败行原因区块。
 *
 * @param failedRows 服务端应用结果中失败的行；为空时返回 null。
 * @returns 带共享区块头与逐行原因列表的告警区块，或空值。
 */
export function ImportFailedRows({ failedRows }: { failedRows: readonly ImportFailedRow[] }) {
  if (failedRows.length === 0) return null;
  return (
    <div className={`adm-exchange__failed ${styles.failed}`} role="alert">
      <SectionHeader title="失败行原因" />
      <ul className={`adm-exchange__issues ${styles.issues}`}>
        {failedRows.map((row) => (
          <li key={row.index}>
            第 {row.index + 1} 行（{row.itemId}）：{row.message ?? row.code ?? "服务端未返回原因"}
          </li>
        ))}
      </ul>
    </div>
  );
}
