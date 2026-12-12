import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = "http://127.0.0.1:5177";
const browser = await launchIsolatedBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

async function open(hash) {
  await page.goto(`${BASE}/?still=1#${hash}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2000);
}

async function idleFps(seconds = 2) {
  return page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        let count = 0;
        const start = performance.now();
        const tick = () => {
          count += 1;
          if (performance.now() - start < duration * 1000) requestAnimationFrame(tick);
          else resolve(Math.round((count / duration) * 10) / 10);
        };
        requestAnimationFrame(tick);
      }),
    seconds,
  );
}

for (const [label, hash] of [
  ["home", "/"],
  ["spaces", "/spaces"],
  ["cabinet", "/cabinets/cab-wardrobe"],
  ["item", "/items/item-25"],
]) {
  await open(hash);
  console.log(`${label}: idle=${await idleFps()}fps canvases=${await page.locator("canvas").count()}`);
}

await browser.close();
