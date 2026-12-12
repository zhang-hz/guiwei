#!/usr/bin/env node
/**
 * 分步 E2E 运行入口：单浏览器、串行、按设备逐条旅程执行并落盘结果。
 *
 * 用法（仓库根目录）：
 *   node tests/e2e/flows/run.mjs --base-url http://127.0.0.1:5187
 *   node tests/e2e/flows/run.mjs --devices iphone,pc --mode full
 *   node tests/e2e/flows/run.mjs --devices iphone-large --mode key
 *
 * 前置：真实 API + 以 VITE_USE_REMOTE_API=1 启动的 Vite dev（编排脚本见 scripts/e2e/run-real-flows.mjs）；
 * 账号来自环境变量 GUIWEI_E2E_LOGIN_ID / GUIWEI_E2E_PASSWORD（不写入仓库、不打印）。
 *
 * 约束：浏览器只经 `launchIsolatedBrowser()` 启动；锁被占用时等待（默认最多 15 分钟），不绕过隔离。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { launchIsolatedBrowser } from '../../../apps/web/scripts/isolated-browser.mjs';
import { REPO_ROOT, resolveBaseUrl } from '../config.mjs';
import { DEVICE_MATRIX } from '../device-matrix.mjs';
import { createDeviceRuntime } from './runtime.mjs';
import { runJourney } from './steps.mjs';
import { loginHome } from './journeys/auth.mjs';
import { roomCabinet } from './journeys/spaces.mjs';
import { addItem, barcode, photoAi } from './journeys/items.mjs';
import { findItem, inventory, inventoryLastUnit } from './journeys/inventory.mjs';
import { inbox, trash } from './journeys/inbox-trash.mjs';
import { adminConsole, familyInvite, logout, notifications } from './journeys/household.mjs';
import { keyScreens } from './journeys/key-screens.mjs';

/** 完整旅程顺序（登录单独先跑、登出最后一条）。 */
export const FULL_JOURNEYS = [
  roomCabinet,
  addItem,
  photoAi,
  barcode,
  inventory,
  inventoryLastUnit,
  findItem,
  inbox,
  trash,
  notifications,
  familyInvite,
  adminConsole,
  logout,
];

/** 主设备：完整流程；其余设备：关键步骤截图。 */
const PRIMARY_DEVICES = ['iphone', 'pc'];
const DEVICE_SHORT = {
  iphone: 'iphone',
  'iphone-large': 'iphone430',
  'ipad-portrait': 'ipadP',
  'ipad-landscape': 'ipadL',
  pc: 'pc',
};

function printHelp() {
  console.log(
    [
      '用法：node tests/e2e/flows/run.mjs [选项]',
      '',
      '  --base-url <url>       本机服务地址（默认 http://127.0.0.1:5187）',
      '  --devices <list>       设备档，逗号分隔（默认全部 5 档）',
      '  --mode <mixed|full|key> mixed=主设备全流程+其余关键步骤（默认）',
      '  --journeys <list>      只跑指定旅程（full 模式；login-home 总会先跑）',
      '  --json <path>          结果 JSON 输出路径',
      '  --lock-wait-ms <ms>    浏览器锁占用时最长等待（默认 900000）',
      '  --help                 显示帮助',
      '',
      '设备档：iphone / iphone-large / ipad-portrait / ipad-landscape / pc',
    ].join('\n'),
  );
}

