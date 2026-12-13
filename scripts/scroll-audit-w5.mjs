/**
 * W5 管理台壳层滚动专项断言（供 scroll-audit 调用）。
 *
 * 管理台是同一 SPA 内的独立入口路由 `/admin`，渲染在设备壳之外：桌面网格
 * `.adm-console[data-admin-console]` = 固定侧栏 `.adm-sidebar` + 主区 `.adm-main`
 * （固定标题行 `.adm-header` + 唯一纵向滚动根 `.adm-content[data-scroll-root]` + 固定状态栏 `.adm-statusbar`）。
 *
 * 滚动契约与其它页面一致：
 * - 文档与 body 不滚动，唯一纵向滚动根是 `.adm-content[data-scroll-root]`；
 * - 侧栏与标题行/状态栏不进入主区滚动流，滚到 100% 仍可见；
 * - 14 个视图逐一切换：视图根 `[data-testid="admin-view-<id>"]` 渲染、标题行随视图变化；
 * - 长内容可滚到底，最后内容块完整可见、无横向溢出；
 * - 命令面板/帮助浮层绝对定位在管理台根内（非 body/fixed）。
 */
import path from "node:path";

/** 管理台 14 个视图：id → 视图根 testid（与 route-model 一致，迁移不得删除）。 */
const VIEW_SPECS = [
  { id: "overview", title: "总览" },
  { id: "items", title: "物品" },
  { id: "low-stock", title: "低库存" },
  { id: "cabinets", title: "柜子" },
  { id: "containers", title: "收纳盒" },
  { id: "catalog", title: "商品目录" },
  { id: "models", title: "模型工作室" },
  { id: "exchange", title: "导入导出" },
  { id: "members", title: "成员" },
  { id: "ops-center", title: "运维中心" },
  { id: "jobs", title: "任务" },
  { id: "audit", title: "审计" },
  { id: "storage", title: "存储" },
  { id: "settings", title: "工作区设置" },
];

/** PC 上留证 000/050/100 的长视图；这些最容易复现「内容被裁切」。 */
const SHOT_VIEWS = new Set(["items", "cabinets", "containers", "models", "exchange", "members", "ops-center", "jobs", "audit", "storage"]);

const FIXED_ALLOWLIST =
  '.warnings-toast, .toast-stack, .toast, .update-prompt, .device-switch, .stage__caption, .perf-hud, .home-indicator, .sync-indicator';

const STOPS = [
  { ratio: 0, label: "000" },
  { ratio: 0.5, label: "050" },
  { ratio: 1, label: "100" },
];

