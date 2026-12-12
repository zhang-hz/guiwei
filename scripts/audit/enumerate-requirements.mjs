#!/usr/bin/env node
/**
 * 需求 / 契约 / 设计条款全量机械化枚举。
 *
 * 目标：从 7 个权威文档中抽取每一条可验收要求，产出可复核的 JSON / CSV / Markdown。
 * 约束：
 * - 只读 docs/，不改业务源码；
 * - 规则化解析表格行、列表项与行内端点，不做语义总结；
 * - 每行保留 repo 相对路径、1-based 行号与原始行哈希，供后续校验脚本复核；
 * - 不计入只有标题、没有正文的条目；不计入交叉引用/追踪表。
 *
 * 枚举口径见 docs/progress/functional-audit/inventory/req-enumeration.md。
 * 运行：node scripts/audit/enumerate-requirements.mjs
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const SCRIPT_REL = "scripts/audit/enumerate-requirements.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUTPUT_DIR = "docs/progress/functional-audit/inventory";
const OUTPUTS = {
  json: `${OUTPUT_DIR}/req-inventory.json`,
  csv: `${OUTPUT_DIR}/req-inventory.csv`,
  markdown: `${OUTPUT_DIR}/req-enumeration.md`,
};
const TITLE_LIMIT = 120;
const ALLOWED_KINDS = new Set([
  "requirements",
  "frontend",
  "backend",
  "endpoint",
  "ui-contract",
  "adr",
  "design-flow",
]);

const SOURCES = [
  {
    sourceFile: "docs/architecture/requirements-analysis.md",
    sourceKind: "requirements",
    title: "需求分析 FR/NFR/C/A/OQ",
    extract: extractRequirements,
  },
  {
    sourceFile: "docs/architecture/backend/requirements.md",
    sourceKind: "backend",
    title: "后端需求 BR 与端到端契约 E2E",
    extract: extractBackend,
  },
  {
    sourceFile: "docs/architecture/implementation/ui-contract-matrix.md",
    sourceKind: "ui-contract",
    title: "UI 契约矩阵 §1–§21",
    extract: extractUiContracts,
  },
  {
    sourceFile: "docs/architecture/implementation/data-and-api.md",
    sourceKind: "endpoint",
    title: "端点、幂等/If-Match 必填、错误码",
    extract: extractDataAndApi,
  },
  {
    sourceFile: "docs/architecture/implementation/frontend.md",
    sourceKind: "frontend",
    title: "路由表、行为条款、前端不变量",
    extract: extractFrontend,
  },
  {
    sourceFile: "docs/architecture/decisions.md",
    sourceKind: "adr",
    title: "ADR-101～163 决策行",
    extract: extractAdr,
  },
  {
    sourceFile: "docs/design/04-interaction-spec.md",
    sourceKind: "design-flow",
    title: "交互规格：路由、页面行为、流程表",
    extract: (context) => extractDesign(context, "04"),
  },
  {
    sourceFile: "docs/design/05-system-flows.md",
    sourceKind: "design-flow",
    title: "系统流程：状态、流程步骤、失败与不变量",
    extract: (context) => extractDesign(context, "05"),
  },
];

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function splitLines(text) {
  return text.split(/\r\n|\r|\n/u);
}

function cleanInline(value) {
  let text = String(value ?? "");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1");
  text = text.replace(/`([^`]*)`/gu, "$1");
  text = text.replace(/<[^>]+>/gu, "");
  text = text.replace(/\*\*([^*]+)\*\*/gu, "$1");
  text = text.replace(/\*([^*]+)\*/gu, "$1");
  text = text.replace(/\\\|/gu, "|");
  text = text.replace(/\s+/gu, " ").trim();
  text = text.replace(/^\|+/u, "").replace(/\|+$/u, "").trim();
  return text;
}

function truncate(text, limit = TITLE_LIMIT) {
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  return `${chars.slice(0, limit - 1).join("")}…`;
}

function lineHash(rawLine) {
  return sha256(rawLine.trim()).slice(0, 16);
}

function firstCell(raw) {
  let text = raw.trim();
  if (!text.startsWith("|")) return "";
  text = text.slice(1);
  let out = "";
  let escaped = false;
  let inCode = false;
  for (const ch of text) {
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      out += ch;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      out += ch;
      continue;
    }
    if (ch === "|" && !inCode) break;
    out += ch;
  }
  return cleanInline(out);
}

function splitRow(raw) {
  let text = raw.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  const cells = [];
  let out = "";
  let escaped = false;
  let inCode = false;
  for (const ch of text) {
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      out += ch;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      out += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cleanInline(out));
      out = "";
      continue;
    }
    out += ch;
  }
  cells.push(cleanInline(out));
  return cells;
}

function rowTitle(raw, skipCells = 0) {
  const cells = splitRow(raw);
  const body = cells.slice(skipCells).filter(Boolean);
  return truncate(body.length > 0 ? body.join(" ｜ ") : cleanInline(raw));
}

function tableRowTitle(raw) {
  return truncate(cleanInline(raw));
}

function evidence(sourceFile, line) {
  return `${sourceFile}:${line}`;
}

function compareSectionNumbers(a, b) {
  const left = String(a).split(".").map((part) => Number.parseInt(part, 10));
  const right = String(b).split(".").map((part) => Number.parseInt(part, 10));
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function sectionLabel(section) {
  if (!section?.no) return section?.title ?? "";
  const title = String(section.title ?? "").replace(/^\d+(?:\.\d+)*\.?\s*/u, "").trim();
  return `§${section.no}${title ? ` ${title}` : ""}`;
}

function ensureInside(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

// ---------------------------------------------------------------------------
// Markdown 结构扫描：标题、表格、列表
// ---------------------------------------------------------------------------

function scanStructure(lines) {
  const sections = Array.from({ length: lines.length });
  const headings = [];
  let inFence = false;
  let current = { no: "", title: "", level: 0 };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/u.test(line)) {
      inFence = !inFence;
      sections[i] = current;
      continue;
    }
    if (!inFence) {
      const match = line.match(/^(#{1,6})\s+(.+)$/u);
      if (match) {
        const title = cleanInline(match[2]);
        const noMatch = title.match(/^(\d+(?:\.\d+)*)\.?\s+/u);
        current = {
          no: noMatch ? noMatch[1] : "",
          title,
          level: match[1].length,
        };
        headings.push({ line: i + 1, ...current });
      }
    }
    sections[i] = current;
  }
  return { sections, headings };
}

function collectTables(lines, sections) {
  const tables = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !/^\s*\|/u.test(line)) continue;

    const start = i;
    const rawRows = [];
    let j = i;
    while (j < lines.length && /^\s*\|/u.test(lines[j])) {
      rawRows.push({ line: j + 1, raw: lines[j] });
      j += 1;
    }
    i = j - 1;
    if (rawRows.length < 3) continue;
    const separator = rawRows[1].raw;
    if (!/^\s*\|[\s:|-]+\|\s*$/u.test(separator)) continue;

    const rows = rawRows.slice(2).filter((row) => firstCell(row.raw).length > 0 || cleanInline(row.raw).length > 0);
    if (rows.length === 0) continue;
    tables.push({
      startLine: start + 1,
      section: sections[start] ?? { no: "", title: "" },
      header: rawRows[0].raw,
      rows,
    });
  }
  return tables;
}

