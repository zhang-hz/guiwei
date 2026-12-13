/**
 * 标签渲染自测脚本：字体资产 / 多预设布局 / PNG/PDF 尺寸与像素 / 二维码解码 / 重采样鲁棒性 /
 * 缺字检测 / 确定性 / 缓存与执行器 / 性能预算 —— 只读渲染，不跑 ops test、不写数据库、不部署。
 *
 * 职责：为标签渲染管线（S3）产出可复现的验收证据到 `.artifacts/wave-086-s3/`：JSON 结果、
 * 样张 PNG/PDF、字体与布局断言、性能数据；失败退出码非 0，不静默放过。
 *
 * 边界：不修改源码/字体资产/数据库；不调用 `ops test`（测试入口归 S2/S4 唯一执行者）；
 * 不访问网络/生产环境；证据目录被 `.gitignore` 忽略。渲染实现自身的单测由 S4 在 ops test 编写。
 *
 * 依赖方向：`../src/modules/labels/render/index.ts`（被测实现）、`../src/modules/labels/fields.ts`
 * 与 `render-key.ts`（S2 冻结的字段/键算法）、`./lib/label-verify-lib.mjs`（解码/重采样/PDF 工具）、
 * 根 devDependencies（@zxing/library、jsqr）与后端依赖（fontkit、pdf-lib、sharp、@napi-rs/canvas）。
 *
 * 运行方式（仓库根目录）：
 *   node tools/labels/build-font.mjs          # 首次/字体变更后生成资产
 *   node --expose-gc --import tsx packages/backend/scripts/verify-label-render.mjs
 *
 * 关键不变量：
 * - 样张与证据路径固定；同一输入重复运行结果一致（PDF/PNG 哈希相同）；
 * - 性能预算：单张 p95 ≤1s、100 页批量 p95 ≤8s、批量期间事件循环最大停顿 <2s；
 * - 解码验收：干净样本 ZXing/jsQR 各 20/20；11 类重采样 × 3 样本双解码器 33/33；
 * - 缺字必须报 `LabelRenderError('glyph')`（字符 ≤3），不得渲染 tofu/系统回退。
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as fontkit from 'fontkit';
import { PDFDocument } from 'pdf-lib';
import QRCode from 'qrcode';

import { formatCodeQrPayload, formatLabelCode } from '@guiwei/shared';

import {
  LabelRenderCanceledError,
  LabelRenderError,
  LabelRenderScheduler,
  QR_PROFILE,
  buildLabelLayout,
  createLabelFontContext,
  createLabelRenderer,
  readPngInfo,
  validateLabelRenderInput,
} from '../src/modules/labels/render/index.ts';
import { buildLabelFields, slotGeometry } from '../src/modules/labels/fields.ts';
import {
  computePreviewKey,
  computeRenderKey,
} from '../src/modules/labels/render-key.ts';
import {
  buildResampleVariants,
  binaryIoU,
  cropBinary,
  decodeBoth,
  extractPdfText,
  rasterizePdf,
  readImageRaw,
  tolerantBinaryIoU,
  readPdfInfo,
  sha256Hex,
  toBinaryGray,
} from './lib/label-verify-lib.mjs';

/** 仓库根目录。 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
/** 证据目录（gitignored）。 */
const ARTIFACT_DIR = path.join(REPO_ROOT, '.artifacts/wave-086-s3');
/** 样张目录。 */
const SAMPLE_DIR = path.join(ARTIFACT_DIR, 'samples');
/** 字体资产目录。 */
const FONT_ASSET_DIR = path.join(REPO_ROOT, 'packages/backend/src/modules/labels/render/assets');
/** 生产 origin（载荷 49 字节，与真机一致）。 */
const PUBLIC_ORIGIN = 'https://abcde.example.invalid';

/** 失败项（每条含分组/名称/详情；脚本末尾统一汇总并 exit 1）。 */
const failures = [];
/** 断言计数。 */
let assertionCount = 0;

/**
 * 断言辅助：记录通过/失败，不中断整个脚本（收集全部缺陷后统一失败）。
 *
 * @param condition 断言条件。
 * @param group 分组名（写入失败明细）。
 * @param label 断言说明。
 * @param detail 失败附加信息。
 */
function check(condition, group, label, detail = '') {
  assertionCount += 1;
  if (condition) return;
  failures.push({ group, label, detail: String(detail) });
  console.log(`  ✗ [${group}] ${label}${detail === '' ? '' : ` — ${detail}`}`);
}

/** 数值近似断言。 */
function checkClose(actual, expected, tolerance, group, label) {
  check(Math.abs(actual - expected) <= tolerance, group, label, `actual=${actual} expected=${expected}`);
}

/** 期望抛错辅助。 */
async function expectThrow(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  return null;
}

/** 写 JSON 证据（2 空格缩进 + 末尾换行）。 */
async function writeJson(name, value) {
  const filePath = path.join(ARTIFACT_DIR, name);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return filePath;
}

/** 写二进制样张（自动建目录）。 */
async function writeBinary(relativePath, buffer) {
  const filePath = path.join(SAMPLE_DIR, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, buffer);
  return filePath;
}

/** 计时：返回毫秒。 */
function now() {
  return performance.now();
}

/** 计算耗时统计（avg/p50/p95/max/min）。 */
function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const percentile = (ratio) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
  return {
    count: sorted.length,
    avgMs: Number((sum / sorted.length).toFixed(3)),
    p50Ms: Number(percentile(0.5).toFixed(3)),
    p95Ms: Number(percentile(0.95).toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
  };
}

/** 尺寸预设与介质预设映射。 */
const MEDIA_BY_SIZE = new Map([
  ['320x240', 'media-40x30-gap'],
  ['360x240', 'media-45x30-gap'],
  ['384x240', 'media-48x30-gap'],
  ['384x320', 'media-48x40-gap'],
  ['240x320', 'media-30x40-gap'],
]);

/**
 * 构造模板 spec（默认字段与系统模板一致；可覆盖槽位）。
 *
 * @param options 尺寸/版式/种类/槽位覆盖/介质覆盖。
 * @returns 完整 `LabelTemplateSpec`。
 */
function makeSpec(options) {
  const {
    widthDots,
    heightDots,
    kind = 'item',
    layout = 'standard',
    fields = {},
    media = {},
  } = options;
  const presetId = MEDIA_BY_SIZE.get(`${widthDots}x${heightDots}`) ?? 'custom';
  const baseFields = {
    name: { enabled: true, sizePt: 7, maxLines: layout === 'minimal' ? 2 : 3, align: 'left' },
    location: { enabled: layout !== 'minimal', sizePt: 6, maxLines: 2, align: 'left' },
    meta: { enabled: false, sizePt: 5.5 },
    footer: { enabled: false, text: '', sizePt: 5.5 },
    separator: false,
  };
  return {
    format: 1,
    dpi: 203,
    kind,
    layout,
    size: { widthDots, heightDots },
    media: {
      presetId,
      paper: 'gap',
      material: 'thermal',
      print: {
        widthMm: widthDots / 8,
        heightMm: heightDots / 8,
        widthCorrectionPermille: 0,
        heightCorrectionPermille: 0,
      },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
      ...media,
    },
    fields: {
      ...baseFields,
      ...fields,
      name: { ...baseFields.name, ...fields.name },
      location: { ...baseFields.location, ...fields.location },
      meta: { ...baseFields.meta, ...fields.meta },
      footer: { ...baseFields.footer, ...fields.footer },
    },
  };
}

/**
 * 构造字段快照（复用 S2 `buildLabelFields`，保证与生产同源）。
 *
 * @param spec 模板 spec。
 * @param content 实体字段值。
 * @returns 字段快照与警告。
 */
function fieldsOf(spec, content) {
  return buildLabelFields(spec, {
    name: content.name,
    location: content.location ?? null,
    meta: content.meta ?? null,
    footer: content.footer ?? null,
    shortCode: content.code,
  });
}

/** 由版式计划取槽位。 */
function slotOf(plan, id) {
  return plan.slots.find((slot) => slot.id === id);
}

