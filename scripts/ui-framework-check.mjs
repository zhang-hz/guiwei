#!/usr/bin/env node
/**
 * UI 框架硬门禁入口（`ui-framework-check`）。
 *
 * 职责：汇总 CSS 层权/分层完整性/页面属性白名单、页面 TSX DIY 结构、共享组件注册表、
 * 组件准入（提案/独立评审/Lead 批准/冻结消费/领域组合边界）与注册表文档一致性检查；
 * 支持严格模式（默认，任何违规 exit 1）、按文件/规则计数冻结既有违规的基线模式
 * （`--baseline`）、基线只降不升的更新（`--update-baseline`）、机器可读报告（`--json`）、
 * 人读报告（`--report`）、注册表文档生成（`--write-registry`）、存量组件快照生成
 * （`--write-admission-snapshot`，维护者一次性执行）与规则自检（`--selftest`）。
 *
 * 边界：只读源码与生成注册表文档/基线/报告；不修改业务代码、不跑构建、不联网、不启动
 * 测试框架。接入 `ops test` 的 `ui-framework` 适配器与 pre-commit 钩子，是其唯一调用方。
 *
 * 依赖方向：只依赖 Node 内置模块与 `./ui-framework/*` 规则模块；禁止依赖 apps/web 源码、
 * CI 入口或业务运行时。
 *
 * 关键不变量：
 * - 默认模式不读取基线；有违规即 exit 1，不存在“默认放行”；
 * - 基线只冻结既有违规：新增违规或同文件同规则计数上涨仍然 exit 1；更新基线默认只降不升；
 * - `REG-*`（注册表/准入/文档）不参与基线冻结，任何未登记/未审批/未生成都直接失败；
 * - 退出码固定：0 通过、1 违规、2 用法或 IO 错误。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runCssGate } from "./ui-framework/css-gate.mjs";
import { runTsxGate } from "./ui-framework/tsx-gate.mjs";
import {
  collectConsumers,
  REGISTRY_FINGERPRINT_PREFIX,
  registryFingerprint,
  renderRegistryDoc,
  validateSharedRegistry,
  SHARED_COMPONENT_NAMES,
} from "./ui-framework/component-registry.mjs";
import {
  buildAdmissionSnapshot,
  validateComponentAdmission,
} from "./ui-framework/component-admission.mjs";
import { selftestComponentAdmission } from "./ui-framework/component-admission-selftest.mjs";
import { ADMISSION_SNAPSHOT_PATH } from "./ui-framework/component-admission-data.mjs";
import { DOMAIN_COMPOSITIONS, PENDING_MERGES } from "./ui-framework/component-admission-data.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/u, "");
const WEB_SRC = path.join(REPO_ROOT, "apps", "web", "src");
const BASELINE_PATH = path.join(REPO_ROOT, "scripts", "ui-framework.baseline.json");
const REGISTRY_DOC_PATH = path.join(REPO_ROOT, "docs", "design", "component-registry.md");

/** 退出码契约。 */
const EXIT = Object.freeze({ OK: 0, VIOLATIONS: 1, USAGE: 2 });

/** 基线只覆盖 CSS/TSX 增量存量；注册表/文档属于结构硬规则，永不冻结。 */
const BASELINE_RULE_PREFIXES = Object.freeze(["CSS-", "TSX-"]);

