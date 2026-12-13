/**
 * 性能与布局门禁（迁移自原型 performance-gate.mjs）。
 *
 * 覆盖：
 * 1. 3D 画质不变量与 draw call 预算：原生 DPR、MSAA、实时阴影、draw call ≤35、无 pageerror；
 *    硬件帧时间只在真实硬件渲染器上作为硬门禁，隔离 WebKit 软件渲染下明确输出 SKIP；
 * 2. 新建柜子页保存按钮不覆盖可视化结构编辑器（固定/绝对定位不遮挡可交互区域）；
 * 3. 主导航提交时间（原型手势/路由开销的轻量基线）。
 *
 * 边界：本检查属于重型检查，串行执行；同一时间只允许一个浏览器实例（由统一入口保证）。
 * 软件渲染下的帧时间没有真机代表性，不得据此调整画质或宣称 60fps 达标。
 */

import { gotoApp, openPage, screenshot, waitForAppSettled } from '../harness.mjs';
import { assertCanonicalViewport, canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'performance',
  title: '性能与布局：3D 画质/draw call/首屏、布局不遮挡、导航提交时间',
  heavy: true,
};

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}

export async function run({ browser, baseUrl, checker }) {
  // 1. 3D 画质不变量 + draw call 预算 + 交互帧时间（仅硬件渲染器作为硬门禁）
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'perf-3d',
      ...canonicalContext('iphone'),
    });
    try {
      const start = Date.now();
      await gotoApp(page, baseUrl, {
        path: '/cabinets/cab-bedroom-wardrobe',
        device: 'iphone',
        extraQuery: { debug3d: '1' },
      });
      await page.waitForSelector('canvas', { timeout: 30_000 });
      const loadMs = Date.now() - start;
      await waitForAppSettled(page, 1100);
      checker.check('3D 首屏就绪 < 2500ms', loadMs < 2500, `${loadMs}ms`);
      await assertCanonicalViewport(page, 'iphone', checker, { prefix: 'performance-iphone' });

      const quality = await page.evaluate(() => {
        const gl = window.__guiweiGL;
        const scene = window.__guiweiScene;
        const camera = window.__guiweiCamera;
        if (!gl || !scene) return null;
        // demand 模式下 gl.info.render.calls 可能反映某次空帧；先显式绘制一次再读取真实调用数。
        if (camera) gl.render(scene, camera);
        const glContext = gl.getContext();
        const rendererExtension = glContext.getExtension('WEBGL_debug_renderer_info');
        const renderer = rendererExtension
          ? glContext.getParameter(rendererExtension.UNMASKED_RENDERER_WEBGL)
          : 'unknown';
        let meshes = 0;
        scene.traverse((object) => {
          if (object.isMesh) meshes += 1;
        });
        const canvas = gl.domElement;
        return {
          renderer,
          dpr: canvas.width / canvas.clientWidth,
          antialias: glContext.getContextAttributes()?.antialias === true,
          shadows: gl.shadowMap.enabled,
          calls: gl.info.render.calls,
          meshes,
        };
      });

      checker.check('3D 使用原生 2x 分辨率', Boolean(quality && quality.dpr >= 1.95), `${quality?.dpr ?? 0}x`);
      checker.check('3D 开启 MSAA', quality?.antialias === true);
      checker.check('3D 开启实时阴影', quality?.shadows === true);
      checker.check(
        '3D draw call ≤ 35',
        Boolean(quality && quality.calls <= 35),
        `${quality?.calls ?? 0} calls / ${quality?.meshes ?? 0} meshes`,
      );

      await page.evaluate(() => {
        window.__perfFrames = [];
        window.__perfStop = false;
        let last = performance.now();
        const loop = (time) => {
          window.__perfFrames.push(time - last);
          last = time;
          if (!window.__perfStop) requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
      const box = await page.locator('canvas').boundingBox();
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
      await page.mouse.down();
      for (let index = 0; index < 24; index += 1) {
        await page.mouse.move(
          box.x + box.width * (0.4 + index * 0.012),
          box.y + box.height * 0.4 + Math.sin(index / 3) * 20,
        );
        await page.waitForTimeout(25);
      }
      await page.mouse.up();
      await page.evaluate(() => {
        window.__perfStop = true;
      });
      const frames = await page.evaluate(() => window.__perfFrames.slice(1));
      const average = frames.reduce((sum, value) => sum + value, 0) / Math.max(1, frames.length);
      const p95 = percentile(frames, 0.95);
      const software = /swiftshader|llvmpipe|software/i.test(quality?.renderer ?? '');
      const isolatedHeadless = browser.browserType().name() === 'webkit';
      if (software || isolatedHeadless) {
        const reason = isolatedHeadless
          ? '隔离 WebKit headless（软件渲染，不代表目标硬件）'
          : `当前为软件渲染器：${quality?.renderer}`;
        console.log(
          `SKIP  硬件 3D 帧时间（${reason}；DPR/MSAA/阴影/draw call 检查仍生效）  ` +
            `avg=${average.toFixed(1)}ms p95=${p95.toFixed(1)}ms renderer=${quality?.renderer ?? 'unknown'}`,
        );
      } else {
        checker.check('3D 拖动平均帧 < 20ms', average < 20, `${average.toFixed(1)}ms`);
        checker.check('3D 拖动 p95 < 33ms', p95 < 33, `${p95.toFixed(1)}ms`);
      }

      await screenshot(page, 'performance-3d-cabinet.png');
    } finally {
      await context.close();
    }
  }

  // 2. 新建柜子：保存按钮不遮挡可视化结构编辑器
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'perf-layout',
      ...canonicalContext('iphone'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/new-cabinet', device: 'iphone' });
      await waitForAppSettled(page, 900);
      const layout = await page.evaluate(() => {
        const footer = document.querySelector('.action-bar');
        const designer = document.querySelector('.cabinet-designer');
        if (!footer || !designer) return null;
        const footerStyle = getComputedStyle(footer);
        const footerRect = footer.getBoundingClientRect();
        const designerRect = designer.getBoundingClientRect();
        return {
          position: footerStyle.position,
          footerTop: footerRect.top,
          designerBottom: designerRect.bottom,
        };
      });
      checker.check('保存按钮使用内容流布局', layout?.position === 'static', `position=${layout?.position}`);
      checker.check(
        '保存按钮不覆盖结构编辑器',
        Boolean(layout && layout.footerTop >= layout.designerBottom - 1),
        layout
          ? `footer ${Math.round(layout.footerTop)} / designer ${Math.round(layout.designerBottom)}`
          : 'missing',
      );
      await screenshot(page, 'performance-layout-non-overlap.png');
    } finally {
      await context.close();
    }
  }

  // 3. 主导航提交时间（轻量基线，隔离 WebKit 下只做相对参考）
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'perf-nav',
      ...canonicalContext('iphone'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/', device: 'iphone' });
      await waitForAppSettled(page, 800);
      const navMs = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const link = [...document.querySelectorAll('a')].find((entry) =>
              entry.getAttribute('href')?.includes('/spaces'),
            );
            if (!link) return resolve(-1);
            const start = performance.now();
            const observer = new MutationObserver(() => {
              if (document.querySelector('.spaces')) {
                observer.disconnect();
                resolve(performance.now() - start);
              }
            });
            observer.observe(document.body, { childList: true, subtree: true });
            link.click();
            setTimeout(() => {
              observer.disconnect();
              resolve(performance.now() - start);
            }, 3000);
          }),
      );
      checker.check('主导航提交 < 150ms', navMs >= 0 && navMs < 150, `${Math.round(navMs)}ms`);
    } finally {
      await context.close();
    }
  }
}
