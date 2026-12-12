/**
 * W3 列表页与沉浸页专项断言（供 scroll-audit 调用）。
 *
 * 通用断言（唯一滚动根、安全区、chrome、横向溢出、末端可达）在 scroll-audit-scaffold/page；
 * 本模块只验证迁移语义：
 * - pushed 列表页：固定工具栏/页签在滚动视口之外，批量操作条由安全区之上的透明浮动坞
 *   承载（不在滚动视口内、不进入底部安全区）；底部安全区不是布局行，按注入的
 *   `--safe-bottom` token 量测，而不是读 `.screen__safe-bottom` 的布局高度；
 * - immersive 页：内容区不滚动，但保留底部安全区布局行；顶部 HUD 与底部 HUD 都落在
 *   内容区内，不进入安全区；
 * - 回收站柜子页签：恢复入口存在、彻底删除入口不存在（柜子只恢复）。
 */

/** 关键锚点必须不存在（用于「柜子不提供彻底删除」这类语义缺口）。 */
export async function auditAbsentSelectors({ checker, prefix, page, selectors }) {
  const findings = [];
  if (!selectors || selectors.length === 0) return findings;
  const found = await page.evaluate(
    (list) => list.map((selector) => ({ selector, count: document.querySelectorAll(selector).length })),
    selectors,
  );
  for (const entry of found) {
    checker.check(
      `${prefix}：不应存在的入口（${entry.selector}）`,
      entry.count === 0,
      `count=${entry.count}`,
    );
    if (entry.count > 0) findings.push({ assertion: '不应存在的入口', detail: entry.selector });
  }
  return findings;
}

/** 批量操作条是否由安全区之上的透明浮动坞承载，且不进入滚动视口 / 底部安全区。 */
async function auditBatchBar({ checker, prefix, page, spec }) {
  const findings = [];
  const batch = spec.w3?.batch;
  if (!batch) return findings;
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };

  const select = page.locator(`[data-testid^="${batch.selectPrefix}"][role="checkbox"]`).first();
  if ((await select.count()) === 0) {
    checker.skip(`${prefix}：批量操作条槽位`, '当前夹具没有可选择的列表行');
    return findings;
  }
  await select.click();
  try {
    await page.waitForSelector(`[data-testid="${batch.bar}"]`, { timeout: 5_000 });
  } catch {
    fail('选择行后出现批量操作条', `未找到 [data-testid="${batch.bar}"]`);
    return findings;
  }

  const data = await page.evaluate(
    ({ barTestId }) => {
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      };
      const bar = document.querySelector(`[data-testid="${barTestId}"]`);
      const body = document.querySelector('[data-scaffold] [data-scroll-root]');
      // 底部动作统一在安全区之上的浮动坞（无固定操作行）；批量条应落在坞内。
      const actions = bar?.closest('.screen__dock') ?? null;
      /*
       * 底部安全区在滚动脚手架中不是布局行：`.screen__safe-bottom` 不占位，
       * 因此按注入后的 `--safe-bottom` token 量测，避免读到 0 高度而静默放宽断言。
       */
      const app = document.querySelector('.app');
      const safeBottom = app
        ? Number.parseFloat(getComputedStyle(app).getPropertyValue('--safe-bottom')) || 0
        : 0;
      const dockGap = app
        ? Number.parseFloat(getComputedStyle(app).getPropertyValue('--dock-gap')) || 8
        : 8;
      return {
        bar: rectOf(bar),
        actions: rectOf(actions),
        body: rectOf(body),
        safeBottom,
        dockGap,
        insideScrollRoot: Boolean(bar && body && body.contains(bar)),
        insideActions: Boolean(bar && actions),
        viewportHeight: window.innerHeight,
      };
    },
    { barTestId: batch.bar },
  );

  checker.check(
    `${prefix}：批量操作条在安全区之上的浮动坞（不在滚动视口内）`,
    data.insideActions && !data.insideScrollRoot,
    `insideDock=${data.insideActions} insideScrollRoot=${data.insideScrollRoot}`,
  );
  checker.check(
    `${prefix}：浮动坞底边距安全区 --dock-gap（安全区由内容末端让位承担）`,
    Boolean(
      data.actions &&
        Math.abs(
          data.viewportHeight - data.safeBottom - data.actions.bottom - data.dockGap,
        ) <= 1,
    ),
    `dockBottom=${data.actions?.bottom} viewport=${data.viewportHeight} safeBottom=${data.safeBottom} dockGap=${data.dockGap}`,
  );
  checker.check(
    `${prefix}：批量操作条不进入底部安全区`,
    Boolean(data.bar && data.bar.bottom <= data.viewportHeight - data.safeBottom + 1),
    `barBottom=${data.bar?.bottom} viewport=${data.viewportHeight} safeBottom=${data.safeBottom}`,
  );

  const cancel = page.locator(`[data-testid="${batch.cancel}"]`);
  if ((await cancel.count()) > 0) {
    await cancel.click();
    await page.waitForSelector(`[data-testid="${batch.bar}"]`, { state: 'detached', timeout: 5_000 }).catch(() => undefined);
  }
  return findings;
}

