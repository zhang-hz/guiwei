/// <reference types="node" />
/**
 * token 契约测试的只读解析工具。
 *
 * 职责：让既有 CSS 契约测试在 token 四层拆分后仍按「语义名 → 解析值」断言，
 * 而不是依赖声明所在的文件与原始字面量。只被 `*.test.ts` 引用，不进入应用运行时。
 *
 * 边界：
 * - 只读 `styles/tokens.css` 兼容入口与 `styles/tokens/*.css`，不解析其他样式文件；
 * - 不启动浏览器、不写文件；解析失败即抛错，避免测试静默跳过；
 * - 上下文只覆盖 token 层实际定义的作用域（主题、材质降级、系统降低透明度）。
 *
 * 依赖方向：node:fs / node:path 与 token 源文件；不依赖 React 或应用代码。
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const TOKENS_DIR = resolve(import.meta.dirname, "tokens");
const TOKEN_FILES = ["primitives.css", "semantic.css", "themes.css", "components.css"].map((file) =>
  resolve(TOKENS_DIR, file),
);

/** 拆掉文件最外层 `@layer tokens { ... }`，便于按选择器解析声明。 */
function unwrapLayer(text: string): string {
  const start = text.indexOf("@layer");
  if (start === -1) return text;
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, index);
    }
  }
  return text;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//gu, "");
}

/** 解析出顶层样式块（@media/@supports 内的 :root 声明一并拍平到带前缀的选择器键）。 */
function collectDeclarations(text: string): Map<string, Map<string, string>> {
  const source = stripComments(text);
  const out = new Map<string, Map<string, string>>();
  const record = (selector: string, body: string) => {
    const key = selector.replace(/\s+/gu, " ").replace(/"/gu, "").trim();
    if (!out.has(key)) out.set(key, new Map());
    for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)) {
      out.get(key)!.set(match[1], match[2].replace(/\s+/gu, " ").trim());
    }
  };
  const walk = (chunk: string, prefix = "") => {
    let index = 0;
    while (index < chunk.length) {
      const brace = chunk.indexOf("{", index);
      if (brace === -1) break;
      const prelude = chunk.slice(index, brace).trim();
      let depth = 0;
      let end = brace;
      for (; end < chunk.length; end += 1) {
        if (chunk[end] === "{") depth += 1;
        else if (chunk[end] === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const body = chunk.slice(brace + 1, end);
      if (prelude.startsWith("@")) {
        walk(body, `${prefix}${prelude} :: `);
      } else {
        record(`${prefix}${prelude}`, body);
      }
      index = end + 1;
    }
  };
  walk(source);
  return out;
}

const layerSources = TOKEN_FILES.map((file) => unwrapLayer(readFileSync(file, "utf8")));
const declarations = collectDeclarations(layerSources.join("\n"));
const primitiveDeclarations = declarations.get(":root") ?? new Map<string, string>();

/** token 四层的源码文本（去掉外层 @layer 包裹后按 primitives → semantic → themes → components 拼接）。 */
export function readTokenCss(): string {
  return layerSources.join("\n");
}

/** 读取兼容入口 `styles/tokens.css` 的源码（用于断言入口只做 @import）。 */
export function readTokenEntry(): string {
  return readFileSync(resolve(dirname(TOKENS_DIR), "tokens.css"), "utf8");
}

/** 解析 var() 链；找不到时按 CSS 语义返回原样（便于断言失败信息可读）。 */
function resolveValue(scope: Map<string, string>, name: string, seen = new Set<string>()): string | undefined {
  if (!scope.has(name)) return undefined;
  if (seen.has(name)) return `var(${name})`;
  seen.add(name);
  const raw = scope.get(name)!;
  return raw.replace(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/gu, (_, ref: string, fallback: string | undefined) => {
    const value = resolveValue(scope, ref, seen);
    if (value !== undefined) return value;
    return fallback ?? `var(${ref})`;
  });
}

/** 默认上下文（暖瓷 + full 材质）下的解析值。 */
export function tokenValue(name: string): string {
  const value = resolveValue(primitiveDeclarations, name);
  if (value === undefined) throw new Error(`缺少 token ${name}`);
  return value;
}

/** 指定选择器声明块内的解析值（用于主题/材质降级上下文，如 `:root[data-glass="opaque"]`）。 */
export function tokenValueIn(selector: string, name: string): string {
  const scope = new Map([...primitiveDeclarations, ...(declarations.get(selector.replace(/\s+/gu, " ").replace(/"/gu, "").trim()) ?? [])]);
  const value = resolveValue(scope, name);
  if (value === undefined) throw new Error(`选择器 ${selector} 缺少 token ${name}`);
  return value;
}

/** 段落内取第一个声明的原始文本（结构断言用，如 `--button-h-hit: var(--touch-target)`）。 */
export function rawTokenValue(name: string): string {
  for (const body of declarations.values()) {
    if (body.has(name)) return body.get(name)!;
  }
  throw new Error(`缺少 token ${name}`);
}
