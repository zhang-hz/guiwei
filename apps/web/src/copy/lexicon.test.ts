/// <reference types="node" />
/**
 * 文案词表与共享层替换基线。
 *
 * 覆盖：
 * - `copy/lexicon.ts` 的规则表完整性（无重复词、作用域合法、替换词非空或显式删除）；
 * - 匹配/替换行为：中文子串、英文整词、平台专名不误伤、专业面板不拦截；
 * - 路径作用域判定：运维/模型/导入导出为专业面板，data/datasource 与 perf 为内部实现；
 * - 已替换的共享组件/公共文案/错误描述不再出现禁止词（棘轮基线由扫描脚本维护）；
 * - `scripts/audit/ui-copy.mjs` 存在并接入同一词表与棘轮基线。
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  DEV_TERMS,
  PLATFORM_TERMS,
  PROFESSIONAL_PATH_PREFIXES,
  PROFESSIONAL_TERMS,
  findDevTerms,
  isInternalPath,
  isProfessionalPath,
  replaceDevTerms,
  scopeOfPath,
} from "./lexicon";

const SRC = resolve(import.meta.dirname, "..");
const REPO_ROOT = resolve(SRC, "..", "..", "..");

/** 读取 `apps/web/src` 下的文本文件。 */
function read(relativePath: string): string {
  return readFileSync(resolve(SRC, relativePath), "utf8");
}

/** 去掉注释（块注释 + 行注释），避免把说明文字当成渲染文案。 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .replace(/(^|[^:"'`])\/\/[^\n]*/gu, "$1");
}

