#!/usr/bin/env node
/**
 * 组件准入硬规则（默认拒绝）与评审文档机器校验。
 *
 * 职责：把「任何新增组件必须经独立对抗评审 + Lead 批准才能进入 UI 库」落成可执行规则：
 * - 覆盖检查：共享四目录与 `features/*\/components/**` 内所有组件文件必须属于
 *   「存量基线快照」或「准入记录（共享/领域组合/未准入待合并）」之一；
 * - 审批检查：非存量记录必须有 canonical/domain-composition/deprecated/pending-merge
 *   状态、Lead 批准、可解析的独立评审文档（评审人 != 作者）、组件级裁决；
 * - 收敛检查：单消费视觉 canonical 拒绝、同角色/同名/同目录同名 canonical 冲突拒绝；
 * - 冻结检查：deprecated 与 pending-merge 组件不得被清单外文件新消费；
 * - 领域组合检查：单一 feature、只组合已登记能力、视觉只落本 feature 自有样式、
 *   禁止反向依赖 `components/screens/**`；
 * - 迁移检查：`replaces` 目标必须已废弃或已删除，废弃组件必须有迁移/复评说明。
 * 另含 `--selftest` 使用的内存夹具，验证每条规则能命中且不误伤。
 *
 * 边界：不扫描页面（`screens/**`）与页面级视觉模块的 DIY；不做视觉正确性判断；
 * 不修改业务代码；不读取网络。存量基线快照只豁免「历史既有」组件，不放宽结构规则。
 *
 * 依赖方向：Node 内置模块 + `component-registry.mjs`（存量能力族/导出/扫描）+
 * `component-admission-data.mjs`（回溯审批/领域组合/待合并数据）；禁止依赖 React、
 * 业务运行时或 CI 入口。
 *
 * 关键不变量：
 * - 规则 id 稳定（REG-06…REG-13），违规 key 只由文件/导出/规则推导，供报告与测试断言；
 * - 评审文档解析是纯字符串函数；文件存在性通过注入的 `readText`/`fileExists` 判定，
 *   便于自检夹具与未来接入其他仓库根；
 * - 快照缺失不表示「全部放行」，而是直接 REG-06 失败。
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  extractComponentExports,
  SHARED_COMPONENT_DIRS,
  SHARED_COMPONENT_NAMES,
  SHARED_COMPONENT_RECORDS,
} from "./component-registry.mjs";
import {
  ADMISSION_APPROVER,
  ADMISSION_DOC_PATH,
  ADMISSION_REVIEWED_FILES,
  ADMISSION_SNAPSHOT_PATH,
  ADMISSION_VERDICTS,
  DOMAIN_ADMISSION_STATUS,
  DOMAIN_COMPOSITIONS,
  GRANDFATHER_REVIEW_REF,
  PENDING_MERGES,
  SHARED_ADMISSION_STATUS,
  VISUAL_OWNERSHIP,
} from "./component-admission-data.mjs";

/** 组件准入规则 id（REG-06 起；REG-01…05 是注册表结构规则，见 component-registry.mjs）。 */
export const ADMISSION_RULES = Object.freeze({
  /** 新组件文件/导出既不在存量基线、也没有准入记录（未审批即出现）。 */
  UNREGISTERED: "REG-06",
  /** 准入记录缺字段、批准人不是 Lead、申报消费方不存在/未真实引用。 */
  METADATA: "REG-07",
  /** 评审引用缺失/文档无法解析/自审/批准角色不符/组件级裁决不符。 */
  REVIEW: "REG-08",
  /** canonical 组件拥有视觉却只有 1 个真实消费场景（应降级为领域组合或合并）。 */
  SINGLE_CONSUMER_VISUAL: "REG-09",
  /** 新增 canonical 与既有 canonical 同角色（命名/导出/目录）且未声明 replaces。 */
  ROLE_COLLISION: "REG-10",
  /** deprecated / pending-merge 组件被冻结清单外的文件新消费。 */
  CONSUMPTION_FREEZE: "REG-11",
  /** 领域组合越界：自写视觉、跨 feature 视觉、反向依赖页面视觉模块、组合未登记能力。 */
  DOMAIN_BOUNDARY: "REG-12",
  /** 迁移闭环缺失：replaces 指向仍生效的 canonical，或废弃组件没有迁移/复评说明。 */
  MIGRATION: "REG-13",
});

/** 评审文档机器头与组件级裁决的正则（格式由 docs/progress/component-proposals 模板固定）。 */
const REVIEW_HEADER_RE = /<!--\s*admission-review:([\s\S]*?)-->/u;
const REVIEW_VERDICT_RE = /<!--\s*admission-verdict:\s*component=([^;>\n]+);\s*verdict=([a-z-]+)\s*-->/gu;