function parseArgs(argv) {
  const args = {
    baseUrl: undefined,
    devices: undefined,
    mode: 'mixed',
    journeys: undefined,
    json: undefined,
    lockWaitMs: 900_000,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = () => {
      const value = argv[index + 1];
      index += 1;
      if (!value) throw new Error(`${flag} 需要参数`);
      return value;
    };
    switch (flag) {
      case '--base-url':
        args.baseUrl = next();
        break;
      case '--devices':
        args.devices = next().split(',').map((entry) => entry.trim()).filter(Boolean);
        break;
      case '--mode': {
        const value = next();
        if (!['mixed', 'full', 'key'].includes(value)) throw new Error('--mode 只支持 mixed/full/key');
        args.mode = value;
        break;
      }
      case '--journeys':
        args.journeys = next().split(',').map((entry) => entry.trim()).filter(Boolean);
        break;
      case '--json':
        args.json = next();
        break;
      case '--lock-wait-ms':
        args.lockWaitMs = Number(next());
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new Error(`未知参数：${flag}`);
    }
  }
  return args;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 浏览器锁被占用时等待，不绕过隔离入口。 */
async function launchWithWait(lockWaitMs) {
  const deadline = Date.now() + lockWaitMs;
  let announced = false;
  for (;;) {
    try {
      return await launchIsolatedBrowser();
    } catch (error) {
      const busy = /已有隔离浏览器在运行/u.test(error?.message ?? '');
      if (!busy || Date.now() >= deadline) throw error;
      if (!announced) {
        console.log('[flows] 隔离浏览器锁被占用，等待当前测试结束…');
        announced = true;
      }
      await sleep(5_000);
    }
  }
}

/** 生成 EAN-13（含校验位），用于条码旅程的真实家庭商品与 UI 输入。 */
export function ean13(seed) {
  const body = `690${String(Math.abs(seed) % 1_000_000_000).padStart(9, '0')}`.slice(0, 12);
  let sum = 0;
  for (let index = 0; index < 12; index += 1) {
    sum += Number(body[index]) * (index % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

/**
 * 生成每轮唯一的测试图片：媒体上传按全局 sha256 去重，固定夹具会在不同家庭之间触发 409。
 * 使用 backend 已依赖的 sharp 生成单像素随机色 PNG（不写入仓库）。
 */
async function createPhotoFixture(stamp, device = 'device') {
  const requireFromBackend = createRequire(new URL('../../../packages/backend/package.json', import.meta.url));
  try {
    const sharp = requireFromBackend('sharp');
    const random = (limit) => Math.floor(Math.random() * limit);
    const target = path.join(tmpdir(), `guiwei-e2e-photo-${stamp}-${device}-${Date.now()}.png`);
    await sharp({ create: { width: 320, height: 240, channels: 3, background: { r: random(256), g: random(256), b: random(256) } } })
      .png()
      .toFile(target);
    return target;
  } catch {
    return path.join(REPO_ROOT, 'tests', 'e2e', 'flows', 'fixtures', 'photo.png');
  }
}

function stateFor(device, stamp, photoPath) {
  const short = DEVICE_SHORT[device] ?? device;
  const deviceStamp = `${short}-${stamp}`;
  return {
    deviceKey: device,
    deviceStamp,
    roomName: `房-${deviceStamp}`,
    cabinetName: `柜-${deviceStamp}`,
    trackedItemName: `库存物品-${deviceStamp}`,
    photoItemName: `拍照物品-${deviceStamp}`,
    barcodeItemName: `条码商品-${deviceStamp}`,
    pendingItemName: `待归位物品-${deviceStamp}`,
    trashItemName: `回收站物品-${deviceStamp}`,
    memberName: process.env.GUIWEI_E2E_DISPLAY_NAME ?? 'QA 真实链路',
    notificationTitle: `${process.env.GUIWEI_E2E_NOTIFICATION_TITLE ?? 'E2E 真实链路通知'} [${device}]`,
    barcode: ean13(Number(`${Date.now()}`.slice(-9)) + short.length * 7),
    photoPath,
  };
}

function summarize(results) {
  const journeys = results.flatMap((device) => device.journeys);
  const passed = journeys.filter((entry) => entry.status === 'passed').length;
  const failed = journeys.filter((entry) => entry.status === 'failed').length;
  const blocked = journeys.filter((entry) => entry.status === 'blocked').length;
  return { total: journeys.length, passed, failed, blocked };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return 0;
  }
  const baseUrl = resolveBaseUrl(args.baseUrl ?? process.env.GUIWEI_E2E_BASE_URL ?? 'http://127.0.0.1:5187');
  const loginId = process.env.GUIWEI_E2E_LOGIN_ID ?? '';
  const password = process.env.GUIWEI_E2E_PASSWORD ?? '';
  if (loginId.length === 0 || password.length === 0) {
    throw new Error('缺少 GUIWEI_E2E_LOGIN_ID / GUIWEI_E2E_PASSWORD（由编排脚本注入，不写入仓库）');
  }

  const selectedDevices = args.devices ?? ['iphone', 'pc', 'iphone-large', 'ipad-portrait', 'ipad-landscape'];
  for (const device of selectedDevices) {
    if (!DEVICE_MATRIX[device]) throw new Error(`未知设备档：${device}`);
  }
  const stamp = new Date().toISOString().replace(/\D/gu, '').slice(4, 14);
  const startedAt = new Date().toISOString();
  console.log('===== GUIWEI 分步真实 E2E =====');
  console.log(`基础地址：${baseUrl}`);
  console.log(`设备：${selectedDevices.join(' → ')}（模式 ${args.mode}）`);
  console.log(`浏览器：1 个隔离实例（串行）`);
  console.log(`运行标识：${stamp}`);

  const browser = await launchWithWait(args.lockWaitMs);
  const deviceResults = [];
  try {
    for (const device of selectedDevices) {
      const mode = args.mode === 'mixed' ? (PRIMARY_DEVICES.includes(device) ? 'full' : 'key') : args.mode;
      console.log(`\n----- 设备 ${DEVICE_MATRIX[device].label}（${device}）模式 ${mode} -----`);
      const runtime = await createDeviceRuntime({ browser, baseUrl, device, runStamp: stamp });
      const photoPath = await createPhotoFixture(stamp, device);
      const state = stateFor(device, stamp, photoPath);
      const ctx = {
        runtime,
        state,
        credentials: { loginId, password },
        device,
        deviceProfile: DEVICE_MATRIX[device],
        notificationTitle: state.notificationTitle,
      };
      const journeyResults = [];
      const buildContext = { ...ctx };
      try {
        // 登录旅程始终先跑；失败后其余旅程标记 blocked，不伪装通过。
        console.log(`\n[${device}] ${loginHome.id}：${loginHome.title}`);
        const loginResult = await runJourney(runtime, loginHome, buildContext);
        journeyResults.push(loginResult);
        printJourney(loginResult);

        const journeys =
          mode === 'key'
            ? [keyScreens]
            : FULL_JOURNEYS.filter((journey) => !args.journeys || args.journeys.includes(journey.id));
        if (loginResult.status !== 'passed') {
          for (const journey of journeys) {
            journeyResults.push(blockedJourney(journey, device, `登录未通过：${loginResult.failure?.error ?? loginResult.status}`));
          }
        } else {
          for (const journey of journeys) {
            console.log(`\n[${device}] ${journey.id}：${journey.title}`);
            const result = await runJourney(runtime, journey, buildContext);
            journeyResults.push(result);
            printJourney(result);
          }
        }
      } finally {
        await runtime.close().catch(() => undefined);
      }
      deviceResults.push({ device, label: DEVICE_MATRIX[device].label, mode, journeys: journeyResults });
    }
  } finally {
    await browser.close().catch((error) => {
      console.error(`[flows] 关闭浏览器失败：${error?.message ?? error}`);
    });
  }

  const summary = summarize(deviceResults);
  const report = {
    kind: 'guiwei-real-e2e-flows',
    startedAt,
    finishedAt: new Date().toISOString(),
    baseUrl,
    stamp,
    mode: args.mode,
    summary,
    devices: deviceResults,
  };
  const jsonPath = args.json
    ? path.resolve(REPO_ROOT, args.json)
    : path.join(REPO_ROOT, 'tests', 'e2e', 'test-results', `flows-${stamp}.json`);
  await mkdir(path.dirname(jsonPath), { recursive: true });
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\n结果 JSON：${path.relative(REPO_ROOT, jsonPath)}`);
  console.log(
    `旅程：通过 ${summary.passed} / 失败 ${summary.failed} / 阻塞 ${summary.blocked}（共 ${summary.total}）`,
  );
  return summary.failed === 0 && summary.blocked === 0 ? 0 : 1;
}

function blockedJourney(journey, device, reason) {
  return {
    id: journey.id,
    title: journey.title,
    device,
    status: 'blocked',
    startedAt: new Date().toISOString(),
    durationMs: 0,
    steps: [],
    failure: { step: '运行前置', error: reason },
    screenshots: [],
  };
}

function printJourney(result) {
  const icon = result.status === 'passed' ? 'PASS' : result.status === 'blocked' ? 'BLOCK' : 'FAIL';
  console.log(`${icon}  ${result.id}  ${result.durationMs}ms  ${result.steps.length} 步`);
  for (const step of result.steps) {
    const mark = step.status === 'passed' ? '  ✓' : step.status === 'failed' ? '  ✗' : '  -';
    console.log(`${mark} ${step.index}. ${step.name}${step.error ? `  → ${step.error}` : ''}`);
  }
  if (result.failure?.screenshot) console.log(`  失败截图：${result.failure.screenshot}`);
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`[flows] 运行失败：${error?.stack ?? error}`);
    process.exit(1);
  });
