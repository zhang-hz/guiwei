/**
 * @deprecated 已被 tests/e2e/checks 的统一入口取代（node tests/e2e/run.mjs --check visual）。
 * 保留用于历史行为对照；禁止与新入口同时运行。
 */
import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = "http://127.0.0.1:5177";
const OUT = "C:/Data/Code/Everything/docs/design/shots/final";
const browser = await launchIsolatedBrowser();
const errors = [];

// iPhone home: low-stock consistency
const phoneContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
});
const phone = await phoneContext.newPage();
phone.on("pageerror", (error) => errors.push(`phone: ${error.message}`));
await phone.goto(`${BASE}/?mood=porcelain&still=1#/`, { waitUntil: "networkidle" });
await phone.evaluate(() => document.fonts.ready);
await phone.waitForTimeout(2000);
await phone.screenshot({ path: `${OUT}/porcelain-home.png` });
await phoneContext.close();

// iPad portrait, compact rail
const portraitContext = await browser.newContext({
  viewport: { width: 1000, height: 1400 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
});
const portrait = await portraitContext.newPage();
portrait.on("pageerror", (error) => errors.push(`portrait: ${error.message}`));
await portrait.goto(`${BASE}/?device=ipad-portrait&mood=porcelain&still=1#/`, {
  waitUntil: "networkidle",
});
await portrait.evaluate(() => document.fonts.ready);
await portrait.waitForTimeout(2200);
console.log(
  "portrait overflow",
  await portrait.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
);
await portrait.screenshot({ path: `${OUT}/ipad-portrait-home.png` });
await portraitContext.close();

// Desktop management console
const desktopContext = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const desktop = await desktopContext.newPage();
desktop.on("pageerror", (error) => errors.push(`desktop: ${error.message}`));
await desktop.goto(`${BASE}/?still=1#/manage`, { waitUntil: "networkidle" });
await desktop.waitForTimeout(1800);
await desktop.screenshot({ path: `${OUT}/manage-overview.png` });
await desktop.getByRole("button", { name: /^物品/ }).first().click();
await desktop.waitForTimeout(800);
await desktop.screenshot({ path: `${OUT}/manage-items.png` });
const rows = desktop.locator('[data-testid="manage-row"]');
console.log("manage rows", await rows.count());
if ((await rows.count()) > 0) {
  await rows.nth(0).click();
  await desktop.waitForTimeout(700);
  await desktop.screenshot({ path: `${OUT}/manage-inspector.png` });
}
await desktopContext.close();

console.log(errors.length ? "=== ERRORS ===" : "=== NO ERRORS ===");
for (const error of errors.slice(0, 8)) console.log(error);
await browser.close();
