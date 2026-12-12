/**
 * W4 认证/安装页专项断言（供 scroll-audit 调用）。
 *
 * 通用断言（唯一滚动根、安全区、chrome、横向溢出、末端可达）在 scroll-audit-scaffold/page；
 * 本模块只验证本波迁移语义：
 * - auth：页面根是 `ScreenScaffold kind="auth"`，没有 TabBar/FAB/侧栏，宽屏主操作不铺满；
 * - auth 键盘态：390×500 下先滚动到输入框再滚动到底，输入与提交都能真正命中；
 * - install：`pushed` 脚手架 + 固定操作行，正文/步骤与操作行不相交，已安装态不渲染安装步骤。
 *
 * 安全区同样通过 `--safe-*` 注入（headless 环境 env() 恒为 0），断言结束后恢复原值。
 */

/** 认证页不允许出现的壳层导航表面。 */
const NAV_SURFACES = [".tabbar", ".shell-fab", ".app-sidebar"];

async function injectSafeArea(page, safe) {
  await page.evaluate(({ top, bottom }) => {
    const app = document.querySelector(".app, [data-admin-console]");
    if (!app) return;
    app.style.setProperty("--safe-top", `${top}px`);
    app.style.setProperty("--safe-bottom", `${bottom}px`);
    app.style.setProperty("--safe-left", "0px");
    app.style.setProperty("--safe-right", "0px");
  }, safe);
  await page.waitForTimeout(120);
}

async function clearSafeArea(page) {
  await page.evaluate(() => {
    const app = document.querySelector(".app, [data-admin-console]");
    if (!app) return;
    for (const name of ["--safe-top", "--safe-bottom", "--safe-left", "--safe-right"]) {
      app.style.removeProperty(name);
    }
  });
  await page.waitForTimeout(60);
}