/** 帮助文本。 */
const HELP_TEXT = `用法：
  node scripts/ui-framework-check.mjs [选项]

默认：严格模式，汇总全部违规并以退出码 1 失败（任何违规都不放行）。

选项：
  --baseline[=<path>]   切换基线模式：按 scripts/ui-framework.baseline.json 冻结既有违规；
                        任何新增违规或同文件同规则计数上涨仍失败，并明示 known/new 数量
  --update-baseline     用当前违规重写基线；默认只允许下降（新增需 --force）
  --force               与 --update-baseline 连用：允许基线计数上涨（仅迁移期人工确认）
  --write-registry      从注册表数据重新生成 docs/design/component-registry.md
  --write-admission-snapshot
                        维护者一次性生成存量组件快照（scripts/ui-framework/
                        component-admission-snapshot.json）；快照只收准入制建立前
                        已存在的组件，变更需 Lead 批准
  --selftest            运行规则自检（内存夹具），验证规则能命中且不误伤
  --report <path>       写人读 Markdown 违规报告（按文件/规则计数）
  --json                仅向 stdout 输出 JSON 结果
  --list-rules          列出规则 id 与说明
  --help, -h            显示本帮助

退出码：
  0  通过（严格模式无违规；基线模式无新增违规）
  1  违规（默认）或新增违规（基线模式）
  2  用法/IO 错误

接入：
  ops test --profile ci / fast / preview / release 的 ui-framework 适配器以 --baseline 运行；
  pre-commit 钩子在暂存 apps/web 源文件时以 --baseline 运行；迁移后清空基线即回到严格模式。
`;

/** 规则说明（供 --list-rules 与报告使用）。 */
const RULE_DESCRIPTIONS = Object.freeze({
  "CSS-01": "styles/layers.css 必须声明唯一层顺序（pages 先于 components，组件层永远覆盖页面层）",
  "CSS-02": "所有样式规则必须位于 8 个级联层之一；禁止未分层 CSS",
  "CSS-03": "文件实际层与声明层必须属于该文件路径的允许层（页面不得逃逸到 components 层）",
  "CSS-04": "样式文件头必须声明「层：」归属",
  "CSS-05": "页面层禁止视觉/间距/层级属性（font/color/background/box-shadow/border-radius/padding/margin/gap/line-height/letter-spacing/z-index…）",
  "CSS-06": "页面层只允许布局白名单属性",
  "CSS-07": "页面层禁止消费 env(safe-area-*)；安全区由壳层统一承担",
  "CSS-08": "禁止 !important（任意层）",
  "CSS-09": "页面层禁止 var(--token, 字面值) 猜值回退",
  "CSS-10": "聚合入口文件只允许 @import 与层声明",
  "CSS-11": "构建期层顺序兜底必须与 styles/layers.css 逐字一致",
  "TSX-01": "页面/功能层内联 style 禁止视觉/间距属性",
  "TSX-02": "页面/功能层禁止 navSize/roomy/data-wide 等废弃顶部基线变体",
  "TSX-03": "页面/功能层禁止自绘 header/bottom/nav chrome",
  "TSX-04": "页面/功能层禁止直写原生 button/input/select/textarea/label（共享控件例外：hidden/file input）",
  "TSX-05": "页面/功能层禁止手写 <h1>–<h6> 控制排版",
  "TSX-06": "页面/功能层禁止新建第二套按钮/卡片/行/切换器/状态/页头/底部组件",
  "REG-01": "共享组件目录出现未登记组件文件",
  "REG-02": "已登记共享组件新增未登记导出",
  "REG-03": "注册表登记的文件已不存在",
  "REG-04": "共享组件 CSS Module 无组件导入（死样式）",
  "REG-05": "注册表文档缺失/缺少登记组件/指纹不一致",
  "REG-06": "新增组件文件/导出既不在存量快照、也没有准入记录（未审批即出现）",
  "REG-07": "准入记录缺字段、批准人不是 Lead、申报消费方不存在或未真实引用",
  "REG-08": "reviewRef 缺失/评审文档不可解析/作者自审/批准角色不符/组件级裁决不符",
  "REG-09": "canonical 组件拥有视觉却只有 1 个真实消费场景",
  "REG-10": "新增 canonical 与既有 canonical 同角色（命名/导出/目录）且未声明 replaces",
  "REG-11": "deprecated / pending-merge 组件被冻结清单外文件新消费",
  "REG-12": "领域组合越界：自写视觉、跨 feature 视觉、反向依赖页面视觉模块、组合未登记能力",
  "REG-13": "迁移闭环缺失：replaces 指向仍生效 canonical，或废弃组件没有迁移/复评说明",
});

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv 不含 node 与脚本路径的参数。
 * @returns {{
 *   baseline: string | null, updateBaseline: boolean, force: boolean, writeRegistry: boolean,
 *   selftest: boolean, report: string | null, json: boolean, listRules: boolean, help: boolean,
 * }} 解析结果。
 * @throws {Error} 未知参数或缺少取值时抛出。
 */
