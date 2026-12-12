import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = "http://127.0.0.1:5177";
const OUT = "C:/Data/Code/Everything/docs/design/shots/final";
const browser = await launchIsolatedBrowser();
const errors = [];
const context = await browser.newContext({
  viewport: { width: 1400, height: 1000 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text().slice(0, 120));
});

for (const [name, hash] of [
  ["ipad-landscape-home", "/"],
  ["ipad-landscape-spaces", "/spaces"],
  ["ipad-landscape-find", "/find?q=上次露营用的头灯在哪"],
  ["ipad-landscape-family", "/family"],
]) {
  await page.goto(`${BASE}/?device=ipad-landscape&still=1#${hash}`, {
    waitUntil: "domcontentloaded",
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log("shot", name);
}

await page.goto(`${BASE}/?device=ipad-landscape&still=1#/cabinets/cab-wardrobe`, {
  waitUntil: "domcontentloaded",
});
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1600);
await page.screenshot({ path: `${OUT}/ipad-landscape-cabinet.png` });

console.log(errors.length ? "=== ERRORS ===" : "=== NO ERRORS ===");
for (const error of errors.slice(0, 6)) console.log(error);
await browser.close();
