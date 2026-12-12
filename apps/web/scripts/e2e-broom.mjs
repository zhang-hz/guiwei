/**
 * 扫把生成 E2E：验证「扫把」不再被解析成收纳盒，且模型展示尺寸为长柄尺寸。
 * 依赖 dev 会话 token；生成链路可能走 AI 或 canonical 基线，均以最终模型资产为准。
 */
import fs from 'node:fs';
import path from 'node:path';
import { launchIsolatedBrowser } from './isolated-browser.mjs';

const BASE = process.env['CLAY_E2E_BASE_URL'] ?? 'https://ab.invalid';
const TOKEN = process.env['CLAY_E2E_SESSION_TOKEN'] ?? '';
const SHOTS = path.resolve('docs/progress/shots/clay-model-system');
if (TOKEN.length === 0) {
  console.error('缺少 CLAY_E2E_SESSION_TOKEN');
  process.exit(2);
}

let browser;
try {
  browser = await launchIsolatedBrowser();
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 430, height: 932 } });
  await context.addCookies([{ name: '__Host-guiwei_sid', value: TOKEN, url: BASE, secure: true, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 90_000 });
  const started = Date.now();
  const result = await page.evaluate(async () => {
    const response = await fetch('/api/v1/models/generate', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        name: '扫把',
        category: '清洁工具',
        description: '长柄扫帚，底部宽刷头，可站立收纳',
        baseShapeHints: ['box'],
        authoringMode: 'clay',
      }),
    });
    const accepted = await response.json();
    if (!response.ok) return { status: response.status, error: accepted };
    let job = null;
    for (let i = 0; i < 120; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const body = await (await fetch(`/api/v1/jobs/${accepted.jobId}`, { credentials: 'same-origin' })).json();
      job = body.job ?? body;
      if (['done', 'failed', 'dead'].includes(job.status)) break;
    }
    if (job.status !== 'done') return { status: 202, accepted, job };
    const detail = await (await fetch(`/api/v1/models/${accepted.modelId}`, { credentials: 'same-origin' })).json();
    return { status: 202, accepted, job, detail };
  });
  const modelId = result.accepted?.modelId;
  const dims = result.detail?.model?.defaultDimsCm;
  console.log(JSON.stringify({
    generateStatus: result.status,
    jobStatus: result.job?.status,
    jobError: result.job?.error ?? null,
    modelId,
    dims,
    failures: [
      ...(result.job?.status !== 'done' ? ['job_not_done'] : []),
      ...(dims?.h === undefined || dims.h < 100 ? ['dims_not_long'] : []),
    ],
    errors: errors.slice(0, 5),
    elapsedMs: Date.now() - started,
  }, null, 2));
  if (modelId) {
    await page.goto(`${BASE}/models?tab=family&model=${modelId}`, { waitUntil: 'networkidle', timeout: 90_000 });
    await page.waitForTimeout(5_000);
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, 'e2e-broom.png') });
    const body = await page.locator('body').innerText();
    console.log('has_broom=' + body.includes('扫把') + ' has_120=' + body.includes('120'));
  }
  if (result.job?.status !== 'done' || dims?.h === undefined || dims.h < 100) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