function parseArguments(argv) {
  const options = {
    baseline: null,
    updateBaseline: false,
    force: false,
    writeRegistry: false,
    writeAdmissionSnapshot: false,
    selftest: false,
    report: null,
    json: false,
    listRules: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--baseline") {
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        options.baseline = next;
        index += 1;
      } else {
        options.baseline = BASELINE_PATH;
      }
      continue;
    }
    if (argument.startsWith("--baseline=")) {
      options.baseline = argument.slice("--baseline=".length) || BASELINE_PATH;
      continue;
    }
    switch (argument) {
      case "--update-baseline":
        options.updateBaseline = true;
        break;
      case "--force":
        options.force = true;
        break;
      case "--write-registry":
        options.writeRegistry = true;
        break;
      case "--write-admission-snapshot":
        options.writeAdmissionSnapshot = true;
        break;
      case "--selftest":
        options.selftest = true;
        break;
      case "--report": {
        const next = argv[index + 1];
        if (next === undefined || next.startsWith("--")) {
          throw new Error("--report 缺少输出路径");
        }
        options.report = next;
        index += 1;
        break;
      }
      case "--json":
        options.json = true;
        break;
      case "--list-rules":
        options.listRules = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`未知参数：${argument}`);
    }
  }
  return options;
}

/**
 * 运行全部检查。
 *
 * @returns {Array<{rule: string, file: string, key: string, detail: string, line?: number}>} 违规列表。
 */
function collectViolations() {
  const violations = [
    ...runCssGate(WEB_SRC),
    ...runTsxGate(WEB_SRC),
    ...validateSharedRegistry(WEB_SRC),
    ...validateComponentAdmission({ repoRoot: REPO_ROOT, webSrc: WEB_SRC }),
    ...checkRegistryDoc(),
  ];
  return violations;
}

/**
 * 校验注册表文档存在、包含全部登记组件名且指纹与代码注册表一致。
 *
 * @returns {Array<{rule: string, file: string, key: string, detail: string}>} 违规列表。
 */
function checkRegistryDoc() {
  const violations = [];
  if (!existsSync(REGISTRY_DOC_PATH)) {
    violations.push({
      rule: "REG-05",
      file: "docs/design/component-registry.md",
      key: "missing-doc",
      detail: "缺少共享组件注册表文档；运行 --write-registry 生成",
    });
    return violations;
  }
  const text = readFileSync(REGISTRY_DOC_PATH, "utf8");
  const fingerprint = registryFingerprint();
  if (!text.includes(`${REGISTRY_FINGERPRINT_PREFIX}${fingerprint} -->`)) {
    violations.push({
      rule: "REG-05",
      file: "docs/design/component-registry.md",
      key: "fingerprint-mismatch",
      detail: `注册表文档指纹与代码注册表不一致（期望 ${fingerprint}）；运行 --write-registry 重新生成`,
    });
  }
  const missing = [...SHARED_COMPONENT_NAMES].filter((name) => !text.includes(`\`${name}\``));
  if (missing.length > 0) {
    violations.push({
      rule: "REG-05",
      file: "docs/design/component-registry.md",
      key: "missing-components",
      detail: `注册表文档缺少组件：${missing.join(", ")}`,
    });
  }
  const admittedNames = [
    ...DOMAIN_COMPOSITIONS.flatMap((entry) => entry.exports),
    ...PENDING_MERGES.flatMap((entry) => entry.exports),
  ];
  const missingAdmitted = admittedNames.filter((name) => !text.includes(`\`${name}\``));
  if (missingAdmitted.length > 0) {
    violations.push({
      rule: "REG-05",
      file: "docs/design/component-registry.md",
      key: "missing-admitted-components",
      detail: `注册表文档缺少领域组合/待合并组件：${missingAdmitted.join(", ")}`,
    });
  }
  if (!text.includes("component-admission.md")) {
    violations.push({
      rule: "REG-05",
      file: "docs/design/component-registry.md",
      key: "missing-admission-link",
      detail: "注册表文档未链接组件准入规范 docs/design/component-admission.md",
    });
  }
  return violations;
}

