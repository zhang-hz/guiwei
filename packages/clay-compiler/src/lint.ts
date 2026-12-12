/**
 * S1–S4：source 前置检查、TSX 解析与 AST 白名单校验。
 *
 * 职责：把不可信 TSX 源码压缩成「只允许 kit 组件与纯表达式」的受限子集，并输出结构化 issue
 * （源码路径为 `L<line>:C<col>`）；任何 error 都会阻止后续 transpile 与沙箱求值。
 *
 * 权威设计：`docs/progress/ai-clay-codegen/implementation/03-compiler-sandbox.md` §2。
 *
 * 约束：
 * - 白名单 fail-closed：未显式允许的节点/标识符/属性一律拒绝；
 * - 不做「先求值再检查」；lint 阶段不求值、不执行任何用户代码；
 * - 不解析形状/cue/类别头信息；几何身份只由节点参数表达，避免按类别路由骨架。
 */
import ts from 'typescript';

import { errorIssue, warningIssue, CLAY_CODES } from './errors.js';
import {
  ALLOWED_JSX_ENUM_PROPS,
  ALLOWED_JSX_PROPS,
  ALLOWED_JSX_TAGS,
  ALLOWED_KIT_IMPORTS,
  ALLOWED_MATH_MEMBERS,
  FORBIDDEN_IDENTIFIERS,
  FORBIDDEN_PROPERTIES,
} from './lint-rules.js';
import type { ClayIssue } from './types.js';
import { CLAY_LIMITS } from './types.js';

/** 前置检查结果。 */
export interface PrecheckResult {
  readonly ok: boolean;
  readonly normalizedSource: string;
  readonly issues: readonly ClayIssue[];
}

/**
 * S1：source 前置检查（字节/行/字符集/BOM）。
 *
 * @param source 原始 TSX 文本。
 * @returns 规范化 source 与问题列表（空表示通过）。
 */
export function precheckSource(source: string): PrecheckResult {
  const normalizedSource = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const issues: ClayIssue[] = [];
  if (typeof source !== 'string') {
    issues.push(errorIssue(CLAY_CODES.sourceEmpty, '$', '源码必须是字符串'));
    return { ok: false, normalizedSource: '', issues };
  }
  if (normalizedSource.trim().length === 0) {
    issues.push(errorIssue(CLAY_CODES.sourceEmpty, '$', '源码为空', { hint: '输出一个 export default function recipe(props) 的 TSX 配方' }));
    return { ok: false, normalizedSource, issues };
  }
  const bytes = Buffer.byteLength(normalizedSource, 'utf8');
  if (bytes > CLAY_LIMITS.maxSourceBytes) {
    issues.push(
      errorIssue(CLAY_CODES.sourceTooLarge, '$', `源码 ${bytes} 字节超过 ${CLAY_LIMITS.maxSourceBytes} 字节（48KB）`, {
        hint: '删除冗余 helper、合并重复部件，或改用数组 map 生成',
      }),
    );
  }
  const lineCount = normalizedSource.split('\n').length;
  if (lineCount > CLAY_LIMITS.maxSourceLines) {
    issues.push(
      errorIssue(CLAY_CODES.sourceTooLarge, '$', `源码 ${lineCount} 行超过 ${CLAY_LIMITS.maxSourceLines} 行`, {
        hint: '压缩部件定义，避免逐件复制',
      }),
    );
  }
  // 允许：可打印 Unicode（含中文/中文标点「」、全角符号、破折号等）；
  // 禁止：控制字符（C0/C1）、DEL、零宽/双向控制字符（防注入与视觉混淆）。
  const isForbiddenCodePoint = (code: number): boolean => {
    if (code === 0x0a || code === 0x09 || code === 0x0d) {
      return false;
    }
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
    if (code >= 0x80 && code <= 0x9f) {
      return true;
    }
    // 零宽/双向格式控制字符（U+200B–U+200F、U+202A–U+202E、U+2066–U+2069、U+FEFF）。
    if ((code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e)) {
      return true;
    }
    if (code >= 0x2066 && code <= 0x2069) {
      return true;
    }
    return code === 0xfeff;
  };
  const invalid = [...normalizedSource].find((char) => isForbiddenCodePoint(char.codePointAt(0) ?? 0));
  if (invalid !== undefined) {
    const codePoint = invalid.codePointAt(0) ?? 0;
    issues.push(
      errorIssue(CLAY_CODES.sourceInvalidCharset, '$', `源码包含不允许的字符 U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`, {
        hint: '只使用可打印字符；禁止控制字符与零宽/双向控制字符',
      }),
    );
  }
  return { ok: issues.length === 0, normalizedSource, issues };
}

