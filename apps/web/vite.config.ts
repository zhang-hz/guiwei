import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib'

/**
 * CDN 构建期开关：设置 VITE_ASSET_BASE_URL 后，带 hash 的构建产物（JS/CSS/WASM/图片）
 * 输出为 `<CDN 基址>/assets/...` 的绝对 URL；默认 "/" 保持同源根路径行为不变。
 *
 * 只允许 http(s) 绝对 URL 或以 "/" 开头的路径：协议相对形式与其它 scheme 无法保证
 * Service Worker / CORS 行为一致，宁可在构建期报错也不产出半可用的资源地址。
 */
function resolveAssetBase(): string {
  const raw = (process.env.VITE_ASSET_BASE_URL ?? '').trim()
  if (!raw) return '/'
  if (!raw.startsWith('/') && !/^https?:\/\//u.test(raw)) {
    throw new Error(
      `VITE_ASSET_BASE_URL 必须是 http(s) URL 或以 "/" 开头的绝对路径，实际为：${raw}`,
    )
  }
  return raw.endsWith('/') ? raw : `${raw}/`
}

/** 图片扩展名：构建期导入的图片归入 assets/img；当前构建没有图片导入，保留映射以便后续新增。 */
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico'])

/**
 * 字体扩展名：`styles/fonts.css` 引用的自托管字体归入 assets/fonts。
 * 字体已是 woff2（内建 Brotli），不生成 `.br`；目录分组让 CDN 规则与缓存语义与图片/脚本一致。
 */
const FONT_EXTENSIONS = new Set(['.woff2', '.woff', '.ttf', '.otf'])

/**
 * 构建产物按资源类型分目录。hash 命名仍由 `[name]-[hash][extname]` 保证内容变更即换 URL，
 * 因此分目录不改变缓存语义，只让 CDN 能按目录分别设置缓存头与压缩。
 */
function assetOutputDirectory(assetInfo: { names?: readonly string[]; name?: string }): string {
  const fileName = assetInfo.names?.[0] ?? assetInfo.name ?? ''
  const extension = path.extname(fileName).toLowerCase()
  if (extension === '.css') return 'css'
  if (extension === '.wasm') return 'wasm'
  if (IMAGE_EXTENSIONS.has(extension)) return 'img'
  if (FONT_EXTENSIONS.has(extension)) return 'fonts'
  return 'misc'
}

/**
 * 开发/预览服务器内置的性能日志接收端。
 * Safari/真机通过 POST /api/perf 回传批次事件，服务端追加到 perf-logs/*.jsonl。
 * 只依赖当前 Vite 进程，不引入额外后端；日志目录已被 gitignore。
 */
