/**
 * 标签渲染验收板块八/九/十：确定性、缓存/执行器与性能预算。
 *
 * 职责：验证同输入字节哈希一致、介质/校准不进 renderKey、键算法与 S2 一致、批量 PDF 确定性；
 * 验证缓存命中/单飞/LRU/并发上限/超时/取消/排队上限；以单张 200/50/30 次与 100 页×10 批量
 * 断言 p95、p50 与事件循环最大停顿预算。
 *
 * 边界：不产出样张、不做字体/布局/解码断言；断言收集与计时统计经共享上下文。
 * 依赖方向：依赖 `../../src/modules/labels/render/index.ts`、`../../src/modules/labels/render-key.ts`、
 * `./label-verify-lib.mjs` 与 `./label-verify-context.mjs`；禁止反向依赖入口或其他板块。
 *
 * 关键不变量：
 * - 记录 `process.memoryUsage()` 前后快照仅作证据，不参与预算断言；
 * - 性能断言只按显式时间预算与事件循环停顿阈值判定。
 */
import { formatCodeQrPayload, formatLabelCode } from '@guiwei/shared';

import {
  LabelRenderCanceledError,
  LabelRenderError,
  LabelRenderScheduler,
  createLabelRenderer,
} from '../../src/modules/labels/render/index.ts';
import { computePreviewKey, computeRenderKey } from '../../src/modules/labels/render-key.ts';
import { sha256Hex } from './label-verify-lib.mjs';
import {
  PUBLIC_ORIGIN,
  check,
  expectThrow,
  fieldsOf,
  makeSpec,
  now,
  stats,
} from './label-verify-context.mjs';

/**
 * 板块八：确定性（同输入同字节、media 不影响字节/键、键算法一致）。
 *
 * @param renderer 已初始化的标签渲染器。
 * @returns 确定性证据（变体哈希、renderKey/previewKey 与批量哈希）。
 * @throws 渲染或键计算失败时向上抛出；断言失败只记录。
 */
export async function verifyDeterminism(renderer) {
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

/**
 * 板块九：缓存/单飞/限流/超时/取消。
 *
 * @returns 缓存与执行器证据（命中统计、LRU、并发上限、超时/取消/排队错误信息）。
 * @throws 渲染器或调度器装配失败时向上抛出；断言失败只记录。
 */
export async function verifyCacheAndExecutor() {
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

/**
 * 板块十：性能预算（单张 p95 ≤1s、100 页批量 p95 ≤8s、事件循环停顿 <2s）。
 *
 * @returns 性能证据（单张/批量分位、事件循环最大停顿、内存快照与预算）。
 * @throws 渲染或批量执行失败时向上抛出；断言失败只记录。
 */
export async function verifyPerformance() {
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
