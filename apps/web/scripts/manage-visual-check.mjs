import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = "http://127.0.0.1:5177";
const OUT = "C:/Data/Code/Everything/docs/design/shots/final";
const browser = await launchIsolatedBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text().slice(0, 120));
});

await page.goto(`${BASE}/?still=1#/manage`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);
await page.screenshot({ path: `${OUT}/manage-overview.png` });

await page.getByRole("button", { name: /^物品/ }).first().click();
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/manage-items.png` });

const rows = page.locator('[data-testid="manage-row"]');
if ((await rows.count()) > 0) {
  await rows.nth(0).click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/manage-inspector.png` });
}

console.log("rows", await rows.count());
console.log(errors.length ? "=== ERRORS ===" : "=== NO ERRORS ===");
for (const error of errors.slice(0, 6)) console.log(error);
await browser.close();