/** 解析结果。 */
export interface ParseResult {
  readonly ok: boolean;
  readonly sourceFile: ts.SourceFile | null;
  readonly issues: readonly ClayIssue[];
}

/**
 * S2：用 TypeScript 解析 TSX（不执行、不类型检查）。
 *
 * @param source 规范化 source（建议先经 {@link precheckSource}）。
 * @returns SourceFile 与语法诊断。
 */
export function parseSource(source: string): ParseResult {
  const sourceFile = ts.createSourceFile('recipe.tsx', source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  const issues: ClayIssue[] = [];
  const diagnostics =
    (sourceFile as unknown as { readonly parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  for (const diagnostic of diagnostics) {
    const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    issues.push(
      errorIssue(
        CLAY_CODES.syntaxError,
        `L${position.line + 1}:C${position.character + 1}`,
        `TSX 语法错误：${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`,
      ),
    );
  }
  return { ok: issues.length === 0, sourceFile, issues };
}

/** 白名单校验结果。 */
export interface LintResult {
  readonly ok: boolean;
  readonly issues: readonly ClayIssue[];
  readonly astNodes: number;
  readonly helpers: readonly string[];
}

/** 源码位置字符串。 */
function positionOf(sourceFile: ts.SourceFile, node: ts.Node): string {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return `L${position.line + 1}:C${position.character + 1}`;
}

/** 判断标识符是否处于「引用」位置（而非属性名/键/参数/声明名/JSX 属性名）。 */
function isReferenceIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) {
    return true;
  }
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return false;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === node) {
    return false;
  }
  if (ts.isJsxAttribute(parent) && parent.name === node) {
    return false;
  }
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) {
    return false;
  }
  if (ts.isVariableDeclaration(parent) && parent.name === node) {
    return false;
  }
  if (
    (ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent) || ts.isArrowFunction(parent)) &&
    parent.name === node
  ) {
    return false;
  }
  return true;
}

/** 收集顶层 helper 名称（function 与 const arrow）。 */
function collectHelperNames(sourceFile: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      names.push(statement.name.text);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined && ts.isArrowFunction(declaration.initializer)) {
          names.push(declaration.name.text);
        }
      }
    }
  }
  return names;
}

/** 收集默认导出函数（用于名称调用校验与参数个数）。 */
interface DefaultExportInfo {
  found: boolean;
  paramCount: number;
  name: string | null;
}

/** AST 白名单访问器状态。 */
interface VisitorState {
  readonly sourceFile: ts.SourceFile;
  readonly issues: ClayIssue[];
  readonly helperNames: ReadonlySet<string>;
  readonly defaultExport: DefaultExportInfo;
  nodeCount: number;
  maxDepth: number;
}

/** 报错。 */
function report(state: VisitorState, code: keyof typeof CLAY_CODES, node: ts.Node, message: string, hint?: string): void {
  state.issues.push(
    errorIssue(CLAY_CODES[code], positionOf(state.sourceFile, node), message, hint === undefined ? {} : { hint }),
  );
}

/** 检查允许的 kit import。 */
function checkImport(state: VisitorState, node: ts.ImportDeclaration): void {
  const specifier = node.moduleSpecifier;
  if (!ts.isStringLiteral(specifier) || specifier.text !== '@guiwei/clay-kit') {
    report(state, 'importForbidden', node, '只允许 import `@guiwei/clay-kit`', '删除其它 import；模型只能由 kit 组件构成');
    return;
  }
  const clause = node.importClause;
  if (clause === undefined) {
    return;
  }
  if (clause.name !== undefined) {
    report(state, 'importForbidden', clause.name, '禁止 default import（请按名称导入组件）');
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined) {
    return;
  }
  if (ts.isNamespaceImport(bindings)) {
    report(state, 'importNamespaceForbidden', bindings, '禁止 namespace import（`import * as kit`）', '按名称导入：import { Group, Box } from "@guiwei/clay-kit"');
    return;
  }
  for (const element of bindings.elements) {
    if (element.propertyName !== undefined) {
      report(state, 'importAliasForbidden', element, '禁止 import 别名（few-shot 名称必须一致）');
    }
    const importedName = element.propertyName?.text ?? element.name.text;
    if (!ALLOWED_KIT_IMPORTS.has(importedName)) {
      report(state, 'importNameUnknown', element, `未知的 kit 导出：${importedName}`, '使用 Group/Box/Cyl/Sphere/Lathe/Torus/Circle/Plate/Wedge/Capsule/Tube/shade/palette 与类型 RecipeProps');
    }
  }
}

