/**
 * UI 框架运行期样式契约（`--check style-contract`）。
 *
 * 断言（违规即失败）：
 * - 所有可见文本的 computed `font-size` 必须 ∈ 角色字号 token（`--text-*` 解析值）；
 * - 每页导航行高度 = `--nav-row-h`，返回钮/左右动作/标题中心线与导航行内容中心一致（±1px）；
 * - 页面主结构（页头/卡片/区块标题/设置行/Stack 节奏/操作区）的 gap/padding/margin ∈ `--sp-*`
 *   刻度（0 与 auto 除外）；
 * - 滚动容器（scrollHeight > clientHeight）不得以 1px 实线 border 画“硬滚动线”。
 *
 * 选择器策略：
 * - CSS Module 的哈希类名（`.stack`/`.sheet-section`）在运行期不可命中，间距采样改用组件
 *   根上的稳定数据属性 `[data-gap]`（Stack 的语义节奏）与 L1 全局类；不依赖构建哈希。
 * - `--nav-row-h` 是 `calc()` 表达式，直接 parseFloat 会读成 0；这里用探针元素让浏览器
 *   解析成 px 再比较。
 *
 * 前置：真实 API + 真实测试账号（`GUIWEI_E2E_REAL_API=1`、`GUIWEI_E2E_LOGIN_ID`、
 * `GUIWEI_E2E_PASSWORD` 由编排注入，不写入仓库；凭据只在进程内使用、不打印）。
 * 未满足前置时以显式 SKIP 结束，不静默通过、也不伪造结果。
 * 访问局域网开发主机（如 `.51` 预览）需显式声明来源：`GUIWEI_E2E_ALLOWED_ORIGIN`
 * 与 `GUIWEI_E2E_IGNORE_HTTPS_ERRORS=1`；默认仍只允许回环地址与严格 TLS。
 *
 * 依赖方向：只依赖 `../harness.mjs`（页面/等待/路径工具）与 Playwright 页面对象；不启动浏览器、
 * 不修改产品代码、不读取仓库外路径。进入 `--check style-contract` 或后续 e2e profile 前必须由
 * 编排注入真实账号；本模块自身不落盘凭据。
 *
 * 关键不变量：任一路由采集结果出现契约违规即 checker 失败；缺前置时显式 SKIP 而不是通过；
 * 每个断言只表达一条契约，不把多处违规折叠成“看起来通过”。
 *
 * 证据边界：Playwright WebKit headless 为软件渲染，只验证 token/几何不变量，不替代真机视觉验收。
 */

import {
  collectHttpFailures,
  currentPathname,
  gotoApp,
  openPage,
  waitForAppSettled,
} from '../harness.mjs';

export const meta = {
  name: 'style-contract',
  title: 'UI 运行期契约：字号角色 / 导航几何 / 间距 token / 无硬 1px 滚动线',
  heavy: true,
};

/** 覆盖客户端三类壳层（tab/推入/沉浸）与 0.8.10 主路径；动态路由在运行期解析 id。 */
const ROUTES = Object.freeze([
  { path: '/', label: '首页' },
  { path: '/spaces', label: '空间' },
  { path: '/rooms', label: '房间' },
  { path: '/items', label: '物品中心' },
  { path: '/items/:itemId', label: '物品详情', resolveId: 'firstItem' },
  { path: '/family', label: '家庭' },
  { path: '/family/settings', label: '家庭设置' },
  { path: '/new-cabinet', label: '柜子定义' },
  { path: '/notifications', label: '提醒' },
  { path: '/inbox', label: '待归位' },
  { path: '/add', label: '添加物品' },
  { path: '/find', label: '找物' },
  { path: '/models', label: '模型库' },
]);

/**
 * 读取真实账号配置；未启用时返回 null（显式跳过）。
 *
 * @returns {{loginId: string, password: string} | null} 凭据或 null。
 */
function credentialConfig() {
  const enabled = process.env.GUIWEI_E2E_REAL_API === '1';
  const loginId = process.env.GUIWEI_E2E_LOGIN_ID ?? '';
  const password = process.env.GUIWEI_E2E_PASSWORD ?? '';
  if (!enabled || loginId.length === 0 || password.length === 0) return null;
  return { loginId, password };
}

