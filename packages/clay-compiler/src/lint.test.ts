/**
 * AST 白名单单测：合法/非法 TSX 的 issue code 与路径。
 */
import { describe, expect, it } from 'vitest';

import { CLAY_CODES } from './errors.js';
import { lintAst, parseSource, precheckSource } from './lint.js';
import { VALID_BOX_SOURCE, sourceWithImport, wrapRecipe } from './__fixtures__/sources.js';

/** 编译前置链路（precheck→parse→lint），返回 issue code 列表。 */
function lintCodes(source: string): { codes: string[]; ok: boolean } {
  const precheck = precheckSource(source);
  if (!precheck.ok) {
    return { codes: precheck.issues.map((entry) => entry.code), ok: false };
  }
  const parsed = parseSource(precheck.normalizedSource);
  if (!parsed.ok || parsed.sourceFile === null) {
    return { codes: parsed.issues.map((entry) => entry.code), ok: false };
  }
  const lint = lintAst(parsed.sourceFile, precheck.normalizedSource);
  return { codes: lint.issues.filter((entry) => entry.severity === 'error').map((entry) => entry.code), ok: lint.ok };
}

/** 断言包含指定 code。 */
function expectCode(source: string, code: string): void {
  const result = lintCodes(source);
  expect(result.ok).toBe(false);
  expect(result.codes).toContain(code);
}

