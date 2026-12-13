/**
 * 模型库只读事实小件：内容摘要标签、指标事实、健康计数与健康快照。
 *
 * 职责：把「摘要短标签 / 标签+值指标 / 可空计数」三种只读展示结构收敛为领域组合，
 * 供模型库详情、预览、发行链面板复用；状态徽标不在此重复造轮子，直接使用共享 `Badge`。
 *
 * 边界：不发起请求、不做状态判定；不提供动作；健康计数不可读时显示「不可读」而不是 0。
 *
 * 依赖方向：共享 `Stack` 原语 + 本 feature 的 Module CSS；禁止依赖页面。
 *
 * 关键不变量：
 * - 摘要短标签只展示 `sha256:` 前 8 位并把完整摘要放进 `title`/`aria-label`，不当作可读身份；
 * - 无值指标不渲染空占位；健康计数把 `null` 明确标为不可读。
 */
import type { ReactNode } from "react";
import type { ModelLibraryHealthView } from "@guiwei/shared";

import { Stack } from "../../../components/layout";
import styles from "./ModelLibrary.module.css";

/**
 * 摘要短标签：`sha256:` 前缀 + 前 8 位（仅管理面，不当作可读身份）。
 *
 * @param props.digest 完整内容摘要（`sha256:` + 64 位十六进制）。
 * @param props.prefix 可读前缀（默认「内容」）。
 */
export function DigestLabel({ digest, prefix = "内容" }: { digest: string; prefix?: string }) {
  const short = digest.replace(/^sha256:/u, "").slice(0, 8);
  return (
    <span className={styles.digest} title={digest} aria-label={`${prefix}摘要 ${digest}`}>
      {prefix} {short}
    </span>
  );
}

/** 指标事实（标签 + 值）；无值时由调用方决定是否渲染。 */
export function MetricFact({
  label,
  value,
  testId,
}: {
  label: string;
  value: ReactNode;
  testId?: string;
}) {
  return (
    <Stack gap="tight" data-testid={testId}>
      <span className={styles.factLabel}>{label}</span>
      <span className={styles.factValue}>{value}</span>
    </Stack>
  );
}

/** 健康视图计数项：`null` 表示不可读，显示明确原因而不是 0。 */
export function HealthCount({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | null;
  hint?: string;
}) {
  const unavailable = value === null;
  return (
    <MetricFact
      label={label}
      value={<span title={hint ?? "该计数当前不可读"}>{unavailable ? "不可读" : String(value)}</span>}
    />
  );
}

/** 健康视图聚合快照（管理台只读区块使用）。 */
export function healthFacts(health: ModelLibraryHealthView): readonly {
  label: string;
  value: number | null;
  hint?: string;
}[] {
  return [
    { label: "已发布模型", value: health.publishedModels },
    { label: "草稿模型", value: health.draftModels },
    { label: "待审 revision", value: health.pendingRevisions },
    { label: "Profile 过期当前版本", value: health.profileStaleModels },
    { label: "缺资产当前版本", value: health.assetMissingModels },
    {
      label: "悬空绑定",
      value: health.danglingBindings,
      hint: "物品域绑定快照不可读时显示不可读",
    },
    { label: "进行中 Run", value: health.activeRuns },
  ];
}
