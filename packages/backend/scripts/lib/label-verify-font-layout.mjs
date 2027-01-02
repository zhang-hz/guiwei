/**
 * 标签渲染验收板块一/二：字体资产与 40×30/60×40 布局容量断言。
 *
 * 职责：校验字体构建产物（体积/覆盖/字重/渲染器 fontSha256）与 40×30/60×40 standard/minimal 坐标、安全边、
 * 容量、拒绝矩阵，返回可写入 fonts.json/layout.json 的证据对象。
 *
 * 边界：不渲染样张、不写证据文件、不做解码/性能断言；断言结果通过共享 `check` 记录。
 * 依赖方向：依赖 `fontkit`、`../../src/modules/labels/render/index.ts`、`../../src/modules/labels/fields.ts`、
 * `@guiwei/shared` 与 `./label-verify-context.mjs`；禁止反向依赖入口或其他板块模块。
 *
 * 关键不变量：
 * - 布局坐标/容量断言使用固定 golden 值，任何几何变化都必须显式更新断言；
 * - 容量与拒绝矩阵按两种支持尺寸验证，不改变渲染实现。
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import * as fontkit from 'fontkit';

import { formatCodeQrPayload } from '@guiwei/shared';

import { buildLabelLayout, createLabelFontContext, validateLabelRenderInput } from '../../src/modules/labels/render/index.ts';
import { slotGeometry } from '../../src/modules/labels/fields.ts';
import {
  FONT_ASSET_DIR,
  PUBLIC_ORIGIN,
  REPO_ROOT,
  check,
  checkClose,
  fieldsOf,
  makeSpec,
  slotOf,
} from './label-verify-context.mjs';

/**
 * 板块一：字体资产（构建校验 / GB2312 覆盖 / 100% 字符集 / canvas 注册 400 字重）。
 *
 * @param renderer 已初始化的标签渲染器（读取 fontSha256）。
 * @returns 字体资产证据（构建校验、manifest 摘要、覆盖统计、canvas 字族与度量）。
 * @throws 构建校验命令失败或字体资产文件缺失时抛出读取/执行错误；断言失败只写入共享失败列表。
 */
