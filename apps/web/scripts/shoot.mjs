import { launchIsolatedBrowser } from "./isolated-browser.mjs";
import { mkdir } from "node:fs/promises";

const BASE = "http://127.0.0.1:5177";
const OUT = "C:/Data/Code/Everything/docs/design/shots/final";

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const shots = [
  { name: "porcelain/home", path: "/", mood: "porcelain" },
  { name: "porcelain/spaces", path: "/spaces", mood: "porcelain" },
  { name: "porcelain/find-empty", path: "/find", mood: "porcelain" },
  {
    name: "porcelain/find-result",
    path: "/find?q=上次露营用的头灯在哪",
    mood: "porcelain",
  },
  { name: "porcelain/cabinet-wardrobe", path: "/cabinets/cab-wardrobe", mood: "porcelain" },
  {
    name: "porcelain/cabinet-find",
    path: "/cabinets/cab-drawer?focus=item-25",
    mood: "porcelain",
  },
  { name: "porcelain/item", path: "/items/item-25", mood: "porcelain" },
  { name: "porcelain/add-form", path: "/add?stage=form", mood: "porcelain" },
  { name: "porcelain/add-entry", path: "/add", mood: "porcelain" },
  { name: "porcelain/add-camera", path: "/add?stage=camera", mood: "porcelain" },
  { name: "porcelain/add-recognizing", path: "/add?stage=recognizing", mood: "porcelain" },
  { name: "porcelain/add-success", path: "/add?stage=success", mood: "porcelain" },
  { name: "porcelain/item-edit", path: "/add?edit=item-25", mood: "porcelain" },
  { name: "porcelain/cabinet-container", path: "/cabinets/cab-wardrobe?open=con-medicine", mood: "porcelain" },
  { name: "porcelain/cabinet-stacked", path: "/cabinets/cab-wardrobe", mood: "porcelain" },
  { name: "porcelain/cabinet-overflow", path: "/cabinets/cab-drawer", mood: "porcelain" },
  { name: "porcelain/cabinet-sliding", path: "/cabinets/cab-shoe", mood: "porcelain" },
  { name: "porcelain/collection", path: "/items/item-85", mood: "porcelain" },
  { name: "porcelain/new-cabinet", path: "/new-cabinet", mood: "porcelain" },
  { name: "porcelain/new-cabinet-structure", path: "/new-cabinet", mood: "porcelain", scroll: 780 },
  { name: "porcelain/cabinet-edit", path: "/new-cabinet?edit=cab-wardrobe", mood: "porcelain" },
  { name: "porcelain/install", path: "/install", mood: "porcelain" },
  { name: "porcelain/import", path: "/import", mood: "porcelain" },
  { name: "porcelain/import-preview", path: "/import?stage=preview", mood: "porcelain" },
  { name: "porcelain/family", path: "/family", mood: "porcelain" },
  { name: "porcelain/onboarding", path: "/onboarding", mood: "porcelain" },
  { name: "studio/home", path: "/", mood: "studio" },
  { name: "studio/cabinet", path: "/cabinets/cab-wardrobe", mood: "studio" },
  { name: "dusk/home", path: "/", mood: "dusk" },
  { name: "dusk/cabinet", path: "/cabinets/cab-wardrobe", mood: "dusk" },
  { name: "dusk/find-result", path: "/find?q=护照在哪儿", mood: "dusk" },
];

const browser = await launchIsolatedBrowser();

const errors = [];

async function shoot({ name, path, mood, viewport = MOBILE, dsf = 2, still = true, scroll = 0 }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: dsf,
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${name}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`[${name}] console: ${message.text()}`);
  });
  const url = `${BASE}/?mood=${mood}${still ? "&still=1" : ""}#${path}`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2400);
  if (scroll) {
    await page.evaluate((y) => {
      const screen = document.querySelector(".screen");
      if (screen) screen.scrollTo({ top: y, behavior: "instant" });
    }, scroll);
    await page.waitForTimeout(900);
  }
  await mkdir(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${name.replace("/", "-")}.png` });
  await page.close();
  await context.close();
  console.log("shot", name);
}

for (const shot of shots) {
  await shoot(shot);
}
await shoot({
  name: "desktop/home-frame",
  path: "/",
  mood: "porcelain",
  viewport: DESKTOP,
  dsf: 1,
});
await shoot({
  name: "desktop/cabinet-frame",
  path: "/cabinets/cab-wardrobe",
  mood: "porcelain",
  viewport: DESKTOP,
  dsf: 1,
});

await browser.close();

if (errors.length) {
  console.log("=== PAGE ERRORS ===");
  for (const error of errors) console.log(error);
} else {
  console.log("=== NO PAGE ERRORS ===");
}