describe('合法配方', () => {
  it('VALID_BOX_SOURCE 通过预检/解析/白名单', () => {
    const result = lintCodes(VALID_BOX_SOURCE);
    expect(result.codes).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('JSX 属性 initializer 的数字/字符串字面量放行（radius={1.2}、segments={24}）', () => {
    const source = wrapRecipe(
      'export default function recipe(props) { return (<Group><Box size={[10, 8, 6]} radius={1.2} smoothness={4} color={props.color} /><Cyl radius={2} radiusTop={1.2} height={10} segments={24} position={[0, 6, 0]} color={shade(props.color, 0.2)} /><Box size={[3, 1, 0.5]} position={[0, 4, 3.2]} color={palette().paper} /></Group>); }',
    );
    const result = lintCodes(source);
    expect(result.codes).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('JSX children 位置的字面量仍然拒绝（{42} / {"x"}）', () => {
    expect(lintCodes(wrapRecipe('export default function recipe(props) { return (<Group>{42}</Group>); }')).codes).toContain(
      CLAY_CODES.jsxTextForbidden,
    );
    expect(lintCodes(wrapRecipe('export default function recipe(props) { return (<Group>{"x"}</Group>); }')).codes).toContain(
      CLAY_CODES.stringLiteralForbidden,
    );
  });

});

describe('非法 source（逐规则）', () => {
  it('只允许 @guiwei/clay-kit import', () => {
    expectCode(sourceWithImport("import fs from 'node:fs';"), CLAY_CODES.importForbidden);
  });

  it('禁止 namespace import 与 import 别名', () => {
    expectCode(sourceWithImport("import * as kit from '@guiwei/clay-kit';"), CLAY_CODES.importNamespaceForbidden);
    expectCode(sourceWithImport("import { Box as B } from '@guiwei/clay-kit';"), CLAY_CODES.importAliasForbidden);
  });

  it('禁止小写/成员 JSX 标签与未知组件', () => {
    expectCode(wrapRecipe('export default function recipe(props) { return (<mesh />); }'), CLAY_CODES.jsxTagForbidden);
    expectCode(wrapRecipe('export default function recipe(props) { return (<Box.Mesh />); }'), CLAY_CODES.jsxMemberTagForbidden);
  });

  it('禁止 JSX 文本子节点与字面量 children', () => {
    expectCode(wrapRecipe('export default function recipe(props) { return (<Group>hello</Group>); }'), CLAY_CODES.jsxTextForbidden);
    expectCode(wrapRecipe('export default function recipe(props) { return (<Group>{42}</Group>); }'), CLAY_CODES.jsxTextForbidden);
  });

  it('禁止 JSX spread 与未知属性', () => {
    expectCode(wrapRecipe('export default function recipe(props) { return (<Box {...props} />); }'), CLAY_CODES.jsxSpreadForbidden);
    expectCode(wrapRecipe('export default function recipe(props) { return (<Box foo={1} />); }'), CLAY_CODES.jsxPropUnknown);
  });

  it('禁止颜色字面量与普通字符串字面量', () => {
    expectCode(wrapRecipe('export default function recipe(props) { return (<Box size={[1,2,3]} color="#ff0000" />); }'), CLAY_CODES.colorLiteral);
    expectCode(wrapRecipe('export default function recipe(props) { const name = "abc"; return (<Group />); }'), CLAY_CODES.stringLiteralForbidden);
  });

  it('禁止禁用标识符（eval/globalThis/require/process/Date）', () => {
    for (const statement of [
      "const value = eval('1');",
      'const value = globalThis;',
      "const value = require('node:fs');",
      'const value = process;',
      'const value = Date.now();',
    ]) {
      expectCode(wrapRecipe(`export default function recipe(props) { ${statement} return (<Group />); }`), CLAY_CODES.identifierForbidden);
    }
  });

  it('禁止 constructor/__proto__ 等危险属性', () => {
    expectCode(wrapRecipe('export default function recipe(props) { const c = ({}).constructor; return (<Group />); }'), CLAY_CODES.propertyForbidden);
    expectCode(wrapRecipe('export default function recipe(props) { const p = props.__proto__; return (<Group />); }'), CLAY_CODES.propertyForbidden);
  });

  it('禁止 new/class/async/for/while/switch/try/正则/模板串', () => {
    const bodies: readonly string[] = [
      'const a = new Date();',
      'class Foo {}',
      'async function helper() { return 1; }',
      'const helper = async () => 1;',
      'for (let index = 0; index < 3; index += 1) { const a = 1; }',
      'let index = 0; while (index < 2) { index += 1; }',
      'switch (1) { default: break; }',
      'try { const a = 1; } catch (error) { const b = 2; }',
      'const r = /abc/;',
    ];
    for (const body of bodies) {
      const codes = lintCodes(wrapRecipe(`export default function recipe(props) { ${body} return (<Group />); }`)).codes;
      expect(codes).toContain(CLAY_CODES.useForbidden);
    }
    expect(lintCodes(wrapRecipe('export default function recipe(props) { const s = `x`; return (<Group />); }')).codes).toContain(
      CLAY_CODES.stringLiteralForbidden,
    );
  });

  it('禁止对 props 赋值', () => {
    expectCode(wrapRecipe('export default function recipe(props) { props.color = "#ffffff"; return (<Group />); }'), CLAY_CODES.colorLiteral);
  });

  it('默认导出必须存在且只接收 1 个参数', () => {
    expectCode(wrapRecipe('const value = 1;'), CLAY_CODES.defaultExportMissing);
    expectCode(wrapRecipe('export default function recipe(a, b) { return (<Group />); }'), CLAY_CODES.paramsInvalid);
  });

  it('禁止 recipe 直接递归', () => {
    expectCode(wrapRecipe('export default function recipe(props) { return recipe(props); }'), CLAY_CODES.recursionForbidden);
  });

  it('source 超限/字符集/语法错误', () => {
    expect(lintCodes('x'.repeat(60_000)).codes).toContain(CLAY_CODES.sourceTooLarge);
    expect(lintCodes('const a = 1;\u0001').codes).toContain(CLAY_CODES.sourceInvalidCharset);
    // 中文「」与破折号等可打印标点合法（注释/文档文本）。
    expect(lintCodes('// 说明：「开口篮」— 好\nconst a = 1;\u007f').codes).toContain(CLAY_CODES.sourceInvalidCharset);
    expect(lintCodes('export default function recipe(props) { return (<Group>; }').codes).toContain(CLAY_CODES.syntaxError);
  });

  it('AST helper/嵌套预算给出稳定 code', () => {
    const helpers = Array.from({ length: 9 }, (_, index) => `const helper${index} = () => 1;`).join('');
    expect(lintCodes(wrapRecipe(`${helpers}export default function recipe(props) { return (<Group />); }`)).codes).toContain(
      CLAY_CODES.budgetHelpers,
    );
    const nested = `${'<Group>'.repeat(45)}<Box size={[1,1,1]} color={props.color} />${'</Group>'.repeat(45)}`;
    expect(lintCodes(wrapRecipe(`export default function recipe(props) { return (${nested}); }`)).codes).toContain(
      CLAY_CODES.budgetAstDepth,
    );
  });
});