/**
 * 通过真实 API 登录：用与浏览器上下文共享 Cookie 的 request 先拿到会话，再开始页面导航，
 * 避免未登录状态加载应用壳层产生一批与契约无关的 401/403 控制台错误。
 * 凭据只在进程内传递，不打印、不落盘。
 *
 * @param {import('playwright').BrowserContext} context 浏览器上下文（Cookie 写入其存储）。
 * @param {string} baseUrl 基础地址。
 * @param {{loginId: string, password: string}} credentials 凭据（仅进程内传递）。
 * @returns {Promise<void>} 登录完成。
 * @throws {Error} 登录失败（状态码可读，不含凭据）或未拿到会话 Cookie 时抛出。
 */
async function login(context, baseUrl, credentials) {
  let response;
  try {
    response = await context.request.post(`${baseUrl}/api/v1/auth/login/password`, {
      data: { loginId: credentials.loginId, password: credentials.password },
      // 服务端对认证写请求做同源校验：缺少 Origin/Referer 会被反代/API 拒绝（403）。
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        origin: baseUrl,
        referer: `${baseUrl}/`,
      },
      failOnStatusCode: false,
    });
  } catch {
    throw new Error('样式契约登录失败：网络错误');
  }
  if (!response.ok()) throw new Error(`样式契约登录失败：HTTP ${response.status()}`);
  const cookies = await context.cookies();
  if (!cookies.some((cookie) => cookie.name === '__Host-guiwei_sid')) {
    throw new Error('样式契约登录响应缺失 __Host-guiwei_sid 会话 Cookie');
  }
}

/**
 * 解析动态路由所需的真实 id（当前账号可见的第一件物品）。
 *
 * @param {import('playwright').Page} page 页面对象（已登录）。
 * @returns {Promise<string | null>} 物品 id；没有可见物品时为 null。
 */
