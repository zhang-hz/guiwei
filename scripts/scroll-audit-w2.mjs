/**
 * W2 推入页专项断言（供 scroll-audit 调用）。
 *
 * 迁移到 ScreenScaffold 后，页面不再自绘导航与底部操作条；本模块只验证两件与
 * 迁移语义直接相关的事：
 * - 关键功能锚点仍在（照片/3D/库存/结构编辑器等 testid 不因壳层迁移消失）；
 * - 保存区/操作区仍在内容流末端，滚到底可点击且不与安全区、前置区块重叠。
 */

/** 关键内容锚点存在性（迁移不回归功能入口）。 */
export async function auditRequiredSelectors({ checker, prefix, page, selectors }) {
  const findings = [];
  if (!selectors || selectors.length === 0) return findings;
  const found = await page.evaluate(
    (list) => list.map((selector) => ({ selector, count: document.querySelectorAll(selector).length })),
    selectors,
  );
  for (const entry of found) {
    checker.check(
      `${prefix}：关键功能锚点存在（${entry.selector}）`,
      entry.count > 0,
      `count=${entry.count}`,
    );
    if (entry.count === 0) findings.push({ assertion: '关键功能锚点存在', detail: entry.selector });
  }
  return findings;
}

/**
 * 末端保存区断言：唯一、static、无独立底色、在全部前置区块之后，滚到底按钮可点。
 *
 * @param {object} options
 * @param {string} [options.footerSelector]
 * @param {string} [options.saveSelector]
 * @param {string[]} [options.precedingSelectors] 必须排在保存区之前的区块选择器
 * @param {string} [options.label] 断言里的中文称呼
 */
export async function auditEndFooter({
  checker,
  prefix,
  page,
  footerSelector = '.action-bar',
  saveSelector,
  precedingSelectors = [],
  label = '保存区',
}) {
  const findings = [];
  const fail = (name, detail) => {
    checker.check(`${prefix}：${name}`, false, detail);
    findings.push({ assertion: name, detail });
  };

  await page.evaluate(() => {
    const root = document.querySelector('[data-scaffold] [data-scroll-root]');
    if (root) root.scrollTop = root.scrollHeight;
  });
  await page.waitForTimeout(220);

  const data = await page.evaluate(
    ({ footerSelector: footerSel, saveSelector: saveSel, preceding }) => {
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
      const footers = [...document.querySelectorAll(footerSel)];
      const footer = footers[0] ?? null;
      const style = footer ? getComputedStyle(footer) : null;
      const save = saveSel ? document.querySelector(saveSel) : null;
      const saveRect = rectOf(save);
      const hit =
        saveRect && save
          ? document.elementFromPoint(
              saveRect.left + saveRect.width / 2,
              saveRect.top + saveRect.height / 2,
            )
          : null;
      const scrollRoot = document.querySelector('[data-scaffold] [data-scroll-root]');
      const scrollRect = rectOf(scrollRoot);
      const blocks = preceding.map((selector) => {
        const nodes = [...document.querySelectorAll(selector)];
        const target = nodes[nodes.length - 1] ?? null;
        return {
          selector,
          count: nodes.length,
          rect: rectOf(target),
          targetFollowsFooter:
            footer && target
              ? Boolean(
                  footer.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING,
                )
              : null,
        };
      });
      return {
        footerCount: footers.length,
        footer: rectOf(footer),
        position: style?.position ?? null,
        backgroundColor: style?.backgroundColor ?? null,
        backgroundImage: style?.backgroundImage ?? null,
        save: saveRect,
        saveHit: Boolean(hit && save && (hit === save || save.contains(hit))),
        saveDisabled: save ? Boolean(save.disabled) : null,
        scrollRect,
        blocks,
      };
    },
    {
      footerSelector,
      saveSelector,
      preceding: precedingSelectors,
    },
  );

  checker.check(
    `${prefix}：${label}在内容流中只出现一次`,
    data.footerCount === 1,
    `count=${data.footerCount}`,
  );
  if (!data.footer) {
    fail(`${label}存在`, `未找到 ${footerSelector}`);
    return findings;
  }

  checker.check(
    `${prefix}：${label} position=static（跟随内容流）`,
    data.position === 'static',
    `position=${data.position}`,
  );
  checker.check(
    `${prefix}：${label}无独立底色（无背景断层）`,
    data.backgroundColor === 'rgba(0, 0, 0, 0)' && data.backgroundImage === 'none',
    `bg=${data.backgroundColor} image=${data.backgroundImage}`,
  );

  for (const block of data.blocks) {
    checker.check(
      `${prefix}：前置区块存在（${block.selector}）`,
      block.count > 0,
      `count=${block.count}`,
    );
    if (!block.rect) continue;
    checker.check(
      `${prefix}：${label}在 ${block.selector} 之后`,
      block.targetFollowsFooter === false,
      `targetFollowsFooter=${block.targetFollowsFooter}`,
    );
    checker.check(
      `${prefix}：${label}不遮挡 ${block.selector}`,
      data.footer.top >= block.rect.bottom - 1,
      `footerTop=${data.footer.top} blockBottom=${block.rect.bottom}`,
    );
  }

  if (data.save) {
    checker.check(
      `${prefix}：${label}按钮完整可见`,
      data.save.top >= -1 && data.save.bottom <= (data.scrollRect?.bottom ?? Number.POSITIVE_INFINITY) + 1,
      JSON.stringify(data.save),
    );
    checker.check(`${prefix}：${label}按钮中心可点击`, data.saveHit, String(data.saveHit));
  }

  return findings;
}

/**
 * 末端操作区断言：滚到底后，最后一个可交互元素必须属于指定操作区。
 * 用于物品详情的编辑/删除列表保持「内容流末端」语义，而不是被改成固定操作条。
 */
export async function auditEndAction({ checker, prefix, page, selector, label = '末端操作区' }) {
  const findings = [];
  await page.evaluate(() => {
    const root = document.querySelector('[data-scaffold] [data-scroll-root]');
    if (root) root.scrollTop = root.scrollHeight;
  });
  await page.waitForTimeout(220);

  const data = await page.evaluate(
    ({ actionSelector }) => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
      };
      const interactive = root
        ? [...root.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')]
            .filter(visible)
            .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0]
        : null;
      if (!interactive) return { found: false, inAction: false, rect: null, label: null };
      const r = interactive.getBoundingClientRect();
      return {
        found: true,
        inAction: Boolean(interactive.closest(actionSelector)),
        rect: { top: Math.round(r.top), bottom: Math.round(r.bottom) },
        label: (
          interactive.getAttribute('data-testid') ||
          interactive.getAttribute('aria-label') ||
          interactive.textContent ||
          ''
        )
          .trim()
          .slice(0, 24),
        rootBottom: root ? Math.round(root.getBoundingClientRect().bottom) : null,
      };
    },
    { actionSelector: selector },
  );

  checker.check(`${prefix}：${label}存在且含可交互动作`, data.found, String(data.found));
  checker.check(
    `${prefix}：最后一个可交互元素属于${label}（内容流末端）`,
    data.inAction,
    `${data.label} inAction=${data.inAction}`,
  );
  checker.check(
    `${prefix}：${label}末端动作在滚动视口内`,
    Boolean(data.rect && data.rootBottom !== null && data.rect.bottom <= data.rootBottom + 1),
    JSON.stringify(data),
  );

  if (
    !data.found ||
    !data.inAction ||
    !(data.rect && data.rootBottom !== null && data.rect.bottom <= data.rootBottom + 1)
  ) {
    findings.push({ assertion: label, detail: JSON.stringify(data) });
  }
  return findings;
}
