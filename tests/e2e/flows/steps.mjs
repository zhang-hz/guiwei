/**
 * 分步 E2E 执行器：步骤动作、断言、截图与失败记录。
 *
 * 步骤契约（每条旅程都是「点击、输入、截图、断言」的串行记录）：
 *   { name, action, assert, screenshot, when, note, critical }
 * - action 必须属于 click/fill/press/scroll/waitFor/expectVisible/expectText，另含
 *   goto/reload/uploadPhoto/logout/api/waitForSession 等测试编排动作；
 * - assert 支持 visible/hidden/text/notText/value/url/count/custom；
 * - screenshot 为 true 或名称字符串时在该步之后落盘；
 * - 任一步失败即停止该旅程并输出步骤、URL、截图、console/pageerror、失败请求。
 *
 * 约束：不重试、不静默跳过；`when` 不满足时状态记为 blocked（报告列出原因），不算通过。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describeTarget, resolveTarget } from './targets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

/** 步骤失败：携带步骤与上下文，统一由 runJourney 落盘。 */
export class StepFailure extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'StepFailure';
    this.details = details;
  }
}

/** 前置数据缺失：不是断言失败，但也不能算通过。 */
export class StepBlocked extends Error {
  constructor(message) {
    super(message);
    this.name = 'StepBlocked';
  }
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 递归替换 `{{key}}` 占位符。 */
export function interpolate(value, store) {
  if (typeof value === 'string') {
    return value.replace(/\{\{([A-Za-z0-9_.-]+)\}\}/gu, (_match, key) => {
      const resolved = readPath(store, key);
      if (resolved === undefined) throw new StepFailure(`步骤引用未定义的运行数据：{{${key}}}`);
      return String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((entry) => interpolate(entry, store));
  if (value !== null && typeof value === 'object' && !(value instanceof RegExp)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, interpolate(entry, store)]));
  }
  return value;
}

/** 读取 `a.b.0.c` 形式的点路径。 */
export function readPath(source, dotPath) {
  return String(dotPath)
    .split('.')
    .filter((part) => part.length > 0)
    .reduce((current, part) => (current === null || current === undefined ? undefined : current[part]), source);
}

/** 轮询直到 predicate 返回真值；超时抛出带描述的失败。 */
async function poll(predicate, { timeoutMs = 15_000, intervalMs = 150, description = '条件' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const result = await predicate();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new StepFailure(`${description} 未在 ${timeoutMs}ms 内满足${lastError ? `（最后错误：${lastError.message}）` : ''}`);
}

/** 等待应用壳层完成一次渲染（路由切换后 DOM 已挂载）。 */
async function waitForAppReady(page) {
  await page.waitForSelector('#root > *', { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(120);
}

function buildUrl(baseUrl, targetPath) {
  if (/^https?:\/\//u.test(targetPath)) return targetPath;
  return `${baseUrl}${targetPath.startsWith('/') ? targetPath : `/${targetPath}`}`;
}

/**
 * 执行单个动作。
 *
 * @returns {Promise<void>}
 */
async function runAction(runtime, action, state) {
  const { page, baseUrl } = runtime;
  const type = action.type;
  const target = action.target ? resolveTarget(page, interpolate(action.target, state)) : null;

  switch (type) {
    case 'goto': {
      const targetUrl = buildUrl(baseUrl, interpolate(action.path, state));
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await waitForAppReady(page);
      return;
    }
    case 'reload': {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
      await waitForAppReady(page);
      return;
    }
    case 'click': {
      if (!target) throw new StepFailure('click 缺少 target');
      await target.click({ timeout: action.timeoutMs ?? 20_000 });
      await page.waitForTimeout(action.settleMs ?? 120);
      return;
    }
    case 'clickIfVisible': {
      if (!target) throw new StepFailure('clickIfVisible 缺少 target');
      if (await target.isVisible().catch(() => false)) {
        await target.click({ timeout: action.timeoutMs ?? 15_000 });
        await page.waitForTimeout(action.settleMs ?? 120);
      }
      return;
    }
    case 'fill': {
      if (!target) throw new StepFailure('fill 缺少 target');
      await target.fill(String(interpolate(action.value, state)), { timeout: action.timeoutMs ?? 15_000 });
      return;
    }
    case 'press': {
      const key = String(interpolate(action.key, state));
      if (target) await target.press(key);
      else await page.keyboard.press(key);
      await page.waitForTimeout(100);
      return;
    }
    case 'scroll': {
      if (target) {
        await target.scrollIntoViewIfNeeded({ timeout: action.timeoutMs ?? 10_000 });
      } else {
        await page.evaluate((delta) => window.scrollBy(0, delta), Number(action.deltaY ?? 500));
      }
      await page.waitForTimeout(150);
      return;
    }
    case 'waitFor': {
      await runWaitFor(runtime, action, state);
      return;
    }
    case 'expectVisible': {
      if (!target) throw new StepFailure('expectVisible 缺少 target');
      await target.waitFor({ state: 'visible', timeout: action.timeoutMs ?? 15_000 });
      return;
    }
    case 'expectText': {
      const expected = String(interpolate(action.contains, state));
      const scope = target ?? page.locator('body');
      await poll(async () => (await scope.innerText()).includes(expected), {
        timeoutMs: action.timeoutMs ?? 15_000,
        description: `文本包含「${expected}」`,
      });
      return;
    }
    case 'wait': {
      await page.waitForTimeout(Number(action.ms ?? 500));
      return;
    }
    case 'waitForSession': {
      await runtime.waitForSession(action.timeoutMs ?? 20_000);
      return;
    }
    case 'markLoggedIn': {
      runtime.markLoggedIn();
      return;
    }
    case 'uploadPhoto': {
      if (!target) throw new StepFailure('uploadPhoto 缺少触发按钮 target');
      const rawPath = String(interpolate(action.path, state));
      const filePath = path.isAbsolute(rawPath) ? rawPath : path.join(REPO_ROOT, rawPath);
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 15_000 }),
        target.click({ timeout: 15_000 }),
      ]);
      await chooser.setFiles(filePath);
      await page.waitForTimeout(300);
      return;
    }
    case 'selectFile': {
      if (!target) throw new StepFailure('selectFile 缺少 target');
      const rawPath = String(interpolate(action.path, state));
      const filePath = path.isAbsolute(rawPath) ? rawPath : path.join(REPO_ROOT, rawPath);
      await target.setInputFiles(filePath);
      return;
    }
    case 'logout': {
      if (!target) throw new StepFailure('logout 缺少 target');
      await target.click({ timeout: 15_000 });
      // 账号页的退出登录是破坏性动作，需要确认层；不同页面的确认按钮文案保持「退出登录」。
      const redirected = async () => new URL(page.url()).pathname === '/onboarding';
      if (!(await redirected())) {
        const confirm = page
          .locator('[role="dialog"]')
          .getByRole('button', { name: '退出登录' })
          .last();
        if ((await confirm.count()) > 0) {
          await confirm.click({ timeout: 15_000 }).catch(() => undefined);
        }
      }
      await poll(redirected, {
        timeoutMs: action.timeoutMs ?? 20_000,
        description: '登出后回到 /onboarding',
      });
      await runtime.clearToken();
      return;
    }
    case 'api': {
      const apiPath = interpolate(action.path, state);
      const response = await runtime.api(action.method ?? 'GET', apiPath, {
        data: action.data === undefined ? undefined : interpolate(action.data, state),
        headers: action.headers ?? {},
      });
      const expected = action.expectStatus ?? [200, 201, 204];
      if (!expected.includes(response.status())) {
        const body = await response.text().catch(() => '');
        throw new StepFailure(`真实 API ${action.method ?? 'GET'} ${apiPath} 返回 ${response.status()}（期望 ${expected.join('/')}）`, {
          responseBody: body.slice(0, 800),
        });
      }
      if (action.save) {
        const body = response.status() === 204 ? null : await response.json().catch(() => null);
        for (const [key, dotPath] of Object.entries(action.save)) {
          state[key] = readPath(body, dotPath);
        }
      }
      return;
    }
    case 'rememberUrl': {
      const match = new RegExp(action.pattern, 'u').exec(page.url());
      if (!match) throw new StepFailure(`URL 未匹配 ${action.pattern}：${page.url()}`);
      state[action.key] = action.group === undefined ? match[1] : match[Number(action.group)];
      return;
    }
    case 'rememberText': {
      if (!target) throw new StepFailure('rememberText 缺少 target');
      state[action.key] = (await target.innerText()).trim();
      return;
    }
    case 'noop':
      return;
    default:
      throw new StepFailure(`未知动作：${String(type)}`);
  }
}

/** waitFor 的多种等待语义。 */
async function runWaitFor(runtime, action, state) {
  const { page } = runtime;
  const timeoutMs = action.timeoutMs ?? 15_000;
  if (action.urlContains !== undefined) {
    const expected = String(interpolate(action.urlContains, state));
    await poll(async () => page.url().includes(expected), { timeoutMs, description: `URL 包含 ${expected}` });
    return;
  }
  if (action.urlPath !== undefined) {
    const expected = String(interpolate(action.urlPath, state));
    await poll(async () => new URL(page.url()).pathname === expected, { timeoutMs, description: `URL 路径为 ${expected}` });
    return;
  }
  if (action.text !== undefined) {
    const expected = String(interpolate(action.text, state));
    const scope = action.target ? resolveTarget(page, interpolate(action.target, state)) : page.locator('body');
    await poll(async () => (await scope.innerText()).includes(expected), { timeoutMs, description: `文本包含「${expected}」` });
    return;
  }
  if (action.ms !== undefined) {
    await page.waitForTimeout(Number(action.ms));
    return;
  }
  if (action.target) {
    await resolveTarget(page, interpolate(action.target, state)).waitFor({
      state: action.state ?? 'visible',
      timeout: timeoutMs,
    });
    return;
  }
  throw new StepFailure('waitFor 需要 target / urlContains / urlPath / text / ms 之一');
}

/**
 * 执行断言组；返回失败消息数组（空数组表示全部通过）。
 */
async function runAssertions(runtime, assertion, state, ctx) {
  if (assertion === undefined || assertion === null) return [];
  if (typeof assertion === 'function') {
    const message = await assertion(ctx);
    return message ? [String(message)] : [];
  }
  const spec = interpolate(assertion, state);
  const { page } = runtime;
  const timeoutMs = spec.timeoutMs ?? 15_000;
  const failures = [];

  const check = async (label, fn) => {
    try {
      await fn();
    } catch (error) {
      failures.push(`${label}：${error?.message ?? error}`);
    }
  };

  for (const target of spec.visible ?? []) {
    await check(`可见 ${describeTarget(target)}`, () =>
      resolveTarget(page, target).waitFor({ state: 'visible', timeout: timeoutMs }),
    );
  }
  for (const target of spec.hidden ?? []) {
    await check(`不可见 ${describeTarget(target)}`, () =>
      resolveTarget(page, target).waitFor({ state: 'hidden', timeout: timeoutMs }),
    );
  }
  for (const entry of spec.text ?? []) {
    const scope = entry.target ? resolveTarget(page, entry.target) : page.locator('body');
    const expected = entry.contains ?? entry.equals;
    await check(`文本 ${entry.contains ? '包含' : '等于'}「${expected}」`, () =>
      poll(
        async () => {
          const actual = (await scope.innerText()).replace(/\s+/gu, ' ').trim();
          return entry.equals !== undefined ? actual === entry.equals : actual.includes(expected);
        },
        { timeoutMs, description: '页面文本' },
      ),
    );
  }
  for (const entry of spec.notText ?? []) {
    const scope = entry.target ? resolveTarget(page, entry.target) : page.locator('body');
    await check(`文本不含「${entry.contains}」`, () =>
      poll(
        async () => !(await scope.innerText()).includes(entry.contains),
        { timeoutMs, description: '文本消失' },
      ),
    );
  }
  for (const entry of spec.value ?? []) {
    await check(`输入值 ${describeTarget(entry.target)}`, () =>
      poll(
        async () => {
          const actual = await resolveTarget(page, entry.target).inputValue({ timeout: 5_000 });
          return entry.equals !== undefined ? actual === entry.equals : actual.includes(entry.contains);
        },
        { timeoutMs, description: '输入框值' },
      ),
    );
  }
  if (spec.url) {
    await check('URL 匹配', () =>
      poll(
        async () => {
          const current = page.url();
          if (spec.url.equals !== undefined) {
            return new URL(current).pathname === spec.url.equals || current === spec.url.equals;
          }
          return current.includes(spec.url.contains);
        },
        { timeoutMs, description: 'URL' },
      ),
    );
  }
  for (const entry of spec.count ?? []) {
    await check(`数量 ${describeTarget(entry.target)}`, () =>
      poll(
        async () => {
          const actual = await resolveTarget(page, { ...entry.target, all: true }).count();
          if (entry.atLeast !== undefined && actual < entry.atLeast) return false;
          if (entry.atMost !== undefined && actual > entry.atMost) return false;
          return true;
        },
        { timeoutMs, description: '元素数量' },
      ),
    );
  }
  for (const custom of spec.custom ?? []) {
    await check('自定义断言', async () => {
      const message = await custom(ctx);
      if (message) throw new Error(String(message));
    });
  }
  return failures;
}

/** 导航导致的 fetch 中止噪音（WebKit 以 pageerror 抛出）。 */
function isNavigationAbortNoise(message) {
  if (typeof message !== 'string' || message.length === 0) return false;
  return (
    (/due to access control checks/iu.test(message) && /\/api\/v1\//u.test(message)) ||
    (/due to access control checks/iu.test(message) && /Fetch API cannot load/iu.test(message)) ||
    /The operation was aborted/iu.test(message) ||
    /AbortError/iu.test(message)
  );
}

/** 收集某步骤期间的真实网络/页面错误。 */
function collectStepFailures(runtime, startedAt, allowedFailures = []) {
  const allowed = allowedFailures.map((entry) => ({ pattern: new RegExp(entry.url, 'u'), statuses: entry.statuses ?? [] }));
  const unexpected = runtime
    .readUnexpectedResponses(startedAt)
    .filter((entry) => !allowed.some((rule) => rule.pattern.test(entry.url) && rule.statuses.includes(entry.status)));
  const pageErrors = runtime.pageErrors
    .filter((entry) => entry.at >= startedAt)
    // 路由切换会中止上一页未完成的 fetch；WebKit 以 pageerror 形式报告 “access control checks”。
    // 这类中止不是业务错误（真实 4xx/5xx 仍由响应断言覆盖），仅保留在失败产物里供排查。
    .filter((entry) => !isNavigationAbortNoise(entry.message))
    .map((entry) => entry.message);
  const requestFailures = runtime.requestFailures
    .filter(
      (entry) =>
        entry.at >= startedAt &&
        !/blockedbyclient/u.test(entry.reason) &&
        // 导航/刷新会取消旧页面未完成的请求；这类取消不是业务失败，非 2xx 仍由响应断言覆盖。
        !/cancelled|canceled|aborted|ERR_ABORTED/iu.test(entry.reason),
    )
    .map((entry) => `${entry.method} ${entry.url} ${entry.reason}`);
  const messages = [];
  if (unexpected.length > 0) {
    messages.push(`非预期 HTTP：${unexpected.map((entry) => `${entry.status} ${entry.method} ${entry.url}`).join(' | ')}`);
  }
  if (pageErrors.length > 0) messages.push(`pageerror：${pageErrors.join(' | ')}`);
  if (requestFailures.length > 0) messages.push(`请求失败：${requestFailures.join(' | ')}`);
  return { messages, unexpected, pageErrors, requestFailures };
}

/**
 * 运行一条旅程。
 *
 * @param {object} runtime createDeviceRuntime 返回值。
 * @param {object} journey 旅程定义（id/title/build）。
 * @param {object} ctx 运行上下文（state/credentials/notificationTitle 等）。
 * @returns {Promise<object>} 旅程结果（不抛出）。
 */
export async function runJourney(runtime, journey, ctx) {
  const startedAt = Date.now();
  const steps = await journey.build({ ...ctx, runtime });
  runtime.setJourney(journey.id);
  const results = [];
  const defects = [];
  let status = 'passed';
  let failure = null;

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const stepStartedAt = Date.now();
    runtime.beginStep(step.name);
    const record = {
      index: index + 1,
      name: step.name,
      action: step.action?.type ?? 'none',
      status: 'not-run',
      durationMs: 0,
      screenshot: null,
      error: null,
    };
    if (status !== 'passed') {
      record.status = 'not-run';
      results.push(record);
      continue;
    }
    try {
      if (typeof step.when === 'function' && !step.when(ctx.state)) {
        if (step.whenMissing === 'skip') {
          // 互斥分支（如宽屏/窄屏管理台）不满足时跳过该分支，不阻塞后续步骤。
          record.status = 'skipped';
          record.error = step.note ?? '分支不适用';
          results.push(record);
          continue;
        }
        throw new StepBlocked(step.note ?? '前置数据缺失（when 不满足）');
      }
      await runAction(runtime, step.action ?? { type: 'noop' }, ctx.state);
      const assertionFailures = await runAssertions(runtime, step.assert, ctx.state, ctx);
      const stepFailures = collectStepFailures(runtime, stepStartedAt, step.allowedFailures);
      const messages = [...assertionFailures, ...stepFailures.messages];
      if (messages.length > 0) {
        throw new StepFailure(messages.join('；'), {
          assertionFailures,
          unexpectedResponses: stepFailures.unexpected,
        });
      }
      if (step.knownDefect) {
        record.defect = step.knownDefect;
        defects.push({ step: step.name, note: step.knownDefect });
      }
      if (step.screenshot) {
        const name = typeof step.screenshot === 'string' ? step.screenshot : step.name;
        record.screenshot = await runtime.capture(name, { fullPage: step.fullPage === true });
      }
      record.status = 'passed';
      record.durationMs = Date.now() - stepStartedAt;
    } catch (error) {
      record.durationMs = Date.now() - stepStartedAt;
      if (error instanceof StepBlocked) {
        record.status = 'blocked';
        record.error = error.message;
        status = 'blocked';
      } else {
        record.status = 'failed';
        record.error = error?.message ?? String(error);
        status = 'failed';
        const artifacts = await runtime.captureFailure(
          {
            journey: journey.id,
            device: runtime.device,
            step: step.name,
            stepIndex: index + 1,
            action: step.action?.type ?? 'none',
            error: record.error,
            details: error?.details ?? null,
          },
          step.name,
        );
        record.screenshot = artifacts.screenshot;
        failure = {
          step: step.name,
          stepIndex: index + 1,
          error: record.error,
          screenshot: artifacts.screenshot,
          debugPath: artifacts.debugPath,
          url: artifacts.debug.url,
          consoleErrors: artifacts.debug.consoleErrors,
          pageErrors: artifacts.debug.pageErrors,
          failedRequests: artifacts.debug.failedRequests,
          unexpectedResponses: artifacts.debug.unexpectedResponses,
        };
      }
    }
    results.push(record);
  }

  return {
    id: journey.id,
    title: journey.title,
    device: runtime.device,
    status,
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    steps: results,
    failure,
    defects,
    screenshots: results.map((entry) => entry.screenshot).filter(Boolean),
  };
}