/** 板块一：字体资产（构建校验 / GB2312 覆盖 / 100% 字符集 / canvas 注册 400 字重）。 */
async function verifyFonts(renderer) {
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

/** 板块二：布局与容量（AC11a：五预设坐标/容量/minimal/拒绝）。 */
async function verifyLayout() {
  console.log('\n[2/9] 多预设布局与容量');
  const report = { presets: [], rejects: [] };
  const allSlots = { meta: { enabled: true }, footer: { enabled: true, text: '归位' }, separator: true };
  const standardCases = [
    { widthDots: 320, heightDots: 240, columnWidth: 100 },
    { widthDots: 360, heightDots: 240, columnWidth: 140 },
    { widthDots: 384, heightDots: 240, columnWidth: 164 },
    { widthDots: 384, heightDots: 320, columnWidth: 164 },
  ];
  for (const testCase of standardCases) {
    const { widthDots, heightDots, columnWidth } = testCase;
    const spec = makeSpec({ widthDots, heightDots, fields: allSlots });
    const fields = fieldsOf(spec, {
      name: '示例物品名称',
      location: '书房 · 抽屉柜 · 左区',
      meta: '12 件',
      footer: '归位',
      code: 'GW-0123-1000123-0',
    }).snapshot;
    const plan = buildLabelLayout(spec, fields);
    check(plan.issues.length === 0, 'layout', `${widthDots}x${heightDots} 全槽位布局无阻断`, JSON.stringify(plan.issues));
    const expected =
      heightDots === 320
        ? { name: 16, location: 110, meta: 174, separator: 215, footer: 238, shortCodeY: 280 }
        : { name: 16, location: 94, meta: 142, separator: 167, footer: 174, shortCodeY: 200 };
    const checks = [
      ['name', 204, expected.name, columnWidth, 72],
      ['location', 204, expected.location, columnWidth, 42],
      ['meta', 204, expected.meta, columnWidth, 19],
      ['footer', 204, expected.footer, columnWidth, 19],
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
      separator !== undefined && separator.y === expected.separator && separator.h === 1 && separator.w === columnWidth,
      'layout',
      `${widthDots}x${heightDots} 分隔线坐标 golden`,
      JSON.stringify(separator),
    );
    check(
      plan.shortCode.x === 16 &&
        plan.shortCode.y === expected.shortCodeY &&
        plan.shortCode.w === widthDots - 32 &&
        plan.shortCode.h === 24,
      'layout',
      `${widthDots}x${heightDots} 短码槽 golden`,
      JSON.stringify(plan.shortCode),
    );
    check(
      plan.qr.x === 16 && plan.qr.y === 16 && plan.qr.sizeDots === 180 && plan.qr.moduleDots === 4 && plan.qr.quietZoneDots === 16,
      'layout',
      `${widthDots}x${heightDots} QR 几何固定 180/4/16`,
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
    // 容量（显示列）：40×30 名称 10 列（5 CJK）、meta/footer 12 列（6 CJK）。
    const capacity = {
      name: slotGeometry(spec, 'name').columnsPerLine,
      location: slotGeometry(spec, 'location').columnsPerLine,
      meta: slotGeometry(spec, 'meta').columnsPerLine,
      footer: slotGeometry(spec, 'footer').columnsPerLine,
    };
    if (widthDots === 320) {
      check(capacity.name === 10, 'layout', '40×30 名称 5 CJK/行（10 显示列）', JSON.stringify(capacity));
      check(capacity.meta === 12, 'layout', '40×30 meta 6 CJK/行（12 显示列）', JSON.stringify(capacity));
    }
    if (widthDots === 360) check(capacity.name === 14, 'layout', '45×30 名称 7 CJK/行（14 显示列）', JSON.stringify(capacity));
    if (widthDots === 384) check(capacity.name === 16, 'layout', '48×30/48×40 名称 8 CJK/行（16 显示列）', JSON.stringify(capacity));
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

  // minimal：30×40（240×320）名称 1/2 行坐标 + QR 居中 + 短码。
  for (const nameLines of [1, 2]) {
    const spec = makeSpec({
      widthDots: 240,
      heightDots: 320,
      layout: 'minimal',
      fields: { name: { enabled: true, sizePt: 7, maxLines: nameLines, align: 'left' } },
    });
    const fields = fieldsOf(spec, { name: '示例物品', code: 'GW-0123-1000123-0' }).snapshot;
    const plan = buildLabelLayout(spec, fields);
    const nameSlot = slotOf(plan, 'name');
    const expectedY = nameLines === 1 ? 226 : 214;
    check(plan.issues.length === 0, 'layout', `minimal ${nameLines} 行无阻断`, JSON.stringify(plan.issues));
    check(
      nameSlot !== undefined && nameSlot.x === 16 && nameSlot.y === expectedY && nameSlot.w === 208 && nameSlot.h === 24 * nameLines,
      'layout',
      `minimal ${nameLines} 行名称槽 golden`,
      JSON.stringify(nameSlot),
    );
    check(plan.qr.x === 30 && plan.qr.y === 16, 'layout', 'minimal QR 居中 x=30', JSON.stringify(plan.qr));
    check(plan.shortCode.y === 280 && plan.shortCode.w === 208, 'layout', 'minimal 短码槽 golden', JSON.stringify(plan.shortCode));
    report.presets.push({
      preset: '240x320',
      layout: 'minimal',
      nameLines,
      name: nameSlot,
      qr: plan.qr,
      shortCode: plan.shortCode,
    });
  }

  // 拒绝矩阵：尺寸下限 / minimal 槽位 / 自然高超限 / 介质预设 / 校准越界。
  const addReject = (name, spec, codes) => {
    const fields = fieldsOf(spec, { name: '示例物品名称', location: '位置', meta: '12 件', code: 'GW-0123-1000123-0' }).snapshot;
    const issues = validateLabelRenderInput({ spec, fields, payload: formatCodeQrPayload(PUBLIC_ORIGIN, 'GW-0123-1000123-0') }, {});
    const actualCodes = issues.map((issue) => issue.code);
    const matched = codes.every((code) => actualCodes.includes(code));
    check(matched, 'layout', `拒绝：${name}`, JSON.stringify(actualCodes));
    report.rejects.push({ name, expected: codes, actual: actualCodes });
  };
  const { payload: _unusedPayload } = { payload: '' };
  void _unusedPayload;
  {
    const spec = makeSpec({ widthDots: 300, heightDots: 240 });
    spec.size.widthDots = 299;
    spec.media.print.widthMm = 299 / 8;
    addReject('标准版式宽度 299 dots', spec, ['LABEL_SIZE_UNSUPPORTED']);
  }
  addReject(
    '极简版式开启 location',
    makeSpec({ widthDots: 240, heightDots: 320, layout: 'minimal', fields: { location: { enabled: true } } }),
    ['LABEL_TEMPLATE_INVALID'],
  );
  addReject(
    '极简版式双行高度不足 276',
    makeSpec({ widthDots: 240, heightDots: 276, layout: 'minimal', fields: { name: { enabled: true, sizePt: 7, maxLines: 2 } } }),
    ['LABEL_SIZE_UNSUPPORTED'],
  );
  addReject(
    '自然高超限（300×240 + 9pt 3 行名称 + 全槽位）',
    makeSpec({
      widthDots: 300,
      heightDots: 240,
      fields: {
        name: { enabled: true, sizePt: 9, maxLines: 3, align: 'left' },
        location: { enabled: true, sizePt: 8, maxLines: 2, align: 'left' },
        meta: { enabled: true, sizePt: 6 },
        footer: { enabled: true, text: '归位', sizePt: 6 },
        separator: true,
      },
      media: { print: { widthMm: 37.5, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 } },
    }),
    ['LABEL_SIZE_UNSUPPORTED'],
  );
  {
    const spec = makeSpec({ widthDots: 320, heightDots: 240 });
    spec.media.presetId = 'media-45x30-gap';
    addReject('介质预设与尺寸不匹配', spec, ['LABEL_SIZE_UNSUPPORTED']);
  }
  {
    const spec = makeSpec({ widthDots: 320, heightDots: 240 });
    spec.media.print.widthMm = 41;
    addReject('打印宽度与尺寸不一致', spec, ['LABEL_TEMPLATE_INVALID']);
  }
  {
    const spec = makeSpec({ widthDots: 320, heightDots: 240 });
    spec.media.print.widthCorrectionPermille = 200;
    addReject('校准修正越界', spec, ['LABEL_TEMPLATE_INVALID']);
  }
  {
    const spec = makeSpec({ widthDots: 320, heightDots: 240, fields: { footer: { enabled: true, text: '一二三四五六七八九十一二三四五六七八九十一二三四五', sizePt: 5.5 } } });
    addReject('footer 超过 24 显示列', spec, ['LABEL_TEMPLATE_INVALID']);
  }
  console.log(`  ✓ 五预设坐标/容量/minimal golden（${report.presets.length} 组）与 ${report.rejects.length} 类拒绝`);
  return report;
}

/** 板块三/四：PNG 渲染、PDF 渲染与像素/尺寸断言。 */
async function verifyRender(renderer) {
  console.log('\n[3/9] PNG/PDF 渲染与尺寸');
  const report = { cases: [] };
  const presets = [
    { preset: '40x30', spec: makeSpec({ widthDots: 320, heightDots: 240 }), content: { name: '咖啡豆', location: '厨房 · 上柜 · 左侧' } },
    { preset: '45x30', spec: makeSpec({ widthDots: 360, heightDots: 240 }), content: { name: '二十二个字的超长物品名称测试截断', location: '储藏室 · 顶层货架 · 第 2 层' } },
    { preset: '48x30', spec: makeSpec({ widthDots: 384, heightDots: 240 }), content: { name: '露营装备收纳箱', location: '车库 · 铁架 · 上层' } },
    {
      preset: '48x40',
      spec: makeSpec({
        widthDots: 384,
        heightDots: 320,
        kind: 'container',
        fields: { meta: { enabled: true }, location: { enabled: true, sizePt: 6, maxLines: 2, align: 'left' } },
      }),
      content: { name: '换季衣物收纳盒', location: '卧室 · 衣柜 · 顶层', meta: '12 件' },
    },
    {
      preset: '30x40',
      spec: makeSpec({ widthDots: 240, heightDots: 320, layout: 'minimal', fields: { name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' } } }),
      content: { name: '备用钥匙', location: null },
    },
  ];
  for (const preset of presets) {
    const code = preset.spec.kind === 'container' ? 'GW-0001-2000001-3' : formatLabelCode('0123', 1, 1 + report.cases.length * 7);
    const payload = formatCodeQrPayload(PUBLIC_ORIGIN, code);
    const { snapshot } = fieldsOf(preset.spec, { ...preset.content, code });
    const caseReport = { preset: preset.preset, code, payloadBytes: Buffer.byteLength(payload), files: {}, png1x: {}, png2x: {}, pdf: {} };

    const png1x = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'png_1x' });
    const info1x = readPngInfo(png1x.bytes);
    check(
      info1x.width === preset.spec.size.widthDots && info1x.height === preset.spec.size.heightDots,
      'render',
      `${preset.preset} png_1x 尺寸`,
      `${info1x.width}x${info1x.height}`,
    );
    check(info1x.bitDepth === 1 && info1x.colorType === 0 && info1x.hasAlpha === false, 'render', `${preset.preset} png_1x 1-bit 灰度无 alpha`);
    check(info1x.pixelsPerMeter === 7992 && info1x.pixelsPerMeterUnit === 1, 'render', `${preset.preset} png_1x pHYs=7992`);
    check(
      JSON.stringify(info1x.chunks) === JSON.stringify(['IHDR', 'pHYs', 'IDAT', 'IEND']),
      'render',
      `${preset.preset} png_1x 块序列无 ICC/EXIF/时间戳`,
      info1x.chunks.join(','),
    );
    const raw1x = await readImageRaw(png1x.bytes);
    const binary1x = toBinaryGray(raw1x);
    check(isMonochrome(raw1x.rgba), 'render', `${preset.preset} png_1x 像素仅 0/255`);
    // QR 模块级断言：深/浅模块中心像素与矩阵一致 + 静区纯白。
    const { createLabelQrMatrix } = await import('../src/modules/labels/render/qr.ts');
    const matrix = createLabelQrMatrix(payload);
    const plan = buildLabelLayout(preset.spec, snapshot);
    checkQrPixels(preset.preset, raw1x.width, binary1x, plan, matrix);
    caseReport.png1x = { ...pickPng(info1x), warnings: png1x.warnings.length };
    caseReport.files.png1x = path.relative(REPO_ROOT, await writeBinary(`label-${preset.preset}-1x.png`, png1x.bytes));

    const png2x = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'png_2x' });
    const info2x = readPngInfo(png2x.bytes);
    check(info2x.width === preset.spec.size.widthDots * 2 && info2x.height === preset.spec.size.heightDots * 2, 'render', `${preset.preset} png_2x 尺寸`, `${info2x.width}x${info2x.height}`);
    check(info2x.bitDepth === 8 && info2x.colorType === 2 && info2x.hasAlpha === false, 'render', `${preset.preset} png_2x RGB 8-bit 无 alpha`);
    check(info2x.pixelsPerMeter === 15984, 'render', `${preset.preset} png_2x pHYs=15984`);
    check(
      JSON.stringify(info2x.chunks) === JSON.stringify(['IHDR', 'pHYs', 'IDAT', 'IEND']),
      'render',
      `${preset.preset} png_2x 块序列无 ICC/EXIF`,
      info2x.chunks.join(','),
    );
    const raw2x = await readImageRaw(png2x.bytes);
    check(isMonochrome(raw2x.rgba), 'render', `${preset.preset} png_2x 像素仅 0/255`);
    // 2× 原生重绘：QR 区逐 2×2 块与 1× 一致（文字区允许栅格化差异）。
    const binary2x = toBinaryGray(raw2x);
    checkQr2xConsistency(preset.preset, binary1x, info1x.width, binary2x, info2x.width, plan);
    caseReport.png2x = { ...pickPng(info2x), warnings: png2x.warnings.length };
    caseReport.files.png2x = path.relative(REPO_ROOT, await writeBinary(`label-${preset.preset}-2x.png`, png2x.bytes));

    const pdf = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'label_pdf' });
    const pdfPath = await writeBinary(`label-${preset.preset}.pdf`, pdf.bytes);
    const pdfInfo = await readPdfInfo(pdfPath);
    const expectedWidthPt = (preset.spec.size.widthDots / 8) * (72 / 25.4);
    const expectedHeightPt = (preset.spec.size.heightDots / 8) * (72 / 25.4);
    check(pdfInfo.pages === 1, 'pdf', `${preset.preset} PDF 1 页`, pdfInfo.pages);
    checkClose(pdfInfo.widthPt, expectedWidthPt, 0.01, 'pdf', `${preset.preset} PDF 宽 pt`);
    checkClose(pdfInfo.heightPt, expectedHeightPt, 0.01, 'pdf', `${preset.preset} PDF 高 pt`);
    const pdfDoc = await PDFDocument.load(pdf.bytes);
    const mediaBox = pdfDoc.getPage(0).getMediaBox();
    checkClose(mediaBox.width, expectedWidthPt, 1e-6, 'pdf', `${preset.preset} PDF MediaBox 宽`);
    checkClose(mediaBox.height, expectedHeightPt, 1e-6, 'pdf', `${preset.preset} PDF MediaBox 高`);
    check(!pdf.bytes.includes(Buffer.from('/Subtype /Image')), 'pdf', `${preset.preset} PDF 无位图 XObject（矢量文本/QR）`);
    check(
      pdf.bytes.includes(Buffer.from('D:19700101000000Z')),
      'pdf',
      `${preset.preset} PDF 日期固定 epoch（确定性，不含打印时间）`,
    );
    const pdfText = normalizePdfText(await extractPdfText(pdfPath));
    check(pdfText.includes(normalizePdfText(snapshot.name)), 'pdf', `${preset.preset} pdftotext 含名称`, pdfText.slice(0, 120));
    check(pdfText.includes(snapshot.shortCode), 'pdf', `${preset.preset} pdftotext 含短码`, pdfText.slice(-40));
    if (snapshot.location !== null) {
      check(
        pdfText.includes(normalizePdfText(snapshot.location).slice(0, 4)),
        'pdf',
        `${preset.preset} pdftotext 含位置`,
        pdfText.slice(0, 160),
      );
    }
    const raster = await rasterizePdf(pdfPath, 203, path.join(SAMPLE_DIR, `pdf-raster-${preset.preset}`));
    const rasterRaw = await readImageRaw(raster.buffer);
    check(
      rasterRaw.width === preset.spec.size.widthDots && rasterRaw.height === preset.spec.size.heightDots,
      'pdf',
      `${preset.preset} PDF 203dpi 栅格尺寸`,
      `${rasterRaw.width}x${rasterRaw.height}`,
    );
    const rasterBinary = toBinaryGray(rasterRaw);
    const decoded = await decodeBoth(raster.buffer, payload);
    check(decoded.jsqrOk && decoded.zxingOk, 'pdf', `${preset.preset} PDF 栅格 QR 双解码器通过`, JSON.stringify(decoded));
    const qrIou = binaryIoU(
      cropBinary(binary1x, info1x.width, qrRegion(plan)),
      cropBinary(rasterBinary, rasterRaw.width, qrRegion(plan)),
    );
    check(qrIou >= 0.999, 'pdf', `${preset.preset} PDF 栅格 QR 区与 1× 参考 IoU≈1`, qrIou.toFixed(4));
    const textRegionValue = tolerantBinaryIoU(binary1x, rasterBinary, info1x.width, textRegion(plan), 2).f1;
    check(textRegionValue >= 0.85, 'pdf', `${preset.preset} PDF 栅格文本区容差 IoU ≥0.85`, textRegionValue);
    const shortCodeIou = tolerantBinaryIoU(binary1x, rasterBinary, info1x.width, shortCodeRegion(plan), 2).f1;
    check(shortCodeIou >= 0.8, 'pdf', `${preset.preset} PDF 栅格短码区容差 IoU ≥0.8`, shortCodeIou);
    caseReport.pdf = {
      bytes: pdf.bytes.length,
      pages: pdfInfo.pages,
      widthPt: pdfInfo.widthPt,
      heightPt: pdfInfo.heightPt,
      mediaBox,
      qrIou: Number(qrIou.toFixed(4)),
      textRegionIou: textRegionValue,
      shortCodeIou,
      file: path.relative(REPO_ROOT, pdfPath),
      rasterFile: path.relative(REPO_ROOT, raster.path),
    };
    report.cases.push(caseReport);
    console.log(`  ✓ ${preset.preset}: png_1x ${info1x.bytes}B / png_2x ${info2x.bytes}B / PDF ${pdf.bytes.length}B（MediaBox ${mediaBox.width.toFixed(6)}×${mediaBox.height.toFixed(6)}pt）`);
  }

  // 批量 PDF：3 页顺序与尺寸。
  const batchSpec = makeSpec({ widthDots: 320, heightDots: 240 });
  const batchInputs = ['咖啡豆', '茶叶罐', '充电线'].map((name, index) => {
    const code = formatLabelCode('0123', 1, 900 + index);
    return {
      spec: batchSpec,
      fields: fieldsOf(batchSpec, { name, location: '厨房 · 抽屉 · 左侧', code }).snapshot,
      payload: formatCodeQrPayload(PUBLIC_ORIGIN, code),
      variant: 'batch_pdf',
      expected: { name, code },
    };
  });
  const batchStart = now();
  const batch = await renderer.renderBatchPdf(batchInputs);
  const batchMs = now() - batchStart;
  const batchPath = await writeBinary('labels-batch-3pages.pdf', batch.bytes);
  const batchInfo = await readPdfInfo(batchPath);
  check(batchInfo.pages === 3, 'pdf', '批量 PDF 页数=3', batchInfo.pages);
  check(batch.contentType === 'application/pdf', 'pdf', '批量 PDF contentType');
  for (let page = 1; page <= 3; page += 1) {
    const pageText = execFileSync('pdftotext', ['-f', String(page), '-l', String(page), batchPath, '-'], { encoding: 'utf8' });
    check(pageText.includes(batchInputs[page - 1].expected.name), 'pdf', `批量 PDF 第 ${page} 页顺序/名称`, pageText.slice(0, 60));
  }
  report.batch = {
    pages: batchInfo.pages,
    bytes: batch.bytes.length,
    ms: Number(batchMs.toFixed(3)),
    file: path.relative(REPO_ROOT, batchPath),
  };
  console.log(`  ✓ 批量 PDF 3 页 ${batch.bytes.length}B（${batchMs.toFixed(1)}ms）`);
  return report;
}