async function resolveFirstItemId(page) {
  const payload = await page.evaluate(async () => {
    try {
      const response = await fetch('/api/v1/items?limit=1', {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return null;
      return response.json();
    } catch {
      return null;
    }
  });
  const rows = Array.isArray(payload?.items)
    ? payload.items
    : Array.isArray(payload?.data?.items)
      ? payload.data.items
      : [];
  const first = rows[0];
  return typeof first?.id === 'string' && first.id.length > 0 ? first.id : null;
}

/**
 * 浏览器侧采集实现；定义在 Node 侧以便 `page.evaluate` 序列化。
 *
 * @returns {object} 采集结果。
 */
function documentContract() {
  const rootStyle = getComputedStyle(document.documentElement);

  /** 解析 px 数值。 */
  const toPx = (value) => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  /**
   * 解析可能包含 calc()/var() 的长度 token：探针元素让浏览器算出 px。
   * 自定义属性的原始值是表达式，parseFloat 得到 NaN/0（`--nav-row-h` 曾因此误判）。
  */
  const resolveLengthToken = (name) => {
    const probe = document.createElement('div');
    probe.style.cssText = `position:absolute;left:-9999px;top:0;width:0;height:var(${name});visibility:hidden`;
    document.body.appendChild(probe);
    const value = probe.getBoundingClientRect().height;
    probe.remove();
    return Number.isFinite(value) && value > 0 ? Math.round(value * 10) / 10 : null;
  };

  /** 从样式表规则收集 `--text-*` 与 `--sp-*` 自定义属性名。 */
  const collectTokenNames = (prefix) => {
    const names = new Set();
    const visit = (rules) => {
      for (const rule of rules) {
        if (rule.style) {
          for (const name of rule.style) {
            if (name.startsWith(prefix)) names.add(name);
          }
        }
        if (rule.cssRules) visit(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        visit(sheet.cssRules);
      } catch {
        // 跨域样式表不可读；本应用样式全部同源，异常时跳过该表。
      }
    }
    return [...names];
  };

  const readTokenNumbers = (prefix) => {
    const values = new Set();
    for (const name of collectTokenNames(prefix)) {
      const value = toPx(rootStyle.getPropertyValue(name));
      if (value !== null && value > 0) values.add(Math.round(value * 10) / 10);
    }
    return [...values].sort((left, right) => left - right);
  };

  const tokenFontSizes = readTokenNumbers('--text-');
  const tokenSpacing = readTokenNumbers('--sp-');
  const navRowHeightToken = resolveLengthToken('--nav-row-h') ?? 0;
  const spacingSet = new Set(tokenSpacing.map((value) => Math.round(value)));
  const fontSet = new Set(tokenFontSizes.map((value) => Math.round(value * 10) / 10));

  /** 元素的可读标识。 */
  const describe = (element) =>
    `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(' ').slice(0, 2).join('.')}` : ''}`;

  /** 可见判定。 */
  const isVisible = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  };

  const nav = (() => {
    const navRow = document.querySelector('.screen[data-scaffold] .screen__nav');
    if (!navRow || !isVisible(navRow)) return null;
    const rowRect = navRow.getBoundingClientRect();
    const centerOf = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return rect.height > 0 ? rect.top + rect.height / 2 : null;
    };
    return {
      height: rowRect.height,
      leadingCenter: centerOf(navRow.querySelector('.screen__nav-leading')),
      titleCenter: centerOf(navRow.querySelector('.screen__nav-titles')),
      rightCenter: centerOf(navRow.querySelector('.screen__nav-right')),
      contentCenter: rowRect.top + rowRect.height / 2,
    };
  })();

  // 字号契约：只检查有直接文本节点的可见元素，避免容器继承干扰。
  const fontViolations = [];
  for (const element of document.querySelectorAll('body *')) {
    if (!isVisible(element)) continue;
    const hasOwnText = [...element.childNodes].some(
      (node) => node.nodeType === 3 && (node.textContent ?? '').trim().length > 0,
    );
    if (!hasOwnText) continue;
    const fontSize = toPx(getComputedStyle(element).fontSize);
    if (fontSize === null) continue;
    if (!fontSet.has(Math.round(fontSize * 10) / 10)) {
      fontViolations.push({
        text: (element.textContent ?? '').trim().slice(0, 24),
        fontSize,
        className: describe(element),
      });
      if (fontViolations.length >= 20) break;
    }
  }

  // 间距契约：只抽页面主结构组件与共享节奏原语，避免逐元素噪音。
  const spacingViolations = [];
  const spacingSelectors = [
    '.page-head',
    '.section-header',
    '.card',
    '.settings-row',
    '[data-gap]',
    '.action-bar',
    '.toolbar',
  ];
  for (const element of document.querySelectorAll(spacingSelectors.join(','))) {
    if (!isVisible(element)) continue;
    const style = getComputedStyle(element);
    for (const property of [
      'row-gap',
      'column-gap',
      'padding-top',
      'padding-bottom',
      'margin-top',
      'margin-bottom',
    ]) {
      const value = toPx(style.getPropertyValue(property));
      if (value === null || value === 0) continue;
      if (!spacingSet.has(Math.round(value))) {
        spacingViolations.push({ className: describe(element), property, value });
        if (spacingViolations.length >= 20) break;
      }
    }
  }

  // 硬 1px 滚动线：滚动容器的上下边缘不得用 1px 实线 border 冒充滚动分隔。
  const hardScrollLines = [];
  for (const element of document.querySelectorAll('body *')) {
    const style = getComputedStyle(element);
    const scrollable = /(auto|scroll)/u.test(`${style.overflowY} ${style.overflow}`);
    if (!scrollable) continue;
    if (element.scrollHeight <= element.clientHeight + 1) continue;
    for (const property of ['border-top-width', 'border-bottom-width']) {
      const width = toPx(style.getPropertyValue(property));
      if (width !== 1) continue;
      const borderStyle = getComputedStyle(element).getPropertyValue(
        property === 'border-top-width' ? 'border-top-style' : 'border-bottom-style',
      );
      if (borderStyle === 'none' || borderStyle === 'hidden') continue;
      hardScrollLines.push({
        className: describe(element),
        border: `${property.replace('-width', '')}: 1px ${borderStyle}`,
      });
    }
  }

  return {
    tokenFontSizes,
    tokenSpacing,
    navRowHeightToken,
    pagePath: window.location.pathname,
    nav,
    fontViolations,
    spacingViolations,
    hardScrollLines,
  };
}

/**
 * 执行样式契约检查。
 *
 * @param {object} params 运行参数。
 * @param {import('playwright').Browser} params.browser 隔离浏览器实例。
 * @param {string} params.baseUrl 基础地址。
 * @param {{check: Function, skip: Function}} params.checker 检查器。
 * @returns {Promise<void>} 完成。
 */
export async function run({ browser, baseUrl, checker }) {
  const credentials = credentialConfig();
  if (credentials === null) {
    checker.skip(
      'style-contract（字号角色/导航几何/间距 token/无硬 1px 滚动线）',
      '缺少 GUIWEI_E2E_REAL_API/GUIWEI_E2E_LOGIN_ID/GUIWEI_E2E_PASSWORD；显式跳过，不视为通过',
    );
    return;
  }

  const ignoreHTTPSErrors = process.env.GUIWEI_E2E_IGNORE_HTTPS_ERRORS === '1';
  // 部署侧（Caddy）以 report-only 下发 `upgrade-insecure-requests`，浏览器会打印一条与
  // 应用无关的 CSP 提示；同时页面会把违规报告 POST 到 `/api/v1/security/csp-report`，
  // 该端点对报告限流，快速跑 13 条路由时会收到 429。两者都属部署头，不是样式契约；
  // 其余 console/pageerror 仍按失败处理，HTTP 失败响应另由带 URL 的断言严格分类。
  const ignoreConsolePatterns = [
    /upgrade-insecure-requests/u,
    /Failed to load resource: the server responded with a status of 429/u,
  ];
  const { page, context } = await openPage(browser, checker, {
    label: 'style-contract',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors,
    ignoreConsolePatterns,
  });
  try {
    await login(context, baseUrl, credentials);
    // 动态路由 id 需要同源页面上下文才能带 Cookie 读取列表；先到首页再解析。
    await gotoApp(page, baseUrl, { path: '/', device: 'iphone' });
    await waitForAppSettled(page, 300);
    const firstItemId = await resolveFirstItemId(page);
    // 登录后的读请求失败必须可解释：CSP 报告限流是部署头造成的预期失败，其余一律暴露。
    const httpFailures = collectHttpFailures(page);
    let collected = 0;
    for (const route of ROUTES) {
      const resolvedPath =
        route.resolveId === 'firstItem' && firstItemId !== null
          ? `/items/${encodeURIComponent(firstItemId)}`
          : route.path;
      if (resolvedPath.includes(':')) {
        checker.skip(`${route.label} ${route.path}`, '缺少可用的真实 id，无法进入动态路由');
        continue;
      }
      await gotoApp(page, baseUrl, { path: resolvedPath, device: 'iphone' });
      await waitForAppSettled(page, 500);
      const pathname = await currentPathname(page);
      if (pathname !== resolvedPath) {
        checker.skip(`${route.label} ${route.path}`, `路由未到达（实际 ${pathname}），登录态可能非主流程`);
        continue;
      }
      const contract = await page.evaluate(documentContract);
      collected += 1;
      const label = `${route.label} ${route.path}`;

      checker.check(
        `${label}：可见文本字号全部来自角色 token`,
        contract.fontViolations.length === 0,
        contract.fontViolations
          .slice(0, 3)
          .map((item) => `${item.className} ${item.fontSize}px「${item.text}」`)
          .join(' | '),
      );
      checker.check(
        `${label}：导航行高度 = --nav-row-h`,
        contract.nav === null || Math.abs(contract.nav.height - contract.navRowHeightToken) <= 1,
        contract.nav === null
          ? '无导航行（跳过高度比较）'
          : `实测 ${contract.nav.height.toFixed(2)} / token ${contract.navRowHeightToken}`,
      );
      const centers = contract.nav
        ? [contract.nav.leadingCenter, contract.nav.titleCenter, contract.nav.rightCenter].filter(
            (value) => value !== null,
          )
        : [];
      checker.check(
        `${label}：导航图标/标题中心线一致`,
        centers.every((center) => Math.abs(center - (contract.nav?.contentCenter ?? center)) <= 1),
        centers.map((center) => center.toFixed(2)).join(' / '),
      );
      checker.check(
        `${label}：结构组件间距来自 --sp-* 刻度`,
        contract.spacingViolations.length === 0,
        contract.spacingViolations
          .slice(0, 3)
          .map((item) => `${item.className} ${item.property}=${item.value}px`)
          .join(' | '),
      );
      checker.check(
        `${label}：滚动容器无硬 1px 滚动线`,
        contract.hardScrollLines.length === 0,
        contract.hardScrollLines
          .slice(0, 3)
          .map((item) => `${item.className} ${item.border}`)
          .join(' | '),
      );
    }
    httpFailures.stop();
    const unexpectedHttpFailures = httpFailures.failures.filter(
      (entry) => !/\/api\/v1\/security\/csp-report/u.test(entry),
    );
    checker.check(
      'style-contract：登录后无非预期失败响应',
      unexpectedHttpFailures.length === 0,
      unexpectedHttpFailures.slice(0, 3).join(' | '),
    );
    checker.check('style-contract：至少采集到 1 个受保护路由', collected > 0, `采集 ${collected} 个`);
  } finally {
    await context.close();
  }
}