/** 组件内联视觉 style 的粗判（视觉属性名 + 冒号）。 */
const INLINE_VISUAL_STYLE_RE = /style\s*=\s*\{\{[^}]*\b(?:color|background|backgroundColor|fontSize|fontWeight|padding|margin|gap|borderRadius|boxShadow|filter)\s*:/u;

/** 角色名词：同类角色冲突检测的命名后缀集合（与能力族配合使用）。 */
const ROLE_NOUNS = new Set([
  "button",
  "card",
  "row",
  "dock",
  "bar",
  "sheet",
  "field",
  "stage",
  "stack",
  "grid",
  "outline",
  "header",
  "panel",
  "badge",
  "toolbar",
  "chip",
]);

/**
 * 读取仓库内文本；失败返回 null（调用方按违规处理，不抛异常中断整轮门禁）。
 *
 * @param {string} filePath 绝对路径。
 * @returns {string | null} 文本或 null。
 */
function readTextOrNull(filePath) {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * 判断路径是否是出口文件（`index.ts`/`index.tsx`），消费方审计时不计入真实场景。
 *
 * @param {string} relativeFile 相对 web src 的 POSIX 路径。
 * @returns {boolean} 出口文件返回 true。
 */
export function isBarrelFile(relativeFile) {
  const base = path.posix.basename(relativeFile);
  return base === "index.ts" || base === "index.tsx";
}

/**
 * 判断是否测试文件。
 *
 * @param {string} file 文件名。
 * @returns {boolean} 测试文件返回 true。
 */
function isTestFile(file) {
  return /\.(?:test|spec)\.(?:ts|tsx)$/u.test(file);
}

/**
 * 扫描 `features/<feature>/components/**` 下的组件文件与导出。
 *
 * 约定：组件目录只扫描 `.tsx`（排除测试），只保留有 React 组件导出的文件；feature 根目录
 * 下的页面/逻辑文件不在准入范围（由页面级 TSX 规则负责）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{file: string, exports: string[]}>} 组件清单（按文件排序）。
 */
export function scanFeatureComponents(webSrc) {
  const found = [];
  const featuresDir = path.join(webSrc, "features");
  let features;
  try {
    features = readdirSync(featuresDir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const featureEntry of features) {
    if (!featureEntry.isDirectory()) continue;
    const feature = featureEntry.name;
    const componentsDir = path.join(featuresDir, feature, "components");
    try {
      readdirSync(componentsDir, { withFileTypes: true });
    } catch {
      continue;
    }
    /** 递归收集组件文件。 */
    const walk = (absoluteDir, relativeDir) => {
      for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
        const absolute = path.join(absoluteDir, entry.name);
        const relative = relativeDir.length > 0 ? `${relativeDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(absolute, relative);
        } else if (entry.name.endsWith(".tsx") && !isTestFile(entry.name)) {
          const text = readFileSync(absolute, "utf8");
          const exports = extractComponentExports(text);
          if (exports.length > 0) {
            found.push({ file: `features/${feature}/components/${relative}`, exports });
          }
        }
      }
    };
    walk(componentsDir, "");
  }
  return found.sort((left, right) => left.file.localeCompare(right.file));
}

/**
 * 扫描准入范围内的全部组件（共享四目录 + feature 组件目录）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{file: string, exports: string[]}>} 组件清单（按文件排序）。
 */
export function scanAdmissionComponents(webSrc) {
  const found = new Map();
  for (const dir of SHARED_COMPONENT_DIRS) {
    /** 递归收集共享目录组件。 */
    const walk = (relativeDir) => {
      let entries;
      try {
        entries = readdirSync(path.join(webSrc, relativeDir), { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const relative = `${relativeDir}/${entry.name}`;
        if (entry.isDirectory()) {
          walk(relative);
        } else if (entry.name.endsWith(".tsx") && !isTestFile(entry.name)) {
          const text = readFileSync(path.join(webSrc, relative), "utf8");
          const exports = extractComponentExports(text);
          if (exports.length > 0) found.set(relative, exports);
        }
      }
    };
    walk(dir);
  }
  for (const entry of scanFeatureComponents(webSrc)) found.set(entry.file, entry.exports);
  return [...found.entries()]
    .map(([file, exports]) => ({ file, exports: [...exports].sort() }))
    .sort((left, right) => left.file.localeCompare(right.file));
}

/**
 * 读取存量基线快照。
 *
 * @param {string} repoRoot 仓库根绝对路径。
 * @returns {Map<string, string[]> | null} 文件 → 豁免导出；缺失/非法返回 null。
 */
export function readAdmissionSnapshot(repoRoot) {
  const filePath = path.join(repoRoot, ADMISSION_SNAPSHOT_PATH);
  if (!existsSync(filePath)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
  if (raw?.version !== 1 || typeof raw.components !== "object" || raw.components === null) {
    return null;
  }
  const snapshot = new Map();
  for (const [file, exports] of Object.entries(raw.components)) {
    if (!Array.isArray(exports) || exports.some((name) => typeof name !== "string")) continue;
    snapshot.set(file, [...exports].sort());
  }
  return snapshot;
}

/**
 * 构建存量基线快照（维护者显式执行；一次性冻结历史组件，避免新组件绕过审批）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {{version: number, tool: string, note: string, components: Record<string, string[]>}} 快照。
 */
export function buildAdmissionSnapshot(webSrc) {
  const excluded = new Set(ADMISSION_REVIEWED_FILES);
  const components = {};
  for (const entry of scanAdmissionComponents(webSrc)) {
    if (excluded.has(entry.file)) continue;
    components[entry.file] = entry.exports;
  }
  return {
    version: 1,
    tool: "scripts/ui-framework-check.mjs --write-admission-snapshot",
    note: "存量组件豁免基线：只包含组件准入制建立时已存在的组件；新组件不得加入，必须走提案 + 独立评审 + Lead 批准。变更需 Lead 批准。",
    components,
  };
}

/**
 * 判断组件是否属于存量豁免基线。
 *
 * @param {Map<string, string[]> | null} snapshot 快照。
 * @param {string} file 组件文件。
 * @param {string[]} exports 当前导出。
 * @returns {boolean} 文件存在且全部导出都在快照内时返回 true。
 */
export function isGrandfathered(snapshot, file, exports) {
  if (!snapshot) return false;
  const known = snapshot.get(file);
  if (!known) return false;
  const knownSet = new Set(known);
  return exports.every((name) => knownSet.has(name));
}

/**
 * 汇总准入记录：共享（含 deprecated）+ 领域组合 + 待合并。
 *
 * @returns {Array<object>} 统一结构的记录列表。
 */
export function buildAdmissionRecords() {
  const records = SHARED_COMPONENT_RECORDS.map((record) => ({
    kind: "shared",
    ...record,
    replaces: record.replaces ?? [],
  }));
  for (const entry of DOMAIN_COMPOSITIONS) {
    records.push({
      kind: "domain",
      ...entry,
      replaces: entry.replaces ?? [],
    });
  }
  for (const entry of PENDING_MERGES) {
    records.push({
      kind: "pending",
      ...entry,
      replaces: entry.replaces ?? [],
    });
  }
  return records;
}

/**
 * 解析评审 Markdown 的机器头与组件级裁决。
 *
 * @param {string} text 评审文档文本。
 * @returns {{header: Record<string, string> | null, verdicts: Map<string, string>}} 解析结果。
 */
export function parseAdmissionReviewMarkdown(text) {
  const headerMatch = REVIEW_HEADER_RE.exec(text);
  const header = headerMatch ? {} : null;
  if (headerMatch) {
    for (const part of headerMatch[1].split(";")) {
      const index = part.indexOf("=");
      if (index === -1) continue;
      const key = part.slice(0, index).trim();
      const value = part.slice(index + 1).trim();
      if (key.length > 0) header[key] = value;
    }
  }
  const verdicts = new Map();
  for (const match of text.matchAll(REVIEW_VERDICT_RE)) {
    verdicts.set(match[1].trim(), match[2].trim());
  }
  return { header, verdicts };
}

/**
 * 拆分评审引用为文件与锚点。
 *
 * @param {string} reviewRef `docs/...md#anchor`。
 * @returns {{path: string, anchor: string}} 拆分结果。
 */
export function resolveReviewRef(reviewRef) {
  const index = reviewRef.indexOf("#");
  if (index === -1) return { path: reviewRef, anchor: "" };
  return { path: reviewRef.slice(0, index), anchor: reviewRef.slice(index + 1) };
}

/**
 * 判断文本是否真实引用组件（JSX 标签或 import 语句内出现导出名）。
 *
 * @param {string} text 源码文本。
 * @param {string[]} names 组件导出名（任一命中即算引用）。
 * @returns {boolean} 引用返回 true。
 */
export function referencesComponent(text, names) {
  const importBlocks = [...text.matchAll(/import\s+(?:type\s+)?[\s\S]*?from\s+["'][^"']+["'];?/gu)]
    .map((match) => match[0])
    .join("\n");
  return names.some(
    (name) =>
      new RegExp(`<${name}\\b`, "u").test(text) ||
      new RegExp(`\\b${name}\\b`, "u").test(importBlocks),
  );
}

/**
 * 收集全部源码文件中的真实消费方（JSX 标签 / import 引用；排除测试、出口文件与自身）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @param {string[]} names 组件导出名全集。
 * @returns {Map<string, Set<string>>} 导出名 → 消费文件集合（相对 web src）。
 */
export function collectActualConsumers(webSrc, names) {
  const sources = [];
  /** 递归收集非测试源码。 */
  const walk = (relativeDir) => {
    let entries;
    try {
      entries = readdirSync(path.join(webSrc, relativeDir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = relativeDir.length > 0 ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        walk(relative);
      } else if (
        (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) &&
        !isTestFile(entry.name) &&
        !isBarrelFile(relative)
      ) {
        sources.push({ file: relative, text: readFileSync(path.join(webSrc, relative), "utf8") });
      }
    }
  };
  walk("");
  const jsxPatterns = new Map(names.map((name) => [name, new RegExp(`<${name}\\b`, "u")]));
  const importPatterns = new Map(names.map((name) => [name, new RegExp(`\\b${name}\\b`, "u")]));
  const consumers = new Map(names.map((name) => [name, new Set()]));
  for (const source of sources) {
    const importBlocks = [...source.text.matchAll(/import\s+(?:type\s+)?[\s\S]*?from\s+["'][^"']+["'];?/gu)]
      .map((match) => match[0])
      .join("\n");
    for (const name of names) {
      if (jsxPatterns.get(name).test(source.text) || importPatterns.get(name).test(importBlocks)) {
        consumers.get(name).add(source.file);
      }
    }
  }
  return consumers;
}

/**
 * 取记录涉及的导出名真实消费文件（并集，排除记录自身文件）。
 *
 * @param {object} record 准入记录。
 * @param {Map<string, Set<string>>} actualConsumers 真实消费方。
 * @returns {string[]} 消费文件（排序）。
 */
export function recordConsumers(record, actualConsumers) {
  const files = new Set();
  for (const name of record.exports) {
    for (const file of actualConsumers.get(name) ?? []) {
      if (file !== record.file) files.add(file);
    }
  }
  return [...files].sort();
}

/**
 * 校验准入记录字段完整性（REG-07）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {object} context 注入的读取器与存量判定。
 * @param {(file: string) => string | null} context.readWebText 读取 web src 下文本。
 * @param {(file: string, exports: string[]) => boolean} context.isLegacy 存量判定。
 * @returns {Array<object>} 违规列表。
 */
export function validateAdmissionMetadata(records, context) {
  const violations = [];
  const push = (record, key, detail) => {
    violations.push({ rule: ADMISSION_RULES.METADATA, file: record.file, key, detail });
  };
  const seenFiles = new Set();
  for (const record of records) {
    if (seenFiles.has(record.file)) {
      push(record, "duplicate-record", `同一组件文件出现多条准入记录：${record.file}；状态必须唯一`);
      continue;
    }
    seenFiles.add(record.file);
    if (context.isLegacy(record.file, record.exports)) continue;
    const allowedStatuses =
      record.kind === "shared"
        ? Object.values(SHARED_ADMISSION_STATUS)
        : Object.values(DOMAIN_ADMISSION_STATUS);
    if (!allowedStatuses.includes(record.status)) {
      push(record, "bad-status", `准入状态非法：${String(record.status)}；只允许 ${allowedStatuses.join("/")}`);
      continue;
    }
    if (record.approvedBy !== ADMISSION_APPROVER) {
      push(
        record,
        "unauthorized-approver",
        `批准人必须是 ${ADMISSION_APPROVER}，当前为「${record.approvedBy ?? "空"}」；未审批组件不得进入 UI 库`,
      );
    }
    if (record.reviewRef === undefined || record.reviewRef === "") {
      push(record, "missing-review-ref", "缺少 reviewRef：新增组件必须引用独立对抗评审文档");
    }
    const visualAllowed =
      record.kind === "shared"
        ? [VISUAL_OWNERSHIP.NONE, VISUAL_OWNERSHIP.OWNED]
        : [VISUAL_OWNERSHIP.NONE, VISUAL_OWNERSHIP.DOMAIN];
    if (!visualAllowed.includes(record.visual)) {
      push(record, "bad-visual", `视觉归属非法：${String(record.visual)}；只允许 ${visualAllowed.join("/")}`);
    }
    if (!Array.isArray(record.consumers) || record.consumers.length === 0) {
      push(record, "missing-consumers", "缺少已审计消费方 consumers：至少 1 个真实源码消费文件");
      continue;
    }
    for (const consumer of record.consumers) {
      if (typeof consumer !== "string" || consumer.startsWith("/") || isBarrelFile(consumer)) {
        push(record, `bad-consumer:${consumer}`, `消费方必须是相对 apps/web/src 的源码文件（排除出口文件）：${consumer}`);
        continue;
      }
      const text = context.readWebText(consumer);
      if (text === null) {
        push(record, `missing-consumer:${consumer}`, `申报消费方不存在：${consumer}；消费方必须是真实使用场景`);
        continue;
      }
      if (!referencesComponent(text, record.exports)) {
        push(
          record,
          `fake-consumer:${consumer}`,
          `申报消费方未引用组件（${record.exports.join(", ")}）：${consumer}；禁止用未消费文件伪造多场景`,
        );
      }
    }
    if (!Array.isArray(record.replaces) || record.replaces.some((item) => typeof item !== "string")) {
      push(record, "bad-replaces", "replaces 必须是字符串数组（`路径#导出名`）");
    }
    if (record.status === SHARED_ADMISSION_STATUS.DEPRECATED && record.kind === "shared") {
      if (typeof record.migration !== "string" || record.migration.trim().length === 0) {
        push(record, "missing-migration", "deprecated 共享组件必须写 migration（合并/删除/复评路径）");
      }
    }
    if (record.kind === "domain") {
      if (typeof record.feature !== "string" || !record.file.startsWith(`features/${record.feature}/`)) {
        push(record, "bad-feature", "领域组合必须声明 feature，且文件位于该 feature 目录");
      }
      if (!Array.isArray(record.composes) || record.composes.length === 0) {
        push(record, "missing-composes", "领域组合必须声明 composes（只组合已登记的共享能力/领域组合）");
      }
    }
    if (record.kind === "pending") {
      if (typeof record.migration !== "string" || record.migration.trim().length === 0) {
        push(record, "missing-migration", "pending-merge 组件必须写 migration（合并/删除/重构路径）");
      }
    }
  }
  return violations;
}

/**
 * 校验评审引用与独立评审（REG-08）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {object} context 注入上下文。
 * @param {(file: string) => string | null} context.readRepoText 读取仓库根相对路径文本。
 * @param {(file: string, exports: string[]) => boolean} context.isLegacy 存量判定。
 * @returns {Array<object>} 违规列表。
 */
export function validateAdmissionReviews(records, context) {
  const violations = [];
  const docCache = new Map();
  // 公开快照不包含 docs/progress；此时允许缺失的私有评审文档，避免把“评审记录在私有镜像”
  // 误判为未评审组件。私有仓存在 docs/progress/README.md 时仍逐条强制校验。
  const privateProgressAvailable = context.readRepoText('docs/progress/README.md') !== null;
  const push = (record, key, detail) => {
    violations.push({ rule: ADMISSION_RULES.REVIEW, file: record.file, key, detail });
  };
  /** 读取并缓存评审文档。 */
  const readDoc = (docPath) => {
    if (docCache.has(docPath)) return docCache.get(docPath);
    const text = context.readRepoText(docPath);
    const parsed = text === null ? null : parseAdmissionReviewMarkdown(text);
    docCache.set(docPath, parsed);
    return parsed;
  };
  for (const record of records) {
    if (context.isLegacy(record.file, record.exports)) continue;
    const reviewRef = typeof record.reviewRef === "string" ? record.reviewRef.trim() : "";
    if (reviewRef === "") {
      push(record, "missing-review-ref", "缺少 reviewRef：新增组件必须经过独立对抗评审");
      continue;
    }
    const { path: docPath } = resolveReviewRef(reviewRef);
    if (!docPath.startsWith("docs/")) {
      push(record, "bad-review-ref", `reviewRef 必须指向 docs/ 下的评审文档：${reviewRef}`);
      continue;
    }
    const parsed = readDoc(docPath);
    if (parsed === null) {
      if (!privateProgressAvailable && docPath.startsWith("docs/progress/")) continue;
      push(record, "missing-review-doc", `评审文档不存在：${docPath}`);
      continue;
    }
    if (parsed.header === null) {
      push(record, "missing-review-header", `评审文档缺少 admission-review 机器头：${docPath}`);
      continue;
    }
    const { author, reviewer, approvedBy, proposal } = parsed.header;
    if (reviewer === undefined || reviewer === "" || author === undefined || author === "") {
      push(record, "missing-review-identity", `评审文档必须同时记录 author 与 reviewer：${docPath}`);
    } else if (reviewer === author) {
      push(record, "self-review", `禁止作者自审：${docPath} 的 author 与 reviewer 相同（${author}）`);
    }
    if (approvedBy !== ADMISSION_APPROVER) {
      push(
        record,
        "review-not-approved",
        `评审文档批准人必须是 ${ADMISSION_APPROVER}，当前为「${approvedBy ?? "空"}」：${docPath}`,
      );
    }
    if (approvedBy !== record.approvedBy) {
      push(record, "approval-mismatch", "Registry approvedBy 与评审文档 approvedBy 不一致");
    }
    if (proposal === undefined || proposal === "" || context.readRepoText(proposal) === null) {
      push(record, "missing-proposal", `评审文档必须引用存在的提案文档（proposal=…）：${docPath}`);
    }
    const expectedPass = !(
      record.status === SHARED_ADMISSION_STATUS.DEPRECATED ||
      record.status === DOMAIN_ADMISSION_STATUS.PENDING
    );
    const componentName = record.exports[0];
    const verdict = parsed.verdicts.get(componentName);
    if (verdict === undefined) {
      push(record, "missing-verdict", `评审文档缺少组件级裁决（component=${componentName}）：${docPath}`);
      continue;
    }
    if (!ADMISSION_VERDICTS.includes(verdict)) {
      push(record, "bad-verdict", `组件级裁决非法：${componentName}=${verdict}`);
    } else if (expectedPass && verdict !== "pass") {
      push(
        record,
        "verdict-not-pass",
        `${componentName} 登记为 ${record.status}，但评审裁决为 ${verdict}；未通过的组件不得登记为 canonical/domain-composition`,
      );
    } else if (!expectedPass && verdict === "pass") {
      push(
        record,
        "verdict-pass-but-frozen",
        `${componentName} 登记为 ${record.status}，但评审裁决为 pass；直接登记为 canonical/domain-composition 或删除记录`,
      );
    }
  }
  return violations;
}

/**
 * 校验新组件/新导出都有准入记录（REG-06）。
 *
 * @param {Array<{file: string, exports: string[]}>} scanned 实际扫描结果。
 * @param {Array<object>} records 准入记录。
 * @param {Map<string, string[]> | null} snapshot 存量快照。
 * @returns {Array<object>} 违规列表。
 */
export function validateAdmissionCoverage(scanned, records, snapshot) {
  const violations = [];
  const recordByFile = new Map(records.map((record) => [record.file, record]));
  const scannedByFile = new Map(scanned.map((entry) => [entry.file, entry]));
  if (snapshot === null) {
    violations.push({
      rule: ADMISSION_RULES.UNREGISTERED,
      file: ADMISSION_SNAPSHOT_PATH,
      key: "missing-snapshot",
      detail:
        "缺少存量组件快照：不能把全部组件视为已批准；维护者用 --write-admission-snapshot 生成并随门禁提交",
    });
  }
  for (const entry of scanned) {
    if (isGrandfathered(snapshot, entry.file, entry.exports)) continue;
    const record = recordByFile.get(entry.file);
    if (record === undefined) {
      violations.push({
        rule: ADMISSION_RULES.UNREGISTERED,
        file: entry.file,
        key: "unregistered",
        detail: `新增组件未登记准入记录、也没有审批引用：${entry.file}（${entry.exports.join(", ")}）；默认拒绝，须先提交提案 + 独立评审 + Lead 批准`,
      });
      continue;
    }
    const recorded = new Set(record.exports);
    const actual = new Set(entry.exports);
    const extra = entry.exports.filter((name) => !recorded.has(name));
    const missing = record.exports.filter((name) => !actual.has(name));
    if (extra.length > 0 || missing.length > 0) {
      violations.push({
        rule: ADMISSION_RULES.UNREGISTERED,
        file: entry.file,
        key: "export-drift",
        detail: `准入记录导出与实况漂移（新增 ${extra.join(", ") || "无"}；缺失 ${missing.join(", ") || "无"}）；新增导出视同新增组件，必须走准入`,
      });
    }
  }
  for (const record of records) {
    if (scannedByFile.has(record.file)) continue;
    violations.push({
      rule: ADMISSION_RULES.UNREGISTERED,
      file: record.file,
      key: "stale-record",
      detail: `准入记录的文件已不存在或不再导出组件：${record.file}；删除记录或恢复组件`,
    });
  }
  return violations;
}

/**
 * 校验单消费视觉 canonical（REG-09）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {Map<string, Set<string>>} actualConsumers 真实消费方。
 * @param {(file: string, exports: string[]) => boolean} isLegacy 存量判定。
 * @returns {Array<object>} 违规列表。
 */
export function validateSingleConsumerVisual(records, actualConsumers, isLegacy) {
  const violations = [];
  for (const record of records) {
    if (record.kind !== "shared") continue;
    if (record.status !== SHARED_ADMISSION_STATUS.CANONICAL) continue;
    if (record.visual !== VISUAL_OWNERSHIP.OWNED) continue;
    if (isLegacy(record.file, record.exports)) continue;
    const consumers = recordConsumers(record, actualConsumers);
    if (consumers.length >= 2) continue;
    violations.push({
      rule: ADMISSION_RULES.SINGLE_CONSUMER_VISUAL,
      file: record.file,
      key: "single-consumer-visual",
      detail: `单消费视觉组件不得进入 canonical（${record.exports.join(", ")} 仅 ${consumers.length} 个真实消费文件）；降级为领域组合、作为既有 canonical 的 variant，或合并删除`,
    });
  }
  return violations;
}

/**
 * 拆分组件名为词元（camelCase → 小写词元，复数归一）。
 *
 * @param {string} name 组件名。
 * @returns {string[]} 词元数组。
 */
function nameTokens(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length > 0)
    .map((token) => (token.length > 3 && token.endsWith("s") ? token.slice(0, -1) : token));
}

/**
 * 判断两个组件名是否同一角色（命名/导出/目录维度）。
 *
 * 规则：末词相同的前提下，词元集合存在包含关系，或末词是角色名词（Dock/Row/Field 等）。
 * 单 token 名（如 `Sheet`）只在进行包含判断的上位名比较时参与，避免把 `Sheet`/`SheetSection`
 * 这类表面与区块结构误判为同角色。
 *
 * @param {string} left 组件名。
 * @param {string} right 组件名。
 * @returns {boolean} 同角色返回 true。
 */
export function sameRoleName(left, right) {
  if (left === right) return true;
  const leftTokens = nameTokens(left);
  const rightTokens = nameTokens(right);
  const leftLast = leftTokens[leftTokens.length - 1];
  const rightLast = rightTokens[rightTokens.length - 1];
  if (leftLast !== rightLast) return false;
  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  const [small, large] = leftSet.size <= rightSet.size ? [leftSet, rightSet] : [rightSet, leftSet];
  if (small.size >= 2 && [...small].every((token) => large.has(token))) return true;
  return ROLE_NOUNS.has(leftLast) && leftTokens.length >= 2 && rightTokens.length >= 2;
}

/**
 * 校验新增 canonical 的同类角色冲突（REG-10）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {(file: string, exports: string[]) => boolean} isLegacy 存量判定。
 * @returns {Array<object>} 违规列表。
 */
export function validateRoleCollisions(records, isLegacy) {
  const violations = [];
  const shared = records.filter((record) => record.kind === "shared");
  for (const record of shared) {
    if (record.status !== SHARED_ADMISSION_STATUS.CANONICAL) continue;
    if (isLegacy(record.file, record.exports)) continue;
    const replacesTargets = new Set(record.replaces ?? []);
    for (const other of shared) {
      if (other.file === record.file) continue;
      const replaced = other.exports.some((name) => replacesTargets.has(`${other.file}#${name}`));
      const roleHit = record.exports.some((name) =>
        other.exports.some((otherName) => sameRoleName(name, otherName)),
      );
      const fileConflict =
        path.posix.basename(record.file) === path.posix.basename(other.file) &&
        path.posix.dirname(record.file) !== path.posix.dirname(other.file);
      if ((roleHit || fileConflict) && !replaced) {
        violations.push({
          rule: ADMISSION_RULES.ROLE_COLLISION,
          file: record.file,
          key: `role-collision:${other.file}`,
          detail: `与既有 canonical 同角色：${record.exports.join(", ")} ↔ ${other.file}（${other.exports.join(", ")}）；同一角色只能一个 canonical，差异用 variant，或用 replaces 声明替代关系`,
        });
      }
    }
  }
  return violations;
}

/**
 * 校验冻结组件新增消费（REG-11）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {Map<string, Set<string>>} actualConsumers 真实消费方。
 * @returns {Array<object>} 违规列表。
 */
export function validateConsumptionFreeze(records, actualConsumers) {
  const violations = [];
  for (const record of records) {
    const frozen =
      record.status === SHARED_ADMISSION_STATUS.DEPRECATED ||
      record.status === DOMAIN_ADMISSION_STATUS.PENDING;
    if (!frozen) continue;
    const allowed = new Set(record.consumers ?? []);
    const actual = recordConsumers(record, actualConsumers);
    const unexpected = actual.filter((file) => !allowed.has(file));
    if (unexpected.length === 0) continue;
    violations.push({
      rule: ADMISSION_RULES.CONSUMPTION_FREEZE,
      file: record.file,
      key: `unexpected-consumer:${unexpected.join(",")}`,
      detail: `冻结组件（${record.status}）不得被清单外文件消费：${unexpected.join(", ")}；先完成迁移（${record.migration ?? "见登记"}）`,
    });
  }
  return violations;
}

/**
 * 校验领域组合边界（REG-12）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {object} context 注入上下文。
 * @param {(file: string) => string | null} context.readWebText 读取 web src 文本。
 * @param {Set<string>} context.canonicalNames 已登记能力名（共享导出 + 领域组合导出）。
 * @returns {Array<object>} 违规列表。
 */
export function validateDomainCompositions(records, context) {
  const violations = [];
  for (const record of records) {
    if (record.kind !== "domain") continue;
    const push = (key, detail) => {
      violations.push({ rule: ADMISSION_RULES.DOMAIN_BOUNDARY, file: record.file, key, detail });
    };
    const text = context.readWebText(record.file);
    if (text === null) continue;
    const feature = typeof record.feature === "string" ? record.feature : "";
    const cssImports = [...text.matchAll(/import\s+[^;]*?from\s+["']([^"']+\.css)["']/gu)].map(
      (match) => match[1],
    );
    if (record.visual === VISUAL_OWNERSHIP.NONE && cssImports.length > 0) {
      push("visual-none-with-css", `visual=none 的领域组合不得导入任何样式：${cssImports.join(", ")}`);
    }
    if (record.visual === VISUAL_OWNERSHIP.DOMAIN) {
      for (const specifier of cssImports) {
        const resolved = path.posix.normalize(
          path.posix.join(path.posix.dirname(record.file), specifier),
        );
        if (!resolved.startsWith(`features/${feature}/`)) {
          push(
            `cross-feature-css:${specifier}`,
            `领域视觉只允许本 feature 自有样式（features/${feature}/…），禁止 ${specifier}；不得反向依赖页面视觉模块`,
          );
        }
      }
    }
    if (INLINE_VISUAL_STYLE_RE.test(text)) {
      push("inline-visual-style", "领域组合不得写内联视觉 style；视觉归属只允许共享 token/canonical 组件或本 feature 样式");
    }
    for (const componentName of record.composes ?? []) {
      if (!context.canonicalNames.has(componentName)) {
        push(
          `unknown-compose:${componentName}`,
          `组合的组件未登记：${componentName}；领域组合只能组合共享 canonical 或已批准领域组合`,
        );
      }
    }
    for (const consumer of record.consumers ?? []) {
      if (isBarrelFile(consumer)) continue;
      const allowedConsumer =
        consumer.startsWith(`features/${feature}/`) || consumer.startsWith("screens/");
      if (!allowedConsumer) {
        push(
          `cross-feature-consumer:${consumer}`,
          `领域组合消费方必须同 feature 或页面：${consumer}；跨 feature 复用须升级为 canonical`,
        );
      }
    }
  }
  return violations;
}

/**
 * 校验迁移闭环（REG-13）。
 *
 * @param {Array<object>} records 准入记录。
 * @param {object} context 注入上下文。
 * @param {(file: string) => string | null} context.readRepoText 读取仓库根文本。
 * @param {(file: string) => boolean} context.repoFileExists 仓库根文件存在性。
 * @returns {Array<object>} 违规列表。
 */
export function validateMigrationClosure(records, context) {
  const violations = [];
  const shared = records.filter((record) => record.kind === "shared");
  const sharedByFile = new Map(shared.map((record) => [record.file, record]));
  for (const record of shared) {
    if (typeof record.migration === "string" && record.migration.trim().length > 0) continue;
    if (
      record.status === SHARED_ADMISSION_STATUS.DEPRECATED &&
      record.replaces.length === 0 &&
      !shared.some((other) =>
        (other.replaces ?? []).some((target) => target.startsWith(`${record.file}#`)),
      )
    ) {
      violations.push({
        rule: ADMISSION_RULES.MIGRATION,
        file: record.file,
        key: "deprecated-without-path",
        detail: "deprecated 组件必须有迁移/复评说明（migration）或被某个 canonical 的 replaces 吸收",
      });
    }
  }
  for (const record of shared) {
    for (const target of record.replaces ?? []) {
      const [targetFile, targetExport] = target.split("#");
      if (!targetFile || !targetExport) {
        violations.push({
          rule: ADMISSION_RULES.MIGRATION,
          file: record.file,
          key: `bad-replaces:${target}`,
          detail: `replaces 目标格式必须是「文件#导出名」：${target}`,
        });
        continue;
      }
      const targetRecord = sharedByFile.get(targetFile);
      const exists = context.repoFileExists(`apps/web/src/${targetFile}`);
      if (targetRecord !== undefined && targetRecord.status !== SHARED_ADMISSION_STATUS.DEPRECATED) {
        violations.push({
          rule: ADMISSION_RULES.MIGRATION,
          file: record.file,
          key: `replaces-live:${target}`,
          detail: `replaces 指向仍生效的 canonical：${target}；被替代组件必须先标 deprecated 并冻结消费`,
        });
      }
      if (targetRecord === undefined && exists) {
        violations.push({
          rule: ADMISSION_RULES.MIGRATION,
          file: record.file,
          key: `replaces-unregistered:${target}`,
          detail: `replaces 指向存在但未登记的旧组件：${target}；先登记为 deprecated 或删除旧实现`,
        });
      }
    }
  }
  return violations;
}

/**
 * 运行全部组件准入规则（真实仓库）。
 *
 * @param {object} options 选项。
 * @param {string} options.repoRoot 仓库根绝对路径。
 * @param {string} options.webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{rule: string, file: string, key: string, detail: string}>} 违规列表。
 */
export function validateComponentAdmission({ repoRoot, webSrc }) {
  const snapshot = readAdmissionSnapshot(repoRoot);
  const records = buildAdmissionRecords();
  const scanned = scanAdmissionComponents(webSrc);
  const names = new Set();
  for (const record of records) for (const name of record.exports) names.add(name);
  const actualConsumers = collectActualConsumers(webSrc, [...names].sort());
  const isLegacy = (file, exports) => isGrandfathered(snapshot, file, exports);
  const readWebText = (file) => readTextOrNull(path.join(webSrc, file));
  const readRepoText = (file) => readTextOrNull(path.join(repoRoot, file));
  const repoFileExists = (file) => existsSync(path.join(repoRoot, file));
  const canonicalNames = new Set([
    ...SHARED_COMPONENT_NAMES,
    ...DOMAIN_COMPOSITIONS.flatMap((entry) => entry.exports),
  ]);
  return [
    ...validateAdmissionMetadata(records, { readWebText, isLegacy }),
    ...validateAdmissionReviews(records, { readRepoText, isLegacy }),
    ...validateAdmissionCoverage(scanned, records, snapshot),
    ...validateSingleConsumerVisual(records, actualConsumers, isLegacy),
    ...validateRoleCollisions(records, isLegacy),
    ...validateConsumptionFreeze(records, actualConsumers),
    ...validateDomainCompositions(records, { readWebText, canonicalNames }),
    ...validateMigrationClosure(records, { repoFileExists }),
  ];
}

/** 供文档/报告引用：准入文档与常量再导出（避免调用方直接依赖 data 模块）。 */
export const ADMISSION_METADATA = Object.freeze({
  approver: ADMISSION_APPROVER,
  admissionDoc: ADMISSION_DOC_PATH,
  grandfatherReviewRef: GRANDFATHER_REVIEW_REF,
  snapshotPath: ADMISSION_SNAPSHOT_PATH,
});