function perfRecorder(root: string): Plugin {
  const logDir = path.join(root, 'perf-logs')
  const todayFile = () => path.join(logDir, `events-${new Date().toISOString().slice(0, 10)}.jsonl`)

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/perf')) return false

    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Cache-Control', 'no-store')

    if (req.method === 'OPTIONS') {
      res.statusCode = 204
      res.end()
      return true
    }

    if (req.method === 'GET' && url.pathname === '/api/perf/summary') {
      try {
        const text = await readFile(todayFile(), 'utf8')
        const lines = text.split(/\r?\n/).filter(Boolean)
        const sessions = new Set<string>()
        for (const line of lines) {
          try {
            const event = JSON.parse(line) as { sessionId?: string }
            if (event.sessionId) sessions.add(event.sessionId)
          } catch {
            // 忽略损坏行
          }
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(
          JSON.stringify({
            ok: true,
            file: path.basename(todayFile()),
            lines: lines.length,
            sessions: sessions.size,
          }),
        )
      } catch {
        res.statusCode = 404
        res.end(JSON.stringify({ ok: false, error: 'no-log-yet' }))
      }
      return true
    }

    if (req.method !== 'POST' || url.pathname !== '/api/perf') {
      res.statusCode = 405
      res.end()
      return true
    }

    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 256 * 1024) {
        res.statusCode = 413
        res.end()
        return true
      }
    }

    let payload: unknown
    try {
      payload = JSON.parse(body)
    } catch {
      res.statusCode = 400
      res.end(JSON.stringify({ ok: false, error: 'invalid-json' }))
      return true
    }

    const data = payload as {
      sessionId?: string
      events?: unknown[]
      event?: unknown
    }
    const rawEvents = Array.isArray(data.events)
      ? data.events
      : data.event
        ? [data.event]
        : [payload]
    const events = rawEvents.slice(0, 100)
    const receivedAt = new Date().toISOString()
    const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
    const ua = req.headers['user-agent'] ?? ''
    const records = events.map((event) => ({
      receivedAt,
      ip,
      ua,
      sessionId: data.sessionId ?? (event as { sessionId?: string })?.sessionId ?? 'unknown',
      event,
    }))
    if (records.length > 0) {
      await mkdir(logDir, { recursive: true })
      await appendFile(todayFile(), `${records.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8')
    }
    res.statusCode = 204
    res.end()
    return true
  }

  const attach = (server: { middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) => {
    server.middlewares.use((req, res, next) => {
      void handle(req, res).then((handled) => {
        if (!handled) next()
      }).catch((error: unknown) => {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false, error: String(error) }))
      })
    })
  }

  return {
    name: 'guiwei-perf-recorder',
    configureServer(server) {
      attach(server)
    },
    configurePreviewServer(server) {
      attach(server)
    },
  }
}

/**
 * 入口 HTML 的加载时序处理（只在构建期运行）。
 *
 * 目标与边界：
 * - 资源在独立 CDN 域名：构建基址是绝对 URL 时，注入 preconnect/dns-prefetch，
 *   把 DNS/TLS 握手提前到 HTML 解析阶段；同源构建不注入，避免 dev 无意义外连；
 * - 阻塞样式表必须排在入口脚本与 `modulepreload` 之前：Vite 默认把 stylesheet 生成在
 *   modulepreload 之后，会与脚本预载争优先级；
 * - 全部首屏 chunk 的 `modulepreload` 统一排在入口脚本之前，浏览器先并行拉取
 *   3D/vendor 依赖，再执行入口；不在脚本执行后才发现待加载模块；
 * - 入口脚本与入口 CSS 标记 `fetchpriority="high"`，其余资源保持默认；
 * - 不在这里合并/内联 CSS，避免改变样式层叠顺序与内容安全策略。
 */
function htmlTimingPlugin(assetBase: string): Plugin {
  return {
    name: 'guiwei-html-timing',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        let source = html
        const origin = (() => {
          try {
            const url = new URL(assetBase)
            return /^https?:$/u.test(url.protocol) ? url.origin : null
          } catch {
            return null
          }
        })()
        if (origin) {
          const charset = /<meta charset="UTF-8" \/>/u
          if (charset.test(source)) {
            source = source.replace(
              charset,
              `$&\n    <link rel="preconnect" href="${origin}" crossorigin />` +
                `\n    <link rel="dns-prefetch" href="${origin}" />`,
            )
          }
        }

        // 按整行收集阻塞样式表，再插到入口 module script 之前；保持原有相对顺序。
        const stylesheetPattern = /[ \t]*<link rel="stylesheet"[^>]*>[ \t]*\r?\n?/gu
        const stylesheets = [...source.matchAll(stylesheetPattern)].map((match) =>
          match[0]
            .trim()
            .replace('<link rel="stylesheet"', '<link rel="stylesheet" fetchpriority="high"'),
        )
        if (stylesheets.length > 0) {
          source = source.replace(stylesheetPattern, '')
          const entryScript = /[ \t]*<script type="module"[^>]*><\/script>/u.exec(source)
          if (entryScript?.index !== undefined) {
            source =
              source.slice(0, entryScript.index) +
              stylesheets.map((tag) => `    ${tag}\n`).join('') +
              source.slice(entryScript.index)
          }
        }
        // 全部首屏 chunk（含 3D vendor）的 modulepreload 移到入口脚本之前；
        // 保留 Vite 生成的相对顺序，避免改变模块图语义。
        const modulepreloadPattern = /[ \t]*<link rel="modulepreload"[^>]*>[ \t]*\r?\n?/gu;
        const modulepreloads = [...source.matchAll(modulepreloadPattern)].map((match) =>
          match[0].trim(),
        );
        if (modulepreloads.length > 0) {
          source = source.replace(modulepreloadPattern, '');
          const entryScript = /[ \t]*<script type="module"[^>]*><\/script>/u.exec(source);
          if (entryScript?.index !== undefined) {
            source =
              source.slice(0, entryScript.index) +
              modulepreloads.map((tag) => `    ${tag}\n`).join('') +
              source.slice(entryScript.index);
          }
        }
        // 入口脚本是首帧关键路径：显式高优先级，避免被海报/字体抢占。
        source = source.replace(
          /<script type="module" crossorigin src=/u,
          '<script type="module" crossorigin fetchpriority="high" src=',
        )
        return source
      },
    },
  }
}


/**
 * 首屏代码 chunk 预载补全（只在构建期运行）。
 *
 * Vite 只为「入口静态 import 图」自动生成 `modulepreload`；有两类首屏代码不在这个图里：
 * - 渲染 Worker：`new Worker(new URL(...))` 的独立入口，构建器不会为它生成 link；
 * - 延迟求值的动态 chunk：扫码解码器的 JS 胶水首屏预取但模块求值延迟到第一次扫码；
 *   reader WASM 二进制不属于代码 chunk，不在此处预载，首次扫码时按需获取。
 *
 * 这里扫描 `dist/assets` 下全部 JS chunk，把入口 HTML 尚未引用的补成 `modulepreload`，
 * 让「首屏全部代码加载、路由/扫码零代码请求」对静态、Worker 与延迟求值 chunk 都成立。
 * 同时只给入口脚本、runtime 与入口直接 import 的应用 chunk 标记 `fetchpriority="high"`；
 * 其余 vendor 保持默认优先级，避免所有预载一起抢高优先级反而拉长入口关键路径。
 */
function firstScreenPreloadPlugin(root: string, assetBase: string): Plugin {
  return {
    name: 'guiwei-first-screen-preload',
    apply: 'build',
    async closeBundle() {
      const distDir = path.join(root, 'dist');
      const assetsDir = path.join(distDir, 'assets');
      const indexPath = path.join(distDir, 'index.html');
      let html: string;
      let files: string[];
      try {
        html = await readFile(indexPath, 'utf8');
        files = await walkFiles(assetsDir);
      } catch {
        return;
      }

      const entryScript = /<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/u.exec(html);
      if (entryScript?.index === undefined) return;
      const entryHref = entryScript[1] ?? '';
      const entryFile = path.basename(new URL(entryHref, 'http://localhost').pathname);
      const jsFiles = files.filter((file) => file.endsWith('.js'));
      const byBaseName = new Map(jsFiles.map((file) => [path.basename(file), file]));

      const preloaded = new Set<string>();
      for (const match of html.matchAll(/<link[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/gu)) {
        const href = match[1] ?? '';
        try {
          preloaded.add(path.basename(new URL(href, 'http://localhost').pathname));
        } catch {
          // 非 URL 形式的 href 交给构建器校验，这里不阻断预载补全。
        }
      }

      const missing = jsFiles
        .filter((file) => path.basename(file) !== entryFile && !preloaded.has(path.basename(file)))
        .sort((left, right) => statSyncSafe(right) - statSyncSafe(left));
      const tags = missing.map((file) => {
        const relative = path.relative(distDir, file).split(path.sep).join('/');
        const href = /^https?:\/\//u.test(assetBase)
          ? new URL(relative, assetBase).href
          : `${assetBase}${relative}`;
        return `    <link rel="modulepreload" crossorigin href="${href}">\n`;
      });
      if (tags.length > 0) {
        // 插到入口脚本所在行的行首，保留脚本原有缩进；不要从标签中间切分。
        const insertAt = html.lastIndexOf('\n', entryScript.index) + 1;
        html = html.slice(0, insertAt) + tags.join('') + html.slice(insertAt);
      }

      // 入口文件自身：高优先级；runtime 与入口直接 import 的应用 chunk 同样标记 high。
      const highPriorityFiles = new Set<string>();
      const runtimeFile = [...byBaseName.keys()].find((name) => /^rolldown-runtime-.*\.js$/u.test(name));
      if (runtimeFile) highPriorityFiles.add(runtimeFile);
      const entryFilePath = byBaseName.get(entryFile);
      if (entryFilePath) {
        const source = await readFile(entryFilePath, 'utf8').catch(() => '');
        for (const match of source.matchAll(/from"\.\/([^"]+\.js)"/gu)) {
          const name = match[1];
          if (name && name !== entryFile) highPriorityFiles.add(name);
        }
      }
      for (const name of highPriorityFiles) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
        const tagPattern = new RegExp(
          `<link[^>]*\\brel="modulepreload"[^>]*\\bhref="[^"]*${escaped}"[^>]*>`,
          'u',
        );
        html = html.replace(tagPattern, (tag) =>
          tag.includes('fetchpriority=') ? tag : tag.replace('<link ', '<link fetchpriority="high" '),
        );
      }
      html = html.replace(
        /<script type="module" crossorigin src=/u,
        '<script type="module" crossorigin fetchpriority="high" src=',
      );
      await writeFile(indexPath, html, 'utf8');
      if (missing.length > 0) {
        console.log(
          `[preload] 首屏 code chunk 已补全 ${missing.length} 个 modulepreload：${missing
            .map((file) => path.basename(file))
            .join(', ')}`,
        );
      }
    },
  };
}