/**
 * 按文件/规则统计违规数。
 *
 * @param {Array<{rule: string, file: string}>} violations 违规列表。
 * @returns {Map<string, Map<string, number>>} 文件 → 规则 → 数量。
 */
function countViolations(violations) {
  const counts = new Map();
  for (const violation of violations) {
    if (!counts.has(violation.file)) counts.set(violation.file, new Map());
    const rules = counts.get(violation.file);
    rules.set(violation.rule, (rules.get(violation.rule) ?? 0) + 1);
  }
  return counts;
}

/**
 * 把计数结构转成可序列化对象。
 *
 * @param {Map<string, Map<string, number>>} counts 计数结构。
 * @returns {Record<string, Record<string, number>>} 普通对象。
 */
function countsToJson(counts) {
  const files = {};
  for (const file of [...counts.keys()].sort()) {
    files[file] = {};
    for (const rule of [...counts.get(file).keys()].sort()) {
      files[file][rule] = counts.get(file).get(rule);
    }
  }
  return files;
}

/**
 * 读取基线文件。
 *
 * @param {string} filePath 基线路径。
 * @returns {{version: number, files: Record<string, Record<string, number>>}} 基线数据。
 * @throws {Error} 基线缺失或格式非法时抛出。
 */
function readBaseline(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`基线文件不存在：${filePath}；首次冻结使用 --update-baseline`);
  }
  const raw = JSON.parse(readFileSync(filePath, "utf8"));
  if (raw?.version !== 1 || typeof raw.files !== "object" || raw.files === null) {
    throw new Error(`基线文件格式非法：${filePath}`);
  }
  return raw;
}

/**
 * 判断规则是否参与基线冻结。
 *
 * @param {string} rule 规则 id。
 * @returns {boolean} 可参与基线时返回 true。
 */
function isBaselineRule(rule) {
  return BASELINE_RULE_PREFIXES.some((prefix) => rule.startsWith(prefix));
}

/**
 * 与基线比较，拆分「既有违规」与「新增违规」。
 *
 * @param {Array<{rule: string, file: string, key: string, detail: string}>} violations 当前违规。
 * @param {{files: Record<string, Record<string, number>>}} baseline 基线。
 * @returns {{
 *   known: Array<object>, introduced: Array<object>, shrunk: Array<{file: string, rule: string, before: number, now: number}>,
 * }} 比较结果。
 */
function compareWithBaseline(violations, baseline) {
  const current = countViolations(violations);
  const known = [];
  const introduced = [];
  const seen = new Map();
  for (const violation of violations) {
    if (!isBaselineRule(violation.rule)) {
      introduced.push(violation);
      continue;
    }
    const fileKey = `${violation.file}|${violation.rule}`;
    const used = seen.get(fileKey) ?? 0;
    const allowed = baseline.files[violation.file]?.[violation.rule] ?? 0;
    if (used < allowed) {
      known.push(violation);
      seen.set(fileKey, used + 1);
    } else {
      introduced.push(violation);
    }
  }
  const shrunk = [];
  for (const [file, rules] of Object.entries(baseline.files)) {
    for (const [rule, before] of Object.entries(rules)) {
      const now = current.get(file)?.get(rule) ?? 0;
      if (now < before) shrunk.push({ file, rule, before, now });
    }
  }
  return { known, introduced, shrunk };
}

/**
 * 打印人类可读的分组摘要。
 *
 * @param {Array<{rule: string, file: string, key: string, detail: string}>} violations 用于展示的违规。
 * @param {{label: string}} options 展示标题。
 */
