#!/usr/bin/env node
/**
 * E2E 统一入口（dev / preview 两种服务模式）。
 *
 * 设计：
 * - 一次运行只创建一个隔离浏览器实例（同一时间一个浏览器），所有需要浏览器的检查串行共享该实例；
 * - 默认只跑轻量 smoke；routes/visual/platform/performance 为显式检查，避免日常改动误触发重型回归；
 * - `--server dev`（默认）自动起停 Vite dev server；`--server preview` 先构建生产 bundle 再起预览服务，
 *   用于验证生产 standalone 壳层与真实构建行为；
 * - bundle 检查不启动浏览器，只扫描 apps/web/dist；需要构建时由本入口统一构建一次；
 * - 检查产物统一写 tests/e2e/test-results/，文件名按内容命名，不写 docs/design 等知识型目录。
 *
 * 用法（仓库根目录）：
 *   node tests/e2e/run.mjs                                  # dev 轻量冒烟
 *   node tests/e2e/run.mjs --list                           # 列出检查与迁移映射
 *   node tests/e2e/run.mjs --server preview                 # 生产构建 + 预览 + 轻量冒烟
 *   node tests/e2e/run.mjs --check routes                   # 路由覆盖（19 共享屏幕 + 1 公开邀请 + 管理台 + 404 + 入口重定向）
 *   node tests/e2e/run.mjs --check bundle                   # 生产 bundle 原型壳层扫描（无浏览器）
 *   node tests/e2e/run.mjs --server preview --check smoke,routes,bundle
 *   node tests/e2e/run.mjs --server preview --skip-build --check bundle   # 复用现有 dist（仅诊断）
 *   node tests/e2e/run.mjs --check visual                   # 关键页视觉检查
 *   node tests/e2e/run.mjs --check style-contract           # 运行期样式契约（字号角色/导航几何/间距 token/1px 滚动线；需真实 API 与账号，未配置显式 SKIP）
 *   node tests/e2e/run.mjs --all                            # 全部检查（重型，串行）
 *
 * 说明：`--skip-build` 仅用于「源码正在并行修改、生产构建暂时不可用」时用最近一次成功 dist 做诊断；
 * 正式验收必须不带该参数，确保验证的是当前提交的构建产物。
 *
 * 环境变量：GUIWEI_E2E_BASE_URL / BASE_URL 覆盖基础地址（只允许本机回环）。
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

import { launchIsolatedBrowser } from '../../apps/web/scripts/isolated-browser.mjs';
import { ARTIFACTS_DIR, WEB_DIST_DIR, resolveBaseUrl } from './config.mjs';
import { createChecker, prepareArtifactsDir } from './harness.mjs';
import { buildProductionBundle, ensureAppServer } from './server.mjs';
import * as accountSecurity from './checks/account-security.mjs';
import * as adminConsole from './checks/admin-console.mjs';
import * as adminOpsCenter from './checks/admin-ops-center.mjs';
import * as bundle from './checks/production-bundle.mjs';
import * as familyPages from './checks/family-pages.mjs';
import * as findScanPages from './checks/find-scan-pages.mjs';
import * as isolation from './checks/isolation.mjs';
import * as notifyPages from './checks/notify-pages.mjs';
import * as p7Journeys from './checks/p7-journeys.mjs';
import * as realApi from './checks/real-api.mjs';
import * as p0Fixes from './checks/p0-fixes.mjs';
import * as p4dPages from './checks/p4d-pages.mjs';
import * as performance from './checks/performance-gate.mjs';
import * as platform from './checks/platform-completeness.mjs';
import * as routes from './checks/routes.mjs';
import * as scrollAudit from './checks/scroll-audit.mjs';
import * as smoke from './checks/smoke.mjs';
import * as styleContract from './checks/style-contract.mjs';
import * as visual from './checks/visual-home.mjs';

/** 检查注册表：名称 → 模块；顺序即 --all 时的串行顺序（轻量 → 重型）。 */
const CHECK_MODULES = [
  smoke,
  routes,
  isolation,
  p0Fixes,
  familyPages,
  accountSecurity,
  adminConsole,
  adminOpsCenter,
  scrollAudit,
  p4dPages,
  notifyPages,
  findScanPages,
  p7Journeys,
  realApi,
  visual,
  styleContract,
  bundle,
  platform,
  performance,
];
const CHECKS = new Map(CHECK_MODULES.map((module) => [module.meta.name, module]));
const DEFAULT_CHECKS = ['smoke'];

function printHelp() {
  console.log(
    [
      '用法：node tests/e2e/run.mjs [选项]',
      '',
      '选项：',
      '  --check <name[,name]>  运行指定检查（默认 smoke）',
      '  --all                  运行全部检查（含重型，串行）',
      '  --server <dev|preview> 服务模式（默认 dev；preview 会先构建生产 bundle）',
      '  --base-url <url>       覆盖基础地址（仅本机回环，默认 http://127.0.0.1:5177）',
      '  --no-server            不自动启动服务；要求端口已有服务',
      '  --skip-build           复用现有 dist（仅诊断；正式验收不要使用）',
      '  --list                 列出检查与迁移映射',
      '  --help                 显示帮助',
    ].join('\n'),
  );
}