/** 读取一次管理台壳层结构与滚动状态。 */
async function readConsoleStructure(page) {
  return page.evaluate((allowlist) => {
    const visible = (el) => {
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== "hidden" &&
        style.display !== "none" &&
        Number(style.opacity) > 0.05
      );
    };
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        top: Math.round(r.top * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        left: Math.round(r.left * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
      };
    };
    const describe = (el) =>
      el
        ? `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).filter(Boolean).slice(0, 2).join('.')}`
        : null;

    const root = document.querySelector('[data-admin-console]');
    const sidebar = root?.querySelector('.adm-sidebar') ?? null;
    const main = root?.querySelector('.adm-main') ?? null;
    const header = root?.querySelector('.adm-header') ?? null;
    const scroll = root?.querySelector('[data-scroll-root]') ?? null;
    const statusbar = root?.querySelector('[data-testid="admin-statusbar"]') ?? null;
    const navItems = root ? [...root.querySelectorAll('a[data-testid^="admin-nav-"]')] : [];
    const scrollRoots = [...document.querySelectorAll('[data-scroll-root]')].filter(visible);
    const fixed = [...document.querySelectorAll('*')]
      .filter((el) => visible(el) && getComputedStyle(el).position === 'fixed')
      .filter((el) => !el.closest(allowlist))
      .map(describe);
    const scrollStyle = scroll ? getComputedStyle(scroll) : null;
    const rootStyle = root ? getComputedStyle(root) : null;
    const headerStyle = header ? getComputedStyle(header) : null;
    const statusStyle = statusbar ? getComputedStyle(statusbar) : null;

    return {
      root: rectOf(root),
      sidebar: rectOf(sidebar),
      main: rectOf(main),
      header: rectOf(header),
      scroll: rectOf(scroll),
      statusbar: rectOf(statusbar),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      display: rootStyle?.display ?? null,
      columns: rootStyle?.gridTemplateColumns ?? '',
      headerPosition: headerStyle?.position ?? null,
      statusPosition: statusStyle?.position ?? null,
      bodyOverflowY: getComputedStyle(document.body).overflowY,
      documentScrollable:
        (document.scrollingElement?.scrollHeight ?? 0) > window.innerHeight + 1,
      scrollRoots: scrollRoots.length,
      scrollOverflowY: scrollStyle?.overflowY ?? null,
      scrollMax: scroll ? Math.max(0, scroll.scrollHeight - scroll.clientHeight) : 0,
      scrollTop: scroll?.scrollTop ?? 0,
      scrollScrollWidth: scroll?.scrollWidth ?? 0,
      scrollClientWidth: scroll?.clientWidth ?? 0,
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      navCount: navItems.length,
      navIds: navItems.map((el) => el.getAttribute('data-testid') ?? ''),
      view: root?.getAttribute('data-view') ?? null,
      title: document.title,
      viewTitle: root?.querySelector('[data-testid="admin-view-title"]')?.textContent?.trim() ?? '',
      breadcrumb: root?.querySelector('[data-testid="admin-breadcrumb"]')?.textContent?.trim() ?? '',
      fixed,
    };
  }, FIXED_ALLOWLIST);
}

/** 把主区滚动到指定比例；返回滚动后的关键位置。 */
async function scrollToRatio(page, ratio) {
  await page.evaluate((value) => {
    const root = document.querySelector('[data-admin-console] [data-scroll-root]');
    if (root) root.scrollTop = Math.round(Math.max(0, root.scrollHeight - root.clientHeight) * value);
  }, ratio);
  await page.waitForTimeout(220);
  return page.evaluate(() => {
    const root = document.querySelector('[data-admin-console]');
    const scroll = root?.querySelector('[data-scroll-root]');
    const header = root?.querySelector('.adm-header');
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
    };
    return {
      scrollTop: scroll?.scrollTop ?? 0,
      atBottom: scroll ? scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2 : false,
      header: rect(header),
      scroll: rect(scroll),
      last: rect(scroll?.lastElementChild ?? null),
    };
  });
}

/** 管理台浮层定位：命令面板/帮助/对话框必须绝对定位在管理台根内。 */
async function readOverlay(page, selector) {
  return page.evaluate((targetSelector) => {
    const root = document.querySelector('[data-admin-console]');
    const panel = document.querySelector(targetSelector);
    // 共享桌面浮层根为 `.desk-overlay`（Dialog/CommandPalette/ShortcutHelp 共用）。
    const overlay = panel?.closest('.desk-overlay, .adm-overlay') ?? null;
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
    };
    return {
      exists: Boolean(panel),
      root: rectOf(root),
      overlay: rectOf(overlay),
      overlayPosition: overlay ? getComputedStyle(overlay).position : null,
      insideRoot: Boolean(overlay && root?.contains(overlay)),
      panel: rectOf(panel),
    };
  }, selector);
}

/**
 * W5 专项审查（管理台独立入口壳层）。
 *
 * @param {object} options
 * @param {import('playwright').Page} options.page
 * @param {object} options.checker
 * @param {string} options.prefix
 * @param {string} options.deviceKey
 * @param {string|null} options.shotDir
 */
