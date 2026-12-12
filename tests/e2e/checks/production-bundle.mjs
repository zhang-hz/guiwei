/**
 * 生产 bundle 原型壳层扫描（无浏览器）。
 *
 * 验证目标（对应 P4e 清理口径）：
 * - 生产 JS 不包含开发预览组件：设备切换器、性能 HUD、开发预览浮层说明文案；
 * - 生产 JS 包含产品壳层标记 `.app--standalone` 与路由容器 `.route-layer`（证明走生产 AppSurface 路径）；
 * - 首屏一次性加载全部页面代码：入口 HTML 预载全部非公共代码 chunk（含 3D/扫码/渲染 Worker），
 *   客户端页面与管理台视图都在首屏代码内，不存在导航后才加载的路由 chunk；
 *   管理台仍是同一 SPA 内的独立入口路由，不存在独立管理台 HTML 产物。
 *
 * 已知偏差（不阻断，记录即可）：Family 页「关于」卡片仍含「归位 · 概念原型 / 数据保存在本机演示环境」
 * 文案，属前端 P4e 清理项；本轮按任务要求只记录，不加入全量 grep 阻断条件。
 *
 * 开发预览专用的 CSS 选择器（如 .device-switch / .stage__caption / .perf-hud）随全局样式进入 CSS bundle，
 * 但没有对应 DOM 时不会渲染；本检查记录为「待 P4e 清理的死 CSS」，不作为失败条件。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import { WEB_DIST_DIR } from '../config.mjs';

export const meta = {
  name: 'bundle',
  title: '生产 bundle 扫描：无开发预览壳层 / 有 standalone 壳层与首屏全量代码（含管理台）',
  heavy: false,
  needsBrowser: false,
  needsBuild: true,
};

/** 生产 JS 中不允许出现的开发预览/原型壳层标记（含 P4e 已清理的 About 原型文案）。 */
const BLOCKING_JS_MARKERS = [
  '设备预览',
  '性能计数器',
  'stage__caption',
  'device-switch',
  'device__island',
  'PreviewOverlay',
  '右上角切换',
  'perf-hud',
  '概念原型',
  '数据保存在本机演示环境',
];

/** 已知偏差文案（当前已全部转为阻断项；保留数组便于未来新增待清理项）。 */
const KNOWN_DEVIATION_MARKERS = [];

/** 开发预览专用 CSS 选择器：记录为死 CSS 待清理，不阻断。 */
const DEV_ONLY_CSS_MARKERS = ['device-switch', 'stage__caption', 'device__island', 'perf-hud'];

function walkFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walkFiles(full));
    else files.push(full);
  }
  return files;
}

function filesWithMarker(files, marker) {
  return files.filter((file) => readFileSync(file, 'utf8').includes(marker));
}

