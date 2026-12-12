/**
 * 对比排版层级/密度截图审计的 before / after 指标，生成人读摘要。
 *
 * 用法：node scripts/ui-density-compare.mjs
 * 输入：docs/progress/shots/ui-density/{before,after}/metrics.json
 * 输出：docs/progress/shots/ui-density/compare.json / compare.md
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const DIR = path.join(ROOT, "docs/progress/shots/ui-density");

async function load(phase) {
  const file = path.join(DIR, phase, "metrics.json");
  return JSON.parse(await readFile(file, "utf8"));
}

const before = await load("before");
const after = await load("after");

const index = (payload) => new Map(payload.metrics.filter((entry) => entry.metrics).map((entry) => [entry.id, entry]));
const beforeById = index(before);
const afterById = index(after);

const round = (value) => (typeof value === "number" ? Math.round(value * 10) / 10 : value);
const font = (entry, key) => entry?.metrics?.fonts?.[key] ?? null;
const size = (entry, key) => font(entry, key)?.fontSize ?? null;

function delta(beforeValue, afterValue) {
  if (typeof beforeValue !== "number" || typeof afterValue !== "number") return null;
  return round(afterValue - beforeValue);
}

const rows = [];
for (const [id, afterEntry] of afterById) {
  const beforeEntry = beforeById.get(id);
  if (!beforeEntry) continue;
  rows.push({
    id,
    page: afterEntry.page,
    device: afterEntry.device,
    state: afterEntry.state,
    title: {
      before: size(beforeEntry, "pageTitle"),
      after: size(afterEntry, "pageTitle"),
      delta: delta(size(beforeEntry, "pageTitle"), size(afterEntry, "pageTitle")),
    },
    sectionTitle: {
      before: size(beforeEntry, "sectionTitle"),
      after: size(afterEntry, "sectionTitle"),
      delta: delta(size(beforeEntry, "sectionTitle"), size(afterEntry, "sectionTitle")),
    },
    body: {
      before: size(beforeEntry, "body"),
      after: size(afterEntry, "body"),
      delta: delta(size(beforeEntry, "body"), size(afterEntry, "body")),
    },
    label: {
      before: size(beforeEntry, "label"),
      after: size(afterEntry, "label"),
      delta: delta(size(beforeEntry, "label"), size(afterEntry, "label")),
    },
    control: {
      before: size(beforeEntry, "control"),
      after: size(afterEntry, "control"),
      delta: delta(size(beforeEntry, "control"), size(afterEntry, "control")),
    },
    contentHeight: {
      before: beforeEntry.metrics.scroll.contentHeight,
      after: afterEntry.metrics.scroll.contentHeight,
      delta: delta(beforeEntry.metrics.scroll.contentHeight, afterEntry.metrics.scroll.contentHeight),
    },
    bottomGap: {
      before: beforeEntry.metrics.bottomGap,
      after: afterEntry.metrics.bottomGap,
      delta: delta(beforeEntry.metrics.bottomGap, afterEntry.metrics.bottomGap),
    },
    horizontalOverflow: {
      before: beforeEntry.metrics.horizontalOverflow,
      after: afterEntry.metrics.horizontalOverflow,
    },
    underChrome: {
      before: beforeEntry.metrics.underChrome.length,
      after: afterEntry.metrics.underChrome.length,
    },
    smallControls: {
      before: beforeEntry.metrics.smallControls.length,
      after: afterEntry.metrics.smallControls.length,
    },
    truncated: {
      before: beforeEntry.metrics.truncated.length,
      after: afterEntry.metrics.truncated.length,
    },
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  beforeCount: before.metrics.filter((entry) => entry.metrics).length,
  afterCount: after.metrics.filter((entry) => entry.metrics).length,
  matched: rows.length,
  pages: rows,
  errors: { before: before.errors, after: after.errors },
};

await writeFile(path.join(DIR, "compare.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");

const lines = [];
const push = (line = "") => lines.push(line);
push("# 排版层级与密度 before/after 指标对比");
push();
push(`> 生成：\`node scripts/ui-density-compare.mjs\`；before ${summary.beforeCount} 张、after ${summary.afterCount} 张。`);
push();
push("## 1. iPhone 首屏字号（px）");
push();
push("| 页面 | 标题 before → after | 区块标题 | 正文 | 标签 | 输入/控件 | 内容高度 Δ |");
push("|---|---|---|---|---|---|---:|");
const iphoneRows = rows.filter((row) => row.device === "iphone" && row.state === "first");
for (const row of iphoneRows) {
  const fmt = (item) => (item.before === null || item.after === null ? "—" : `${item.before} → ${item.after}`);
  push(
    `| ${row.page} | ${fmt(row.title)} | ${fmt(row.sectionTitle)} | ${fmt(row.body)} | ${fmt(row.label)} | ${fmt(row.control)} | ${row.contentHeight.delta ?? "—"} |`,
  );
}
push();
push("## 2. 密度与可达性");
push();
push("| 页面 | 状态 | 设备 | 底部呼吸 before → after | 横向溢出 | 浮层遮挡控件数 | <44pt 控件 | 截断 |");
push("|---|---|---|---|---|---:|---:|---:|");
for (const row of rows) {
  if (row.device !== "iphone" || row.state !== "bottom") continue;
  push(
    `| ${row.page} | ${row.state} | ${row.device} | ${row.bottomGap.before ?? "—"} → ${row.bottomGap.after ?? "—"} | ${row.horizontalOverflow.before}/${row.horizontalOverflow.after} | ${row.underChrome.before} → ${row.underChrome.after} | ${row.smallControls.before} → ${row.smallControls.after} | ${row.truncated.before} → ${row.truncated.after} |`,
  );
}
push();
push("## 3. 结论");
push();
const titleDeltas = rows
  .map((row) => row.title.delta)
  .filter((value) => typeof value === "number");
const bodyDeltas = rows.map((row) => row.body.delta).filter((value) => typeof value === "number");
const heightDeltas = rows
  .map((row) => row.contentHeight.delta)
  .filter((value) => typeof value === "number");
const avg = (values) =>
  values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null;
push(`- 页面标题平均变化：${avg(titleDeltas) ?? "—"} px（负值表示收紧）。`);
push(`- 正文平均变化：${avg(bodyDeltas) ?? "—"} px。`);
push(`- 页面内容高度平均变化：${avg(heightDeltas) ?? "—"} px（负值表示同内容更紧凑）。`);
push(`- 仍有横向溢出的样本：${rows.filter((row) => row.horizontalOverflow.after > 0).length} 条。`);
push(`- 仍有 <44pt 控件的样本：${rows.filter((row) => row.smallControls.after > 0).length} 条（明细见 after/metrics.json）。`);
push();

await writeFile(path.join(DIR, "compare.md"), `${lines.join("\n")}\n`, "utf8");
console.log(`wrote ${path.join(DIR, "compare.md")}`);