/** 列表页：工具栏/页签固定在滚动视口之上，页面状态挂在包一层语义节点上。 */
async function auditListShell({ checker, prefix, page, spec }) {
  const findings = [];
  const data = await page.evaluate(
    ({ toolbarSelector, screenTestId }) => {
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
        };
      };
      const scaffold = document.querySelector('[data-scaffold]');
      const body = scaffold?.querySelector('[data-scroll-root]') ?? null;
      const nav = scaffold?.querySelector('.screen__nav, .screen__header') ?? null;
      const toolbar = toolbarSelector ? document.querySelector(toolbarSelector) : null;
      const wrapper = document.querySelector(`[data-testid="${screenTestId}"]`);
      return {
        body: rectOf(body),
        nav: rectOf(nav),
        toolbar: rectOf(toolbar),
        wrapper: rectOf(wrapper),
        wrapperInsideBody: Boolean(wrapper && body && body.contains(wrapper)),
        wrapperState: wrapper?.getAttribute('data-state') ?? null,
        viewportHeight: window.innerHeight,
      };
    },
    { toolbarSelector: spec.w3?.toolbar ?? null, screenTestId: spec.w3?.screenTestId ?? '' },
  );

  if (spec.w3?.toolbar) {
    if (!data.toolbar) {
      checker.check(`${prefix}：固定工具栏存在`, false, '未找到 .screen__toolbar');
      findings.push({ assertion: '固定工具栏存在', detail: spec.id });
    } else {
      checker.check(
        `${prefix}：工具栏在滚动视口之上（不随列表滚走）`,
        Boolean(data.body && data.toolbar.bottom <= data.body.top + 1 && data.toolbar.top >= -1),
        `toolbar=${JSON.stringify(data.toolbar)} bodyTop=${data.body?.top}`,
      );
      checker.check(
        `${prefix}：工具栏不与导航行重叠`,
        Boolean(data.nav && data.toolbar.top >= data.nav.bottom - 1),
        `toolbarTop=${data.toolbar.top} navBottom=${data.nav?.bottom}`,
      );
    }
  }
  checker.check(
    `${prefix}：页面状态节点在滚动视口内`,
    data.wrapperInsideBody && data.wrapperState !== null,
    `inside=${data.wrapperInsideBody} state=${data.wrapperState}`,
  );

  findings.push(...(await auditBatchBar({ checker, prefix, page, spec })));
  return findings;
}