/** 检查 JSX 标签与属性。 */
function checkJsx(state: VisitorState, node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): void {
  const tagName = node.tagName;
  if (!ts.isIdentifier(tagName)) {
    report(state, 'jsxMemberTagForbidden', node, 'JSX 标签必须是 kit 组件标识符，不能是成员表达式');
    return;
  }
  if (!ALLOWED_JSX_TAGS.has(tagName.text)) {
    report(state, 'jsxTagForbidden', node, `JSX 标签「${tagName.text}」不是允许的 kit 组件`, '允许：Group/Box/Cyl/Sphere/Lathe/Torus/Circle/Plate/Wedge/Capsule/Tube/Fragment');
  }
  for (const attribute of node.attributes.properties) {
    if (ts.isJsxSpreadAttribute(attribute)) {
      report(state, 'jsxSpreadForbidden', attribute, '禁止 JSX spread 属性（`{...props}`）', '显式写出每个属性');
      continue;
    }
    if (!ts.isIdentifier(attribute.name) || !ALLOWED_JSX_PROPS.has(attribute.name.text)) {
      report(state, 'jsxPropUnknown', attribute, `未知的 JSX 属性「${ts.isIdentifier(attribute.name) ? attribute.name.text : '…'}」`, '核对 kit 组件 props');
    }
  }
}

/** 判断字符串是否处于允许位置（import specifier / 对象键 / 枚举属性值）。 */
function isAllowedStringLiteral(node: ts.StringLiteral): boolean {
  const parent = node.parent;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || (ts.isPropertyAssignment(parent) && parent.name === node)) {
    return true;
  }
  // `cap="round"`（initializer 直接是字符串）与 `cap={"round"}`（包一层 JsxExpression）。
  const attribute = ts.isJsxAttribute(parent)
    ? parent
    : ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)
      ? parent.parent
      : null;
  if (attribute !== null && ts.isIdentifier(attribute.name)) {
    return ALLOWED_JSX_ENUM_PROPS.get(attribute.name.text)?.has(node.text) === true;
  }
  return false;
}

/** 判断调用是否允许。 */
function checkCall(state: VisitorState, node: ts.CallExpression): void {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) {
    if (callee.text === 'shade' || callee.text === 'palette' || state.helperNames.has(callee.text)) {
      return;
    }
    report(state, 'useForbidden', node, `禁止调用「${callee.text}」（只允许 shade/palette/本地 helper）`);
    return;
  }
  if (ts.isPropertyAccessExpression(callee)) {
    if (callee.name.text === 'map') {
      return;
    }
    if (ts.isIdentifier(callee.expression) && callee.expression.text === 'Math' && ALLOWED_MATH_MEMBERS.has(callee.name.text)) {
      return;
    }
    report(state, 'useForbidden', node, `禁止调用「…${callee.name.text}」`, '只允许 map 与 Math 的纯函数');
    return;
  }
  report(state, 'useForbidden', node, '禁止该调用表达式');
}

