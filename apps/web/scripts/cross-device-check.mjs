import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = "http://127.0.0.1:5177";
const browser = await launchIsolatedBrowser();
const errors = [];

function wire(page, label) {
  page.on("pageerror", (error) => errors.push(`${label}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label}: ${message.text().slice(0, 140)}`);
  });
}

// 1. iPhone
const phoneContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
});
const phone = await phoneContext.newPage();
wire(phone, "iphone");
await phone.goto(`${BASE}/?mood=porcelain&still=1#/`, { waitUntil: "networkidle" });
await phone.evaluate(() => document.fonts.ready);
await phone.waitForTimeout(1600);
console.log("iphone sidebar", await phone.locator(".app-sidebar").count());
await phone.getByRole("button", { name: /空间/ }).first().click();
await phone.waitForTimeout(700);
console.log("iphone spaces", phone.url());
await phone.getByRole("button", { name: /次卧衣柜/ }).first().click();
await phone.waitForTimeout(1200);
console.log("iphone cabinet canvas", await phone.locator("canvas").count());
await phone.getByRole("button", { name: "列表视图" }).click();
await phone.waitForTimeout(500);
console.log("iphone list rows", await phone.locator(".cabinet-list__row").count());
await phone.locator(".sheet__close").first().click();
await phoneContext.close();

// 2. iPad landscape
const landContext = await browser.newContext({
  viewport: { width: 1400, height: 1000 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
});
const land = await landContext.newPage();
wire(land, "ipad-landscape");
await land.goto(`${BASE}/?device=ipad-landscape&still=1#/`, { waitUntil: "networkidle" });
await land.evaluate(() => document.fonts.ready);
await land.waitForTimeout(2000);
console.log(
  "landscape sidebar/tabbar",
  await land.locator(".app-sidebar").count(),
  await land.locator(".tabbar").count(),
  "overflow",
  await land.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
);
await land.getByRole("link", { name: /空间/ }).first().click();
await land.waitForTimeout(700);
console.log("landscape spaces", land.url());
await land.locator(".cabinet-card").first().click();
await land.waitForTimeout(1500);
await land.screenshot({ path: "C:/Data/Code/Everything/docs/design/shots/final/ipad-landscape-cabinet.png" });
console.log("landscape cabinet canvas", await land.locator("canvas").count());
await land.locator(".cabinet-screen .hud-action").first().click().catch(() => null);
await landContext.close();

// 3. iPad portrait
const portraitContext = await browser.newContext({
  viewport: { width: 1000, height: 1400 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
});
const portrait = await portraitContext.newPage();
wire(portrait, "ipad-portrait");
await portrait.goto(`${BASE}/?device=ipad-portrait&still=1#/`, { waitUntil: "networkidle" });
await portrait.evaluate(() => document.fonts.ready);
await portrait.waitForTimeout(2000);
console.log(
  "portrait sidebar width",
  await portrait.evaluate(() => document.querySelector(".app-sidebar")?.getBoundingClientRect().width),
  "overflow",
  await portrait.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
);
await portrait.getByRole("link", { name: /空间/ }).first().click();
await portrait.waitForTimeout(700);
await portrait.screenshot({ path: "C:/Data/Code/Everything/docs/design/shots/final/ipad-portrait-spaces.png" });
await portraitContext.close();

// 4. PC management
const desktopContext = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const desktop = await desktopContext.newPage();
wire(desktop, "pc");
await desktop.goto(`${BASE}/?still=1#/manage`, { waitUntil: "networkidle" });
await desktop.waitForTimeout(1600);
await desktop.getByRole("button", { name: /^物品/ }).first().click();
await desktop.waitForTimeout(900);
console.log("pc rows", await desktop.locator('[data-testid="manage-row"]').count());
await desktop.locator('[data-testid="manage-row"]').nth(0).click();
await desktop.waitForTimeout(500);
console.log("pc inspector", await desktop.locator(".mgmt-inspector").count());
await desktop.getByRole("button", { name: /低库存/ }).first().click();
await desktop.waitForTimeout(600);
console.log("pc low rows", await desktop.locator('[data-testid="manage-row"]').count());
await desktop.keyboard.press("/");
await desktop.waitForTimeout(300);
await desktop.keyboard.press("Escape");
await desktop.getByRole("button", { name: /返回应用/ }).click();
await desktop.waitForTimeout(800);
console.log("pc back url", desktop.url());
await desktop.screenshot({ path: "C:/Data/Code/Everything/docs/design/shots/final/desktop-after-manage.png" });
await desktopContext.close();

console.log(errors.length ? "=== ERRORS ===" : "=== NO ERRORS ===");
for (const error of errors.slice(0, 12)) console.log(error);
await browser.close();