/** 读取文件大小；失败返回 0（仅用于预载顺序，不阻断构建）。 */
function statSyncSafe(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/** 递归列出目录下所有普通文件（绝对路径）。 */
async function walkFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await walkFiles(full)))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

/**
 * 构建产物 Brotli 预压缩（只在构建期运行）。
 *
 * 为什么在 Vite 内生成：站点包由 `ops ci` 直接打包 `apps/web/dist`，外置脚本容易漏跑；
 * `closeBundle` 保证每次构建后 `assets/**` 的 JS/CSS/WASM 都有同名 `.br`。
 * 宿主入口 Caddy 的文件服务用 `precompressed br gzip` 优先直出 `.br`，没有 `.br` 或客户端不声明
 * br 时回退动态 gzip/zstd。扫码 WASM 不在首屏，但同样从站点 CDN 分发，生成 `.br` 让宿主
 * 入口可按编码直出。HTML、海报与图片不在这里压缩：前者不走 CDN，后者本身已压缩。
 */
/**
 * 级联层顺序兜底（构建期，零运行时 / 零新依赖）。
 *
 * 为什么需要：`@layer` 的层顺序由「名字首次出现的顺序」决定，而单 CSS 文件合并时
 * Vite/Rolldown 按 chunk 产出顺序拼接（懒加载 chunk 的 CSS 可能排在入口之前），
 * 无法保证 `styles/layers.css` 的声明落在合并产物首位。这里在构建产物生成后，
 * 把唯一权威的层顺序声明前置到主 CSS 开头，保证任意设备/任意 chunk 顺序下层顺序一致。
 *
 * 边界：只处理 `cssCodeSplit:false` 的单一样式资产；不改变任何规则内容与选择器；
 * 不注入运行时、不改 dev 行为（dev 仍由 styles/layers.css 的 import 顺序保证）。
 */
