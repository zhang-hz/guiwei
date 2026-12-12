/**
 * CSS 所有权审计报告：页面归组与 Markdown 生成。
 *
 * 从 `css-ownership.mjs` 拆出，让门禁脚本主文件保持在 800 行以内（AGENTS §2）。
 * 报告只读当前分析结果与基线，不参与门禁判定。
 */

import path from "node:path";

/** 页面 ↔ 文件组（含历史遗留的同页多文件）。别名用于目录名与页面名不一致的页面。 */
export const PAGE_ALIASES = new Map([
  ["find-page", "find"],
  ["spaces-page", "spaces"],
  ["add-page", "add"],
  ["item-detail-page", "item"],
  ["cabinet-page", "cabinet"],
  ["import-page", "import"],
  ["scan-page", "scan"],
  ["auth", "onboarding"],
]);

/** 允许存在的 L2 基础设施宽屏文件；其余 `wide-<page>.css` 一律算逐页覆盖。 */
export const WIDE_INFRA = new Set(["wide-shell.css", "wide-sidebar.css", "wide-device-preview.css"]);

export function inferPage(rel) {
  const stylesPage = rel.match(/^styles\/([a-z0-9-]+)\.css$/u);
  if (stylesPage && stylesPage[1] !== "wide") {
    const name = stylesPage[1];
    return name === "scan" ? null : name;
  }
  const widePage = rel.match(/^styles\/wide-([a-z0-9-]+)\.css$/u);
  if (widePage) {
    const name = widePage[1];
    if (WIDE_INFRA.has(path.basename(rel))) return null;
    return name === "pushed" ? "pushed" : name;
  }
  const featureSame = rel.match(/^features\/([^/]+)\/\1\.css$/u);
  if (featureSame) return PAGE_ALIASES.get(featureSame[1]) ?? featureSame[1];
  const featurePage = rel.match(/^features\/([^/]+)\/([a-z0-9-]+)-page\.css$/u);
  if (featurePage) {
    const raw = featurePage[2];
    return PAGE_ALIASES.get(`${raw}-page`) ?? PAGE_ALIASES.get(raw) ?? raw;
  }
  return null;
}

/** 迁移波次：只作为报告里的路线图，不参与门禁判定。 */
const MIGRATION_WAVES = [
  { wave: "样板（本轮）", pages: ["home", "family"] },
  { wave: "第 2 波·表单与详情", pages: ["add", "item", "new-cabinet", "cabinet", "import"] },
  { wave: "第 3 波·空间与列表", pages: ["rooms", "spaces", "find", "inbox", "trash", "notifications", "pushed"] },
  { wave: "第 4 波·沉浸与工具", pages: ["scan", "media", "model", "batch", "ai", "placement", "catalog"] },
  { wave: "第 5 波·设置与引导", pages: ["onboarding", "inventory"] },
  { wave: "第 6 波·管理台", pages: ["admin"] },
];

function pageOfFile(file) {
  const page = inferPage(file);
  if (page) return page;
  if (file.startsWith("admin/")) return "admin";
  const dir = file.split("/")[1] ?? "other";
  return dir;
}