/** 遍历 AST 做白名单校验。 */
function visit(state: VisitorState, node: ts.Node, depth: number): void {
  state.nodeCount += 1;
  state.maxDepth = Math.max(state.maxDepth, depth);
  if (state.nodeCount > CLAY_LIMITS.maxAstNodes) {
    report(state, 'budgetAstNodes', node, `AST 节点数超过 ${CLAY_LIMITS.maxAstNodes}`, '压缩 helper 与部件定义');
    return;
  }

  if (ts.isImportDeclaration(node)) {
    checkImport(state, node);
  }
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    checkJsx(state, node);
  }
  if (ts.isJsxText(node) && node.text.trim().length > 0) {
    report(state, 'jsxTextForbidden', node, '禁止 JSX 文本子节点', '把文字改成几何部件（贴花/标签用薄 Box 或 Circle）');
  }
  // JSX 子节点位置的字面量拦截：只有「children 位置」的字面量（`{42}` / `{"text"}`）才是文本注入；
  // JsxAttribute 的 initializer（如 radius={1.2}、segments={24}、size={[...]}）是合法属性值，必须放行。
  // 判定方式：JsxExpression 的父节点是 JsxElement/JsxFragment（children 位置）；父节点为 JsxAttribute 时放行。
  if (node.kind === ts.SyntaxKind.JsxExpression) {
    const parent = node.parent;
    const isAttributeInitializer = parent !== undefined && parent.kind === ts.SyntaxKind.JsxAttribute;
    const expression = (node as ts.JsxExpression).expression;
    if (
      !isAttributeInitializer &&
      expression !== undefined &&
      (ts.isStringLiteral(expression) || ts.isNumericLiteral(expression))
    ) {
      report(state, 'jsxTextForbidden', node, '禁止以字面量作为 JSX 子节点（文本/数字）', '子节点必须是 kit 组件');
    }
  }
  if (ts.isStringLiteral(node) && !isAllowedStringLiteral(node)) {
    if (/^#[0-9a-f]{6}$/iu.test(node.text)) {
      report(state, 'colorLiteral', node, '禁止颜色字面量', '用 shade(props.color, amount) 或 palette().paper/ink/light/dark/rubber/glow 派生');
    } else {
      report(state, 'stringLiteralForbidden', node, '禁止字符串字面量（import 说明符/对象键除外）', '颜色用 shade/palette；数值用数字字面量');
    }
  }
  if (ts.isTemplateLiteral(node)) {
    report(state, 'stringLiteralForbidden', node, '禁止模板字符串');
  }
  if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.has(node.text) && isReferenceIdentifier(node)) {
    report(state, 'identifierForbidden', node, `禁止使用标识符「${node.text}」`);
  }
  if (ts.isPropertyAccessExpression(node) && FORBIDDEN_PROPERTIES.has(node.name.text)) {
    report(state, 'propertyForbidden', node, `禁止访问属性「${node.name.text}」`);
  }
  if (ts.isPropertyAssignment(node)) {
    const name = node.name;
    const text = ts.isIdentifier(name) ? name.text : ts.isStringLiteral(name) ? name.text : null;
    if (text !== null && FORBIDDEN_PROPERTIES.has(text)) {
      report(state, 'propertyForbidden', node, `禁止使用属性名「${text}」`);
    }
  }
  if (ts.isNewExpression(node)) {
    report(state, 'useForbidden', node, '禁止 new 表达式', '配方只允许声明式 kit 组件');
  }
  if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
    report(state, 'useForbidden', node, '禁止 class');
  }
  if (
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node) ||
    ts.isSwitchStatement(node) ||
    ts.isTryStatement(node) ||
    ts.isThrowStatement(node)
  ) {
    report(state, 'useForbidden', node, '禁止循环/switch/try/throw（用 map 与条件表达式）');
  }
  if (ts.isRegularExpressionLiteral(node) || ts.isTaggedTemplateExpression(node)) {
    report(state, 'useForbidden', node, '禁止正则与 tag 模板');
  }
  if (ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isArrowFunction(node)) {
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
    if (modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) === true) {
      report(state, 'useForbidden', node, '禁止 async 函数');
    }
    for (const parameter of node.parameters) {
      if (parameter.dotDotDotToken !== undefined) {
        report(state, 'useForbidden', parameter, '禁止 rest 参数');
      }
      if (parameter.initializer !== undefined) {
        report(state, 'useForbidden', parameter, '禁止默认参数');
      }
    }
  }
  if (ts.isAwaitExpression(node) || ts.isYieldExpression(node)) {
    report(state, 'useForbidden', node, '禁止 async/await/yield');
  }
  if (ts.isCallExpression(node)) {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      report(state, 'useForbidden', node, '禁止动态 import()');
    } else {
      checkCall(state, node);
    }
  }
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (
      operator === ts.SyntaxKind.EqualsToken ||
      operator === ts.SyntaxKind.PlusEqualsToken ||
      operator === ts.SyntaxKind.MinusEqualsToken
    ) {
      const left = node.left;
      if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && left.expression.text === 'props') {
        report(state, 'useForbidden', node, '禁止修改 props', '在局部变量上计算派生值');
      }
      if (!ts.isPropertyAccessExpression(left) && !ts.isElementAccessExpression(left) && !ts.isIdentifier(left)) {
        report(state, 'useForbidden', node, '禁止该赋值目标');
      }
    }
    if (operator === ts.SyntaxKind.InstanceOfKeyword || operator === ts.SyntaxKind.InKeyword) {
      report(state, 'useForbidden', node, '禁止 instanceof/in 运算符');
    }
  }
  if (
    node.kind === ts.SyntaxKind.DeleteExpression ||
    ts.isTypeOfExpression(node) ||
    ts.isSpreadElement(node) ||
    ts.isSpreadAssignment(node)
  ) {
    report(state, 'useForbidden', node, '禁止 delete/typeof/spread 表达式');
  }
  if (node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword) {
    report(state, 'useForbidden', node, '禁止 this/super');
  }
  if (ts.isFunctionDeclaration(node) && node.modifiers !== undefined) {
    const isDefault = node.modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (isDefault) {
      state.defaultExport.found = true;
      state.defaultExport.paramCount = node.parameters.length;
      state.defaultExport.name = node.name?.text ?? null;
    }
  }
  if (ts.isExportAssignment(node)) {
    state.defaultExport.found = true;
    const expression = node.expression;
    if (ts.isIdentifier(expression)) {
      state.defaultExport.name = expression.text;
    } else if (ts.isArrowFunction(expression)) {
      state.defaultExport.paramCount = expression.parameters.length;
    } else {
      report(state, 'defaultExportMissing', node, '默认导出必须是 recipe 函数');
    }
  }

  ts.forEachChild(node, (child) => visit(state, child, depth + 1));
}