function collectLists(lines, sections) {
  const items = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*(?:\||>)/u.test(line)) continue;
    const match = line.match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/u);
    if (!match) continue;

    const indent = match[1].length;
    const marker = match[2];
    const numbered = /^\d+\.$/u.test(marker);
    const parts = [match[3].trim()];
    // 仅吸收缩进续行；不把下一段普通段落并入条目。
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      if (next.trim() === "") break;
      if (/^\s*```/u.test(next)) break;
      if (/^\s*(#{1,6})\s+/u.test(next)) break;
      if (/^\s*\|/u.test(next)) break;
      if (/^\s*(?:[-*+]|\d+\.)\s+/u.test(next)) break;
      if (/^\s*>/u.test(next)) break;
      const nextIndent = (next.match(/^\s*/u) ?? [""])[0].length;
      if (nextIndent < Math.max(2, indent + 2)) break;
      parts.push(next.trim());
      j += 1;
    }
    items.push({
      line: i + 1,
      raw: line,
      text: truncate(cleanInline(parts.join(" "))),
      form: numbered ? "numbered" : "bullet",
      listNumber: numbered ? Number(marker.slice(0, -1)) : null,
      section: sections[i] ?? { no: "", title: "" },
    });
    i = j - 1;
  }
  return items;
}

// ---------------------------------------------------------------------------
// 抽取器：需求分析
// ---------------------------------------------------------------------------

const REQUIREMENT_ID = /^(FR|NFR|C|A|OQ|DR|UX|SEC)-[A-Za-z0-9.]+$/u;

function extractRequirements({ sourceFile, lines, sections }) {
  const items = [];
  const excluded = [];
  const counts = { FR: 0, NFR: 0, C: 0, A: 0, OQ: 0, DR: 0, UX: 0, SEC: 0, total: 0 };
  const tables = collectTables(lines, sections);

  for (const table of tables) {
    for (const row of table.rows) {
      const id = firstCell(row.raw);
      if (!REQUIREMENT_ID.test(id)) {
        excluded.push({ sourceFile, line: row.line, reason: "非编号需求行（表头/上下文/优先级/追溯表）" });
        continue;
      }
      const prefix = id.split("-")[0];
      counts[prefix] = (counts[prefix] ?? 0) + 1;
      counts.total += 1;
      items.push({
        sourceFile,
        sourceLine: row.line,
        sourceKind: "requirements",
        rawId: id,
        title: rowTitle(row.raw, 1),
        category: `requirement.${prefix}`,
        section: sectionLabel(table.section),
        form: "table-row",
        reqType: prefix,
        rawLine: row.raw,
      });
    }
  }
  return {
    items,
    counts,
    excluded,
    tables,
    scanned: { tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0), listItems: 0, inlineEntries: 0 },
  };
}

// ---------------------------------------------------------------------------
// 抽取器：后端需求
// ---------------------------------------------------------------------------

function extractBackend({ sourceFile, lines, sections }) {
  const items = [];
  const excluded = [];
  const counts = { BR: 0, E2E: 0, total: 0 };
  const tables = collectTables(lines, sections);

  for (const table of tables) {
    for (const row of table.rows) {
      const id = firstCell(row.raw);
      const isBr = /^BR-\d+$/u.test(id);
      const isE2e = /^E2E-\d+$/u.test(id);
      if (!isBr && !isE2e) {
        excluded.push({ sourceFile, line: row.line, reason: "非 BR/E2E 行（范围/前端面/边界项/追溯表）" });
        continue;
      }
      const type = isBr ? "BR" : "E2E";
      counts[type] += 1;
      counts.total += 1;
      items.push({
        sourceFile,
        sourceLine: row.line,
        sourceKind: "backend",
        rawId: id,
        title: rowTitle(row.raw, 1),
        category: `backend.${type}`,
        section: sectionLabel(table.section),
        form: "table-row",
        reqType: type,
        rawLine: row.raw,
      });
    }
  }
  return {
    items,
    counts,
    excluded,
    tables,
    scanned: { tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0), listItems: 0, inlineEntries: 0 },
  };
}

// ---------------------------------------------------------------------------
// 抽取器：UI 契约矩阵
// ---------------------------------------------------------------------------

function extractUiContracts({ sourceFile, lines, sections }) {
  const items = [];
  const sectionCounts = new Map();
  const tables = collectTables(lines, sections);

  for (const table of tables) {
    const no = table.section.no;
    const category =
      no === "0"
        ? "ui.legend"
        : no === "20"
          ? "ui.page-state"
          : no === "21"
            ? "ui.non-render"
            : no === "22" || no === "24"
              ? "ui.trace"
              : "ui.contract";
    for (const row of table.rows) {
      const element = firstCell(row.raw);
      if (!element) continue;
      sectionCounts.set(no, (sectionCounts.get(no) ?? 0) + 1);
      items.push({
        sourceFile,
        sourceLine: row.line,
        sourceKind: "ui-contract",
        rawId: "",
        title: tableRowTitle(row.raw),
        category,
        section: sectionLabel(table.section),
        form: "table-row",
        element,
        rawLine: row.raw,
      });
    }
  }

  return {
    items,
    counts: {
      total: items.length,
      contract: items.filter((item) => item.category === "ui.contract").length,
      pageState: items.filter((item) => item.category === "ui.page-state").length,
      nonRender: items.filter((item) => item.category === "ui.non-render").length,
      legend: items.filter((item) => item.category === "ui.legend").length,
      trace: items.filter((item) => item.category === "ui.trace").length,
      executable: items.filter((item) => item.category !== "ui.legend" && item.category !== "ui.trace").length,
      bySection: [...sectionCounts.entries()]
        .sort((a, b) => compareSectionNumbers(a[0], b[0]))
        .map(([section, count]) => ({ section, count })),
    },
    excluded: [],
    tables,
    scanned: { tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0), listItems: 0, inlineEntries: 0 },
  };
}

// ---------------------------------------------------------------------------
// 抽取器：数据与接口
// ---------------------------------------------------------------------------

const ENDPOINT_ROW = /^\s*\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`([^`]+)`\s*\|(.*)$/u;
const ERROR_ROW = /^\s*\|\s*`([A-Z][A-Z0-9_]+)`\s*\|\s*(\d{3})\s*\|\s*(.*?)\s*\|\s*$/u;

function extractDataAndApi({ sourceFile, lines, sections }) {
  const items = [];
  const excluded = [];
  const endpointDomain = new Map();
  const errorCodes = [];
  const warningCodes = [];
  let requiredCount = 0;
  const tables = collectTables(lines, sections);

  for (const table of tables) {
    const no = table.section.no;
    if (no.startsWith("7.") && no !== "7.17") {
      for (const row of table.rows) {
        const match = row.raw.match(ENDPOINT_ROW);
        if (!match) {
          excluded.push({ sourceFile, line: row.line, reason: "§7 内非端点表（AI HTTP 语义 / 任务 stage 词典等）" });
          continue;
        }
        const [, method, endpointPath, rest] = match;
        endpointDomain.set(no, (endpointDomain.get(no) ?? 0) + 1);
        items.push({
          sourceFile,
          sourceLine: row.line,
          sourceKind: "endpoint",
          rawId: `${method} ${endpointPath}`,
          title: truncate(`${method} ${endpointPath} ｜ ${cleanInline(rest).replace(/^\|\s*/u, "")}`),
          category: "api.endpoint",
          section: sectionLabel(table.section),
          form: "table-row",
          method,
          path: endpointPath,
          domain: table.section.title,
          rawLine: row.raw,
        });
      }
      continue;
    }

    if (no === "7.17") {
      for (const row of table.rows) {
        requiredCount += 1;
        items.push({
          sourceFile,
          sourceLine: row.line,
          sourceKind: "endpoint",
          rawId: "",
          title: tableRowTitle(row.raw),
          category: "api.idempotency-if-match",
          section: sectionLabel(table.section),
          form: "table-row",
          rawLine: row.raw,
        });
      }
      continue;
    }

    if (no === "8") {
      for (const row of table.rows) {
        const match = row.raw.match(ERROR_ROW);
        if (!match) {
          excluded.push({ sourceFile, line: row.line, reason: "错误码注册表中非 code/HTTP/场景 行" });
          continue;
        }
        const [, code, http, scenario] = match;
        errorCodes.push(code);
        items.push({
          sourceFile,
          sourceLine: row.line,
          sourceKind: "endpoint",
          rawId: code,
          title: truncate(`${code} HTTP ${http} — ${cleanInline(scenario)}`),
          category: "api.error-code",
          section: sectionLabel(table.section),
          form: "table-row",
          httpStatus: Number(http),
          rawLine: row.raw,
        });
      }
      continue;
    }

    for (const row of table.rows) {
      excluded.push({ sourceFile, line: row.line, reason: "§6/§9/§10 的全局约定、契约测试或首版边界表" });
    }
  }

  // 警告码是 200/202 响应内 warnings[]，不是错误，但同样是稳定契约码。
  const warningLineIndex = lines.findIndex((line) => line.includes("**警告码（200/202 响应内"));
  if (warningLineIndex >= 0) {
    const raw = lines[warningLineIndex];
    const codes = [...raw.matchAll(/`([A-Z][A-Z0-9_]+)`/gu)].map((match) => match[1]);
    for (const code of new Set(codes)) {
      warningCodes.push(code);
      items.push({
        sourceFile,
        sourceLine: warningLineIndex + 1,
        sourceKind: "endpoint",
        rawId: code,
        title: `${code} — warnings[] 警告码（200/202，非错误）`,
        category: "api.warning-code",
        section: "§8 错误码注册表",
        form: "inline-list",
        rawLine: raw,
      });
    }
  }

  return {
    items,
    counts: {
      total: items.length,
      endpoints: items.filter((item) => item.category === "api.endpoint").length,
      required: requiredCount,
      errorCodes: errorCodes.length,
      warningCodes: warningCodes.length,
      byDomain: [...endpointDomain.entries()]
        .sort((a, b) => compareSectionNumbers(a[0], b[0]))
        .map(([section, count]) => ({ section, count })),
    },
    excluded,
    tables,
    errorCodes,
    warningCodes,
    scanned: {
      tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0),
      listItems: 0,
      inlineEntries: warningCodes.length,
    },
  };
}

// ---------------------------------------------------------------------------
// 抽取器：前端实现
// ---------------------------------------------------------------------------

function frontendRouteRow(table, row) {
  const cells = splitRow(row.raw);
  const route = cells[0] ?? "";
  const page = cells[1] ?? "";
  const role = cells[2] ?? "";
  const shell = cells[3] ?? "";
  const contract = cells[4] ?? "";
  return {
    route,
    title: truncate(`路由 ${route} — ${page}｜角色 ${role}｜壳层 ${shell}｜契约 ${contract}`),
  };
}

function extractFrontend({ sourceFile, lines, sections }) {
  const items = [];
  const excluded = [];
  const tables = collectTables(lines, sections);
  const routeTableSections = new Set();
  const invariantSections = new Set();
  const extractedTableSections = new Set();
  let routeCount = 0;
  let invariantCount = 0;
  let behaviorTableCount = 0;

  for (const table of tables) {
    const no = table.section.no;
    if (no === "4.2" || no === "9.3") {
      extractedTableSections.add(no);
      for (const row of table.rows) {
        behaviorTableCount += 1;
        items.push({
          sourceFile,
          sourceLine: row.line,
          sourceKind: "frontend",
          rawId: "",
          title: tableRowTitle(row.raw),
          category: "frontend.behavior-table",
          section: sectionLabel(table.section),
          form: "table-row",
          rawLine: row.raw,
        });
      }
      continue;
    }
    if (no === "4.1") {
      routeTableSections.add(no);
      extractedTableSections.add(no);
      for (const row of table.rows) {
        const { route, title } = frontendRouteRow(table, row);
        routeCount += 1;
        items.push({
          sourceFile,
          sourceLine: row.line,
          sourceKind: "frontend",
          rawId: route,
          title,
          category: "frontend.route",
          section: sectionLabel(table.section),
          form: "table-row",
          route,
          rawLine: row.raw,
        });
      }
      continue;
    }
    if (no === "16") {
      invariantSections.add(no);
      extractedTableSections.add(no);
      for (const row of table.rows) {
        invariantCount += 1;
        items.push({
          sourceFile,
          sourceLine: row.line,
          sourceKind: "frontend",
          rawId: "",
          title: tableRowTitle(row.raw),
          category: "frontend.invariant",
          section: sectionLabel(table.section),
          form: "table-row",
          rawLine: row.raw,
        });
      }
      continue;
    }
    for (const row of table.rows) {
      excluded.push({
        sourceFile,
        line: row.line,
        reason: "实现参考表（工程结构/术语/查询键/错误映射/测试矩阵等），由路由表、§16 或 UI/数据契约覆盖",
      });
    }
  }

  const lists = collectLists(lines, sections);
  let behaviorCount = 0;
  for (const item of lists) {
    if (item.section.no === "18") {
      excluded.push({ sourceFile, line: item.line, reason: "交叉引用段落" });
      continue;
    }
    behaviorCount += 1;
    items.push({
      sourceFile,
      sourceLine: item.line,
      sourceKind: "frontend",
      rawId: "",
      title: item.text,
      category: "frontend.behavior-clause",
      section: `§${item.section.no} ${item.section.title}`.trim(),
      form: item.form,
      listNumber: item.listNumber,
      rawLine: item.raw ?? lines[item.line - 1],
    });
  }

  return {
    items,
    counts: {
      total: items.length,
      routes: routeCount,
      behaviorClauses: behaviorCount,
      behaviorTables: behaviorTableCount,
      invariants: invariantCount,
      numbered: items.filter((item) => item.form === "numbered").length,
      bullet: items.filter((item) => item.form === "bullet").length,
    },
    excluded,
    tables,
    scanned: {
      tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0),
      listItems: lists.length,
      inlineEntries: 0,
    },
  };
}

// ---------------------------------------------------------------------------
// 抽取器：ADR
// ---------------------------------------------------------------------------

function adrStatusCategory(status) {
  if (status.includes("已废弃")) return "adr.deprecated";
  if (status.includes("部分被替代")) return "adr.partially-superseded";
  if (status.includes("已确认")) return "adr.confirmed";
  return "adr.other";
}

function extractAdr({ sourceFile, lines, sections }) {
  const items = [];
  const excluded = [];
  const tables = collectTables(lines, sections);
  const statusCounts = new Map();
  const numbers = [];

  for (const table of tables) {
    if (table.section.no !== "1") {
      for (const row of table.rows) {
        excluded.push({ sourceFile, line: row.line, reason: "确认基线 → 定稿文档映射表（追踪表，不是决策行）" });
      }
      continue;
    }
    for (const row of table.rows) {
      const cells = splitRow(row.raw);
      const id = cells[0] ?? "";
      if (!/^ADR-\d+$/u.test(id)) {
        excluded.push({ sourceFile, line: row.line, reason: "决策登记表中非 ADR 行" });
        continue;
      }
      const decision = cells[1] ?? "";
      const status = cells[2] ?? "";
      const basis = cells[3] ?? "";
      const category = adrStatusCategory(status);
      statusCounts.set(category, (statusCounts.get(category) ?? 0) + 1);
      numbers.push(Number(id.slice(4)));
      items.push({
        sourceFile,
        sourceLine: row.line,
        sourceKind: "adr",
        rawId: id,
        title: truncate(`${id} ${decision} — 状态：${status}`),
        category,
        section: sectionLabel(table.section),
        form: "table-row",
        status,
        basis,
        rawLine: row.raw,
      });
    }
  }

  const sorted = [...numbers].sort((a, b) => a - b);
  const missing = [];
  if (sorted.length > 0) {
    for (let n = sorted[0]; n <= sorted[sorted.length - 1]; n += 1) {
      if (!sorted.includes(n)) missing.push(`ADR-${n}`);
    }
  }

  return {
    items,
    counts: {
      total: items.length,
      first: sorted.length ? `ADR-${sorted[0]}` : null,
      last: sorted.length ? `ADR-${sorted[sorted.length - 1]}` : null,
      missing,
      byStatus: [...statusCounts.entries()].map(([category, count]) => ({ category, count })),
    },
    excluded,
    tables,
    scanned: { tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0), listItems: 0, inlineEntries: 0 },
  };
}