export function buildReport(current, baseline, comparison) {
  const lines = [];
  const push = (line = "") => lines.push(line);
  const pageFiles = current.byFile.filter(
    (entry) => (entry.layer === "L3" || entry.layer === "L4") && entry.rules > 0,
  );
  const visualFiles = pageFiles.filter((entry) => entry.visualDeclarations > 0).sort(
    (a, b) => b.visualDeclarations - a.visualDeclarations || a.file.localeCompare(b.file),
  );
  const cleanFiles = pageFiles.filter(
    (entry) => entry.visualDeclarations === 0 && entry.rules > 0,
  );
  const pageVisual = pageFiles.reduce((sum, entry) => sum + entry.visualDeclarations, 0);

  push("# CSS 架构审计与所有权清单");
  push();
  push(`> 生成命令：\`node scripts/css-ownership.mjs --report\`；生成时间：${new Date().toISOString()}。`);
  push("> 规则来源：[CSS 所有权与分层规范](../architecture/implementation/css-ownership.md)；迁移路线见[CSS 架构收敛](./css-convergence.md)。");
  push();
  push("## 1. 结论");
  push();
  push(
    `- 扫描 ${current.scannedFiles} 个 CSS 文件，其中页面/功能层（L3/L4）${pageFiles.length} 个文件、${pageVisual} 条视觉声明，分布在 ${visualFiles.length} 个文件；${cleanFiles.length} 个页面/功能文件已只剩布局。`,
  );
  push(
    `- 跨文件重复选择器 ${current.duplicateSelectors.length} 个；重复声明 ${current.duplicateDeclarations.length} 组。重复的原因不是「选择器必须共享」，而是页面把公共卡片/统计/列表块又写了一遍。`,
  );
  push(
    `- 同页多文件 ${current.samePageMultiFile.length} 组；per-page wide 文件 ${current.perPageWide.length} 个。Home/Family 本轮已收敛为一页一文件，剩余组见 §4。`,
  );
  push(
    `- 棘轮基线 ${baseline?.totals?.visualDeclarations ?? "（尚未建立）"} 条视觉声明；本轮回收 ${comparison.reclaimed} 条，基线外新增 ${comparison.newCount} 条。`,
  );
  push();
  push("| 指标 | 当前 | 基线 | 说明 |");
  push("|---|---:|---:|---|");
  push(`| L3/L4 文件 | ${pageFiles.length} | — | 页面布局 + 功能局部 |`);
  push(`| L3/L4 视觉声明 | ${pageVisual} | ${baseline?.totals?.visualDeclarations ?? "—"} | 本轮必须下降 |`);
  push(`| 含视觉声明的页面文件 | ${visualFiles.length} | ${baseline?.totals?.filesWithVisual ?? "—"} | 目标为 0 |`);
  push(`| 重复选择器（跨文件） | ${current.duplicateSelectors.length} | ${baseline?.totals?.duplicateSelectors ?? "—"} | 只减不增 |`);
  push(`| 重复声明组 | ${current.duplicateDeclarations.length} | ${baseline?.totals?.duplicateDeclarations ?? "—"} | 只减不增 |`);
  push(`| 同页多文件 | ${current.samePageMultiFile.length} | ${baseline?.totals?.samePageMultiFile ?? "—"} | 目标为 0 |`);
  push(`| per-page wide | ${current.perPageWide.length} | ${baseline?.totals?.perPageWide ?? "—"} | 目标为 0 |`);
  push();

  push("## 2. 分层与文件所有权");
  push();
  push("| 层 | 文件数 | 规则数 | L3/L4 视觉声明 | 职责 |");
  push("|---|---:|---:|---:|---|");
  const layerDesc = {
    L0: "唯一视觉数值来源",
    L1: "框架/原语/壳层/共享内容块",
    L2: "唯一宽度适配层",
    L3: "页面布局（只允许布局）",
    L4: "功能局部布局（只允许布局）",
  };
  for (const layer of ["L0", "L1", "L2", "L3", "L4"]) {
    const group = current.byFile.filter((entry) => entry.layer === layer);
    const layerVisual = group.reduce((sum, entry) => sum + entry.visualDeclarations, 0);
    push(
      `| ${layer} | ${group.length} | ${group.reduce((sum, entry) => sum + entry.rules, 0)} | ${layer === "L0" || layer === "L1" || layer === "L2" ? "—" : layerVisual} | ${layerDesc[layer]} |`,
    );
  }
  push();
  push("### 2.1 页面/功能文件清单（按违规量排序）");
  push();
  push("| 文件 | 层 | 规则 | 选择器 | 视觉声明 | 违规选择器 | 主要视觉属性 | 所有权判定 |");
  push("|---|---|---:|---:|---:|---:|---|---|");
  for (const entry of visualFiles) {
    const topProps = entry.properties.slice(0, 5).join(", ");
    const owner = entry.visualDeclarations === 0 ? "合规（只布局）" : "待迁移：视觉上移 L1";
    push(
      `| \`${entry.file}\` | ${entry.layer} | ${entry.rules} | ${entry.selectors} | ${entry.visualDeclarations} | ${entry.visualSelectors} | ${topProps} | ${owner} |`,
    );
  }
  push();
  if (cleanFiles.length > 0) {
    push(`只含布局、无视觉声明的页面/功能文件：${cleanFiles.map((entry) => `\`${entry.file}\``).join("、")}。`);
    push();
  }

  push("## 3. 重复与耦合量化");
  push();
  push("### 3.1 跨文件重复选择器（Top 40）");
  push();
  push("| 选择器 | 文件数 | 声明数 | 文件 |");
  push("|---|---:|---:|---|");
  for (const item of current.duplicateSelectors.slice(0, 40)) {
    push(`| \`${item.selector}\` | ${item.files.length} | ${item.declarations} | ${item.files.slice(0, 6).join("<br>")}${item.files.length > 6 ? "<br>…" : ""} |`);
  }
  push();
  push("### 3.2 重复声明（Top 30）");
  push();
  push("| 声明 | 次数 | 文件数 |");
  push("|---|---:|---:|");
  for (const item of current.duplicateDeclarations.slice(0, 30)) {
    push(`| \`${item.declaration}\` | ${item.count} | ${item.files.length} |`);
  }
  push();

  push("## 4. 同页多文件与 per-page wide");
  push();
  if (current.samePageMultiFile.length === 0) {
    push("当前没有同页多文件。");
  } else {
    push("| 页面 | 文件 | 判定 |");
    push("|---|---|---|");
    for (const item of current.samePageMultiFile) {
      push(`| ${item.page} | ${item.files.map((file) => `\`${file}\``).join("<br>")} | 违反「一页一文件」；按 §6 迁移 |`);
    }
  }
  push();
  if (current.perPageWide.length === 0) {
    push("当前没有 per-page wide 文件。");
  } else {
    push("| 页面 | 文件 | 判定 |");
    push("|---|---|---|");
    for (const item of current.perPageWide) {
      push(`| ${item.page} | \`${item.file}\` | 禁止新增；规则并入 L2 \`styles/layout-wide.css\` |`);
    }
  }
  push();

  push("## 5. 按页面汇总与迁移波次");
  push();
  push("| 页面/功能 | 文件数 | 视觉声明 | 重复选择器涉及 | 波次 |");
  push("|---|---:|---:|---:|---|");
  const pages = new Map();
  for (const entry of pageFiles) {
    const page = pageOfFile(entry.file);
    const item = pages.get(page) ?? { files: 0, visual: 0 };
    item.files += 1;
    item.visual += entry.visualDeclarations;
    pages.set(page, item);
  }
  const waveOf = (page) => MIGRATION_WAVES.find((wave) => wave.pages.includes(page))?.wave ?? "待排期";
  const duplicateByPage = new Map();
  for (const item of current.duplicateSelectors) {
    for (const file of item.files) {
      const page = pageOfFile(file);
      duplicateByPage.set(page, (duplicateByPage.get(page) ?? 0) + 1);
    }
  }
  for (const [page, item] of [...pages.entries()].sort((a, b) => b[1].visual - a[1].visual || a[0].localeCompare(b[0]))) {
    push(`| ${page} | ${item.files} | ${item.visual} | ${duplicateByPage.get(page) ?? 0} | ${waveOf(page)} |`);
  }
  push();
  push("波次顺序的原则：先收敛被最多页面复制的块（表单/详情/列表/宽屏），再迁移低频页面；每波都必须删除对应基线条目，不能只改值。");
  push();

  push("## 6. 迁移清单（剩余页面）");
  push();
  const remaining = [...pages.entries()]
    .filter(([page]) => !["home", "family"].includes(page))
    .sort((a, b) => b[1].visual - a[1].visual || a[0].localeCompare(b[0]));
  push("| 顺序 | 页面/功能 | 主要文件 | 违规量 | 抽取目标 |");
  push("|---:|---|---|---:|---|");
  const targets = {
    add: "FormField / CardSection / ActionBar / ChipsScroller",
    item: "CardSection / MetaRow / Badge / PhotoGallery",
    "new-cabinet": "FormField / ScreenScaffold / CardSection",
    cabinet: "Sheet / ActionBar / Badge",
    import: "FormField / CardSection / ActionBar",
    rooms: "TileGrid / SectionHeader / CardSection",
    spaces: "TileGrid / SectionHeader / CardSection",
    find: "ChipsScroller / CardSection / ResultRow",
    inbox: "ListRow / Toolbar / PageState",
    trash: "ListRow / Toolbar / PageState",
    notifications: "ListRow / Toolbar / Badge",
    pushed: "统一推入页表单宽度与 ActionBar（并入 L2）",
    scan: "Sheet / Button / 取景状态面板",
    media: "Sheet / 上传网格状态",
    model: "FormField / CardSection / Sheet",
    batch: "ActionBar / ListRow / Badge",
    ai: "CardSection / ChipsScroller",
    placement: "ListRow / MetaRow",
    catalog: "ListRow / Badge / Toolbar",
    onboarding: "AuthScaffold / Button / FormField",
    inventory: "CardSection / StatBlock / Badge",
    admin: "DataTable / FilterBar / Inspector / Dialog",
  };
  remaining.forEach(([page, item], index) => {
    const files = pageFiles.filter((entry) => pageOfFile(entry.file) === page).map((entry) => entry.file);
    push(
      `| ${index + 1} | ${page} | ${files.slice(0, 4).map((file) => `\`${file}\``).join("<br>")}${files.length > 4 ? "<br>…" : ""} | ${item.visual} | ${targets[page] ?? "先核对公共原语再迁移"} |`,
    );
  });
  push();
  push("## 7. 量化口径与复现");
  push();
  push("- 视觉属性：`font*`、`color`、`background*`、`backdrop-filter`、`box-shadow`、`border*`、`opacity`、`filter`、`text-shadow`、`fill/stroke/outline` 等（完整正则见 `scripts/css-ownership.mjs`）。");
  push("- 重复选择器：同一选择器文本出现在 ≥2 个文件；重复声明：同一 `property: value` 出现 ≥2 次。两者都按全仓 CSS 计算。");
  push("- 同页多文件：`styles/<page>.css`、`features/<feature>/<page>.css` / `<page>-page.css`、`styles/wide-<page>.css` 归入同一页面后计数；只含 `@import` 的入口文件不计数。");
  push("- per-page wide：`styles/wide-<page>.css`；`wide-shell`、`wide-sidebar`、`wide-device-preview` 属于 L2 基础设施，不计入。");
  push("- 壳层反选门禁（CSS-05）：L3/L4 选择器含 `:has()` 且选择器命中 `.app*` / `.tabbar` / `.fab` / `[data-chrome*]` 等壳层目标即失败；页面改用 `data-surface` / `data-sheet-open` / `data-chrome-state`。");
  push("- 命令：`pnpm test:css:ownership`；机器可读：`node scripts/css-ownership.mjs --json`；收紧基线：`node scripts/css-ownership.mjs --update-baseline`。");
  push();
  return `${lines.join("\n")}\n`;
}