/** 检查默认导出契约与递归。 */
function checkDefaultExport(state: VisitorState): void {
  if (!state.defaultExport.found) {
    state.issues.push(
      errorIssue(CLAY_CODES.defaultExportMissing, '$', '缺少 `export default function recipe(props)`', {
        hint: '必须默认导出唯一 recipe 函数，接收 { color, size, seed }',
      }),
    );
    return;
  }
  if (state.defaultExport.paramCount !== 1) {
    state.issues.push(
      errorIssue(CLAY_CODES.paramsInvalid, '$', `recipe 必须只接收 1 个 props 参数（实际 ${state.defaultExport.paramCount}）`),
    );
  }
  const name = state.defaultExport.name;
  if (name !== null) {
    const recursive = findSelfCall(state.sourceFile, name);
    for (const node of recursive) {
      state.issues.push(errorIssue(CLAY_CODES.recursionForbidden, positionOf(state.sourceFile, node), '禁止递归调用 recipe 自身'));
    }
  }
}

/** 查找指定函数名在函数体内对自身的调用（直接递归）。 */
function findSelfCall(sourceFile: ts.SourceFile, name: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visitInner = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) {
      calls.push(node);
    }
    ts.forEachChild(node, visitInner);
  };
  visitInner(sourceFile);
  return calls;
}

/**
 * S3+S4：AST 白名单校验。
 *
 * @param sourceFile 解析后的 SourceFile。
 * @param normalizedSource 规范化 source（用于 flat 告警与稳定诊断）。
 * @returns 校验结果与 AST 统计。
 */
export function lintAst(sourceFile: ts.SourceFile, normalizedSource: string): LintResult {
  const helperNames = collectHelperNames(sourceFile);
  const state: VisitorState = {
    sourceFile,
    issues: [],
    helperNames: new Set(helperNames),
    defaultExport: { found: false, paramCount: 0, name: null },
    nodeCount: 0,
    maxDepth: 0,
  };
  visit(state, sourceFile, 0);
  checkDefaultExport(state);
  if (helperNames.length > CLAY_LIMITS.maxHelpers) {
    state.issues.push(
      errorIssue(CLAY_CODES.budgetHelpers, '$', `helper 函数 ${helperNames.length} 个超过 ${CLAY_LIMITS.maxHelpers} 个`),
    );
  }
  if (state.maxDepth > CLAY_LIMITS.maxAstDepth) {
    state.issues.push(
      errorIssue(CLAY_CODES.budgetAstDepth, '$', `AST 嵌套 ${state.maxDepth} 层超过 ${CLAY_LIMITS.maxAstDepth} 层`),
    );
  }
  // flat 属性：IR schema 无该字段，kit 会忽略；给出一次 warning 让 AI 知道（不阻断）。
  if (/\bflat\s*=/.test(normalizedSource)) {
    state.issues.push(
      warningIssue(CLAY_CODES.irDefaulted, 'source', 'flat（分面法线）在 IR 中不可表达，将被忽略', {
        hint: '删除 flat 属性；统一使用平滑法线',
      }),
    );
  }
  return {
    ok: state.issues.every((entry) => entry.severity !== 'error'),
    issues: state.issues,
    astNodes: state.nodeCount,
    helpers: helperNames,
  };
}