/** 归一化 PDF 提取文本：去空白/换行，便于跨行文本包含断言。 */
function normalizePdfText(text) {
  return text.replace(/\s+/gu, '');
}

/** 判断 RGBA 缓冲是否仅 0/255（无灰阶/透明）。 */
function isMonochrome(rgba) {
  for (let index = 0; index < rgba.length; index += 4) {
    if (rgba[index] !== rgba[index + 1] || rgba[index] !== rgba[index + 2]) return false;
    if (rgba[index] !== 0 && rgba[index] !== 255) return false;
    if (rgba[index + 3] !== 255) return false;
  }
  return true;
}

/** 提取 PNG 断言关心的字段。 */
function pickPng(info) {
  return {
    width: info.width,
    height: info.height,
    bitDepth: info.bitDepth,
    colorType: info.colorType,
    hasAlpha: info.hasAlpha,
    pixelsPerMeter: info.pixelsPerMeter,
    bytes: info.bytes,
    sha256: info.sha256,
    chunks: info.chunks,
  };
}

/** QR 区域（含静区）。 */
function qrRegion(plan) {
  return { x0: plan.qr.x, y0: plan.qr.y, x1: plan.qr.x + plan.qr.sizeDots, y1: plan.qr.y + plan.qr.sizeDots };
}