/** 沉浸页：内容区不滚动，顶部/底部 HUD 都在内容区内。 */
async function auditImmersive({ checker, prefix, page, spec, safe }) {
  const findings = [];
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };

  const data = await page.evaluate(
    ({ topSelector, bottomSelector }) => {
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      };
      const scaffold = document.querySelector('[data-scaffold="immersive"]');
      const body = scaffold?.querySelector('[data-scroll-root]') ?? null;
      const safeTopRow = scaffold?.querySelector('.screen__safe-top') ?? null;
      const safeBottomRow = scaffold?.querySelector('.screen__safe-bottom') ?? null;
      const top = topSelector ? document.querySelector(topSelector) : null;
      const bottom = bottomSelector ? document.querySelector(bottomSelector) : null;
      const style = body ? getComputedStyle(body) : null;
      return {
        scaffold: Boolean(scaffold),
        body: rectOf(body),
        top: rectOf(top),
        bottom: rectOf(bottom),
        safeTop: rectOf(safeTopRow),
        safeBottom: rectOf(safeBottomRow),
        safeBottomDisplay: safeBottomRow ? getComputedStyle(safeBottomRow).display : null,
        overflowY: style?.overflowY ?? null,
        scrollHeight: body?.scrollHeight ?? 0,
        clientHeight: body?.clientHeight ?? 0,
        viewportHeight: window.innerHeight,
      };
    },
    { topSelector: spec.w3?.top ?? null, bottomSelector: spec.w3?.bottom ?? null },
  );

  if (!data.scaffold || !data.body) {
    fail('沉浸脚手架存在', `scaffold=${data.scaffold} body=${Boolean(data.body)}`);
    return findings;
  }
  checker.check(
    `${prefix}：内容区没有纵向滚动（immersive）`,
    data.overflowY === 'hidden' && data.scrollHeight <= data.clientHeight + 2,
    `overflowY=${data.overflowY} scroll=${data.scrollHeight}/${data.clientHeight}`,
  );
  checker.check(
    `${prefix}：内容区从顶部安全区行之后开始`,
    Boolean(data.safeTop && data.body.top >= data.safeTop.bottom - 1),
    `bodyTop=${data.body.top} safeTopBottom=${data.safeTop?.bottom}`,
  );
  /*
   * 底部安全区契约：滚动脚手架把 `.screen__safe-bottom` 隐藏为内容末端内边距；
   * 沉浸页（不滚动）是唯一保留该布局行的变体，舞台/HUD 必须停在该行之上。
   */
  checker.check(
    `${prefix}：沉浸页保留底部安全区布局行（高度 = 注入安全区）`,
    Boolean(
      data.safeBottom &&
        data.safeBottomDisplay === 'block' &&
        Math.abs(data.safeBottom.height - safe.bottom) <= 1 &&
        data.body.bottom <= data.safeBottom.top + 1,
    ),
    `display=${data.safeBottomDisplay} height=${data.safeBottom?.height} safeBottom=${safe.bottom} bodyBottom=${data.body.bottom} safeBottomTop=${data.safeBottom?.top}`,
  );
  if (!data.top) {
    fail('顶部 HUD 存在', `未找到 ${spec.w3?.top}`);
  } else {
    checker.check(
      `${prefix}：顶部 HUD 完整落在内容区内`,
      data.top.top >= data.body.top - 1 && data.top.bottom <= data.body.bottom + 1,
      JSON.stringify(data.top),
    );
    checker.check(
      `${prefix}：顶部 HUD 不进入顶部安全区`,
      data.safeTop ? data.top.top >= data.safeTop.bottom - 1 : data.top.top >= safe.top - 1,
      `top=${data.top.top} safeTop=${safe.top}`,
    );
  }
  if (!data.bottom) {
    fail('底部 HUD 存在', `未找到 ${spec.w3?.bottom}`);
  } else {
    checker.check(
      `${prefix}：底部 HUD 完整落在内容区内`,
      data.bottom.top >= data.body.top - 1 && data.bottom.bottom <= data.body.bottom + 1,
      JSON.stringify(data.bottom),
    );
    checker.check(
      `${prefix}：底部 HUD 不进入底部安全区`,
      Boolean(data.safeBottom && data.bottom.bottom <= data.safeBottom.top + 1),
      `bottom=${data.bottom.bottom} safeBottomTop=${data.safeBottom?.top}`,
    );
  }
  return findings;
}

/** 页面专项入口：按 spec.w3.kind 分派。 */
export async function auditW3Page({ checker, prefix, page, spec, safe }) {
  const kind = spec.w3?.kind;
  if (!kind) return [];
  if (kind === 'immersive') return auditImmersive({ checker, prefix, page, spec, safe });
  if (kind === 'list') return auditListShell({ checker, prefix, page, spec });
  if (kind === 'trash-cabinets') {
    const findings = [];
    const row = page.locator('[data-testid^="trash-cabinet-row-"]').first();
    const count = await row.count();
    checker.check(`${prefix}：柜子页签渲染回收柜子行`, count >= 1, `rows=${count}`);
    if (count === 0) findings.push({ assertion: '柜子页签渲染回收柜子行', detail: 'rows=0' });
    return findings;
  }
  return [];
}