export async function auditWorkspace({ checker, prefix, page, deviceKey, shotDir }) {
  const findings = [];
  const check = (label, ok, detail = "") => {
    checker.check(`${prefix}：${label}`, ok, detail);
    if (!ok) findings.push({ assertion: label, detail: String(detail) });
  };
  const shoot = async (name) => {
    if (!shotDir) return;
    await page.screenshot({ path: path.join(shotDir, name), fullPage: false });
  };

  const hasConsole = await page.evaluate(() => Boolean(document.querySelector('[data-admin-console]')));
  if (!hasConsole) {
    check("管理台壳层存在", false, 'missing [data-admin-console]');
    return findings;
  }

  const structure = await readConsoleStructure(page);
  const expectedIds = VIEW_SPECS.map((view) => `admin-nav-${view.id}`);

  check(
    "管理台根铺满视口（背景连续）",
    Boolean(
      structure.root &&
        structure.root.top <= 1 &&
        structure.root.bottom >= structure.viewport.height - 1 &&
        structure.root.left <= 1 &&
        structure.root.right >= structure.viewport.width - 1,
    ),
    JSON.stringify(structure.root),
  );
  check("PC：两列网格布局", structure.display === "grid" && structure.columns.split(" ").length >= 2, `display=${structure.display} columns=${structure.columns}`);
  check(
    "PC：侧栏固定列与主区不重叠",
    Boolean(
      structure.sidebar &&
        structure.main &&
        structure.sidebar.left <= 1 &&
        structure.sidebar.right <= structure.main.left + 1 &&
        structure.sidebar.width >= 180,
    ),
    `sidebar=${JSON.stringify(structure.sidebar)} main=${JSON.stringify(structure.main)}`,
  );
  check(
    "唯一滚动根 [data-scroll-root]（管理台内容区）",
    structure.scrollRoots === 1,
    `found=${structure.scrollRoots}`,
  );
  check("文档本身不滚动", structure.documentScrollable === false, `docScroll=${structure.documentScrollable}`);
  check("body 不承担页面滚动", structure.bodyOverflowY === "hidden", `bodyOverflowY=${structure.bodyOverflowY}`);
  check(
    "主区滚动根 overflow-y=auto",
    structure.scrollOverflowY === "auto" || structure.scrollOverflowY === "scroll",
    `overflowY=${structure.scrollOverflowY}`,
  );
  check(
    "标题行固定在安全区之下（滚动根之上）",
    Boolean(
      structure.header &&
        structure.headerPosition === "static" &&
        structure.scroll &&
        structure.header.bottom <= structure.scroll.top + 1,
    ),
    `header=${JSON.stringify(structure.header)} scrollTop=${structure.scroll?.top}`,
  );
  check(
    "底部状态栏固定可见且不遮挡滚动区",
    Boolean(
      structure.statusbar &&
        structure.statusbar.bottom <= structure.viewport.height + 1 &&
        structure.scroll &&
        structure.scroll.bottom <= structure.statusbar.top + 1,
    ),
    `statusbar=${JSON.stringify(structure.statusbar)} scroll=${JSON.stringify(structure.scroll)}`,
  );
  check(
    "侧栏 14 个视图入口齐全且标题非空",
    structure.navCount === 14,
    `count=${structure.navCount} ids=${structure.navIds.join(',')}`,
  );
  check(
    "导航 testid 与 14 视图一一对应",
    expectedIds.every((id) => structure.navIds.includes(id)),
    expectedIds.filter((id) => !structure.navIds.includes(id)).join(',') || 'all-present',
  );
  check(
    "无页面级 position: fixed 浮层",
    structure.fixed.length === 0,
    structure.fixed.join(', '),
  );
  check(
    "无横向溢出（文档与主区）",
    structure.docScrollWidth <= structure.docClientWidth + 1 &&
      structure.scrollScrollWidth <= structure.scrollClientWidth + 1,
    `doc=${structure.docScrollWidth}/${structure.docClientWidth} main=${structure.scrollScrollWidth}/${structure.scrollClientWidth}`,
  );
  check(
    "初始视图为总览且标题/面包屑非空",
    structure.view === "overview" && structure.viewTitle.length > 0 && structure.breadcrumb.includes("管理台"),
    `view=${String(structure.view)} title=${structure.viewTitle} breadcrumb=${structure.breadcrumb}`,
  );

  if (shotDir) await shoot(`admin-${deviceKey}-safe.png`);
  const initialHeaderTop = structure.header?.top ?? null;

  // 逐视图切换：视图根挂载、标题随视图变化、长内容可滚到底、标题行/状态栏保持固定。
  for (const view of VIEW_SPECS) {
    await page.locator(`[data-testid="admin-nav-${view.id}"]`).click();
    let mounted = true;
    try {
      await page.waitForSelector(`[data-testid="admin-view-${view.id}"]`, { timeout: 20_000 });
    } catch {
      mounted = false;
    }
    // 视图挂载后仍可能是 loading 态；等异步查询填充后再测量滚动高度。
    await page.waitForTimeout(700);
    const state = await scrollToRatio(page, 0);
    check(`视图 ${view.id}：视图根 admin-view-${view.id} 渲染`, mounted, `scrollTop=${state.scrollTop}`);
    if (!mounted) continue;

    const viewTitle = await page
      .locator('[data-testid="admin-view-title"]')
      .innerText()
      .catch(() => '');
    check(
      `视图 ${view.id}：标题行更新为「${view.title}」`,
      viewTitle.trim() === view.title,
      `title=${viewTitle.trim()}`,
    );

    const max = await page.evaluate(() => {
      const root = document.querySelector('[data-admin-console] [data-scroll-root]');
      return root ? Math.max(0, root.scrollHeight - root.clientHeight) : 0;
    });
    if (max > 4) {
      const end = await scrollToRatio(page, 1);
      check(`视图 ${view.id}：长内容可滚到底（max=${max}px）`, end.atBottom, `scrollTop=${end.scrollTop} max=${max}`);
      check(
        `视图 ${view.id}：滚到底后最后内容块完整可见`,
        Boolean(end.last && end.scroll && end.last.bottom <= end.scroll.bottom + 1),
        `last=${JSON.stringify(end.last)} scroll=${JSON.stringify(end.scroll)}`,
      );
      check(
        `视图 ${view.id}：滚动后标题行仍固定`,
        Boolean(end.header && initialHeaderTop !== null && Math.abs(end.header.top - initialHeaderTop) <= 1),
        `headerTop=${end.header?.top} expected=${initialHeaderTop}`,
      );
      const overflow = await page.evaluate(() => {
        const root = document.querySelector('[data-admin-console] [data-scroll-root]');
        return root ? root.scrollWidth - root.clientWidth : 0;
      });
      check(`视图 ${view.id}：滚到底无横向溢出`, overflow <= 1, `overflow=${overflow}px`);
      if (shotDir && SHOT_VIEWS.has(view.id)) {
        for (const stop of STOPS) {
          await scrollToRatio(page, stop.ratio);
          await shoot(`admin-pc-${view.id}-${stop.label}.png`);
        }
      }
    }
  }

  // 长内容压力：items 视图后追加 40 行占位，只验证滚动出口，结束后立即移除。
  await page.locator('[data-testid="admin-nav-items"]').click();
  await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 20_000 });
  await page.waitForTimeout(500);
  const injected = await page.evaluate(() => {
    const content = document.querySelector('[data-admin-console] [data-scroll-root]');
    if (!content) return false;
    const filler = document.createElement('div');
    filler.setAttribute('data-testid', 'admin-long-stress');
    for (let index = 0; index < 40; index += 1) {
      const row = document.createElement('div');
      row.className = 'adm-table__row';
      const label = document.createElement('span');
      label.textContent = `滚动审计占位 ${index + 1}`;
      row.append(label);
      filler.append(row);
    }
    content.append(filler);
    return true;
  });
  check("长内容压力块注入到物品视图之后", injected, String(injected));
  if (injected) {
    await scrollToRatio(page, 0);
    const stressStart = await page.evaluate(() => {
      const root = document.querySelector('[data-admin-console] [data-scroll-root]');
      return root ? Math.max(0, root.scrollHeight - root.clientHeight) : 0;
    });
    check("长内容确实超过视口（max > 200px）", stressStart > 200, `max=${stressStart}`);
    if (shotDir) {
      for (const stop of STOPS) {
        await scrollToRatio(page, stop.ratio);
        await shoot(`admin-pc-long-${stop.label}.png`);
      }
    }
    const stressEnd = await scrollToRatio(page, 1);
    check(
      "长内容可滚到底（最后一行完整可见）",
      Boolean(stressEnd.atBottom && stressEnd.last && stressEnd.scroll && stressEnd.last.bottom <= stressEnd.scroll.bottom + 1),
      `last=${JSON.stringify(stressEnd.last)} scroll=${JSON.stringify(stressEnd.scroll)}`,
    );
    check(
      "长内容滚到底后标题行仍固定",
      Boolean(stressEnd.header && initialHeaderTop !== null && Math.abs(stressEnd.header.top - initialHeaderTop) <= 1),
      `headerTop=${stressEnd.header?.top} expected=${initialHeaderTop}`,
    );
    await page.evaluate(() => {
      document.querySelector('[data-testid="admin-long-stress"]')?.remove();
    });
  }

  // 浮层：命令面板与帮助必须在管理台根内绝对定位，覆盖侧栏与标题行。
  const commandOpen = page.locator('[data-testid="admin-command-open"]');
  if ((await commandOpen.count()) === 1) {
    await commandOpen.click();
    await page.waitForSelector('[data-testid="admin-command-palette"]', { timeout: 8000 });
    await page.waitForTimeout(120);
    const palette = await readOverlay(page, '[data-testid="admin-command-palette"]');
    check(
      "命令面板绝对定位在管理台内（非 fixed/body）",
      palette.exists && palette.overlayPosition === "absolute" && palette.insideRoot,
      `position=${String(palette.overlayPosition)} inside=${String(palette.insideRoot)}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(160);
  } else {
    checker.skip(`${prefix}：命令面板浮层定位`, "admin-command-open 尚未实现");
  }

  const helpButton = page.locator('[data-testid="admin-toolbar-help"]');
  if ((await helpButton.count()) >= 1) {
    await helpButton.first().click();
    await page.waitForSelector('[data-testid="admin-shortcuts"]', { timeout: 8000 });
    await page.waitForTimeout(120);
    const help = await readOverlay(page, '[data-testid="admin-shortcuts"]');
    check(
      "快捷键帮助绝对定位在管理台内（非 fixed/body）",
      help.exists && help.overlayPosition === "absolute" && help.insideRoot,
      `position=${String(help.overlayPosition)} inside=${String(help.insideRoot)}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(160);
  } else {
    checker.skip(`${prefix}：快捷键帮助浮层定位`, "admin-toolbar-help 尚未实现");
  }

  // 原生对话框：管理台对话框必须 portal 到管理台根，而不是 body。
  const createCabinet = page.locator('[data-testid="admin-cabinet-create"]');
  await page.locator('[data-testid="admin-nav-cabinets"]').click();
  await page.waitForSelector('[data-testid="admin-view-cabinets"]', { timeout: 20_000 });
  await page.waitForTimeout(500);
  if ((await createCabinet.count()) === 1 && (await createCabinet.isEnabled())) {
    await createCabinet.click();
    await page.waitForSelector('[data-testid="admin-dialog"]', { timeout: 12_000 });
    const dialog = await readOverlay(page, '[data-testid="admin-dialog"]');
    check(
      "原生对话框 portal 在管理台内（非 body/fixed）",
      dialog.exists && dialog.overlayPosition === "absolute" && dialog.insideRoot,
      `position=${String(dialog.overlayPosition)} inside=${String(dialog.insideRoot)}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(160);
    check(
      "Esc 关闭原生对话框",
      (await page.locator('[data-testid="admin-dialog"]').count()) === 0,
      "dialog still visible",
    );
  } else {
    checker.skip(`${prefix}：原生对话框 portal 审查`, "柜子视图无可用新建入口");
  }

  // 恢复总览，保证后续截图/断言从稳定状态开始。
  await page.locator('[data-testid="admin-nav-overview"]').click();
  await page.waitForSelector('[data-testid="admin-view-overview"]', { timeout: 20_000 });
  await scrollToRatio(page, 0);
  return findings;
}