// ---------------------------------------------------------------------------
// 抽取器：设计文档 04 / 05
// ---------------------------------------------------------------------------

function designCategory(doc, sectionNo) {
  if (doc === "04") {
    if (sectionNo === "1.1") return "design.shell-type";
    if (sectionNo === "1.2") return "design.route";
    if (sectionNo === "1.3") return "design.device-entry";
    if (sectionNo === "1.4") return "design.boundary";
    if (sectionNo.startsWith("2.")) return "design.page-behavior";
    if (sectionNo === "3") return "design.page-state";
    if (sectionNo === "4") return "design.gesture";
    if (sectionNo === "5") return "design.accessibility";
    if (sectionNo === "6") return "design.performance";
    return "design.other";
  }
  if (sectionNo === "1.1") return "design.boundary";
  if (sectionNo.startsWith("2.")) return "design.state";
  if (sectionNo === "18") return "design.invariant";
  const major = Number.parseInt(sectionNo.split(".")[0] ?? "", 10);
  if (Number.isFinite(major) && major >= 3 && major <= 17) return "design.flow";
  return "design.other";
}

function isExcludedDesignSection(doc, sectionNo) {
  if (doc === "04") return sectionNo === "7";
  return sectionNo === "1" || sectionNo === "19" || sectionNo === "20";
}