/** 提取代码中的字符串/模板字面量内容，只检查真正可能渲染的文案。 */
function stringLiterals(source: string): string[] {
  const literals: string[] = [];
  const pattern = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/gu;
  for (const match of stripComments(source).matchAll(pattern)) {
    literals.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return literals;
}

describe("词表规则完整性", () => {
  it("禁止词非空、作用域合法、匹配方式合法、替换语义明确", () => {
    const seen = new Set<string>();
    for (const rule of DEV_TERMS) {
      expect(rule.term.trim(), "禁止词不能为空").not.toBe("");
      expect(seen.has(rule.term), `重复登记：${rule.term}`).toBe(false);
      seen.add(rule.term);
      expect(["substring", "word"]).toContain(rule.match);
      expect(rule.reason.length).toBeGreaterThan(4);
      expect(rule.scopes.length).toBeGreaterThan(0);
      for (const scope of rule.scopes) {
        expect(["client", "admin", "professional", "internal"]).toContain(scope);
      }
      // replacement 允许空串（表示应删除），但必须显式给出字符串类型而非 undefined。
      expect(typeof rule.replacement).toBe("string");
    }
  });

  it("平台专名与专业面板白名单都有内容，且不把平台专名当开发词", () => {
    expect(PLATFORM_TERMS.length).toBeGreaterThan(5);
    expect(PROFESSIONAL_TERMS.length).toBeGreaterThan(10);
    const platform = new Set(PLATFORM_TERMS.map((term) => term.toLowerCase()));
    for (const rule of DEV_TERMS) {
      expect(platform.has(rule.term.toLowerCase()), `平台专名不应进禁止词：${rule.term}`).toBe(false);
    }
  });

  it("专业面板路径前缀覆盖运维白名单，内部实现路径单独分类", () => {
    expect(PROFESSIONAL_PATH_PREFIXES).toContain("admin/views/ops/");
    expect(isProfessionalPath("admin/views/ops/JobsView.tsx")).toBe(true);
    expect(isProfessionalPath("features/model-library/view-model.ts")).toBe(true);
    expect(isProfessionalPath("screens/Find.tsx")).toBe(false);
    expect(isInternalPath("data/datasource/real/index.ts")).toBe(true);
    expect(isInternalPath("perf/PerformanceHud.tsx")).toBe(true);
  });

  it("路径作用域：普通页面/管理台/专业面板/内部实现四类不混用", () => {
    expect(scopeOfPath("screens/Find.tsx")).toBe("client");
    expect(scopeOfPath("admin/app/AdminConsole.tsx")).toBe("admin");
    expect(scopeOfPath("admin/views/models/ModelsView.tsx")).toBe("professional");
    expect(scopeOfPath("data/datasource/local/index.ts")).toBe("internal");
  });
});

describe("匹配与替换行为", () => {
  it("中文开发词按子串命中并给出替换词", () => {
    expect(findDevTerms("命中卡会给出进入柜体的深链。").map((hit) => hit.rule.term)).toEqual([
      "深链",
    ]);
    expect(replaceDevTerms("命中卡会给出完整位置与进入柜体的深链。")).toBe(
      "命中卡会给出完整位置与进入柜体的位置链接。",
    );
    expect(replaceDevTerms("请复制错误码与请求 ID，联系管理员")).toBe(
      "请复制问题编号与请求编号，联系管理员",
    );
  });

  it("英文开发词按整词命中，不误伤更长单词或平台专名", () => {
    expect(findDevTerms("当前 revision r1").map((hit) => hit.rule.term)).toEqual(["revision"]);
    expect(findDevTerms("Run 命令响应解析失败").map((hit) => hit.rule.term)).toEqual(["Run"]);
    expect(findDevTerms("Runner 不是 Run")).toHaveLength(1);
    expect(findDevTerms("Passkey 与 AI、3D、EAN-13 保留原词")).toEqual([]);
  });

  it("专业面板作用域不按普通页面拦截", () => {
    for (const rule of DEV_TERMS) {
      expect(findDevTerms(rule.term, "professional")).toEqual([]);
    }
  });

  it("replaceDevTerms 长词优先，删除类词替换为空", () => {
    expect(replaceDevTerms("从常用 IANA 时区中选择")).toBe("从常用 时区中选择");
    expect(replaceDevTerms("部署完成后")).toBe("初始化完成后");
  });
});

describe("共享组件/公共文案/错误描述已替换", () => {
  /** 公共层文件：组件、公共状态文案、错误描述与安全提示。 */
  const sharedFiles = [
    "app/errors/RouteErrorBoundary.tsx",
    "app/states/page-state-copy.ts",
    "components/fields/SpecRows.tsx",
    "data/query/offline-cache.ts",
    "features/ai/RecognitionNotice.tsx",
    "features/ai/recognize.ts",
    "features/ai/search.ts",
    "features/auth/bootstrap.ts",
    "features/auth/components/AuthForms.tsx",
    "features/auth/model.ts",
    "features/auth/pair-scanner.ts",
    "features/auth/webauthn.ts",
  ];

  // 与扫描脚本同口径：只有含中文的字符串才按用户文案检查；纯英文常量
  // （如 hostname === "localhost"）是代码判断，不是渲染文案。
  const userFacingLiterals = (source: string) =>
    stringLiterals(source).filter((literal) => /[\u4e00-\u9fff]/u.test(literal));

  it("字符串字面量中不再出现普通页面禁止词", () => {
    const violations: string[] = [];
    for (const file of sharedFiles) {
      for (const literal of userFacingLiterals(read(file))) {
        for (const { rule } of findDevTerms(literal, "client")) {
          violations.push(`${file}：${rule.term}（${literal.slice(0, 40)}）`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("公共状态文案继续使用“问题编号”，不出现“错误码”", () => {
    // 注释里的实现说明允许保留技术词；这里只锁用户可见文案。
    // 请求编号的可见文案由 PageState 的「问题编号」次级行渲染；page-state-copy 不再拼接编号。
    const pageState = stripComments(read("app/states/PageState.tsx"));
    expect(pageState).toContain("问题编号");
    const copy = stripComments(read("app/states/page-state-copy.ts"));
    expect(copy).not.toContain("错误码");
    expect(copy).not.toContain("requestId 问题编号");
  });

  it("错误描述不再直出 HTTP 状态码", () => {
    for (const file of ["features/ai/recognize.ts", "features/ai/search.ts"]) {
      for (const literal of userFacingLiterals(read(file))) {
        expect(literal, `${file} 仍含 HTTP 状态码`).not.toMatch(/[（(]\s*[45]\d{2}\s*[)）]/u);
      }
    }
  });
});

describe("扫描脚本与棘轮基线", () => {
  const scriptPath = resolve(REPO_ROOT, "scripts", "audit", "ui-copy.mjs");
  const baselinePath = resolve(REPO_ROOT, "scripts", "audit", "ui-copy.baseline.json");

  it("ui-copy.mjs 存在、导入唯一词表并支持基线/严格模式", () => {
    expect(existsSync(scriptPath)).toBe(true);
    const script = readFileSync(scriptPath, "utf8");
    expect(script).toContain("apps/web/src/copy/lexicon.ts");
    expect(script).toContain("--update-baseline");
    expect(script).toContain("--strict");
    expect(script).toContain("ui-copy.baseline.json");
    expect(script).toContain("只读");
  });

  it("棘轮基线格式正确：总数等于分文件计数之和，且文件均存在", () => {
    expect(existsSync(baselinePath)).toBe(true);
    const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as {
      total: number;
      files: Record<string, number>;
    };
    const files = Object.entries(baseline.files);
    expect(files.length).toBeGreaterThan(0);
    const sum = files.reduce((total, [, count]) => total + count, 0);
    expect(baseline.total).toBe(sum);
    for (const [file] of files) {
      expect(() => read(file), `基线文件不存在：${file}`).not.toThrow();
      expect(file.startsWith("copy/lexicon.ts")).toBe(false);
    }
  });

  it("词表本身零依赖，可被 Node 原生类型剥离直接导入", () => {
    const lexicon = read("copy/lexicon.ts");
    expect(lexicon).not.toMatch(/^import\s/mu);
    expect(lexicon).not.toMatch(/^export\s+enum\s/mu);
  });
});