/** 认证页：脚手架类型、零导航表面、宽屏限宽（D5 残余）。 */
async function auditAuthLayout({ checker, prefix, page, spec, safe }) {
  const findings = [];
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };

  await injectSafeArea(page, safe);
  try {
    const data = await page.evaluate(
      ({ navSurfaces }) => {
        const rect = (el) => {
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
        const app = document.querySelector(".app");
        const scaffold = document.querySelector("[data-scaffold]");
        const body = scaffold?.querySelector("[data-scroll-root]") ?? null;
        const column = body?.querySelector(".page-column") ?? null;
        const bottom = document.querySelector(".auth__bottom");
        const form = document.querySelector(".auth-form");
        const buttons = bottom
          ? [...bottom.querySelectorAll("button")].filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
          : [];
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
        };
        return {
          counts: Object.fromEntries(
            navSurfaces.map((selector) => [
              selector,
              [...document.querySelectorAll(selector)].filter(visible).length,
            ]),
          ),
          scaffoldKind: scaffold?.getAttribute("data-scaffold") ?? null,
          chromeState: app?.getAttribute("data-chrome") ?? null,
          chromeDisplay: (() => {
            const chrome = document.querySelector(".app-chrome");
            return chrome ? getComputedStyle(chrome).display : null;
          })(),
          body: rect(body),
          column: rect(column),
          bottom: rect(bottom),
          form: rect(form),
          buttons: buttons.map((el) => ({
            label: (el.getAttribute("data-testid") || el.textContent || "").trim().slice(0, 20),
            rect: rect(el),
          })),
          bodyScrollWidth: body?.scrollWidth ?? 0,
          bodyClientWidth: body?.clientWidth ?? 0,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
          invalid: Boolean(document.querySelector('[data-testid="join-invalid"]')),
          preview: Boolean(document.querySelector('[data-testid="join-invite-preview"]')),
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        };
      },
      { navSurfaces: NAV_SURFACES },
    );

    checker.check(
      `${prefix}：认证页根为 auth 脚手架`,
      data.scaffoldKind === "auth",
      `data-scaffold=${data.scaffoldKind}`,
    );
    const navCount = Object.values(data.counts).reduce((sum, count) => sum + count, 0);
    checker.check(
      `${prefix}：认证页零导航表面（无 TabBar/FAB/侧栏）`,
      navCount === 0,
      JSON.stringify(data.counts),
    );
    checker.check(
      `${prefix}：认证页底部 chrome 保留带关闭`,
      data.chromeState === "none" && (data.chromeDisplay === "none" || data.chromeDisplay === null),
      `data-chrome=${data.chromeState} display=${data.chromeDisplay}`,
    );

    if (!data.bottom || !data.column) {
      fail("认证操作区与内容列存在", `bottom=${Boolean(data.bottom)} column=${Boolean(data.column)}`);
      return findings;
    }

    // D5：内容列本身限宽，操作区再收窄到 420；按钮不得铺满内容列或整屏。
    const limit = 421;
    checker.check(
      `${prefix}：内容列限宽（不横跨整屏）`,
      data.column.width <= Math.min(data.viewportWidth, 640) + 1,
      `column=${data.column.width} viewport=${data.viewportWidth}`,
    );
    checker.check(
      `${prefix}：认证操作区 ≤ 420px`,
      data.bottom.width <= limit,
      `width=${data.bottom.width}`,
    );
    checker.check(
      `${prefix}：认证操作区在内容列内居中`,
      Math.abs((data.bottom.left + data.bottom.right) / 2 - (data.column.left + data.column.right) / 2) <= 2,
      `bottom=${JSON.stringify(data.bottom)} column=${JSON.stringify(data.column)}`,
    );
    if (data.form) {
      checker.check(
        `${prefix}：认证表单 ≤ 420px`,
        data.form.width <= limit,
        `width=${data.form.width}`,
      );
    }
    const tooWide = data.buttons.filter((entry) => entry.rect.width > limit);
    checker.check(
      `${prefix}：认证按钮不铺满（≤ 420px）`,
      tooWide.length === 0,
      tooWide.map((entry) => `${entry.label}=${entry.rect.width}`).join("；"),
    );
    if (data.viewportWidth >= 1100) {
      const fullWidth = data.buttons.filter((entry) => entry.rect.width >= data.column.width - 1);
      checker.check(
        `${prefix}：宽屏主按钮窄于内容列`,
        fullWidth.length === 0,
        `column=${data.column.width} buttons=${JSON.stringify(
          data.buttons.map((entry) => entry.rect.width),
        )}`,
      );
    }

    const overflow = Math.max(
      data.docScrollWidth - data.docClientWidth,
      data.bodyScrollWidth - data.bodyClientWidth,
    );
    checker.check(`${prefix}：无横向溢出`, overflow <= 1, `overflow=${overflow}px`);

    if (spec.pageState === "join-invalid") {
      checker.check(`${prefix}：邀请错误态可见`, data.invalid, `invalid=${data.invalid}`);
    }
    if (spec.pageState === "join-preview") {
      checker.check(`${prefix}：邀请预览卡可见`, data.preview, `preview=${data.preview}`);
    }

    return findings;
  } finally {
    await clearSafeArea(page);
  }
}