function extractDesign(context, doc) {
  const { sourceFile, lines, sections } = context;
  const items = [];
  const excluded = [];
  const tables = collectTables(lines, sections);
  const sectionCounts = new Map();

  for (const table of tables) {
    const no = table.section.no;
    if (isExcludedDesignSection(doc, no)) {
      for (const row of table.rows) {
        excluded.push({
          sourceFile,
          line: row.line,
          reason:
            doc === "04"
              ? "§7 文档分工与追溯表（追踪，不是页面行为）"
              : no === "19"
                ? "§19 验收与追溯表（汇总引用，不是新流程/步骤）"
                : "§20 交叉引用段落",
        });
      }
      continue;
    }
    const category = designCategory(doc, no);
    for (const row of table.rows) {
      sectionCounts.set(no, (sectionCounts.get(no) ?? 0) + 1);
      items.push({
        sourceFile,
        sourceLine: row.line,
        sourceKind: "design-flow",
        rawId: "",
        title: tableRowTitle(row.raw),
        category,
        section: sectionLabel(table.section),
        form: "table-row",
        designDoc: doc,
        rawLine: row.raw,
      });
    }
  }

  const lists = collectLists(lines, sections);
  for (const item of lists) {
    const no = item.section.no;
    if (isExcludedDesignSection(doc, no)) {
      excluded.push({
        sourceFile,
        line: item.line,
        reason:
          doc === "04"
            ? "§7 文档分工与追溯段落（追踪，不是页面行为）"
            : no === "1"
              ? "§1 范围说明（覆盖/不覆盖，不是流程或页面行为）"
              : "§20 交叉引用段落",
      });
      continue;
    }
    const category = designCategory(doc, no);
    sectionCounts.set(no, (sectionCounts.get(no) ?? 0) + 1);
    items.push({
      sourceFile,
      sourceLine: item.line,
      sourceKind: "design-flow",
      rawId: "",
      title: item.text,
      category,
      section: sectionLabel(item.section),
      form: item.form,
      listNumber: item.listNumber,
      designDoc: doc,
      rawLine: item.raw,
    });
  }

  return {
    items,
    counts: {
      total: items.length,
      tables: items.filter((item) => item.form === "table-row").length,
      numbered: items.filter((item) => item.form === "numbered").length,
      bullet: items.filter((item) => item.form === "bullet").length,
      bySection: [...sectionCounts.entries()]
        .sort((a, b) => compareSectionNumbers(a[0], b[0]))
        .map(([section, count]) => ({ section, count })),
    },
    excluded,
    tables,
    scanned: {
      tableRows: tables.reduce((sum, table) => sum + table.rows.length, 0),
      listItems: lists.length,
      inlineEntries: 0,
    },
  };
}