export async function run({ distDir = WEB_DIST_DIR, checker }) {
  if (!existsSync(distDir)) {
    throw new Error(`生产构建产物不存在：${distDir}；请先运行 pnpm --dir apps/web run build`);
  }
  const allFiles = walkFiles(distDir);
  const jsFiles = allFiles.filter((file) => file.endsWith('.js'));
  const cssFiles = allFiles.filter((file) => file.endsWith('.css'));
  const htmlFiles = allFiles.filter((file) => file.endsWith('.html'));
  checker.check('生产构建产物存在可扫描 JS/CSS', jsFiles.length > 0 && cssFiles.length > 0, `js=${jsFiles.length} css=${cssFiles.length}`);

  // 1. 阻断项：开发预览组件/文案不得进入生产 JS。
  for (const marker of BLOCKING_JS_MARKERS) {
    const hits = filesWithMarker(jsFiles, marker);
    checker.check(
      `生产 JS 不含开发预览标记「${marker}」`,
      hits.length === 0,
      hits.length > 0 ? hits.map((file) => path.relative(distDir, file)).join(', ') : 'absent',
    );
  }

  // 2. 正向：生产壳层与路由容器标记存在。
  const allJsText = jsFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  const allHtmlText = htmlFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  checker.check('生产 JS 含 standalone 壳层标记（.app--standalone）', allJsText.includes('app--standalone'));
  checker.check('生产 JS 含路由转场容器标记（.route-layer）', allJsText.includes('route-layer'));
  checker.check('生产 HTML 不含开发预览说明文案', !allHtmlText.includes('概念原型'));

  // 3. 首屏全量代码：入口 HTML 必须引用全部 assets 代码 chunk（含 3D/扫码/渲染 Worker）。
  const clientHtml = htmlFiles
    .filter((file) => path.relative(distDir, file) === 'index.html')
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  checker.check('客户端入口 HTML 存在 index.html', clientHtml.length > 0);

  const assetCodeChunks = jsFiles.filter((file) => path.relative(distDir, file).startsWith(`assets${path.sep}`));
  const missingChunks = assetCodeChunks.filter((file) => !clientHtml.includes(path.basename(file)));
  checker.check(
    '入口 HTML 预载全部首屏代码 chunk（含 3D/扫码/渲染 Worker）',
    missingChunks.length === 0,
    missingChunks.map((file) => path.basename(file)).join(', ') || `${assetCodeChunks.length} 个全部命中`,
  );

  const assetCssFiles = cssFiles.filter((file) => path.relative(distDir, file).startsWith(`assets${path.sep}`));
  const missingCss = assetCssFiles.filter((file) => !clientHtml.includes(path.basename(file)));
  checker.check(
    '入口 HTML 引用全部首屏 CSS（样式一次性加载）',
    missingCss.length === 0,
    missingCss.map((file) => path.basename(file)).join(', ') || `${assetCssFiles.length} 个全部命中`,
  );

  const entryChunks = assetCodeChunks.filter((file) => clientHtml.includes(path.basename(file)));
  const entryText = entryChunks.map((file) => readFileSync(file, 'utf8')).join('\n');
  checker.check(
    '管理台代码在首屏 chunk 内（含 adm-console 标记）',
    entryText.includes('adm-console'),
  );
  checker.check(
    '3D 渲染代码在首屏 chunk 内（three-vendor 被入口 HTML 引用）',
    entryChunks.some((file) => /^three-vendor-.*\.js$/u.test(path.basename(file))),
  );
  checker.check(
    '扫码解码器在首屏 chunk 内（zxing-vendor 被入口 HTML 引用）',
    entryChunks.some((file) => /^zxing-vendor-.*\.js$/u.test(path.basename(file))),
  );
  checker.check(
    '渲染 Worker 由入口 HTML 预载（登录后 daemon 启动不再请求代码）',
    entryChunks.some((file) => /^render-client\.worker-.*\.js$/u.test(path.basename(file))),
  );

  // 不存在路由级懒加载 chunk：页面实现全部进入入口 chunk，而非按页拆文件。
  const routeChunkPatterns = [
    /^(?:CabinetScreen|ImportScreen|AddItem|ItemDetail|Scan|ModelsScreen|Onboarding|Join|Rooms|Inbox|Trash|Notifications|Install)-.*\.js$/u,
  ];
  for (const pattern of routeChunkPatterns) {
    const matched = jsFiles.filter((file) => pattern.test(path.basename(file)));
    checker.check(
      '不存在按页拆分的路由 lazy chunk',
      matched.length === 0,
      matched.map((file) => path.basename(file)).join(', ') || 'absent',
    );
  }
  checker.check(
    '不存在独立管理台 HTML 产物（管理台是同一 SPA 内的独立入口路由）',
    !existsSync(path.join(distDir, 'admin', 'index.html')),
  );

  // 4. 包体趋势记录（不阻断，供 P4e/后续优化对照）。
  const topJs = jsFiles
    .map((file) => {
      const content = readFileSync(file);
      return { name: path.basename(file), rawBytes: content.byteLength, gzipBytes: gzipSync(content).byteLength };
    })
    .sort((left, right) => right.rawBytes - left.rawBytes)
    .slice(0, 5);
  for (const entry of topJs) {
    console.log(
      `INFO  生产 JS 包体：${entry.name} raw=${(entry.rawBytes / 1024).toFixed(1)}KB gzip=${(entry.gzipBytes / 1024).toFixed(2)}KB`,
    );
  }

  // 5. 已知偏差记录（不阻断）。
  for (const marker of KNOWN_DEVIATION_MARKERS) {
    const hits = filesWithMarker(jsFiles, marker);
    const locations = hits.map((file) => path.relative(distDir, file)).join(', ');
    checker.skip(
      `已知偏差：文案「${marker}」`,
      hits.length === 0
        ? '未出现在生产 bundle'
        : `出现在 ${locations}（Family「关于」卡片，属 P4e 清理项，按任务要求不阻断）`,
    );
  }

  // 5. 死 CSS 记录（不阻断）。
  for (const marker of DEV_ONLY_CSS_MARKERS) {
    const hits = filesWithMarker(cssFiles, marker);
    if (hits.length === 0) continue;
    console.log(
      `INFO  开发预览专用 CSS 选择器「${marker}」仍在 CSS bundle（无对应 DOM，不渲染；待 P4e 清理）：` +
        hits.map((file) => path.relative(distDir, file)).join(', '),
    );
  }
}
