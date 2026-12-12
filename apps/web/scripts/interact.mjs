import { launchIsolatedBrowser } from "./isolated-browser.mjs";
import { mkdir } from "node:fs/promises";

const BASE = "http://127.0.0.1:5177";
const OUT = "C:/Data/Code/Everything/docs/design/shots/round4";
const errors = [];
let step = 0;

const browser = await launchIsolatedBrowser();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});

async function log(label, data = "") {
  step += 1;
  console.log(`STEP ${step} ${label} ${data}`);
}

async function go(hash) {
  await page.goto(`${BASE}/?still=1#${hash}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
}

await mkdir(OUT, { recursive: true });

// 1. 首页 → 空间 tab
await go("/");
await page.getByRole("link", { name: "空间" }).click();
await page.waitForTimeout(500);
log("tab spaces", page.url());

// 2. 空间 → 厨房吊柜 3D
await page.locator(".cabinet-card", { hasText: "厨房吊柜" }).click();
await page.waitForTimeout(1600);
log("cabinet 3d", page.url());
log("canvas mounted", String((await page.locator("canvas").count()) > 0));

// 3. 点击场景中部，打开格位 Sheet
await page.mouse.click(300, 560);
await page.waitForTimeout(700);
const sheetTitle = await page.locator(".sheet__title").first().textContent().catch(() => null);
log("cell sheet", String(sheetTitle));
if (sheetTitle) {
  await page.screenshot({ path: `${OUT}/interaction-cell-sheet.png` });
  await page.locator(".sheet__close").click();
}

// 4. 返回 → 找物 → 建议词 → 结果 → 带我去
await page.getByRole("button", { name: "返回" }).click();
await page.waitForTimeout(500);
await go("/find");
await page.getByRole("button", { name: /护照在哪/ }).first().click();
await page.waitForTimeout(1200);
const aiAnswer = await page.locator(".ai-card__answer").textContent();
log("find answer", aiAnswer?.slice(0, 30));
await page.getByRole("button", { name: /带我去/ }).first().click();
await page.waitForTimeout(1800);
log("deep link", page.url());
const found = await page.locator(".found-hud").textContent().catch(() => null);
log("found hud", found?.replace(/\s+/g, " "));
await page.screenshot({ path: `${OUT}/interaction-cabinet-find.png` });

// 5. 查看 → 物品页 → 改颜色 → 编辑 → 返回
await page.getByRole("button", { name: /查看/ }).click();
await page.waitForTimeout(800);
log("item page", page.url());
const swatches = page.locator(".model-swatch");
if ((await swatches.count()) > 2) {
  await swatches.nth(3).click({ force: true });
  await page.waitForTimeout(400);
}
await page.getByRole("button", { name: /编辑物品/ }).click();
await page.waitForTimeout(700);
log("edit mode", page.url());
const editSave = await page.getByRole("button", { name: /保存修改/ }).count();
log("edit save button", String(editSave));
await page.getByRole("button", { name: "返回" }).click();
await page.waitForTimeout(500);

// 6. 收纳盒层次：打开家庭药箱
await go("/cabinets/cab-wardrobe?open=con-medicine");
await page.waitForTimeout(600);
const containerTitle = await page.locator(".sheet__title").first().textContent().catch(() => null);
log("container sheet", String(containerTitle));
const containerItems = await page.locator(".cell-item__name").count();
log("container items rendered", String(containerItems));
await page.screenshot({ path: `${OUT}/interaction-container-open.png` });
if (containerTitle) {
  await page.locator(".sheet__close").click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/interaction-container-3d.png` });
}

// 7. 添加物品完整流程：相机 → 识别 → 表单 → 保存 → 成功
await go("/add");
await page.locator(".capture-card").click();
await page.waitForTimeout(400);
log("camera stage", String(await page.locator(".shutter").count()));
await page.locator(".shutter").click();
await page.waitForTimeout(2600);
log("form stage", String(await page.locator(".draft-card__name").count()));
await page.screenshot({ path: `${OUT}/interaction-add-form.png` });
await page.getByRole("button", { name: /保存并归位/ }).click();
await page.waitForTimeout(900);
const successTitle = await page.locator(".success-title").textContent().catch(() => null);
log("success stage", String(successTitle));
await page.screenshot({ path: `${OUT}/interaction-add-success.png` });
await page.getByRole("button", { name: "查看物品" }).click();
await page.waitForTimeout(700);
log("new item page", page.url());

// 8. 新建柜子 → 打开 3D
await go("/new-cabinet");
await page.getByRole("button", { name: /创建并打开 3D/ }).click();
await page.waitForTimeout(1600);
log("new cabinet 3d", page.url());
log("new cabinet canvas", String((await page.locator("canvas").count()) > 0));

// 9. 家庭页：邀请弹层 + 视觉方向/玻璃强度
await go("/family");
await page.getByRole("button", { name: /邀请家人/ }).click();
await page.waitForTimeout(700);
log("invite sheet", String(await page.locator(".invite-qr").count()));
await page.screenshot({ path: `${OUT}/interaction-family-invite.png` });
await page.locator(".sheet__close").click();
await page.getByRole("tab", { name: "冷光" }).click();
await page.waitForTimeout(400);
log("mood switched", String(await page.evaluate(() => document.documentElement.dataset.mood)));
await page.getByRole("tab", { name: "关闭" }).click();
await page.waitForTimeout(300);
log("glass switched", String(await page.evaluate(() => document.documentElement.dataset.glass)));

// 10. 安装引导
await go("/install");
log("install screen", String(await page.locator(".install-phone").count()));

await browser.close();
console.log(errors.length ? "=== ERRORS ===" : "=== NO ERRORS ===");
for (const error of errors) console.log(error);