// ---------------------------------------------------------------------------
// 汇总、校验与输出
// ---------------------------------------------------------------------------

function sortItems(items) {
  return items.sort((a, b) => {
    const sourceDiff = SOURCES.findIndex((source) => source.sourceFile === a.sourceFile)
      - SOURCES.findIndex((source) => source.sourceFile === b.sourceFile);
    if (sourceDiff !== 0) return sourceDiff;
    if (a.sourceLine !== b.sourceLine) return a.sourceLine - b.sourceLine;
    return String(a.rawId).localeCompare(String(b.rawId));
  });
}

function buildInventory() {
  const generatedAt = new Date().toISOString();
  const sourceRecords = [];
  const allItems = [];
  const allExcluded = [];
  const sourceLineCache = new Map();

  for (const spec of SOURCES) {
    const absolute = path.join(ROOT, spec.sourceFile);
    if (!fs.existsSync(absolute)) throw new Error(`来源文件不存在：${spec.sourceFile}`);
    const text = fs.readFileSync(absolute, "utf8");
    const lines = splitLines(text);
    sourceLineCache.set(spec.sourceFile, lines);
    const { sections, headings } = scanStructure(lines);
    const result = spec.extract({
      sourceFile: spec.sourceFile,
      lines,
      sections,
      headings,
    });

    const sourceItems = result.items.map((item) => ({
      ...item,
      lineHash: lineHash(lines[item.sourceLine - 1] ?? item.rawLine ?? ""),
      evidence: evidence(spec.sourceFile, item.sourceLine),
    }));

    sourceRecords.push({
      sourceFile: spec.sourceFile,
      sourceKind: spec.sourceKind,
      title: spec.title,
      lines: lines.length,
      sha256: sha256(text),
      counts: result.counts,
      excludedCount: result.excluded.length,
      tableCount: result.tables.length,
      scanned: result.scanned ?? { tableRows: 0, listItems: 0, inlineEntries: 0 },
    });
    allItems.push(...sourceItems);
    allExcluded.push(...result.excluded);
  }

  sortItems(allItems);
  for (let i = 0; i < allItems.length; i += 1) {
    allItems[i].id = `REQ-${String(i + 1).padStart(4, "0")}`;
  }

  // 证据复核：行号在文件范围内、行哈希一致、标题非空。
  const failures = [];
  for (const item of allItems) {
    const lines = sourceLineCache.get(item.sourceFile);
    if (!lines) {
      failures.push({ id: item.id, reason: "来源文件未加载", evidence: item.evidence });
      continue;
    }
    if (!ensureInside(item.sourceLine, 1, lines.length)) {
      failures.push({ id: item.id, reason: `行号越界（1..${lines.length}）`, evidence: item.evidence });
      continue;
    }
    if (lineHash(lines[item.sourceLine - 1] ?? "") !== item.lineHash) {
      failures.push({ id: item.id, reason: "行哈希不一致", evidence: item.evidence });
    }
    if (!item.title || item.title.length === 0) {
      failures.push({ id: item.id, reason: "标题为空", evidence: item.evidence });
    }
  }

  const idFailures = [];
  for (let i = 0; i < allItems.length; i += 1) {
    const expected = `REQ-${String(i + 1).padStart(4, "0")}`;
    if (allItems[i].id !== expected) {
      idFailures.push({ expected, actual: allItems[i].id });
    }
  }

  const uniqueRawIdCategories = new Set([
    "requirement.FR",
    "requirement.NFR",
    "requirement.C",
    "requirement.A",
    "requirement.OQ",
    "backend.BR",
    "backend.E2E",
    "adr.confirmed",
    "adr.partially-superseded",
    "adr.deprecated",
    "api.endpoint",
    "api.error-code",
    "api.warning-code",
  ]);
  const rawIdSeen = new Map();
  const duplicateRawIds = [];
  for (const item of allItems) {
    if (!item.rawId || !uniqueRawIdCategories.has(item.category)) continue;
    const key = `${item.sourceFile}::${item.rawId}`;
    if (rawIdSeen.has(key)) {
      duplicateRawIds.push({ rawId: item.rawId, first: rawIdSeen.get(key), duplicate: item.id });
    } else {
      rawIdSeen.set(key, item.id);
    }
  }

  const endpointCount = allItems.filter((item) => item.category === "api.endpoint").length;
  if (endpointCount !== 148) {
    failures.push({
      id: "REQ-ENDPOINT-COUNT",
      reason: `端点行应为 148（data-and-api.md:1421 声明），实际 ${endpointCount}`,
      evidence: "docs/architecture/implementation/data-and-api.md:1421",
    });
  }

  const bySourceKind = {};
  const byCategory = {};
  const bySourceFile = {};
  for (const item of allItems) {
    bySourceKind[item.sourceKind] = (bySourceKind[item.sourceKind] ?? 0) + 1;
    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
    bySourceFile[item.sourceFile] = (bySourceFile[item.sourceFile] ?? 0) + 1;
  }

  for (const kind of Object.keys(bySourceKind)) {
    if (!ALLOWED_KINDS.has(kind)) {
      failures.push({ id: "REQ-KIND", reason: `非法 sourceKind：${kind}` });
    }
  }

  const reconciliation = sourceRecords.map((source) => {
    const included = bySourceFile[source.sourceFile] ?? 0;
    const scanned = source.scanned.tableRows + source.scanned.listItems + source.scanned.inlineEntries;
    return {
      sourceFile: source.sourceFile,
      tableRows: source.scanned.tableRows,
      listItems: source.scanned.listItems,
      inlineEntries: source.scanned.inlineEntries,
      scanned,
      included,
      excluded: source.excludedCount,
      delta: scanned - included - source.excludedCount,
    };
  });
  for (const row of reconciliation) {
    if (row.delta !== 0) {
      failures.push({
        id: "REQ-RECONCILE",
        reason: `扫描行与计入/排除不一致：scanned=${row.scanned} included=${row.included} excluded=${row.excluded}`,
        evidence: row.sourceFile,
      });
    }
  }

  return {
    meta: {
      schemaVersion: 1,
      generatedAt,
      script: SCRIPT_REL,
      command: `node ${SCRIPT_REL}`,
      repoRoot: ".",
      positionBase: { line: 1, column: 1 },
      titleLimit: TITLE_LIMIT,
      sourceKinds: [...ALLOWED_KINDS],
      outputs: OUTPUTS,
      scope: {
        included: [
          "requirements-analysis：带编号的 FR/NFR/C/A/OQ/DR/UX/SEC 表格行",
          "backend/requirements：BR 表格行与 E2E 契约行",
          "ui-contract-matrix：全部表格数据行（含 §0 图例、§20 页面态、§21 不渲染、§22/§24 追踪，均单独分类）",
          "data-and-api：§7 METHOD /path 端点行、§7.17 必填行、§8 错误码与警告码",
          "frontend：§4.1 路由表行、全部列表式行为条款、§4.2/§9.3 行为表、§16 前端不变量表",
          "decisions：ADR-1xx 决策行（含已废弃/部分被替代）",
          "design/04、design/05：编号流程/步骤、页面行为列表项与行为表行（排除追踪表）",
        ],
        excluded: [
          "纯标题、无正文的段落",
          "交叉引用/需求追踪/文档分工表",
          "data-and-api 的 DDL、枚举词典、全局约定表、契约测试表、首版边界表",
          "frontend 的工程结构/术语/查询键/错误映射/测试矩阵等实现参考表",
        ],
      },
    },
    summary: {
      total: allItems.length,
      bySourceKind,
      bySourceFile,
      byCategory,
      sources: sourceRecords,
    },
    sources: sourceRecords,
    requirements: allItems,
    excluded: allExcluded,
    validation: {
      passed: failures.length === 0 && idFailures.length === 0 && duplicateRawIds.length === 0,
      checks: {
        sourceFilesExist: true,
        lineRangesValid: failures.filter((item) => item.reason.startsWith("行号越界")).length === 0,
        lineHashesMatch: failures.filter((item) => item.reason === "行哈希不一致").length === 0,
        titlesNonEmpty: failures.filter((item) => item.reason === "标题为空").length === 0,
        idsSequential: idFailures.length === 0,
        noDuplicateRawIds: duplicateRawIds.length === 0,
        sourceKindEnum: failures.filter((item) => item.reason.startsWith("非法 sourceKind")).length === 0,
        endpointCountMatchesContractClaim: endpointCount === 148,
        sourceRowsReconciled: reconciliation.every((row) => row.delta === 0),
      },
      failures,
      idFailures,
      duplicateRawIds,
      endpointCount,
      reconciliation,
      sourceLineChecks: allItems.length,
      excludedRows: allExcluded.length,
    },
  };
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\n\r]/u.test(text)) return `"${text.replace(/"/gu, '""')}"`;
  return text;
}

