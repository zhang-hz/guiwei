/**
 * CSS 解析工具：文件枚举、去注释、选择器拆分与规则解析。
 *
 * 从 `css-ownership.mjs` 拆出，让门禁脚本主文件保持在 800 行以内（AGENTS §2），
 * 并让解析逻辑可以被门禁测试直接引用。
 */

import { readdirSync } from "node:fs";
import path from "node:path";

export function walkCss(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walkCss(full, files);
    } else if (entry.name.endsWith(".css")) {
      files.push(full);
    }
  }
  return files;
}

/** 去掉注释但保留换行，保证行号不变。 */
export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, " "));
}

/** 取选择器列表（逗号分隔、去空白；尊重括号与引号内的逗号）。 */
export function splitSelectors(selector) {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = "";
  for (const char of selector) {
    if (quote) {
      current += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.replace(/\s+/gu, " ").trim()).filter(Boolean);
}

/**
 * 解析 CSS 规则与声明。
 * 返回 [{ selector, selectorParts, property, value, line }]。
 * 只处理样式规则，@media/@container/@supports/@layer 进入其内部继续解析。
 */
export function parseRules(text) {
  const source = stripComments(text);
  const rules = [];
  const stack = [];
  let bufferStart = 0;
  let line = 1;
  let last = 0;

  const lineAt = (index) => {
    while (last < index) {
      if (source[last] === "\n") line += 1;
      last += 1;
    }
    return line;
  };

  const currentSelector = () => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].selector) return stack[i].selector;
    }
    return "";
  };
  const currentSkip = () => stack.some((frame) => frame.skip);

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      const prelude = source.slice(bufferStart, index).trim();
      const isAtRule = prelude.startsWith("@");
      const skipAtRule = isAtRule && /^@(?:-webkit-)?keyframes\b|^@font-face\b|^@property\b/u.test(prelude);
      stack.push({
        selector: isAtRule ? null : splitSelectors(prelude),
        skip: skipAtRule || currentSkip(),
      });
      bufferStart = index + 1;
    } else if (char === "}") {
      stack.pop();
      bufferStart = index + 1;
    } else if (char === ";") {
      const frame = stack[stack.length - 1];
      const selector = currentSelector();
      if (frame && frame.selector && selector && !currentSkip()) {
        const declaration = source.slice(bufferStart, index).trim();
        const colon = declaration.indexOf(":");
        if (colon > 0 && !declaration.startsWith("@")) {
          const property = declaration.slice(0, colon).trim().toLowerCase();
          const value = declaration.slice(colon + 1).replace(/\s+/gu, " ").trim();
          if (property && value) {
            const selectorText = Array.isArray(selector) ? selector.join(", ") : selector;
            rules.push({
              selector: selectorText,
              selectorParts: Array.isArray(selector) ? selector : splitSelectors(selectorText),
              property,
              value,
              line: lineAt(bufferStart),
            });
          }
        }
      }
      bufferStart = index + 1;
    }
  }
  return rules;
}

/** 把规则按「选择器 → 声明」聚合，便于报告。 */
export function groupBySelector(rules) {
  const map = new Map();
  for (const rule of rules) {
    const key = rule.selector;
    if (!map.has(key)) map.set(key, { selector: key, declarations: [] });
    map.get(key).declarations.push(rule);
  }
  return [...map.values()];
}