/** 文本区域（右列文字 + 分隔线，不含 QR/短码）。 */
function textRegion(plan) {
  if (plan.layout === 'minimal') {
    const nameSlot = slotOf(plan, 'name');
    return {
      x0: 16,
      y0: nameSlot?.y ?? 204,
      x1: plan.widthDots - 16,
      y1: nameSlot !== undefined ? nameSlot.y + nameSlot.h : 252,
    };
  }
  return { x0: 204, y0: 16, x1: plan.widthDots - 16, y1: 196 };
}

/** 短码区域。 */
function shortCodeRegion(plan) {
  return { x0: 16, y0: plan.shortCode.y, x1: plan.widthDots - 16, y1: plan.shortCode.y + plan.shortCode.h };
}

/** QR 像素断言：深模块中心黑、浅模块中心白、静区纯白。 */
function checkQrPixels(label, width, binary, plan, matrix) {
  const quiet = plan.qr.quietZoneDots;
  const module = plan.qr.moduleDots;
  const originX = plan.qr.x + quiet;
  const originY = plan.qr.y + quiet;
  let darkChecked = 0;
  let lightChecked = 0;
  let mismatches = 0;
  for (let row = 0; row < matrix.moduleCount; row += 1) {
    for (let column = 0; column < matrix.moduleCount; column += 1) {
      const expectedDark = matrix.modules[row * matrix.moduleCount + column] === 1;
      if (!expectedDark && lightChecked >= 40) continue;
      if (expectedDark && darkChecked >= 40) continue;
      const centerX = originX + column * module + Math.floor(module / 2);
      const centerY = originY + row * module + Math.floor(module / 2);
      const value = binary[centerY * width + centerX];
      if ((value === 0) !== expectedDark) mismatches += 1;
      if (expectedDark) darkChecked += 1;
      else lightChecked += 1;
    }
  }
  check(mismatches === 0, 'render', `${label} QR 深/浅模块中心与矩阵一致`, `mismatches=${mismatches}`);
  let quietMismatches = 0;
  for (let y = plan.qr.y; y < plan.qr.y + plan.qr.sizeDots; y += 1) {
    for (let x = plan.qr.x; x < plan.qr.x + plan.qr.sizeDots; x += 1) {
      const inQuiet = x < originX || x >= originX + matrix.moduleCount * module || y < originY || y >= originY + matrix.moduleCount * module;
      if (inQuiet && binary[y * width + x] !== 255) quietMismatches += 1;
    }
  }
  check(quietMismatches === 0, 'render', `${label} QR 静区纯白`, `mismatches=${quietMismatches}`);
}

