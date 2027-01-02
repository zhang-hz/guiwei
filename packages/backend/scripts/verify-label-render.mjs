/**
 * 标签渲染自测脚本入口：字体资产 / 多预设布局 / PNG/PDF 尺寸与像素 / 二维码解码 / 重采样鲁棒性 /
 * 缺字检测 / 确定性 / 缓存与执行器 / 性能预算 —— 只读渲染，不跑 ops test、不写数据库、不部署。
 *
 * 职责：编排 `./lib/label-verify-*` 各板块、汇总断言计数与失败明细、写出 JSON/README 证据并决定退出码。
 * 边界：断言与样张生成逻辑不在本文件；入口只初始化渲染器、按固定顺序调用板块、汇总证据；
 * 不修改源码/字体资产/数据库，不调用 `ops test`，不访问网络/生产环境；证据目录被 `.gitignore` 忽略。
 *
 * 依赖方向：各板块模块位于 `./lib/label-verify-{context,font-layout,render,decode,runtime}.mjs`，
 * 板块模块相对该目录依赖 `../../src/modules/labels/` 下的渲染实现并共享 `./label-verify-lib.mjs`
 * 原语；板块模块不得反向依赖本入口。
 *
 * 运行方式（仓库根目录）：
 *   node tools/labels/build-font.mjs          # 首次/字体变更后生成资产
 *   node --expose-gc --import tsx packages/backend/scripts/verify-label-render.mjs
 *
 * 关键不变量：
 * - 样张与证据路径固定；同一输入重复运行结果一致（PDF/PNG 哈希相同）；
 * - 性能预算：单张 p95 ≤1s、100 页批量 p95 ≤8s、批量期间事件循环最大停顿 <2s；
 * - 解码验收：干净样本 ZXing/jsQR 各 20/20；11 类重采样 × 3 样本双解码器 33/33；
 * - 缺字必须报 `LabelRenderError('glyph')`（字符 ≤3），不得渲染 tofu/系统回退；
 * - 任一断言失败或板块抛错时退出码为 1，不静默放过。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createLabelRenderer } from '../src/modules/labels/render/index.ts';
import {
  ARTIFACT_DIR,
  REPO_ROOT,
  SAMPLE_DIR,
  failures,
  getAssertionCount,
  writeJson,
} from './lib/label-verify-context.mjs';
import { verifyFonts, verifyLayout } from './lib/label-verify-font-layout.mjs';
import { verifyRender } from './lib/label-verify-render.mjs';
import { verifyDecode, verifyMissingGlyph, verifyResample } from './lib/label-verify-decode.mjs';
import {
  verifyCacheAndExecutor,
  verifyDeterminism,
  verifyPerformance,
} from './lib/label-verify-runtime.mjs';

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
  const assertionCount = getAssertionCount();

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
      '- `layout.json`：40×30/60×40 标准/极简 golden 坐标/容量/拒绝矩阵',
      '- `render.json`：PNG 尺寸/位深/pHYs/块序列/像素纯度/QR 模块断言/PDF MediaBox/栅格 IoU',
      '- `decode.json`：20 张样本 ZXing/jsQR 双解码器',
      '- `resample.json`：11 类重采样 × 3 样本鲁棒性',
      '- `missing-glyph.json`：扩展 B/emoji/PUA 缺字拦截 + GB2312 生僻字',
      '- `determinism.json`：同输入同字节、media 不进键、键算法一致',
      '- `cache-executor.json`：缓存/单飞/LRU/并发/超时/取消/排队',
      '- `perf.json`：单张/批量预算与事件循环停顿',
      '- `summary.json`：断言计数与失败明细',
      '- `samples/`：40×30/60×40 1×/2×/PDF/PDF 栅格样张、批量 PDF、20 张解码样本、重采样变体',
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