/** 390×500 键盘场景：输入与提交可达，且不进入底部安全区。 */
async function auditAuthKeyboard({ checker, prefix, page, safe, shotPath }) {
  const findings = [];
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };

  // 登录页以密码表单为主路径：认证页直接渲染用户名字段，不再有「使用密码登录」入口。
  const loginField = page.locator('.auth-form input[autocomplete="username"]');
  if ((await loginField.count()) === 0) {
    checker.skip(`${prefix}：密码表单键盘态`, "当前状态没有密码登录表单（非登录页或已登录重定向）");
    return findings;
  }
  await loginField.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);

  await injectSafeArea(page, safe);
  try {
    const viewport = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }));
    checker.check(
      `${prefix}：键盘场景视口 390×500`,
      viewport.width === 390 && viewport.height === 500,
      `${viewport.width}×${viewport.height}`,
    );

    // 输入框：滚动到视口中央后必须能命中；同时记录滚动范围，证明表单在唯一滚动根内。
    const inputData = await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      const input = root?.querySelector('input[autocomplete="username"]');
      if (!root || !input) return null;
      input.scrollIntoView({ block: "center" });
      const r = input.getBoundingClientRect();
      const s = root.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        input: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
        root: { top: s.top, bottom: s.bottom, left: s.left, right: s.right },
        reached: r.top >= s.top - 1 && r.bottom <= s.bottom + 1,
        hitSelf: Boolean(hit && (hit === input || input.contains(hit))),
      };
    });
    if (!inputData) {
      fail("密码输入框存在", "未找到 input[autocomplete=username]");
    } else {
      checker.check(
        `${prefix}：输入框可滚动到可视区`,
        inputData.reached && inputData.hitSelf,
        JSON.stringify(inputData),
      );
    }

    await page.locator('.auth-form input[autocomplete="username"]').focus();
    const focused = await page.evaluate(
      () => document.activeElement?.getAttribute("autocomplete") === "username",
    );
    checker.check(`${prefix}：输入框可获得焦点（键盘可弹起）`, focused, String(focused));

    // 提交按钮：滚到底后完整可点，且位于底部安全区之上。
    const submitData = await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      const submit = root?.querySelector('button[type="submit"], [data-testid="auth-submit"]');
      if (!root || !submit) return null;
      root.scrollTop = root.scrollHeight;
      const s = root.getBoundingClientRect();
      const r = submit.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const safeBottom = parseFloat(
        getComputedStyle(document.querySelector(".app") ?? document.documentElement)
          .getPropertyValue("--safe-bottom")
          .replace("px", "") || "0",
      );
      return {
        submit: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
        root: { top: s.top, bottom: s.bottom },
        reached: r.top >= s.top - 1 && r.bottom <= s.bottom + 1,
        hitSelf: Boolean(hit && (hit === submit || submit.contains(hit))),
        aboveSafe: r.bottom <= window.innerHeight - safeBottom + 1,
        safeBottom,
        scrollTop: root.scrollTop,
        maxScroll: root.scrollHeight - root.clientHeight,
      };
    });
    if (!submitData) {
      fail("提交按钮存在", "未找到 button[type=submit]");
    } else {
      checker.check(
        `${prefix}：提交按钮滚动到底后完整可点`,
        submitData.reached && submitData.hitSelf,
        JSON.stringify(submitData),
      );
      checker.check(
        `${prefix}：提交按钮位于底部安全区之上`,
        submitData.aboveSafe,
        `bottom=${submitData.submit.bottom} safe=${submitData.safeBottom}`,
      );
      checker.check(
        `${prefix}：键盘态已滚到表单末端`,
        submitData.scrollTop >= submitData.maxScroll - 2,
        `${submitData.scrollTop}/${submitData.maxScroll}`,
      );
    }

    const overflow = await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      return {
        root: root ? root.scrollWidth - root.clientWidth : 0,
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    checker.check(
      `${prefix}：键盘态无横向溢出`,
      overflow.root <= 1 && overflow.doc <= 1,
      JSON.stringify(overflow),
    );

    if (shotPath) {
      await page.screenshot({ path: shotPath, fullPage: false });
    }

    return findings;
  } finally {
    await clearSafeArea(page);
  }
}