function cssLayerOrderPlugin(): Plugin {
  const layerOrder = "@layer reset, tokens, base, layout, pages, components, responsive, utilities;\n";
  return {
    name: "guiwei-css-layer-order",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== "asset" || !fileName.endsWith(".css")) continue;
        const source = typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("utf8");
        if (source.startsWith(layerOrder.trim())) continue;
        item.source = layerOrder + source;
      }
    },
  };
}

function precompressAssetsPlugin(root: string): Plugin {
  return {
    name: 'guiwei-precompress-assets',
    apply: 'build',
    async closeBundle() {
      const assetsDir = path.join(root, 'dist', 'assets')
      let files: string[]
      try {
        files = await walkFiles(assetsDir)
      } catch {
        return
      }
      const targets = files.filter((file) => /\.(?:js|css|wasm)$/u.test(file))
      let rawBytes = 0
      let brBytes = 0
      for (const file of targets) {
        const source = await readFile(file)
        const compressed = brotliCompressSync(source, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: source.byteLength,
          },
        })
        await writeFile(`${file}.br`, compressed)
        rawBytes += source.byteLength
        brBytes += compressed.byteLength
      }
      const percent = rawBytes === 0 ? 0 : Math.round((brBytes / rawBytes) * 1000) / 10
      console.log(
        `[precompress] ${targets.length} 个 JS/CSS/WASM 生成 .br：${rawBytes} B → ${brBytes} B（${percent}%）`,
      )
    },
  }
}