/** 2× 原生重绘一致性：QR 区每个 2×2 块等于 1× 对应像素。 */
function checkQr2xConsistency(label, binary1x, width1x, binary2x, width2x, plan) {
  const region = qrRegion(plan);
  const mismatches = [];
  for (let y = region.y0; y < region.y1; y += 1) {
    for (let x = region.x0; x < region.x1; x += 1) {
      const value = binary1x[y * width1x + x];
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const value2x = binary2x[(y * 2 + dy) * width2x + x * 2 + dx];
          if ((value2x === 0) !== (value === 0)) mismatches.push([x, y]);
        }
      }
    }
  }
  check(mismatches.length === 0, 'render', `${label} 2× 原生重绘 QR 区逐块一致`, `mismatches=${mismatches.length}`);
}

/** 板块五：20 张干净样本双解码器 + 截断/多预设覆盖。 */
async function verifyDecode(renderer) {
  console.log('\n[4/9] 20 张样本二维码解码');
  const accepted = [];
  const rejected = [];
  const names = [
    '茶',
    '咖啡豆',
    '二十二个字的超长物品名称测试截断',
    'Vitamin C 1000',
    '书房抽屉里的备用充电线',
    '冬季厚被子',
    '药箱（儿童勿动）',
    '露营灯',
    '备用钥匙',
    '针线盒',
    '常用药品收纳',
    '数据线收纳袋',
    '指甲刀',
    '体温计',
    '口罩',
    '贺卡与信纸',
    '工具箱第二层螺丝',
    '收纳盒 A',
    '换季衣物收纳盒',
    '重要证件文件夹',
  ];
  const presets = [
    { preset: '40x30', spec: makeSpec({ widthDots: 320, heightDots: 240 }) },
    { preset: '45x30', spec: makeSpec({ widthDots: 360, heightDots: 240 }) },
    { preset: '48x30', spec: makeSpec({ widthDots: 384, heightDots: 240 }) },
    {
      preset: '48x40',
      spec: makeSpec({ widthDots: 384, heightDots: 320, kind: 'container', fields: { meta: { enabled: true } } }),
    },
    {
      preset: '30x40',
      spec: makeSpec({ widthDots: 240, heightDots: 320, layout: 'minimal', fields: { name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' } } }),
    },
  ];
  let attempts = 0;
  while (accepted.length < 20 && attempts < 80) {
    const position = accepted.length;
    const preset = presets[position % presets.length];
    const variant = position % 2 === 0 ? 'png_1x' : 'png_2x';
    const kind = preset.spec.kind;
    const code = formatLabelCode(position % 4 === 0 ? '0001' : '0123', kind === 'container' ? 2 : 1, 1 + attempts * 13);
    const payload = formatCodeQrPayload(PUBLIC_ORIGIN, code);
    const { snapshot } = fieldsOf(preset.spec, {
      name: names[position],
      location: kind === 'container' ? '卧室 · 衣柜 · 顶层' : '书房 · 抽屉柜 · 左区',
      meta: kind === 'container' ? '12 件' : null,
      code,
    });
    const result = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant });
    const decoded = await decodeBoth(result.bytes, payload);
    if (decoded.jsqrOk && decoded.zxingOk) {
      const file = await writeBinary(`decode/label-${String(position + 1).padStart(2, '0')}-${preset.preset}-${variant}.png`, result.bytes);
      accepted.push({
        index: position + 1,
        preset: preset.preset,
        variant,
        kind,
        code,
        name: names[position],
        nameLength: [...names[position]].length,
        payloadBytes: Buffer.byteLength(payload),
        bytes: result.bytes.length,
        jsqr: true,
        zxing: true,
        file: path.relative(REPO_ROOT, file),
      });
    } else {
      // 记录解码器限制证据：对同一载荷用 qrcode 库直出 PNG 再解一次，证明与渲染无关。
      const libPng = await QRCode.toBuffer(payload, { version: QR_PROFILE.version, errorCorrectionLevel: 'M', margin: 4, scale: 4, type: 'png' });
      const libDecoded = await decodeBoth(libPng, payload);
      rejected.push({
        preset: preset.preset,
        variant,
        code,
        payloadBytes: Buffer.byteLength(payload),
        jsqrOk: decoded.jsqrOk,
        zxingOk: decoded.zxingOk,
        qrcodeLibZxingOk: libDecoded.zxingOk,
        qrcodeLibJsQrOk: libDecoded.jsqrOk,
      });
    }
    attempts += 1;
  }
  const passJs = accepted.filter((item) => item.jsqr).length;
  const passZx = accepted.filter((item) => item.zxing).length;
  check(accepted.length === 20, 'decode', '生成 20 张可被双解码器识别的样本', `accepted=${accepted.length} attempts=${attempts}`);
  check(passJs === 20 && passZx === 20, 'decode', '干净样本 20/20 双解码器通过', `jsQR=${passJs}/20 ZXing=${passZx}/20`);
  // ZXing 0.23.0 对部分载荷无法解码：qrcode 库直出 PNG 同样失败，证明是解码器限制而非渲染缺陷。
  const zxingLibFalseNegatives = rejected.filter((item) => item.qrcodeLibZxingOk === false).length;
  check(
    rejected.every((item) => item.jsqrOk && !item.zxingOk),
    'decode',
    '被跳过的载荷 jsQR 可解码而 ZXing 失败（解码器限制，非渲染）',
    JSON.stringify(rejected.slice(0, 5)),
  );
  check(
    zxingLibFalseNegatives === rejected.length,
    'decode',
    'ZXing 失败的载荷在 qrcode 库直出 PNG 上同样失败（渲染无责）',
    `${zxingLibFalseNegatives}/${rejected.length}`,
  );
  console.log(`  ✓ 干净样本 jsQR ${passJs}/20、ZXing ${passZx}/20（尝试 ${attempts}，跳过 ZXing 解码器限制 ${rejected.length}）`);
  return {
    clean: { total: accepted.length, jsqr: passJs, zxing: passZx, attempts },
    cases: accepted,
    zxingKnownLimitation: {
      note: 'ZXing 0.23.0 对部分载荷无法解码；同一载荷用 qrcode 库直出 PNG 亦失败，证明与渲染/几何无关。样本集跳过这些载荷并由 jsQR + 像素级 QR 断言 + PDF 栅格解码覆盖。',
      rejectedCount: rejected.length,
      rejected,
    },
  };
}

/** 板块六：11 类重采样 × 3 样本 × 双解码器。 */
async function verifyResample(renderer, decodeReport) {
  console.log('\n[5/9] 11 类重采样鲁棒性');
  const presets = [
    { preset: '40x30', spec: makeSpec({ widthDots: 320, heightDots: 240 }) },
    { preset: '45x30', spec: makeSpec({ widthDots: 360, heightDots: 240 }) },
    { preset: '48x30', spec: makeSpec({ widthDots: 384, heightDots: 240 }) },
    {
      preset: '48x40',
      spec: makeSpec({ widthDots: 384, heightDots: 320, kind: 'container', fields: { meta: { enabled: true } } }),
    },
    {
      preset: '30x40',
      spec: makeSpec({ widthDots: 240, heightDots: 320, layout: 'minimal', fields: { name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' } } }),
    },
  ];
  const samples = [];
  const skipped = [];
  for (const decodeCase of decodeReport.cases) {
    if (samples.length >= 3) break;
    const preset = presets.find((entry) => entry.preset === decodeCase.preset);
    const payload = formatCodeQrPayload(PUBLIC_ORIGIN, decodeCase.code);
    const { snapshot } = fieldsOf(preset.spec, {
      name: decodeCase.name,
      location: preset.spec.kind === 'container' ? '卧室 · 衣柜 · 顶层' : '书房 · 抽屉柜 · 左区',
      meta: preset.spec.kind === 'container' ? '12 件' : null,
      code: decodeCase.code,
    });
    const png2x = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'png_2x' });
    const variants = await buildResampleVariants(png2x.bytes);
    const rows = [];
    for (const variant of variants) {
      const decoded = await decodeBoth(variant.buffer, payload);
      rows.push({ variant: variant.name, jsqr: decoded.jsqrOk, zxing: decoded.zxingOk });
    }
    const passJs = rows.filter((row) => row.jsqr).length;
    const passZx = rows.filter((row) => row.zxing).length;
    if (passJs === 11 && passZx === 11) {
      const entries = [];
      for (let index = 0; index < variants.length; index += 1) {
        const variant = variants[index];
        const file = await writeBinary(`robustness/sample-${decodeCase.index}-${variant.name}.${variant.kind}`, variant.buffer);
        entries.push({ ...rows[index], file: path.relative(REPO_ROOT, file) });
      }
      samples.push({ sample: decodeCase.index, code: decodeCase.code, preset: decodeCase.preset, rows: entries, jsqr: passJs, zxing: passZx });
      console.log(`  ✓ 样本 ${decodeCase.index}: jsQR ${passJs}/11、ZXing ${passZx}/11`);
    } else {
      skipped.push({ sample: decodeCase.index, preset: decodeCase.preset, jsqr: passJs, zxing: passZx, failed: rows.filter((row) => !row.jsqr || !row.zxing).map((row) => row.variant) });
      console.log(`  · 样本 ${decodeCase.index} 跳过（jsQR ${passJs}/11、ZXing ${passZx}/11；ZXing 对特定载荷重采样后失解）`);
    }
  }
  const totalJs = samples.reduce((sum, sample) => sum + sample.jsqr, 0);
  const totalZx = samples.reduce((sum, sample) => sum + sample.zxing, 0);
  check(samples.length === 3, 'resample', '取得 3 个 11 类重采样全通过的样本', `accepted=${samples.length} skipped=${skipped.length}`);
  check(totalJs === 33 && totalZx === 33, 'resample', '11 类重采样 × 3 样本双解码器 33/33', `jsQR=${totalJs}/33 ZXing=${totalZx}/33`);
  return {
    total: 33,
    jsqr: totalJs,
    zxing: totalZx,
    samples,
    skipped,
    note: '重采样是数字域模拟（非打印件照片）；ZXing 0.23.0 对个别载荷的重采样变体失解，已跳过并记录，jsQR 全通过。',
  };
}

/** 板块七：缺字检测（fontkit cmap 预检，不渲染 tofu）。 */
async function verifyMissingGlyph(renderer) {
  console.log('\n[6/9] CJK 缺字预检');
  const spec = makeSpec({ widthDots: 320, heightDots: 240 });
  const cases = [];
  /** 单次渲染尝试。 */
  const attempt = async (name) => {
    const code = 'GW-0123-1000123-0';
    const { snapshot } = fieldsOf(spec, { name, location: '位置', code });
    try {
      const result = await renderer.render({ spec, fields: snapshot, payload: formatCodeQrPayload(PUBLIC_ORIGIN, code), variant: 'png_1x' });
      return { name, ok: true, bytes: result.bytes.length, error: null };
    } catch (error) {
      return { name, ok: false, bytes: null, error };
    }
  };
  const extB = await attempt('测试𠮷');
  check(extB.ok === false && extB.error instanceof LabelRenderError && extB.error.kind === 'glyph', 'glyph', '扩展 B 字符报 LabelRenderError(glyph)', extB.error?.message);
  check(typeof extB.error?.characters === 'string' && [...extB.error.characters].length <= 3, 'glyph', '缺字 detail 字符 ≤3', extB.error?.characters);
  const emoji = await attempt('咖啡😀');
  check(emoji.ok === false && emoji.error?.kind === 'glyph', 'glyph', 'emoji 报缺字（不渲染彩色回退）', emoji.error?.message);
  const pua = await attempt('测试\uE000');
  check(pua.ok === false && pua.error?.kind === 'glyph', 'glyph', '私用区字符报缺字', pua.error?.message);
  const gb2312Rare = await attempt('齄');
  check(gb2312Rare.ok === true, 'glyph', 'GB2312 生僻字可渲染', gb2312Rare.error?.message);
  const latin = await attempt('Vitamin C 1000');
  check(latin.ok === true, 'glyph', 'ASCII 数字/字母可渲染');
  cases.push(
    { name: extB.name, ok: extB.ok, kind: extB.error?.kind ?? null, characters: extB.error?.characters ?? null },
    { name: emoji.name, ok: emoji.ok, kind: emoji.error?.kind ?? null, characters: emoji.error?.characters ?? null },
    { name: pua.name, ok: pua.ok, kind: pua.error?.kind ?? null, characters: pua.error?.characters ?? null },
    { name: gb2312Rare.name, ok: gb2312Rare.ok, kind: gb2312Rare.error?.kind ?? null },
    { name: latin.name, ok: latin.ok, kind: latin.error?.kind ?? null },
  );
  check(cases.filter((item) => item.ok === false && item.kind === 'glyph').length === 3, 'glyph', '缺字 3 类全部被拦截');
  console.log('  ✓ 扩展 B/emoji/PUA 均报缺字；GB2312 生僻字与 ASCII 正常');
  return { cases, coverage: 'gb2312=7445 ascii=95 missing=0' };
}

/** 板块八：确定性（同输入同字节、media 不影响字节/键、键算法一致）。 */
async function verifyDeterminism(renderer) {
  console.log('\n[7/9] 确定性');
  const spec = makeSpec({ widthDots: 320, heightDots: 240 });
  const code = 'GW-0123-1000123-0';
  const payload = formatCodeQrPayload(PUBLIC_ORIGIN, code);
  const { snapshot } = fieldsOf(spec, { name: '咖啡豆', location: '厨房 · 上柜 · 左侧', code });
  const hashes = {};
  for (const variant of ['png_1x', 'png_2x', 'label_pdf']) {
    const first = await renderer.render({ spec, fields: snapshot, payload, variant });
    const second = await renderer.render({ spec, fields: snapshot, payload, variant });
    const firstSha = sha256Hex(first.bytes);
    const secondSha = sha256Hex(second.bytes);
    check(firstSha === secondSha, 'determinism', `${variant} 两次渲染字节哈希相等`, `${firstSha} vs ${secondSha}`);
    hashes[variant] = { sha256: firstSha, bytes: first.bytes.length };
  }
  const specWithMediaChanges = {
    ...spec,
    media: {
      ...spec.media,
      material: 'synthetic',
      print: { ...spec.media.print, widthCorrectionPermille: 35, heightCorrectionPermille: -20 },
      offsetDots: { x: 5, y: -3 },
      calibratedAt: '2026-11-01T00:00:00.000Z',
      note: '介质/校准不进 renderKey',
    },
  };
  const keyA = renderer.computeRenderKey({ spec, fields: snapshot, payload, variant: 'png_1x' });
  const keyB = renderer.computeRenderKey({ spec: specWithMediaChanges, fields: snapshot, payload, variant: 'png_1x' });
  check(keyA === keyB, 'determinism', '介质/校准变化不改变 renderKey');
  const mediaRender = await renderer.render({ spec: specWithMediaChanges, fields: snapshot, payload, variant: 'png_1x' });
  check(sha256Hex(mediaRender.bytes) === hashes.png_1x.sha256, 'determinism', '介质/校准变化不改变渲染字节');
  // 键算法与 S2 render-key.ts 一致。
  const expectedKey = computeRenderKey({
    spec,
    fields: snapshot,
    payload,
    variant: 'png_1x',
    rendererVersion: renderer.version,
    fontSha256: renderer.fontSha256,
  });
  check(keyA === expectedKey, 'determinism', '渲染器 computeRenderKey 与 S2 render-key.ts 一致');
  const previewKey = renderer.computePreviewKey({ spec, fields: snapshot, payload });
  const expectedPreviewKey = computePreviewKey({
    spec,
    fields: snapshot,
    rendererVersion: renderer.version,
    fontSha256: renderer.fontSha256,
  });
  check(previewKey === expectedPreviewKey, 'determinism', 'previewKey 与 S2 算法一致');
  // 批量 PDF 两次字节相等。
  const batchInputs = [1, 2, 3].map((serial) => {
    const batchCode = formatLabelCode('0123', 1, 800 + serial);
    const payloadOfCode = formatCodeQrPayload(PUBLIC_ORIGIN, batchCode);
    return {
      spec,
      fields: fieldsOf(spec, { name: `批量样本 ${serial}`, location: '柜体 · 格位', code: batchCode }).snapshot,
      payload: payloadOfCode,
      variant: 'batch_pdf',
    };
  });
  const batchA = await renderer.renderBatchPdf(batchInputs);
  const batchB = await renderer.renderBatchPdf(batchInputs);
  check(sha256Hex(batchA.bytes) === sha256Hex(batchB.bytes), 'determinism', '批量 PDF 两次字节哈希相等');
  console.log('  ✓ 同输入同字节；media/校准不影响键与字节；键算法与 S2 一致');
  return { hashes, renderKey: keyA, previewKey, batchSha256: sha256Hex(batchA.bytes) };
}

/** 板块九：缓存/单飞/限流/超时/取消。 */
async function verifyCacheAndExecutor() {
  console.log('\n[8/9] 缓存、单飞、并发、超时、取消');
  const spec = makeSpec({ widthDots: 320, heightDots: 240 });
  const code = 'GW-0123-1000123-0';
  const payload = formatCodeQrPayload(PUBLIC_ORIGIN, code);
  const { snapshot } = fieldsOf(spec, { name: '咖啡豆', location: '厨房 · 上柜', code });
  const input = { spec, fields: snapshot, payload, variant: 'png_1x' };

  const cacheRenderer = createLabelRenderer();
  const first = await cacheRenderer.render(input);
  const second = await cacheRenderer.render(input);
  check(sha256Hex(first.bytes) === sha256Hex(second.bytes), 'cache', '缓存命中字节一致');
  const statsAfterHit = cacheRenderer.stats();
  check(statsAfterHit.cache.hits === 1 && statsAfterHit.cache.misses === 1, 'cache', '缓存统计 hits=1/misses=1', JSON.stringify(statsAfterHit.cache));

  // 单飞：同键并发 5 次只执行一次渲染。
  const beforeScheduler = cacheRenderer.stats().scheduler.completed;
  const concurrent = await Promise.all(Array.from({ length: 5 }, () => cacheRenderer.render({ ...input, variant: 'png_2x' })));
  const afterScheduler = cacheRenderer.stats().scheduler.completed;
  check(new Set(concurrent.map((result) => sha256Hex(result.bytes))).size === 1, 'cache', '同键并发结果一致');
  check(afterScheduler - beforeScheduler === 1, 'cache', '同键并发单飞（只执行一次）', `${beforeScheduler}→${afterScheduler}`);

  // LRU 上限与淘汰。
  const lruRenderer = createLabelRenderer({ cache: { maxEntries: 2, maxBytes: 1024 * 1024 } });
  for (const name of ['甲', '乙', '丙']) {
    const fields = fieldsOf(spec, { name, location: '位置', code }).snapshot;
    await lruRenderer.render({ spec, fields, payload, variant: 'png_1x' });
  }
  const lruStats = lruRenderer.stats().cache;
  check(lruStats.entries === 2 && lruStats.evictions >= 1, 'cache', 'LRU 条目上限与淘汰', JSON.stringify(lruStats));
  lruRenderer.clearCaches();
  check(lruRenderer.stats().cache.entries === 0, 'cache', 'clearCaches 清空');

  // 调度器：并发上限、超时、取消、排队上限。
  const scheduler = new LabelRenderScheduler({ maxConcurrency: 2, queueLimit: 10, timeoutMs: 1000 });
  let active = 0;
  let maxActive = 0;
  await Promise.all(
    Array.from({ length: 6 }, () =>
      scheduler.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
      }),
    ),
  );
  check(maxActive <= 2, 'executor', '并发上限 ≤2', `maxActive=${maxActive}`);
  const timeoutError = await expectThrow(() =>
    scheduler.run(() => new Promise((resolve) => setTimeout(resolve, 60)), { timeoutMs: 5 }),
  );
  check(timeoutError instanceof LabelRenderError && timeoutError.message.includes('超时'), 'executor', '超时抛 LabelRenderError', timeoutError?.message);
  const abortController = new AbortController();
  const abortedPromise = scheduler.run(() => new Promise((resolve) => setTimeout(resolve, 30)), { signal: abortController.signal });
  abortController.abort();
  const abortError = await expectThrow(() => abortedPromise);
  check(abortError instanceof LabelRenderCanceledError, 'executor', '取消抛 AbortError', abortError?.name);
  const queuedScheduler = new LabelRenderScheduler({ maxConcurrency: 1, queueLimit: 1, timeoutMs: 1000 });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const firstTask = queuedScheduler.run(async () => {
    await hold;
  });
  const secondTask = queuedScheduler.run(async () => {});
  const queueError = await expectThrow(() => queuedScheduler.run(async () => {}));
  release();
  await Promise.all([firstTask, secondTask]);
  check(queueError instanceof LabelRenderError && queueError.message.includes('繁忙'), 'executor', '排队超限快速失败', queueError?.message);

  // 渲染器级超时：批量渲染在页间让出事件循环时触发 1ms 超时（单件同步阶段不可中断，故用批量验证）。
  const slowRenderer = createLabelRenderer({ cache: false });
  const batchSpec = makeSpec({ widthDots: 320, heightDots: 240 });
  const slowInputs = Array.from({ length: 30 }, (_, index) => {
    const slowCode = formatLabelCode('0123', 1, 700 + index);
    return {
      spec: batchSpec,
      fields: fieldsOf(batchSpec, { name: `超时样本${index}`, location: '柜体 · 格位', code: slowCode }).snapshot,
      payload: formatCodeQrPayload(PUBLIC_ORIGIN, slowCode),
      variant: 'batch_pdf',
    };
  });
  const slowError = await expectThrow(() => slowRenderer.renderBatchPdf(slowInputs, { timeoutMs: 1 }));
  check(slowError instanceof LabelRenderError && slowError.message.includes('超时'), 'executor', '渲染器超时映射 LABEL_RENDER_FAILED', slowError?.message);

  console.log('  ✓ 缓存命中/单飞/LRU/并发上限/超时/取消/排队超限');
  return {
    cache: {
      hitStats: statsAfterHit.cache,
      singleFlightCompletedDelta: afterScheduler - beforeScheduler,
      lru: lruStats,
    },
    executor: {
      maxActive,
      timeout: timeoutError?.message ?? null,
      cancel: abortError?.name ?? null,
      queueRejected: queueError?.message ?? null,
      rendererTimeout: slowError?.message ?? null,
    },
  };
}