function printViolations(violations, options) {
  const byRule = new Map();
  for (const violation of violations) {
    if (!byRule.has(violation.rule)) byRule.set(violation.rule, []);
    byRule.get(violation.rule).push(violation);
  }
  process.stdout.write(`\n== ${options.label}：${violations.length} 条 ==\n`);
  for (const rule of [...byRule.keys()].sort()) {
    const items = byRule.get(rule);
    process.stdout.write(`\n[${rule}] ${RULE_DESCRIPTIONS[rule] ?? ""}（${items.length}）\n`);
    for (const item of items.slice(0, 8)) {
      process.stdout.write(`  - ${item.file}: ${item.detail}${item.line ? ` (line ${item.line})` : ""}\n`);
    }
    if (items.length > 8) {
      process.stdout.write(`  … 其余 ${items.length - 8} 条见 --json/--report\n`);
    }
  }
}

/**
 * 生成人读 Markdown 报告。
 *
 * @param {Array<{rule: string, file: string, key: string, detail: string}>} violations 违规列表。
 * @param {{baselineMode: boolean, known: number, introduced: number}} summary 汇总。
 * @returns {string} Markdown 文本。
 */
function renderReport(violations, summary) {
  const counts = countViolations(violations);
  const byRule = new Map();
  const byFile = new Map();
  for (const violation of violations) {
    byRule.set(violation.rule, (byRule.get(violation.rule) ?? 0) + 1);
    byFile.set(violation.file, (byFile.get(violation.file) ?? 0) + 1);
  }
  const lines = [];
  lines.push("# UI 框架硬门禁违规报告");
  lines.push("");
  lines.push(
    `生成方式：\`node scripts/ui-framework-check.mjs${summary.baselineMode ? " --baseline" : ""}\`。默认严格模式任何违规失败；基线模式只冻结既有违规，新增即失败。`,
  );
  lines.push("");
  lines.push("## 汇总");
  lines.push("");
  lines.push(`- 违规总数：${violations.length}`);
  lines.push(`- 规则数：${byRule.size}；涉及文件：${byFile.size}`);
  lines.push(`- 基线模式：${summary.baselineMode ? "是" : "否"}（既有 ${summary.known} / 新增 ${summary.introduced}）`);
  lines.push("");
  lines.push("## 按规则计数");
  lines.push("");
  lines.push("| 规则 | 说明 | 数量 |");
  lines.push("|---|---|---|");
  for (const rule of [...byRule.keys()].sort()) {
    lines.push(`| \`${rule}\` | ${RULE_DESCRIPTIONS[rule] ?? ""} | ${byRule.get(rule)} |`);
  }
  lines.push("");
  lines.push("## 按文件计数");
  lines.push("");
  lines.push("| 文件 | 数量 |");
  lines.push("|---|---|");
  for (const file of [...byFile.keys()].sort()) {
    lines.push(`| \`${file}\` | ${byFile.get(file)} |`);
  }
  lines.push("");
  lines.push("## 逐文件/规则明细");
  lines.push("");
  lines.push("| 文件 | 规则 | 数量 |");
  lines.push("|---|---|---|");
  for (const file of [...counts.keys()].sort()) {
    for (const rule of [...counts.get(file).keys()].sort()) {
      lines.push(`| \`${file}\` | \`${rule}\` | ${counts.get(file).get(rule)} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * 生成注册表文档。
 */
function writeRegistryDoc() {
  mkdirSync(path.dirname(REGISTRY_DOC_PATH), { recursive: true });
  const doc = renderRegistryDoc(collectConsumers(WEB_SRC));
  writeFileSync(REGISTRY_DOC_PATH, doc, "utf8");
  process.stdout.write(`[ui-framework] 已生成 ${path.relative(REPO_ROOT, REGISTRY_DOC_PATH)}\n`);
}

/**
 * 生成存量组件快照（维护者一次性执行；只收当前扫描到的、且不在准入记录中的历史组件）。
 *
 * 快照是「准入制建立时已存在」的冻结证据：运行后再出现的组件不会自动进入快照，必须走
 * 提案 + 独立评审 + Lead 批准；修改快照本身需要 Lead 批准并在评审中说明。
 */
function writeAdmissionSnapshot() {
  const snapshotPath = path.join(REPO_ROOT, ADMISSION_SNAPSHOT_PATH);
  mkdirSync(path.dirname(snapshotPath), { recursive: true });
  const snapshot = buildAdmissionSnapshot(WEB_SRC);
  writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  process.stdout.write(
    `[ui-framework] 已生成存量组件快照：${Object.keys(snapshot.components).length} 个文件 → ${path.relative(REPO_ROOT, snapshotPath)}\n`,
  );
}

/**
 * 运行规则自检。
 *
 * @returns {number} 通过返回 0，否则 1。
 */
async function runSelftest() {
  const { selftestCssGate } = await import("./ui-framework/css-gate.mjs");
  const { selftestTsxGate } = await import("./ui-framework/tsx-gate.mjs");
  const results = [selftestCssGate(), selftestTsxGate(), selftestComponentAdmission()];
  let passed = 0;
  const failed = [];
  for (const result of results) {
    passed += result.passed;
    failed.push(...result.failed);
  }
  if (failed.length === 0) {
    process.stdout.write(`[ui-framework] 自检通过：${passed} 条规则夹具\n`);
    return EXIT.OK;
  }
  process.stderr.write(`[ui-framework] 自检失败：${failed.length} 条\n`);
  for (const item of failed) process.stderr.write(`  - ${item.case}: ${item.detail}\n`);
  return EXIT.VIOLATIONS;
}

/**
 * 按基线只降不升规则更新基线文件。
 *
 * @param {Array<object>} violations 当前违规列表。
 * @param {object} options 命令行选项。
 * @returns {number} 退出码。
 */
function updateBaseline(violations, options) {
  const baselineViolations = violations.filter((violation) => isBaselineRule(violation.rule));
  const structural = violations.filter((violation) => !isBaselineRule(violation.rule));
  if (structural.length > 0) {
    process.stderr.write(
      `[ui-framework] 存在结构硬规则违规（${structural.map((item) => item.rule).join(", ")}），不允许更新基线；先修复或生成注册表文档\n`,
    );
    return EXIT.VIOLATIONS;
  }
  const nextFiles = countsToJson(countViolations(baselineViolations));
  if (existsSync(BASELINE_PATH) && !options.force) {
    const previous = readBaseline(BASELINE_PATH);
    const regressions = [];
    for (const [file, rules] of Object.entries(nextFiles)) {
      for (const [rule, count] of Object.entries(rules)) {
        const before = previous.files[file]?.[rule] ?? 0;
        if (count > before) regressions.push(`${file}|${rule}: ${before}→${count}`);
      }
    }
    if (regressions.length > 0) {
      process.stderr.write(
        `[ui-framework] 基线只降不升：${regressions.length} 个文件/规则计数上涨，拒绝更新（确需迁移期冻结用 --force）\n`,
      );
      for (const item of regressions.slice(0, 10)) process.stderr.write(`  - ${item}\n`);
      return EXIT.VIOLATIONS;
    }
  }
  const payload = {
    version: 1,
    tool: "scripts/ui-framework-check.mjs",
    note: "UI 框架硬门禁存量违规基线：按文件/规则计数冻结；默认只降不升。新增违规不在基线内，门禁直接失败。",
    totals: {
      rules: Object.fromEntries(
        [...new Set(baselineViolations.map((item) => item.rule))]
          .sort()
          .map((rule) => [rule, baselineViolations.filter((item) => item.rule === rule).length]),
      ),
      violations: baselineViolations.length,
      files: Object.keys(nextFiles).length,
    },
    files: nextFiles,
  };
  writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  process.stdout.write(
    `[ui-framework] 已更新基线：${baselineViolations.length} 条违规、${Object.keys(nextFiles).length} 个文件 → ${path.relative(REPO_ROOT, BASELINE_PATH)}\n`,
  );
  return EXIT.OK;
}

/**
 * 打印规则清单。
 */
function listRules() {
  process.stdout.write("UI 框架硬门禁规则：\n");
  for (const [rule, description] of Object.entries(RULE_DESCRIPTIONS)) {
    process.stdout.write(`- ${rule}  ${description}\n`);
  }
  process.stdout.write("\n基线：# scripts/ui-framework.baseline.json（--baseline 启用，只冻结 CSS/TSX 存量）\n");
}

/**
 * 入口。
 *
 * @param {string[]} argv 参数数组。
 * @returns {Promise<number>} 退出码。
 */
async function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    process.stderr.write(`[ui-framework] ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.USAGE;
  }
  if (options.help) {
    process.stdout.write(HELP_TEXT);
    return EXIT.OK;
  }
  if (options.listRules) {
    listRules();
    return EXIT.OK;
  }
  if (options.selftest) {
    return runSelftest();
  }
  if (options.writeRegistry) {
    writeRegistryDoc();
    return EXIT.OK;
  }
  if (options.writeAdmissionSnapshot) {
    writeAdmissionSnapshot();
    return EXIT.OK;
  }
  if (options.report !== null && options.updateBaseline) {
    process.stderr.write("[ui-framework] --report 与 --update-baseline 不能同时使用\n");
    return EXIT.USAGE;
  }

  let violations;
  try {
    violations = collectViolations();
  } catch (error) {
    process.stderr.write(
      `[ui-framework] 收集违规失败：${error instanceof Error ? error.message : String(error)}\n`,
    );
    return EXIT.USAGE;
  }

  if (options.updateBaseline) {
    return updateBaseline(violations, options);
  }

  let known = [];
  let introduced = violations;
  let baselineSummary = { baselineMode: false, known: 0, introduced: violations.length };
  if (options.baseline !== null) {
    let baseline;
    try {
      baseline = readBaseline(path.resolve(options.baseline));
    } catch (error) {
      process.stderr.write(`[ui-framework] ${error instanceof Error ? error.message : String(error)}\n`);
      return EXIT.USAGE;
    }
    const comparison = compareWithBaseline(violations, baseline);
    known = comparison.known;
    introduced = comparison.introduced;
    baselineSummary = {
      baselineMode: true,
      known: known.length,
      introduced: introduced.length,
      shrunk: comparison.shrunk,
    };
    const baselineLine = `[ui-framework] 基线模式：既有 ${known.length} 条（冻结）/ 新增 ${introduced.length} 条 / 可回收 ${comparison.shrunk.length} 条`;
    if (options.json) process.stderr.write(`${baselineLine}\n`);
    else process.stdout.write(`${baselineLine}\n`);
  }

  if (introduced.length > 0 && !options.json) printViolations(introduced, { label: "违规" });
  const status = introduced.length === 0 ? EXIT.OK : EXIT.VIOLATIONS;

  if (options.report !== null) {
    const reportPath = path.resolve(options.report);
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(
      reportPath,
      renderReport(violations, {
        baselineMode: baselineSummary.baselineMode,
        known: baselineSummary.known,
        introduced: baselineSummary.introduced,
      }),
      "utf8",
    );
    process.stdout.write(`[ui-framework] 报告已写入 ${path.relative(REPO_ROOT, reportPath)}\n`);
  }

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          status: status === EXIT.OK ? "pass" : "fail",
          baselineMode: baselineSummary.baselineMode,
          totals: {
            violations: violations.length,
            known: baselineSummary.known,
            introduced: baselineSummary.introduced,
            files: countViolations(violations).size,
            rules: Object.fromEntries(
              [...new Set(violations.map((item) => item.rule))]
                .sort()
                .map((rule) => [rule, violations.filter((item) => item.rule === rule).length]),
            ),
          },
          files: countsToJson(countViolations(violations)),
          violations,
        },
        null,
        2,
      )}\n`,
    );
  }

  if (status === EXIT.OK) {
    if (!options.json) {
      process.stdout.write(
        `[ui-framework] 通过：${violations.length === 0 ? "无违规" : `基线内既有违规 ${known.length} 条`}\n`,
      );
    }
  } else {
    process.stderr.write(
      `[ui-framework] 失败：新增 ${introduced.length} 条违规；UI 框架硬门禁不接受突破框架的实现\n`,
    );
  }
  return status;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`[ui-framework] 未捕获异常：${error?.stack ?? error}\n`);
    process.exitCode = EXIT.USAGE;
  });