/**
 * 首屏字体 preload 注入与字体门禁（只在构建期运行，closeBundle 最后一步）。
 *
 * 为什么在构建插件里做：
 * - preload 的 href 必须是带内容 hash 的最终字体文件名，只有构建完成后才能确定；
 * - 首屏只预载 core 一层：ui/ext 由 `unicode-range` 按需触发，预载会让首屏多下载 200+ KiB；
 * - 字体文件数/字节预算、主 CSS 预算与「dist 文案汉字必须被三层 unicode-range 覆盖」的
 *   drift 门禁需要 dist 全量产物，放在这里可让违规构建直接失败，而不是等发布后才发现。
 *
 * 边界：不生成字体、不改 CSS、不联网；校验逻辑集中在 `tools/fonts/verify-fonts.mjs`，
 * 本插件只负责注入 preload 并调用该校验命令（子进程非 0 退出即构建失败）。
 */
function fontPreloadPlugin(root: string, assetBase: string): Plugin {
  return {
    name: 'guiwei-font-preload',
    apply: 'build',
    async closeBundle() {
      const distDir = path.join(root, 'dist')
      const fontsDir = path.join(distDir, 'assets', 'fonts')
      const indexPath = path.join(distDir, 'index.html')
      let fontFiles: string[]
      try {
        fontFiles = await walkFiles(fontsDir)
      } catch {
        fontFiles = []
      }
      const coreFonts = fontFiles.filter((file) =>
        /^noto-sans-sc-core-[\w-]+\.woff2$/u.test(path.basename(file)),
      )
      if (coreFonts.length !== 1) {
        throw new Error(
          `[fonts] dist 中 core 字体必须恰为 1 个，实际 ${coreFonts.length} 个；` +
            '先运行 pnpm fonts:build 重新生成并重新构建',
        )
      }
      const relative = `assets/fonts/${path.basename(coreFonts[0])}`
      const href = /^https?:\/\//u.test(assetBase)
        ? new URL(relative, assetBase).href
        : `${assetBase}${relative}`
      let html = await readFile(indexPath, 'utf8')
      // 幂等：先移除已有字体 preload，再由本插件统一注入，保证首屏字体请求恰为 1 个。
      html = html.replace(/[ \t]*<link\b[^>]*\bas="font"[^>]*>[ \t]*\r?\n?/gu, '')
      const tag =
        `    <link rel="preload" as="font" type="font/woff2" crossorigin ` +
        `fetchpriority="low" href="${href}">\n`
      const entryScript = /[ \t]*<script type="module"[^>]*><\/script>/u.exec(html)
      if (entryScript?.index === undefined) {
        throw new Error('[fonts] 无法在 index.html 中定位入口脚本，字体 preload 注入失败')
      }
      html = html.slice(0, entryScript.index) + tag + html.slice(entryScript.index)
      await writeFile(indexPath, html, 'utf8')
      console.log(`[fonts] 首屏字体 preload：core / ${relative}（fetchpriority=low）`)
      // 门禁：生成物一致性、dist 预算、preload 唯一性、CSS 预算与文案 drift；失败即构建失败。
      const verifyScript = path.resolve(root, '../../tools/fonts/verify-fonts.mjs')
      execFileSync(process.execPath, [verifyScript, '--asset-base', assetBase], {
        stdio: 'inherit',
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const root = process.cwd()
  // CDN 基址只在构建期生效：dev/preview 使用同一份产物结构会引入跨域与 HMR 变量，
  // 因此 `vite dev` 始终以 "/" 提供源码，联调 CDN 构建请用静态产物验证。
  const assetBase = command === 'build' ? resolveAssetBase() : '/'
  if (command === 'build') {
    console.log(`[assets] 构建资源基址（Vite base）= ${assetBase}`)
  }
  return {
    base: assetBase,
    plugins: [
      react(),
      ...(mode === 'test' ? [] : [perfRecorder(root)]),
      cssLayerOrderPlugin(),
      htmlTimingPlugin(assetBase),
      firstScreenPreloadPlugin(root, assetBase),
      precompressAssetsPlugin(root),
      fontPreloadPlugin(root, assetBase),
    ],
    build: {
      /**
       * 所有页面都在首屏静态打包，CSS 也一次性合并为单个文件：
       * 避免每页一个 CSS chunk，切换路由不再请求样式，同时减少产物碎片。
       */
      cssCodeSplit: false,
      rolldownOptions: {
        preserveEntrySignatures: false,
        output: {
          /**
           * 目录分组关闭「递归吸收依赖」，让 React/three/ZXing 等公共依赖留在高优先级
           * vendor 组，而不是被第一个匹配到的页面目录整块吞掉。关闭递归后 chunk 之间
           * 可能出现循环 import，用 Rolldown 的执行顺序保护保证 ESM 初始化顺序。
           */
          strictExecutionOrder: true,
          // 入口与异步 chunk 归入 assets/js；CSS 作为 asset 由 assetFileNames 归入 assets/css。
          entryFileNames: 'assets/js/[name]-[hash].js',
          chunkFileNames: 'assets/js/[name]-[hash].js',
          assetFileNames: (assetInfo) =>
            `assets/${assetOutputDirectory(assetInfo)}/[name]-[hash][extname]`,
          /**
           * 首屏全量 eager 不等于把所有代码塞进一个入口文件：单个 2 MB 入口的下载、解析与
           * 执行无法与其他文件并行，是最长的一条关键路径。这里按「稳定、低变更、可并行」
           * 的边界拆成多个首屏 chunk，全部由入口 HTML modulepreload，路由切换仍然零请求：
           * - `three-vendor` / `zxing-vendor`：体量大且版本稳定的第三方运行时
           *   （`zxing-vendor` 是 zxing-wasm 的 JS 胶水，WASM 二进制按需加载）；
           * - `react-vendor`：React、路由、查询、动画与 Passkey 浏览器端；
           * - `admin-app`：壳外管理台（只在 /admin 渲染，但代码仍首屏预载）；
           * - `app-features`：领域 features（与页面组件分开，避免入口同时承担两者）。
           *
           * 三方 vendor 组递归吸收依赖；应用目录组关闭递归吸收，避免第一个匹配的目录
           * 把共享模块整块吞掉。chunk 间可能出现的循环 import 由 `strictExecutionOrder`
           * 保护 ESM 初始化顺序；`priority` 让三方依赖先于按目录划分的应用代码归组。
           */
          codeSplitting: {
            includeDependenciesRecursively: true,
            groups: [
              {
                name: 'three-vendor',
                test: /node_modules[\\/](?:three|three-stdlib)[\\/]/,
                priority: 50,
              },
              {
                name: 'zxing-vendor',
                test: /node_modules[\\/]zxing-wasm[\\/]/,
                priority: 50,
              },
              {
                name: 'react-vendor',
                test: /node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:react|react-dom|scheduler|react-router|react-router-dom|@remix-run[\\/]router|@tanstack[\\/]react-query|zustand|motion|framer-motion|use-sync-external-store|@simplewebauthn[\\/]browser)[\\/]/,
                priority: 40,
              },
              {
                name: 'admin-app',
                test: /src[\\/](?:admin|features[\\/]admin)[\\/]/,
                priority: 30,
                includeDependenciesRecursively: false,
              },
              {
                name: 'app-features',
                test: /src[\\/]features[\\/]/,
                priority: 20,
                includeDependenciesRecursively: false,
              },
            ],
          },
        },
      },
    },
    experimental: {
      // public 目录资源（favicon/manifest/首屏快照/sw.js）必须由主站根路径提供：
      // Service Worker 要求同源，manifest 与首屏图也留在主站，避免 CDN 域名下额外配置 CORS。
      // 因此这里覆盖 Vite 默认的「public 资源跟随 base」行为，始终输出根路径。
      renderBuiltUrl(filename, { type }) {
        if (type === 'public') return `/${filename}`
        return undefined
      },
    },
    // 局域网/真机调试：默认监听所有网卡，端口固定，避免每次手动加 --host。
    server: {
      host: '0.0.0.0',
      port: 5177,
      strictPort: true,
      // 真实 API 联调：仅当显式提供代理目标时启用，把同源 /api 请求转发到本机 API
      //（生产由反向代理提供同源，不需要 CORS；避免为此放宽 API 的 CORS 配置）。
      proxy: process.env.VITE_API_PROXY_TARGET
        ? {
            '/api': {
              target: process.env.VITE_API_PROXY_TARGET,
              changeOrigin: true,
            },
          }
        : undefined,
    },
    preview: {
      host: '0.0.0.0',
      port: 5178,
      strictPort: true,
    },
  }
})