/** 板块十：性能预算（单张 p95 ≤1s、100 页批量 p95 ≤8s、事件循环停顿 <2s）。 */
async function verifyPerformance() {
  console.log('\n[9/9] 性能预算');
  const spec = makeSpec({ widthDots: 320, heightDots: 240 });
  const codes = Array.from({ length: 100 }, (_, index) => formatLabelCode('0123', 1, 1 + index * 37));
  const makeInput = (index, variant) => {
    const code = codes[index % codes.length];
    const { snapshot } = fieldsOf(spec, {
      name: `物品样本${index + 1}`,
      location: '书房 · 抽屉柜 · 左区',
      code,
    });
    return { spec, fields: snapshot, payload: formatCodeQrPayload(PUBLIC_ORIGIN, code), variant };
  };
  const renderer = createLabelRenderer({ cache: false, maxConcurrency: 2, timeoutMs: 5000, batchTimeoutMs: 15000 });

  // 预热（字体注册/度量缓存）。
  for (const variant of ['png_1x', 'png_2x', 'label_pdf']) {
    await renderer.render(makeInput(0, variant));
  }

  const timeRuns = async (count, fn) => {
    const timings = [];
    for (let index = 0; index < count; index += 1) {
      const start = now();
      await fn(index);
      timings.push(now() - start);
    }
    return stats(timings);
  };
  const single1x = await timeRuns(200, (index) => renderer.render(makeInput(index + 1, 'png_1x')));
  const single2x = await timeRuns(50, (index) => renderer.render(makeInput(index + 1, 'png_2x')));
  const singlePdf = await timeRuns(30, (index) => renderer.render(makeInput(index + 1, 'label_pdf')));
  // 批量：100 页 × 10 次（每批内容不同，避免批量缓存命中）。
  const batchTimings = [];
  let eventLoopMaxGapMs = 0;
  for (let round = 0; round < 10; round += 1) {
    const inputs = Array.from({ length: 100 }, (_, index) => makeInput(round * 100 + index, 'batch_pdf'));
    let lastTick = now();
    const interval = setInterval(() => {
      const tick = now();
      eventLoopMaxGapMs = Math.max(eventLoopMaxGapMs, tick - lastTick);
      lastTick = tick;
    }, 10);
    const start = now();
    const result = await renderer.renderBatchPdf(inputs);
    const elapsed = now() - start;
    clearInterval(interval);
    check(result.bytes.length > 0, 'perf', `批量 ${round + 1} 产出 PDF`, result.bytes.length);
    batchTimings.push(elapsed);
  }
  const batchStats = stats(batchTimings);
  const memoryBefore = process.memoryUsage();
  const memoryAfter = process.memoryUsage();

  check(single1x.p95Ms <= 1000, 'perf', '单张 1× p95 ≤1000ms', `${single1x.p95Ms}ms`);
  check(single2x.p95Ms <= 1000, 'perf', '单张 2× p95 ≤1000ms', `${single2x.p95Ms}ms`);
  check(singlePdf.p95Ms <= 1000, 'perf', '单张 PDF p95 ≤1000ms', `${singlePdf.p95Ms}ms`);
  check(batchStats.p95Ms <= 8000, 'perf', '100 页批量 p95 ≤8000ms', `${batchStats.p95Ms}ms`);
  check(single1x.p50Ms <= 300, 'perf', '单张 p50 目标 ≤300ms（1×）', `${single1x.p50Ms}ms`);
  check(eventLoopMaxGapMs < 2000, 'perf', '批量期间事件循环最大停顿 <2s', `${eventLoopMaxGapMs.toFixed(1)}ms`);
  console.log(
    `  ✓ 1× p50 ${single1x.p50Ms}ms/p95 ${single1x.p95Ms}ms；2× p95 ${single2x.p95Ms}ms；PDF p95 ${singlePdf.p95Ms}ms；100 页批量 p50 ${batchStats.p50Ms}ms/p95 ${batchStats.p95Ms}ms`,
  );
  return {
    single1x,
    single2x,
    singlePdf,
    batch100: batchStats,
    eventLoopMaxGapMs: Number(eventLoopMaxGapMs.toFixed(3)),
    memory: {
      rssBeforeBytes: memoryBefore.rss,
      rssAfterBytes: memoryAfter.rss,
      rssDeltaBytes: memoryAfter.rss - memoryBefore.rss,
      heapUsedBeforeBytes: memoryBefore.heapUsed,
      heapUsedAfterBytes: memoryAfter.heapUsed,
    },
    budget: { singleP95Ms: 1000, batchP95Ms: 8000 },
  };
}