function parseArgs(argv) {
  const args = {
    checks: [],
    all: false,
    list: false,
    help: false,
    noServer: false,
    skipBuild: false,
    baseUrl: undefined,
    server: 'dev',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case '--check': {
        const value = argv[index + 1];
        index += 1;
        if (!value) throw new Error('--check 需要检查名');
        args.checks.push(...value.split(',').map((part) => part.trim()).filter(Boolean));
        break;
      }
      case '--all':
        args.all = true;
        break;
      case '--base-url':
        args.baseUrl = argv[index + 1];
        index += 1;
        break;
      case '--server': {
        const value = argv[index + 1];
        index += 1;
        if (value !== 'dev' && value !== 'preview') {
          throw new Error('--server 只支持 dev / preview');
        }
        args.server = value;
        break;
      }
      case '--no-server':
        args.noServer = true;
        break;
      case '--skip-build':
        args.skipBuild = true;
        break;
      case '--list':
        args.list = true;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new Error(`未知参数：${argument}`);
    }
  }
  return args;
}

function listChecks() {
  console.log('GUIWEI E2E 检查清单：');
  for (const module of CHECK_MODULES) {
    const { name, title, heavy, needsBrowser = true, needsBuild = false } = module.meta;
    const labels = [
      heavy ? '重型（串行）' : '轻量',
      needsBrowser ? '浏览器' : '无浏览器',
      needsBuild ? '需生产构建' : '免构建',
    ];
    console.log(`- ${name.padEnd(12)} ${labels.join(' / ').padEnd(24)} ${title}`);
  }
  console.log('\n旧脚本迁移映射：');
  console.log('- apps/web/scripts/visual-check.mjs          → --check visual');
  console.log('- apps/web/scripts/platform-completeness.mjs → --check platform');
  console.log('- apps/web/scripts/performance-gate.mjs      → --check performance');
  console.log('\n新增检查：--check routes（路由覆盖/入口重定向）、--check bundle（生产 bundle 扫描，无浏览器）。');
  console.log('默认只运行 smoke；重型检查需显式 --check 或 --all，且一次只跑一个浏览器实例。');
}

function selectChecks(args) {
  if (args.all && args.checks.length > 0) throw new Error('--all 与 --check 不能同时使用');
  const requested = args.all ? CHECK_MODULES.map((module) => module.meta.name) : args.checks;
  if (requested.length === 0) return DEFAULT_CHECKS;
  for (const name of requested) {
    if (!CHECKS.has(name)) {
      throw new Error(`未知检查：${name}；可用检查：${[...CHECKS.keys()].join(', ')}`);
    }
  }
  return CHECK_MODULES.map((module) => module.meta.name).filter((name) => requested.includes(name));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return 0;
  }
  if (args.list) {
    listChecks();
    return 0;
  }

  const selected = selectChecks(args);
  const baseUrl = resolveBaseUrl(args.baseUrl);
  const needsBrowser = selected.some((name) => CHECKS.get(name).meta.needsBrowser !== false);
  const needsBuild = args.server === 'preview' || selected.some((name) => CHECKS.get(name).meta.needsBuild === true);

  if (args.skipBuild && needsBuild) {
    const distEntry = path.join(WEB_DIST_DIR, 'index.html');
    if (!existsSync(distEntry)) {
      throw new Error(`--skip-build 需要现有生产构建产物：${distEntry} 不存在`);
    }
    console.warn(`[e2e] 警告：--skip-build 复用现有 dist（${WEB_DIST_DIR}），未验证当前源码构建；正式验收不得使用。`);
  }

  await prepareArtifactsDir();
  console.log('===== GUIWEI E2E =====');
  console.log(`服务模式：${args.server}`);
  console.log(`基础地址：${baseUrl}`);
  console.log(`检查顺序：${selected.join(' → ')}（串行）`);
  console.log(`浏览器：${needsBrowser ? '1 个隔离实例' : '本次检查无需浏览器'}`);
  console.log(`产物目录：${ARTIFACTS_DIR}`);

  let exitCode = 0;
  let server = null;
  let browser = null;
  try {
    if (needsBuild && !args.skipBuild) {
      await buildProductionBundle();
    }
    if (needsBrowser) {
      server = await ensureAppServer({
        baseUrl,
        mode: args.server,
        autoStart: !args.noServer,
        skipBuild: true,
      });
      browser = await launchIsolatedBrowser();
    }

    for (const name of selected) {
      const checkModule = CHECKS.get(name);
      console.log(`\n===== [${name}] ${checkModule.meta.title} =====`);
      const checker = createChecker(name);
      try {
        await checkModule.run({
          browser,
          baseUrl,
          mode: args.server,
          distDir: WEB_DIST_DIR,
          checker,
        });
      } catch (error) {
        checker.check(`${name} 检查未抛出意外异常`, false, error?.message ?? String(error));
        console.error(error);
      }
      checker.report();
      if (checker.failures.length > 0) exitCode = 1;
    }
  } catch (error) {
    console.error(`[e2e] 运行失败：${error?.message ?? error}`);
    exitCode = 1;
  } finally {
    if (browser) {
      await browser.close().catch((error) => {
        console.error(`[e2e] 关闭浏览器失败：${error?.message ?? error}`);
        exitCode = 1;
      });
    }
    if (server) {
      await server.stop().catch((error) => {
        console.error(`[e2e] 停止服务失败：${error?.message ?? error}`);
        exitCode = 1;
      });
    }
  }

  console.log(exitCode === 0 ? '\n=== E2E 通过 ===' : '\n=== E2E 未通过 ===');
  return exitCode;
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((error) => {
    console.error(`[e2e] 运行失败：${error?.stack ?? error}`);
    process.exit(1);
  });