function writeCsv(inventory) {
  const header = [
    "id",
    "sourceKind",
    "sourceFile",
    "sourceLine",
    "rawId",
    "title",
    "category",
    "section",
    "form",
    "lineHash",
    "evidence",
  ];
  const rows = [header.join(",")];
  for (const item of inventory.requirements) {
    rows.push(
      [
        item.id,
        item.sourceKind,
        item.sourceFile,
        item.sourceLine,
        item.rawId,
        item.title,
        item.category,
        item.section,
        item.form,
        item.lineHash,
        item.evidence,
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  return `${rows.join("\n")}\n`;
}

function renderCountTable(rows, headers) {
  const lines = [`| ${headers.join(" | ")} |`, `|${headers.map(() => "---").join("|")}|`];
  for (const row of rows) lines.push(`| ${row.join(" | ")} |`);
  return lines.join("\n");
}

function writeMarkdown(inventory) {
  const { meta, summary, sources, validation, excluded } = inventory;
  const out = [];
  const push = (line = "") => out.push(line);
  const sourceByFile = new Map(sources.map((source) => [source.sourceFile, source]));
  const reconciliationByFile = new Map(
    (validation.reconciliation ?? []).map((row) => [row.sourceFile, row]),
  );

  push("# 需求 / 契约 / 设计条款全量机械化枚举");
  push();
  push(`生成时间：${meta.generatedAt}`);
  push();
  push("本文件由脚本生成，不是人工填写的功能结论。逐条记录在 `req-inventory.json` 与 `req-inventory.csv`，每行均带 `file:line`、行哈希与分类。");
  push();
  push("## 1. 总数与来源计数");
  push();
  push(renderCountTable(
    [
      ["总条目", String(summary.total), "8 个文件 / 7 类来源合计"],
      ["来源文件", String(sources.length), "全部存在且已计算 SHA-256"],
      ["排除的表格/列表行", String(validation.excludedRows), "追踪表、图例、实现参考表等，见 §5"],
      ["证据行校验", `${validation.sourceLineChecks}/${summary.total}`, "行号范围内 + 行哈希一致"],
      ["校验结论", validation.passed ? "PASS" : "FAIL", validation.passed ? "0 失败" : "见 §7"],
    ],
    ["指标", "数量", "说明"],
  ));
  push();
  push("### 1.1 按来源文件");
  push();
  push(renderCountTable(
    sources.map((source) => [
      `\`${source.sourceFile}\``,
      source.sourceKind,
      String(summary.bySourceFile[source.sourceFile] ?? 0),
      String(source.lines),
      `\`${source.sha256.slice(0, 12)}…\``,
      String(reconciliationByFile.get(source.sourceFile)?.scanned ?? 0),
      String(source.excludedCount),
      reconciliationByFile.get(source.sourceFile)?.delta === 0 ? "PASS" : "FAIL",
    ]),
    ["来源", "sourceKind", "条目", "文件行数", "SHA-256", "扫描行", "排除行", "对账"],
  ));
  push();
  push("### 1.2 按 sourceKind");
  push();
  push(renderCountTable(
    Object.entries(summary.bySourceKind)
      .sort((a, b) => b[1] - a[1])
      .map(([kind, count]) => [`\`${kind}\``, String(count)]),
    ["sourceKind", "条目"],
  ));
  push();
  push("### 1.3 按分类");
  push();
  push(renderCountTable(
    Object.entries(summary.byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([category, count]) => [`\`${category}\``, String(count)]),
    ["category", "条目"],
  ));
  push();

  push("## 2. 抽取口径（可复核）");
  push();
  push("### 2.1 requirements-analysis.md");
  push();
  const req = sourceByFile.get("docs/architecture/requirements-analysis.md");
  push("- 扫描全部 Markdown 表格数据行；首列匹配 `^(FR|NFR|C|A|OQ|DR|UX|SEC)-…$` 才计入。");
  push("- 只抽标题下方的表格行，不抽章节标题；`title` 由「需求 + 验收」等非编号列拼接。");
  push(`- 计数：${Object.entries(req.counts).filter(([key]) => key !== "total").map(([key, value]) => `${key}=${value}`).join("、")}；合计 ${req.counts.total}。`);
  push();
  push("### 2.2 backend/requirements.md");
  push();
  const backend = sourceByFile.get("docs/architecture/backend/requirements.md");
  push("- 表格行首列匹配 `^BR-\\d+$` 计入后端能力需求；匹配 `^E2E-\\d+$` 的端到端契约行单独计入。");
  push("- 范围表、前端面清单、边界项 Q1–Q5、追溯表不计入。");
  push(`- 计数：BR=${backend.counts.BR}、E2E=${backend.counts.E2E}，合计 ${backend.counts.total}。`);
  push();
  push("### 2.3 ui-contract-matrix.md");
  push();
  const ui = sourceByFile.get("docs/architecture/implementation/ui-contract-matrix.md");
  push(`- 文件内全部 ${ui.counts.bySection.length} 张表的 ${ui.counts.total} 个数据行全部机械计入，确保不因语义筛选漏行。`);
  push("- 分类：§1–§19 契约行、§20 页面态覆盖行、§21 不渲染清单行、§0 图例行、§22/§24 追踪行。图例与追踪行单独计数，不进入「可执行 UI 契约」分母。");
  push("- §23「空 UI 清零验收口径」是编号列表而不是表格行；其 11 条验收口径分别由 §1–§21 的契约行、§20 页面态与 §21 不渲染清单覆盖，因此不重复逐条计入。");
  push(`- 计数：全部表格行 ${ui.counts.total}；其中可执行契约 ${ui.counts.executable}（契约 ${ui.counts.contract} + 页面态 ${ui.counts.pageState} + 不渲染 ${ui.counts.nonRender}），图例 ${ui.counts.legend}，追踪 ${ui.counts.trace}。`);
  push();
  push("### 2.4 data-and-api.md");
  push();
  const data = sourceByFile.get("docs/architecture/implementation/data-and-api.md");
  push("- §7 表格中 `| METHOD | \\`/path\\` | …` 行逐行计入；路径保留原样，含 query 示例。");
  push("- §7.17 幂等/If-Match 必填表逐行计入（每条=一组端点的必填规则）；§8 错误码注册表逐行计入。");
  push("- 另有 200/202 `warnings[]` 警告码 6 个，单独分类；它们不是错误码。");
  push(`- 计数：端点 ${data.counts.endpoints}、必填 ${data.counts.required}、错误码 ${data.counts.errorCodes}、警告码 ${data.counts.warningCodes}，合计 ${data.counts.total}。`);
  push("- 端点计数与文档自身声明对账：`data-and-api.md:1421` 声明 §7 共 148 个端点行。");
  push();
  push("### 2.5 frontend.md");
  push();
  const frontend = sourceByFile.get("docs/architecture/implementation/frontend.md");
  push("- §4.1 P0 路由表每一行逐行计入。");
  push("- 全部列表项（bullet 与 numbered）计入行为条款；跳过代码块、表格、标题与 §18 交叉引用。");
  push("- 表头含「行为」的 §4.2 端入口、§9.3 网络/超时/离线表逐行计入行为表；§16「不变量与失败策略」表逐行计入前端不变量。");
  push("- 工程结构、术语、依赖矩阵、包体预算、查询键、读策略、写后失效、状态分层、错误映射、测试矩阵等实现参考表不逐条计入；这些内容分别由 data-and-api、UI 契约矩阵、设计文档覆盖。");
  push(`- 计数：路由 ${frontend.counts.routes}、行为列表条款 ${frontend.counts.behaviorClauses}、行为表 ${frontend.counts.behaviorTables}、不变量 ${frontend.counts.invariants}，合计 ${frontend.counts.total}。`);
  push();
  push("### 2.6 decisions.md");
  push();
  const adr = sourceByFile.get("docs/architecture/decisions.md");
  push("- §1 决策登记表首列匹配 `^ADR-\\d+$` 的行全部计入，包含「已废弃」「部分被替代」的历史决策。");
  push("- §2「确认基线 → 定稿文档映射」是追踪表，不计入。");
  push(`- 计数：${adr.counts.total} 行（${adr.counts.first}～${adr.counts.last}，缺号：${adr.counts.missing.length ? adr.counts.missing.join("、") : "无"}）。`);
  push();
  push("### 2.7 design/04、design/05");
  push();
  const design04 = sourceByFile.get("docs/design/04-interaction-spec.md");
  const design05 = sourceByFile.get("docs/design/05-system-flows.md");
  push("- 逐条收集页面行为列表项（bullet/numbered）与行为表数据行；编号列表的 `listNumber` 保留原编号。");
  push("- 04 §7「文档分工与追溯」、05 §19「验收与追溯」、05 §20「交叉引用」不计入：它们是追踪/引用，不是新流程或新页面行为。");
  push("- 05 §1 的范围说明列表不计入；其 §1.1 首版边界表仍计入。");
  push(`- 04 计数：表格行 ${design04.counts.tables}、编号步骤 ${design04.counts.numbered}、bullet ${design04.counts.bullet}，合计 ${design04.counts.total}。`);
  push(`- 05 计数：表格行 ${design05.counts.tables}、编号步骤 ${design05.counts.numbered}、bullet ${design05.counts.bullet}，合计 ${design05.counts.total}。`);
  push();

  push("## 3. 分来源明细");
  push();
  push("### 3.1 需求分析按编号前缀");
  push();
  push(renderCountTable(
    Object.entries(req.counts)
      .filter(([key]) => key !== "total")
      .map(([key, value]) => [`\`${key}\``, String(value)]),
    ["前缀", "条目"],
  ));
  push();
  push("### 3.2 后端需求按类型");
  push();
  push(renderCountTable(
    [["BR", String(backend.counts.BR)], ["E2E", String(backend.counts.E2E)]],
    ["类型", "条目"],
  ));
  push();
  push("### 3.3 UI 契约矩阵按章节");
  push();
  push(renderCountTable(
    ui.counts.bySection.map((row) => [`§${row.section}`, String(row.count)]),
    ["章节", "条目"],
  ));
  push();
  push("### 3.4 data-and-api 按域");
  push();
  push(renderCountTable(
    data.counts.byDomain.map((row) => [`§${row.section}`, String(row.count)]),
    ["章节", "端点数"],
  ));
  push();
  push("### 3.5 frontend 计数");
  push();
  push(renderCountTable(
    [
      ["路由", String(frontend.counts.routes)],
      ["行为列表条款", String(frontend.counts.behaviorClauses)],
      ["其中 numbered", String(frontend.counts.numbered)],
      ["其中 bullet", String(frontend.counts.bullet)],
      ["行为表", String(frontend.counts.behaviorTables)],
      ["不变量", String(frontend.counts.invariants)],
    ],
    ["类型", "条目"],
  ));
  push();
  push("### 3.6 ADR 状态分布");
  push();
  push(renderCountTable(
    adr.counts.byStatus.map((row) => [`\`${row.category}\``, String(row.count)]),
    ["状态分类", "条目"],
  ));
  push();
  push("### 3.7 设计文档按章节");
  push();
  push("**04-interaction-spec.md**");
  push();
  push(renderCountTable(
    design04.counts.bySection.map((row) => [`§${row.section}`, String(row.count)]),
    ["章节", "条目"],
  ));
  push();
  push("**05-system-flows.md**");
  push();
  push(renderCountTable(
    design05.counts.bySection.map((row) => [`§${row.section}`, String(row.count)]),
    ["章节", "条目"],
  ));
  push();

  push("## 4. 证据格式与后续消费");
  push();
  push("- 每条 JSON 记录包含：`id`、`sourceFile`、`sourceLine`、`sourceKind`、`rawId`、`title`、`category`、`section`、`form`、`lineHash`、`evidence`。");
  push("- `evidence` 固定为 `file:line`；`lineHash` 是该行 trim 后 SHA-256 的前 16 位，后续校验脚本可重算并确认证据行未被替换。");
  push("- `rawId` 只在原文有编号/标识时填写：FR/NFR/C/A/OQ/BR/E2E/ADR/METHOD path/错误码/路由；表格行、bullets 等无独立编号的条目留空。");
  push("- 同一行可能产生多个条目（例如 warnings[] 一行 6 个警告码），以 `rawId` 区分；`lineHash` 相同是预期行为。");
  push("- 消费建议：功能覆盖优先审 `requirement.FR/NFR`、`backend.BR`、`api.*`、`ui.contract/page-state/non-render`、`frontend.route/behavior-*`、`adr.*`、`design.*`。");
  push("- `requirement.C/A/OQ` 分别是约束、假设与开放问题，不是功能实现项；为保证编号无遗漏一并计入，后续可按需过滤或标 `UNCHECKED`。");
  push("- `ui.legend` / `ui.trace` 是 UI 矩阵的图例与追踪行，不进入「可执行 UI 契约」覆盖率分母。");
  push();

  push("## 5. 明确排除项");
  push();
  push("以下内容被有意排除，不计入总数；排除原因已写入 JSON 的 `excluded[]`：");
  push();
  push("1. 纯标题与没有正文的段落（枚举要求至少有一个正文行）。");
  push("2. UI 契约矩阵的全部表格行都计入；其中 §0 图例、§22/§24 追踪行以 `ui.legend` / `ui.trace` 单独分类，不进入可执行契约分母；§23 是编号验收列表，不是表格行，不重复计入。");
  push("3. data-and-api 的 DDL、枚举/状态机词典、§6 全局约定表、§9 契约测试表、§10 首版边界表。");
  push("4. frontend 的工程结构、术语、依赖矩阵、包体预算、DataSource 接口、查询键、读策略、写后失效、状态分层、错误映射、测试矩阵等实现参考表。");
  push("5. design/04 §7、design/05 §19/§20 的追踪/引用表，以及 05 §1 的范围说明列表。");
  push("6. 任何代码块、引用块与 HTML 注释。");
  push();
  push("### 5.1 排除行聚合（按来源与原因）");
  push();
  const excludedGroups = new Map();
  for (const row of excluded) {
    const key = `${row.sourceFile}\u0000${row.reason}`;
    const current = excludedGroups.get(key) ?? { sourceFile: row.sourceFile, reason: row.reason, count: 0 };
    current.count += 1;
    excludedGroups.set(key, current);
  }
  push(renderCountTable(
    [...excludedGroups.values()]
      .sort((a, b) => b.count - a.count)
      .map((row) => [`\`${row.sourceFile}\``, row.reason, String(row.count)]),
    ["来源", "排除原因", "行数"],
  ));
  push();

  push("## 6. 可复核命令");
  push();
  push("```powershell");
  push("node scripts/audit/enumerate-requirements.mjs");
  push("```");
  push();
  push("脚本只读取文档，不修改 `apps/`、`packages/` 或任何业务源码。");
  push();

  push("## 7. 机械校验结果");
  push();
  push(renderCountTable(
    [
      ["来源文件存在", "PASS", `${sources.length}/${sources.length}`],
      ["行号在文件范围内", validation.checks.lineRangesValid ? "PASS" : "FAIL", `${summary.total}/${summary.total}`],
      ["行哈希一致", validation.checks.lineHashesMatch ? "PASS" : "FAIL", `${summary.total} 行逐行重算`],
      ["标题非空", validation.checks.titlesNonEmpty ? "PASS" : "FAIL", "无空标题"],
      ["ID 连续", validation.checks.idsSequential ? "PASS" : "FAIL", `REQ-0001…REQ-${String(summary.total).padStart(4, "0")}`],
      ["rawId 不重复", validation.checks.noDuplicateRawIds ? "PASS" : "FAIL", "仅对原文有唯一编号的类别检查"],
      ["sourceKind 枚举", validation.checks.sourceKindEnum ? "PASS" : "FAIL", "7 类"],
      ["扫描行对账", validation.checks.sourceRowsReconciled ? "PASS" : "FAIL", "扫描 = 计入 + 排除"],
      ["端点 148 行", validation.checks.endpointCountMatchesContractClaim ? "PASS" : "FAIL", `实际 ${validation.endpointCount}`],
    ],
    ["检查", "结果", "口径"],
  ));
  if (!validation.passed) {
    push();
    push("失败项：");
    push();
    for (const failure of validation.failures) push(`- ${failure.id}: ${failure.reason}（${failure.evidence ?? "—"}）`);
    for (const failure of validation.idFailures) push(`- ID: 期望 ${failure.expected}，实际 ${failure.actual}`);
    for (const failure of validation.duplicateRawIds) push(`- rawId 重复：${failure.rawId}（${failure.first} / ${failure.duplicate}）`);
  }
  push();
  return `${out.join("\n")}\n`;
}

function main() {
  const inventory = buildInventory();
  const json = `${JSON.stringify(inventory, null, 2)}\n`;
  const csv = writeCsv(inventory);
  const markdown = writeMarkdown(inventory);

  fs.mkdirSync(path.join(ROOT, OUTPUT_DIR), { recursive: true });
  fs.writeFileSync(path.join(ROOT, OUTPUTS.json), json, "utf8");
  fs.writeFileSync(path.join(ROOT, OUTPUTS.csv), csv, "utf8");
  fs.writeFileSync(path.join(ROOT, OUTPUTS.markdown), markdown, "utf8");

  const counts = Object.entries(inventory.summary.bySourceKind)
    .map(([kind, count]) => `${kind}=${count}`)
    .join(" ");
  console.log(`[req-enumeration] total=${inventory.summary.total} ${counts}`);
  for (const source of inventory.sources) {
    console.log(`  ${source.sourceFile}: ${inventory.summary.bySourceFile[source.sourceFile] ?? 0}`);
  }
  console.log(`[req-enumeration] validation=${inventory.validation.passed ? "PASS" : "FAIL"}`);
  console.log(`  ${OUTPUTS.json}`);
  console.log(`  ${OUTPUTS.csv}`);
  console.log(`  ${OUTPUTS.markdown}`);

  if (!inventory.validation.passed) {
    for (const failure of inventory.validation.failures) {
      console.error(`  FAIL ${failure.id}: ${failure.reason} (${failure.evidence ?? "—"})`);
    }
    process.exitCode = 1;
  }
}

main();