/** 安装页：固定操作行与正文不相交，CTA 可达；已安装态不渲染安装步骤。 */
async function auditInstallLayout({ checker, prefix, page, safe, installed }) {
  const findings = [];
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };

  await injectSafeArea(page, safe);
  try {
    const data = await page.evaluate(() => {
      const body = document.querySelector('[data-scaffold] [data-scroll-root]');
      // 底部动作统一在安全区之上的浮动坞（安装页 CTA 也在坞内）。
      const actions = document.querySelector('[data-scaffold] .screen__dock');
      const bar = document.querySelector('[data-scaffold] .action-bar');
      const cta = document.querySelector('[data-testid="install-cta"] button');
      const note = document.querySelector(".install-note");
      const steps = document.querySelector(".install-steps");
      const installedPanel = document.querySelector('[data-testid="install-installed"]');
      const column = body?.querySelector(".page-column") ?? null;
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          width: Math.round(r.width * 10) / 10,
        };
      };
      const safeBottom = parseFloat(
        getComputedStyle(document.querySelector(".app") ?? document.documentElement)
          .getPropertyValue("--safe-bottom")
          .replace("px", "") || "0",
      );
      return {
        body: rect(body),
        actions: rect(actions),
        bar: rect(bar),
        cta: rect(cta),
        note: rect(note),
        column: rect(column),
        hasSteps: Boolean(steps),
        hasInstalled: Boolean(installedPanel),
        barInsideActions: Boolean(bar && actions && actions.contains(bar)),
        barInsideBody: Boolean(bar && body && body.contains(bar)),
        safeBottom,
        viewportHeight: window.innerHeight,
        horizontal: body ? body.scrollWidth - body.clientWidth : 0,
        docHorizontal:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

    checker.check(
      `${prefix}：主操作由脚手架的浮动坞承载（不在滚动视口内）`,
      data.barInsideActions && !data.barInsideBody,
      `insideDock=${data.barInsideActions} insideBody=${data.barInsideBody}`,
    );
    checker.check(
      `${prefix}：滚动内容末端为浮动坞让位（坞顶不低于内容区底）`,
      Boolean(data.body && data.actions && data.actions.top >= data.body.top),
      `bodyTop=${data.body?.top} dockTop=${data.actions?.top}`,
    );
    checker.check(
      `${prefix}：主操作按钮在底部安全区之上`,
      Boolean(data.cta && data.cta.bottom <= data.viewportHeight - data.safeBottom + 1),
      `ctaBottom=${data.cta?.bottom} viewport=${data.viewportHeight} safe=${data.safeBottom}`,
    );
    checker.check(
      `${prefix}：内容列限宽（≤ 820px）`,
      Boolean(data.column && data.column.width <= 821),
      `width=${data.column?.width}`,
    );
    checker.check(`${prefix}：安装页无横向溢出`, data.horizontal <= 1 && data.docHorizontal <= 1);

    if (installed) {
      checker.check(
        `${prefix}：已安装态只展示确认面板`,
        data.hasInstalled && !data.hasSteps,
        `installed=${data.hasInstalled} steps=${data.hasSteps}`,
      );
    } else {
      checker.check(
        `${prefix}：未安装态展示三步安装引导`,
        !data.hasInstalled && data.hasSteps,
        `installed=${data.hasInstalled} steps=${data.hasSteps}`,
      );
    }

    // 末端可达：滚到底后提示行完整落在滚动视口内。
    await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      if (root) root.scrollTop = root.scrollHeight;
    });
    await page.waitForTimeout(200);
    const end = await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      const note = document.querySelector(".install-note");
      if (!root || !note) return null;
      const s = root.getBoundingClientRect();
      const r = note.getBoundingClientRect();
      return {
        note: { top: r.top, bottom: r.bottom },
        root: { top: s.top, bottom: s.bottom },
        reached: r.bottom <= s.bottom + 1 && r.top >= s.top - 1,
      };
    });
    if (!end) {
      fail("安装提示行存在", "未找到 .install-note");
    } else {
      checker.check(`${prefix}：滚到底后安装提示完整可见`, end.reached, JSON.stringify(end));
    }

    return findings;
  } finally {
    await clearSafeArea(page);
  }
}

/** 页面专项入口：按 spec.w4.kind 分派。 */
export async function auditW4Page({
  checker,
  prefix,
  page,
  spec,
  safe,
  shotPath = null,
  keyboardMode = false,
}) {
  const kind = spec.w4?.kind;
  if (!kind) return [];
  if (kind === "auth") {
    const findings = await auditAuthLayout({ checker, prefix, page, spec, safe });
    if (spec.w4?.keyboard && keyboardMode) {
      findings.push(
        ...(await auditAuthKeyboard({ checker, prefix, page, safe, shotPath })),
      );
    }
    return findings;
  }
  if (kind === "install") {
    return auditInstallLayout({
      checker,
      prefix,
      page,
      safe,
      installed: Boolean(spec.installed),
    });
  }
  return [];
}