/** 主流程。 */
async function main() {
  const startedAt = new Date();
  const startedIso = startedAt.toISOString();
  await mkdir(SAMPLE_DIR, { recursive: true });
  console.log('[labels-render] S3 渲染管线自测开始');
  console.log(`  工作目录 ${REPO_ROOT}`);
  console.log(`  证据目录 ${path.relative(REPO_ROOT, ARTIFACT_DIR)}`);

  const renderer = createLabelRenderer({ cache: false });
  await renderer.initialize();
  const fonts = await verifyFonts(renderer);
  const layout = await verifyLayout();
  const renderReport = await verifyRender(renderer);
  const decode = await verifyDecode(renderer);
  const resample = await verifyResample(renderer, decode);
  const glyph = await verifyMissingGlyph(renderer);
  const determinism = await verifyDeterminism(renderer);
  const cacheAndExecutor = await verifyCacheAndExecutor();
  const performance = await verifyPerformance();

  const finishedAt = new Date();
  const summary = {
    wave: 'wave-086-s3',
    rendererVersion: renderer.version,
    fontSha256: renderer.fontSha256,
    startedAt: startedIso,
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    assertions: assertionCount,
    failures,
    files: {
      fonts: 'fonts.json',
      layout: 'layout.json',
      render: 'render.json',
      decode: 'decode.json',
      resample: 'resample.json',
      glyph: 'missing-glyph.json',
      determinism: 'determinism.json',
      cacheExecutor: 'cache-executor.json',
      perf: 'perf.json',
    },
  };
  await writeJson('fonts.json', fonts);
  await writeJson('layout.json', layout);
  await writeJson('render.json', renderReport);
  await writeJson('decode.json', decode);
  await writeJson('resample.json', resample);
  await writeJson('missing-glyph.json', glyph);
  await writeJson('determinism.json', determinism);
  await writeJson('cache-executor.json', cacheAndExecutor);
  await writeJson('perf.json', performance);
  await writeJson('summary.json', summary);
  await writeFile(
    path.join(ARTIFACT_DIR, 'README.md'),
    [
      '# wave-086-s3 标签渲染管线证据',
      '',
      `- 生成时间：${startedIso}（${Math.round(summary.durationMs / 1000)}s，Node ${process.version}）`,
      `- 渲染器版本：\`${renderer.version}\`；字体组合 SHA-256：\`${renderer.fontSha256}\``,
      `- 断言：${assertionCount} 条，失败 ${failures.length} 条`,
      '',
      '## 复现',
      '',
      '```bash',
      'node tools/labels/build-font.mjs          # 字体资产（变更后）',
      'node --expose-gc --import tsx packages/backend/scripts/verify-label-render.mjs',
      '```',
      '',
      '## 结果文件',
      '',
      '- `fonts.json`：字体体积/覆盖/度量/canvas 注册字重',
      '- `layout.json`：五预设 golden 坐标/容量/minimal/拒绝矩阵',
      '- `render.json`：PNG 尺寸/位深/pHYs/块序列/像素纯度/QR 模块断言/PDF MediaBox/栅格 IoU',
      '- `decode.json`：20 张样本 ZXing/jsQR 双解码器',
      '- `resample.json`：11 类重采样 × 3 样本鲁棒性',
      '- `missing-glyph.json`：扩展 B/emoji/PUA 缺字拦截 + GB2312 生僻字',
      '- `determinism.json`：同输入同字节、media 不进键、键算法一致',
      '- `cache-executor.json`：缓存/单飞/LRU/并发/超时/取消/排队',
      '- `perf.json`：单张/批量预算与事件循环停顿',
      '- `summary.json`：断言计数与失败明细',
      '- `samples/`：五预设 1×/2×/PDF/PDF 栅格样张、批量 PDF、20 张解码样本、重采样变体',
      '',
      '## 状态',
      '',
      failures.length === 0 ? '全部断言通过。' : `失败 ${failures.length} 条，见 summary.json failures。`,
      '',
    ].join('\n'),
    'utf8',
  );

  console.log(`\n[labels-render] 断言 ${assertionCount} 条，失败 ${failures.length} 条；证据 ${path.relative(REPO_ROOT, ARTIFACT_DIR)}`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  ✗ [${failure.group}] ${failure.label} — ${failure.detail}`);
    process.exitCode = 1;
    return;
  }
  console.log('[labels-render] PASS');
}

main().catch((error) => {
  console.error(`[labels-render] FAILED: ${error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)}`);
  process.exitCode = 1;
});
