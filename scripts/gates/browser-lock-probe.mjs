/**
 * 浏览器锁子进程探针：由冒烟脚本（以及并发门禁）以独立进程调用，
 * 验证「另一个进程持锁时，新进程在创建浏览器之前就被拒绝」。
 *
 * 退出码约定：
 * - 3：被锁拒绝（期望结果，证明跨进程单实例守卫生效）；
 * - 0：意外启动成功（锁失效；若真发生会立即关闭浏览器并释放锁，再报告失败）；
 * - 1：其他异常（锁定逻辑本身出错）。
 *
 * 用法：node scripts/gates/browser-lock-probe.mjs [assert|launch]
 */
import { assertBrowserSlotFree, launchIsolatedBrowser } from "../../apps/web/scripts/isolated-browser.mjs";

const mode = process.argv[2] ?? "assert";

try {
  if (mode === "assert") {
    assertBrowserSlotFree();
    console.log("LOCK-PROBE ALLOWED（锁空闲或已回收陈旧锁）");
    process.exit(0);
  }
  const browser = await launchIsolatedBrowser();
  console.log("LOCK-PROBE LAUNCHED（锁守卫失效：第二个浏览器被启动，立即关闭以止损）");
  await browser.close();
  process.exit(0);
} catch (error) {
  console.log(`LOCK-PROBE REFUSED ${error?.message ?? error}`);
  process.exit(3);
}