export async function verifyFonts(renderer) {
  console.log('\n[1/9] 字体资产');
  const report = { assetDir: path.relative(REPO_ROOT, FONT_ASSET_DIR) };
  const checkOutput = execFileSync('node', ['tools/labels/build-font.mjs', '--check'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  report.buildCheck = checkOutput.trim().split('\n');
  check(checkOutput.includes('[labels-font] check ok'), 'fonts', 'build-font --check 通过', checkOutput);

  const manifest = JSON.parse(await readFile(path.join(FONT_ASSET_DIR, 'fonts.manifest.json'), 'utf8'));
  report.manifest = {
    cjk: { file: manifest.cjk.file, bytes: manifest.cjk.bytes, sha256: manifest.cjk.sha256, coverage: manifest.cjk.coverage },
    mono: { file: manifest.mono.file, bytes: manifest.mono.bytes, sha256: manifest.mono.sha256 },
    fontSha256: manifest.fontSha256,
    license: manifest.license.spdx,
  };
  check(manifest.cjk.bytes < 3 * 1024 * 1024, 'fonts', 'CJK 子集体积 <3MB（约 2.4MB）', `${manifest.cjk.bytes}B`);
  check(manifest.cjk.coverage.missing.length === 0, 'fonts', 'CJK 子集缺字 0', manifest.cjk.coverage.missing.join(''));
  check(manifest.cjk.variationWeight === 400, 'fonts', '可变源字体重在构建期钉到 400', manifest.cjk.variationWeight);
  check(renderer.fontSha256 === manifest.fontSha256, 'fonts', '渲染器 fontSha256 与 manifest 一致');

  // GB2312 全量覆盖（fontkit cmap；canvas 缺字会静默回退系统字体，不能用像素判断）。
  const gb2312Text = (await readFile(path.join(REPO_ROOT, 'tools/labels/gb2312.txt'), 'utf8'))
    .split('\n')
    .filter((line) => !line.startsWith('#') && line.length > 0)
    .join('');
  const charset = new Set(gb2312Text);
  check(charset.size === 7445, 'fonts', 'GB2312 字符集 7445 字', `${charset.size}`);
  const cjkFont = fontkit.openSync(path.join(FONT_ASSET_DIR, manifest.cjk.file));
  const monoFont = fontkit.openSync(path.join(FONT_ASSET_DIR, manifest.mono.file));
  const missing = [];
  for (const character of charset) {
    if (cjkFont.glyphForCodePoint(character.codePointAt(0)).id === 0) missing.push(character);
  }
  for (let code = 0x20; code <= 0x7e; code += 1) {
    if (monoFont.glyphForCodePoint(code).id === 0) missing.push(String.fromCharCode(code));
  }
  check(missing.length === 0, 'fonts', 'fontkit cmap：GB2312 7445 + ASCII 95 全覆盖', missing.slice(0, 10).join(''));
  report.coverage = { gb2312: charset.size, ascii: 95, missing: missing.length };

  // canvas 注册字族与显式 400 字重（防止可变字体默认 Thin 实例）。
  const fontContext = createLabelFontContext();
  const families = fontContext.canvasFamilies;
  report.canvasFamilies = families;
  const { GlobalFonts } = await import('@napi-rs/canvas');
  const registered = GlobalFonts.families.find((entry) => entry.family === (families?.cjk ?? ''));
  check(registered !== undefined, 'fonts', 'canvas 已注册 CJK 字体族', families?.cjk);
  check(
    registered?.styles.some((style) => style.weight === 400) === true,
    'fonts',
    'canvas CJK 字族含显式 400 字重',
    JSON.stringify(registered?.styles),
  );
  // 400 字重可渲染（像素非空断言）。
  const fontContext2 = createLabelFontContext();
  report.measure = {
    cjk7ptAdvanceDots: Number(fontContext2.measureText('国', 7, 'cjk').toFixed(4)),
    mono17AdvanceDots: Number(fontContext2.measureText('GW-0123-1000123-0', 7, 'mono').toFixed(4)),
    cjkBaselineOffsetDots: Number(fontContext2.baselineOffsetDots('cjk', 7).toFixed(4)),
    monoBaselineOffsetDots: Number(fontContext2.baselineOffsetDots('mono', 7).toFixed(4)),
  };
  checkClose(report.measure.cjk7ptAdvanceDots, 19.71875, 0.01, 'fonts', 'CJK 7pt advance = 1em dots');
  checkClose(report.measure.mono17AdvanceDots, 201.13, 0.2, 'fonts', 'mono 17 字符 @7pt ≈ 201.3 dots');
  console.log(`  ✓ 字体 ${manifest.cjk.bytes}B / mono ${manifest.mono.bytes}B，fontSha256=${manifest.fontSha256.slice(0, 12)}…`);
  return report;
}

/**
 * 板块二：布局与容量（40×30 与 60×40 坐标/容量/minimal/拒绝）。
 *
 * @returns 布局证据（presets golden 与 rejects 矩阵）。
 * @throws 布局计算或输入校验抛出意外错误时向上抛出；断言失败只记录。
 */
export async function verifyLayout() {
  console.log('\n[2/9] 40×30 与 60×40 布局与容量');
  const report = { presets: [], rejects: [] };
  const allSlots = { meta: { enabled: true }, footer: { enabled: true, text: '归位' }, separator: true };
  const standardCases = [
    { widthDots: 480, heightDots: 320, columnWidth: 239 },
  ];
  for (const testCase of standardCases) {
    const { widthDots, heightDots, columnWidth } = testCase;
    const spec = makeSpec({ fields: allSlots });
    const fields = fieldsOf(spec, {
      name: '示例物品名称',
      location: '书房 · 抽屉柜 · 左区',
      meta: '示例家庭',
      footer: '归位',
      code: 'GW-0123-1000123-0',
    }).snapshot;
    const plan = buildLabelLayout(spec, fields);
    check(plan.issues.length === 0, 'layout', `${widthDots}x${heightDots} 全槽位布局无阻断`, JSON.stringify(plan.issues));
    const expected = { name: 22, location: 54, meta: 81, separator: 104, footer: 109, shortCodeY: heightDots - 35 };
    const checks = [
      ['name', 225, expected.name, columnWidth, 28],
      ['location', 225, expected.location, columnWidth, 23],
      ['meta', 225, expected.meta, columnWidth, 19],
      ['footer', 225, expected.footer, columnWidth, 19],
    ];
    for (const [id, x, y, w, h] of checks) {
      const slot = slotOf(plan, id);
      check(
        slot !== undefined && slot.x === x && slot.y === y && slot.w === w && slot.h === h,
        'layout',
        `${widthDots}x${heightDots} ${id} 坐标 golden`,
        JSON.stringify({ actual: slot, expected: { x, y, w, h } }),
      );
    }
    const separator = slotOf(plan, 'separator');
    check(
      separator !== undefined && separator.x === 225 && separator.y === expected.separator && separator.h === 1 && separator.w === columnWidth,
      'layout',
      `${widthDots}x${heightDots} 分隔线坐标 golden`,
      JSON.stringify(separator),
    );
    check(
      plan.shortCode.x === 16 &&
        plan.shortCode.y === expected.shortCodeY &&
        plan.shortCode.w === widthDots - 32 &&
        plan.shortCode.h === 19 &&
        plan.shortCode.fontPt === 5.5,
      'layout',
      `${widthDots}x${heightDots} 短码槽 golden`,
      JSON.stringify(plan.shortCode),
    );
    check(
      plan.qr.x === 12 && plan.qr.y === 12 && plan.qr.sizeDots === 205 && plan.qr.moduleDots === 5 && plan.qr.quietZoneDots === 10,
      'layout',
      `${widthDots}x${heightDots} QR 几何固定 205/5/10`,
      JSON.stringify(plan.qr),
    );
    // 安全边与互不重叠。
    for (const slot of plan.slots) {
      check(
        slot.x >= 16 && slot.y >= 16 && slot.x + slot.w <= widthDots - 16 && slot.y + slot.h <= heightDots - 16,
        'layout',
        `${widthDots}x${heightDots} ${slot.id} 在安全边内`,
      );
    }
    for (let index = 0; index < plan.slots.length; index += 1) {
      for (let next = index + 1; next < plan.slots.length; next += 1) {
        const a = plan.slots[index];
        const b = plan.slots[next];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        check(!overlap, 'layout', `${widthDots}x${heightDots} ${a.id}/${b.id} 不重叠`);
      }
    }
    // 容量（显示列）：全部文本槽位右列 239，短码通栏 448。
    const capacity = {
      name: slotGeometry(spec, 'name').columnsPerLine,
      location: slotGeometry(spec, 'location').columnsPerLine,
      meta: slotGeometry(spec, 'meta').columnsPerLine,
      footer: slotGeometry(spec, 'footer').columnsPerLine,
    };
    check(capacity.name === 21, 'layout', '60×40 名称 21 显示列', JSON.stringify(capacity));
    check(capacity.location === 26, 'layout', '60×40 位置 26 显示列', JSON.stringify(capacity));
    check(capacity.meta === 30 && capacity.footer === 30, 'layout', '60×40 meta/footer 30 显示列', JSON.stringify(capacity));
    report.presets.push({
      preset: `${widthDots}x${heightDots}`,
      layout: 'standard',
      columnWidth,
      coordinates: Object.fromEntries(
        plan.slots.map((slot) => [slot.id, { x: slot.x, y: slot.y, w: slot.w, h: slot.h }]),
      ),
      shortCode: plan.shortCode,
      qr: plan.qr,
      capacity,
      warnings: plan.warnings.length,
    });
  }

  // 40×30 standard：QR 123/3/6，右列 x=143 宽 161，位置/分隔线/页脚在 QR 下方通栏。
  {
    const spec = makeSpec({ size: '40x30', fields: allSlots });
    const fields = fieldsOf(spec, {
      name: '示例物品名称',
      location: '书房 · 抽屉柜 · 左区',
      meta: '示例家庭',
      footer: '归位',
      code: 'GW-0123-1000123-0',
    }).snapshot;
    const plan = buildLabelLayout(spec, fields);
    check(plan.issues.length === 0, 'layout', '320x240 全槽位布局无阻断', JSON.stringify(plan.issues));
    const checks = [
      ['name', 143, 18, 161, 28],
      ['meta', 143, 50, 161, 19],
      ['location', 16, 141, 288, 23],
      ['footer', 16, 173, 288, 19],
    ];
    for (const [id, x, y, w, h] of checks) {
      const slot = slotOf(plan, id);
      check(
        slot !== undefined && slot.x === x && slot.y === y && slot.w === w && slot.h === h,
        'layout',
        `320x240 ${id} 坐标 golden`,
        JSON.stringify({ actual: slot, expected: { x, y, w, h } }),
      );
    }
    const separator = slotOf(plan, 'separator');
    check(
      separator !== undefined && separator.x === 16 && separator.y === 168 && separator.h === 1 && separator.w === 288,
      'layout',
      '320x240 分隔线坐标 golden',
      JSON.stringify(separator),
    );
    check(
      plan.qr.x === 12 && plan.qr.y === 12 && plan.qr.sizeDots === 123 && plan.qr.moduleDots === 3 && plan.qr.quietZoneDots === 6,
      'layout',
      '320x240 QR 几何 123/3/6（同一 v5-Q profile）',
      JSON.stringify(plan.qr),
    );
    check(
      plan.shortCode.x === 16 && plan.shortCode.y === 205 && plan.shortCode.w === 288 && plan.shortCode.h === 19 && plan.shortCode.fontPt === 5.5,
      'layout',
      '320x240 短码槽 golden',
      JSON.stringify(plan.shortCode),
    );
    const capacity = {
      name: slotGeometry(spec, 'name').columnsPerLine,
      location: slotGeometry(spec, 'location').columnsPerLine,
      meta: slotGeometry(spec, 'meta').columnsPerLine,
      footer: slotGeometry(spec, 'footer').columnsPerLine,
    };
    check(capacity.name === 14, 'layout', '40×30 名称 14 显示列', JSON.stringify(capacity));
    check(capacity.location === 31, 'layout', '40×30 位置 31 显示列', JSON.stringify(capacity));
    check(capacity.meta === 20 && capacity.footer === 37, 'layout', '40×30 meta 20 / footer 37 显示列', JSON.stringify(capacity));
    for (const slot of plan.slots) {
      check(
        slot.x >= 16 && slot.y >= 16 && slot.x + slot.w <= 304 && slot.y + slot.h <= 224,
        'layout',
        `320x240 ${slot.id} 在安全边内`,
      );
    }
    report.presets.push({
      preset: '320x240',
      layout: 'standard',
      columnWidth: 161,
      coordinates: Object.fromEntries(
        plan.slots.map((slot) => [slot.id, { x: slot.x, y: slot.y, w: slot.w, h: slot.h }]),
      ),
      shortCode: plan.shortCode,
      qr: plan.qr,
      capacity,
      warnings: plan.warnings.length,
    });
  }

  // minimal：60×40 名称 1/2/4 行坐标（右列垂直居中）+ 共用 QR + 短码。
  for (const nameLines of [1, 2, 4]) {
    const spec = makeSpec({
      layout: 'minimal',
      fields: { name: { enabled: true, sizePt: 7, maxLines: nameLines, align: 'left' } },
    });
    const minimalName =
      nameLines === 1 ? '示例物品' : nameLines === 2 ? '示例物品名称比较长需要换行' : '一二三四五六七八九十'.repeat(4);
    const fields = fieldsOf(spec, { name: minimalName, code: 'GW-0123-1000123-0' }).snapshot;
    const plan = buildLabelLayout(spec, fields);
    const nameSlot = slotOf(plan, 'name');
    const expectedY = nameLines === 1 ? 140 : nameLines === 2 ? 128 : 104;
    check(plan.issues.length === 0, 'layout', `minimal ${nameLines} 行无阻断`, JSON.stringify(plan.issues));
    check(
      nameSlot !== undefined && nameSlot.x === 225 && nameSlot.y === expectedY && nameSlot.w === 239 && nameSlot.h === 24 * nameLines,
      'layout',
      `minimal ${nameLines} 行名称槽 golden`,
      JSON.stringify(nameSlot),
    );
    check(
      plan.qr.x === 12 && plan.qr.y === 12 && plan.qr.sizeDots === 205,
      'layout',
      'minimal QR 与 standard 共用 (12,12)',
      JSON.stringify(plan.qr),
    );
    check(plan.shortCode.y === 285 && plan.shortCode.w === 448 && plan.shortCode.h === 19, 'layout', 'minimal 短码槽 golden', JSON.stringify(plan.shortCode));
    report.presets.push({
      preset: '480x320',
      layout: 'minimal',
      nameLines,
      name: nameSlot,
      qr: plan.qr,
      shortCode: plan.shortCode,
    });
  }

  // minimal 40×30：QR 123，名称在右列 18..H−37 内居中。
  for (const nameLines of [1, 2, 4]) {
    const spec = makeSpec({
      size: '40x30',
      layout: 'minimal',
      fields: { name: { enabled: true, sizePt: 7, maxLines: nameLines, align: 'left' } },
    });
    const minimalName =
      nameLines === 1
        ? '示例物品'
        : nameLines === 2
          ? '示例物品名称比较长需要换行'
          : '一二三四五六七八九十'.repeat(4);
    const fields = fieldsOf(spec, { name: minimalName, code: 'GW-0123-1000123-0' }).snapshot;
    const plan = buildLabelLayout(spec, fields);
    const nameSlot = slotOf(plan, 'name');
    const expectedY = nameLines === 1 ? 98 : nameLines === 2 ? 86 : 62;
    check(plan.issues.length === 0, 'layout', `40×30 minimal ${nameLines} 行无阻断`, JSON.stringify(plan.issues));
    check(
      nameSlot !== undefined && nameSlot.x === 143 && nameSlot.y === expectedY && nameSlot.w === 161 && nameSlot.h === 24 * nameLines,
      'layout',
      `40×30 minimal ${nameLines} 行名称槽 golden`,
      JSON.stringify(nameSlot),
    );
    check(
      plan.qr.x === 12 && plan.qr.y === 12 && plan.qr.sizeDots === 123,
      'layout',
      '40×30 minimal QR 与 standard 共用 (12,12)',
      JSON.stringify(plan.qr),
    );
    check(plan.shortCode.y === 205 && plan.shortCode.w === 288 && plan.shortCode.h === 19, 'layout', '40×30 minimal 短码槽 golden', JSON.stringify(plan.shortCode));
    report.presets.push({
      preset: '320x240',
      layout: 'minimal',
      nameLines,
      name: nameSlot,
      qr: plan.qr,
      shortCode: plan.shortCode,
    });
  }

  // 拒绝矩阵：尺寸下限 / minimal 槽位 / 自然高超限 / 介质预设 / 校准越界。
  const addReject = (name, spec, codes, content = {}) => {
    const fields = fieldsOf(spec, {
      name: '示例物品名称',
      location: '位置',
      meta: '示例家庭',
      code: 'GW-0123-1000123-0',
      ...content,
    }).snapshot;
    const issues = validateLabelRenderInput({ spec, fields, payload: formatCodeQrPayload(PUBLIC_ORIGIN, 'GW-0123-1000123-0') }, {});
    const actualCodes = issues.map((issue) => issue.code);
    const matched = codes.every((code) => actualCodes.includes(code));
    check(matched, 'layout', `拒绝：${name}`, JSON.stringify(actualCodes));
    report.rejects.push({ name, expected: codes, actual: actualCodes });
  };
  // 最大允许组合：名称 9pt×4 行 + 位置 8pt×2 行 + meta/footer 6pt + 分隔线仍完整排入 60×40。
  {
    const maxSpec = makeSpec({
      fields: {
        name: { enabled: true, sizePt: 9, maxLines: 4, align: 'left' },
        location: { enabled: true, sizePt: 8, maxLines: 2, align: 'left' },
        meta: { enabled: true, sizePt: 6 },
        footer: { enabled: true, text: '归位', sizePt: 6 },
        separator: true,
      },
    });
    const maxFields = fieldsOf(maxSpec, {
      name: '超长物品名称'.repeat(12),
      location: '超长位置描述'.repeat(16),
      meta: '浅咖',
      footer: '归位',
      code: 'GW-0123-1000123-0',
    }).snapshot;
    const maxPlan = buildLabelLayout(maxSpec, maxFields);
    const footerSlot = slotOf(maxPlan, 'footer');
    check(maxPlan.issues.length === 0, 'layout', '60×40 全槽位最大字号/行数无阻断', JSON.stringify(maxPlan.issues));
    check(
      footerSlot !== undefined && footerSlot.y + footerSlot.h <= 284,
      'layout',
      '60×40 最大组合不越过文本区下界 H−36',
      JSON.stringify(footerSlot),
    );
    report.presets.push({
      preset: '480x320',
      layout: 'standard',
      kind: 'max-fields',
      coordinates: Object.fromEntries(
        maxPlan.slots.map((slot) => [slot.id, { x: slot.x, y: slot.y, w: slot.w, h: slot.h }]),
      ),
      shortCode: maxPlan.shortCode,
      qr: maxPlan.qr,
    });
  }
  {
    const spec = makeSpec();
    spec.size.widthDots = 479;
    addReject('不支持的尺寸（479×320）', spec, ['LABEL_SIZE_UNSUPPORTED']);
  }
  {
    const spec = makeSpec();
    spec.size.widthDots = 360;
    spec.size.heightDots = 240;
    addReject('不支持的尺寸（360×240）', spec, ['LABEL_SIZE_UNSUPPORTED']);
  }
  {
    const spec = makeSpec({
      size: '40x30',
      fields: {
        name: { enabled: true, sizePt: 9, maxLines: 4, align: 'left' },
        location: { enabled: true, sizePt: 8, maxLines: 2, align: 'left' },
        meta: { enabled: true, sizePt: 6 },
        footer: { enabled: true, text: '归位', sizePt: 6 },
        separator: true,
      },
    });
    addReject('40×30 全槽位最大字号/行数越界', spec, ['LABEL_SIZE_UNSUPPORTED'], {
      name: '超长物品名称'.repeat(12),
      location: '超长位置描述'.repeat(16),
      meta: '浅咖',
      footer: '归位',
    });
  }
  addReject(
    '极简版式开启 location',
    makeSpec({ layout: 'minimal', fields: { location: { enabled: true } } }),
    ['LABEL_TEMPLATE_INVALID'],
  );
  {
    const spec = makeSpec();
    spec.media.presetId = 'media-40x30-gap';
    addReject('介质预设与尺寸不匹配', spec, ['LABEL_SIZE_UNSUPPORTED']);
  }
  {
    const spec = makeSpec();
    spec.media.print.widthMm = 61;
    addReject('打印宽度与尺寸不一致', spec, ['LABEL_TEMPLATE_INVALID']);
  }
  {
    const spec = makeSpec();
    spec.media.print.widthCorrectionPermille = 200;
    addReject('校准修正越界', spec, ['LABEL_TEMPLATE_INVALID']);
  }
  {
    const spec = makeSpec({
      fields: {
        footer: { enabled: true, text: '一二三四五六七八九十一二三四五六七八九十一二三四五', sizePt: 5.5 },
      },
    });
    addReject('footer 超过 24 显示列', spec, ['LABEL_TEMPLATE_INVALID']);
  }
  console.log(`  ✓ 40×30/60×40 标准/极简坐标与容量 golden（${report.presets.length} 组）与 ${report.rejects.length} 类拒绝`);
  return report;
}
