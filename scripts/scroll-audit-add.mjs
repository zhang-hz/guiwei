/**
 * /add 专项运行时断言（供 scroll-audit 调用）。
 *
 * 从 scroll-audit.mjs 拆出，保持检查模块在 800 行以内；断言内容与拆分前一致。
 */
/**
 * /add 专项：单一滚动容器、footer 只在内容流末端、more-panel 展开后仍正确、
 * 保存按钮可点、新建与编辑模式都满足。
 */
export async function auditAddForm({ checker, prefix, metrics, scroller, page, spec }) {
  const findings = [];
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };
  const footer = metrics.footer;
  const save = metrics.saveHit;

  checker.check(`${prefix}：表单渲染`, Boolean(metrics.addBody), JSON.stringify(metrics.addBody ?? null));
  checker.check(
    `${prefix}：保存区在内容流中只出现一次`,
    metrics.footerCount === 1,
    `count=${metrics.footerCount}`,
  );
  if (!footer) {
    fail('保存区存在', '未找到 .action-bar');
    return findings;
  }

  if (footer.position !== 'static') {
    fail('保存区不固定/不绝对定位', `position=${footer.position}`);
  } else {
    checker.check(`${prefix}：保存区 position=static（跟随内容流）`, true);
  }
  if (footer.backgroundImage !== 'none' || footer.backgroundColor !== 'rgba(0, 0, 0, 0)') {
    fail('保存区无独立底色（无背景断层）', `bg=${footer.backgroundColor} image=${footer.backgroundImage}`);
  } else {
    checker.check(`${prefix}：保存区无独立底色（无背景断层）`, true);
  }

  const sectionsAfterFooter = metrics.addSections.filter((entry) => entry.afterFooter);
  if (sectionsAfterFooter.length > 0) {
    fail('footer 位于所有表单区块之后', sectionsAfterFooter.map((entry) => entry.element).join(', '));
  } else {
    checker.check(`${prefix}：footer 位于所有表单区块之后`, true);
  }

  const lastSection = [...metrics.addSections]
    .filter((entry) => !entry.afterFooter)
    .sort((a, b) => b.rect.bottom - a.rect.bottom)[0];
  if (!lastSection) {
    fail('footer 前存在最后一个表单区块', '未找到 form-section');
  } else if (footer.top < lastSection.rect.bottom - 1) {
    fail('footer 不遮挡最后一个区块', `section bottom=${lastSection.rect.bottom} footer top=${footer.top}`);
  } else {
    checker.check(
      `${prefix}：footer 不遮挡最后一个区块`,
      true,
      `间距 ${(footer.top - lastSection.rect.bottom).toFixed(1)}px`,
    );
  }

  if (metrics.morePanel) {
    checker.check(`${prefix}：more-panel 默认展开`, true, `height=${metrics.morePanel.height}`);
    if (metrics.morePanel.bottom > footer.top + 1) {
      fail('more-panel 不与 footer 重叠', `panel bottom=${metrics.morePanel.bottom} footer top=${footer.top}`);
    } else {
      checker.check(`${prefix}：more-panel 在 footer 之上`, true);
    }
  } else if (spec.addForm === 'new') {
    fail('more-panel 默认展开', '.more-panel 不存在');
  }

  // 首屏时保存按钮在折叠线以下，中心点必然为空；可点性在滚动到底部后断言（见 auditMorePanelToggle）。
  const saveInViewport = Boolean(
    save && save.rect.top >= 0 && save.rect.bottom <= metrics.viewport.height,
  );
  if (saveInViewport) {
    if (!save.accessible) {
      fail('保存按钮可点击（中心点命中自身）', `被 ${save.blocker} 遮挡`);
    } else {
      checker.check(`${prefix}：保存按钮可点击（中心点命中自身）`, true);
    }
  } else {
    checker.skip(
      `${prefix}：首屏保存按钮可点击`,
      '保存按钮位于折叠线以下，滚动到底部后由专项断言验证',
    );
  }

  // 单一滚动容器：/add 的表单区域里不应再出现第二个纵向滚动层。
  // 迁移到 ScreenScaffold 后，.add-screen 是脚手架根而不是滚动容器；唯一滚动视口是
  // 它内部的 [data-scroll-root]，这里以该视口为基准排除自身后统计其它纵向滚动层。
  const nested = await page.evaluate(() => {
    const root = document.querySelector('.add-screen');
    if (!root) return { count: 0, labels: [], scrollRoot: null };
    const scrollRoot = root.querySelector('[data-scroll-root]');
    const labels = [...root.querySelectorAll('*')]
      .filter((el) => {
        if (!(el instanceof HTMLElement) || el === scrollRoot) return false;
        if (el.closest('[data-hscroll], .sheet__body')) return false;
        const style = getComputedStyle(el);
        return (
          /(auto|scroll)/.test(style.overflowY) &&
          el.scrollHeight > el.clientHeight + 2 &&
          el.clientHeight > 40
        );
      })
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).filter(Boolean).slice(0, 2).join('.')}`);
    return {
      count: labels.length,
      labels,
      scrollRoot: scrollRoot ? scrollRoot.className : null,
    };
  });
  checker.check(
    `${prefix}：表单内无第二个纵向滚动容器`,
    nested.count === 0,
    nested.labels.join(', ') || `仅 ${nested.scrollRoot || '.add-screen'}`,
  );
  if (nested.count > 0) findings.push({ assertion: '单一滚动容器', detail: nested.labels.join(', ') });

  // 脚手架迁移后主滚动容器是 .screen__body[data-scroll-root]；旧壳层保留 .add-screen 回退。
  const mainIsScaffoldScrollRoot = scroller.selector?.includes('screen__body') ?? false;
  const mainIsLegacyScreen = scroller.selector?.includes('add-screen') ?? false;
  checker.check(
    `${prefix}：主滚动容器为脚手架滚动视口（${scroller.selector ?? 'window'}）`,
    mainIsScaffoldScrollRoot || mainIsLegacyScreen,
    scroller.selector ?? 'null',
  );

  return findings;
}

/** 展开/收起 more-panel，验证 footer 仍只在末端且保存按钮可达。 */
export async function auditMorePanelToggle({ checker, prefix, page }) {
  const toggle = page.locator('.more-toggle');
  if ((await toggle.count()) === 0) {
    checker.check(`${prefix}：存在「更多信息」开关`, false);
    return;
  }
  await toggle.click();
  await page.waitForTimeout(220);
  const collapsed = await page.evaluate(() => ({
    panel: document.querySelectorAll('.more-panel').length,
    footer: document.querySelectorAll('.action-bar').length,
    footerTop: document.querySelector('.action-bar')?.getBoundingClientRect().top ?? null,
    height:
      document.querySelector('.add-screen [data-scroll-root]')?.scrollHeight ??
      document.querySelector('.add-screen')?.scrollHeight ??
      0,
  }));
  checker.check(`${prefix}：收起 more-panel 后无面板`, collapsed.panel === 0, `panel=${collapsed.panel}`);
  checker.check(`${prefix}：收起后 footer 仍唯一`, collapsed.footer === 1, `footer=${collapsed.footer}`);

  await toggle.click();
  await page.waitForTimeout(220);
  const expanded = await page.evaluate(() => {
    const scrollRoot =
      document.querySelector('.add-screen [data-scroll-root]') ??
      document.querySelector('.add-screen');
    if (scrollRoot) scrollRoot.scrollTop = scrollRoot.scrollHeight;
    const footer = document.querySelector('.action-bar')?.getBoundingClientRect() ?? null;
    const panel = document.querySelector('.more-panel')?.getBoundingClientRect() ?? null;
    const save = document.querySelector('[data-testid="add-save"]')?.getBoundingClientRect() ?? null;
    const hit = save
      ? document.elementFromPoint(save.left + save.width / 2, save.top + save.height / 2)
      : null;
    return {
      panel: panel ? { top: Math.round(panel.top), bottom: Math.round(panel.bottom) } : null,
      footer: footer ? { top: Math.round(footer.top), bottom: Math.round(footer.bottom) } : null,
      saveVisible: Boolean(save && save.top >= 0 && save.bottom <= window.innerHeight),
      saveHit: Boolean(hit && (hit === document.querySelector('[data-testid="add-save"]') || document.querySelector('[data-testid="add-save"]')?.contains(hit))),
    };
  });
  checker.check(`${prefix}：重新展开 more-panel`, Boolean(expanded.panel), JSON.stringify(expanded.panel));
  checker.check(
    `${prefix}：滚动到底部后 more-panel 仍在 footer 之上`,
    Boolean(expanded.panel && expanded.footer && expanded.panel.bottom <= expanded.footer.top + 1),
    `panel=${JSON.stringify(expanded.panel)} footer=${JSON.stringify(expanded.footer)}`,
  );
  checker.check(`${prefix}：滚动到底部保存按钮完整可见`, expanded.saveVisible, String(expanded.saveVisible));
  checker.check(`${prefix}：滚动到底部保存按钮可点击`, expanded.saveHit, String(expanded.saveHit));
}

