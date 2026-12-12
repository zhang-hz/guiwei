/**
 * 渲染服务集成测试（真实 Playwright WebKit）：
 * 1) 启动 `node dist/main.js`（随机端口）；
 * 2) 调 `/healthz`、`/readyz`、`/version`；
 * 3) 对固定测试 IR 调两次 `/v1/render`，断言：
 *    - 二进制帧可解码、6 张图（hero/thumb/front/right/back/left）非空；
 *    - 每张图尺寸/格式/sha/耗时身份完整且与字节一致（五视图 + thumb）；
 *    - hero 1024²、thumb 512²、technical 1024²（sharp metadata）；
 *    - 两次渲染全部视图字节完全一致（确定性）；
 *    - 非法 IR 返回 400。
 *
 * 运行：`node apps/renderer/test/render.integration.mjs`（需先 `pnpm --filter @guiwei/renderer build`）。
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..");
const require = createRequire(resolve(appRoot, "package.json"));
const sharp = require("sharp");
const { TEST_IR } = await import(pathToFileURL(resolve(appRoot, "dist/service.js")).href);

const PORT = 3399;

function parseFrame(frame) {
  const length = frame.readUInt32LE(0);
  const receipt = JSON.parse(frame.subarray(4, 4 + length).toString("utf8"));
  const base = 4 + length;
  const buffers = new Map();
  for (const image of receipt.images) {
    buffers.set(image.name, frame.subarray(base + image.offset, base + image.offset + image.length));
  }
  return { receipt, buffers };
}

async function waitForService(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/healthz`);
      if (response.ok) return;
    } catch {
      // 未就绪，重试
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }
  throw new Error(`渲染服务在 ${timeoutMs}ms 内未就绪：${url}`);
}

const child = spawn(process.execPath, [resolve(appRoot, "dist/main.js")], {
  cwd: appRoot,
  env: {
    ...process.env,
    RENDER_HOST: "127.0.0.1",
    RENDER_PORT: String(PORT),
    RENDERER_TOKEN: "",
    RENDER_CONCURRENCY: "1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => {
  stdout += chunk.toString();
});
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

const failures = [];
const check = (label, condition, detail = "") => {
  if (condition) {
    console.log(`PASS  ${label}`);
  } else {
    failures.push(`${label}${detail ? `：${detail}` : ""}`);
    console.log(`FAIL  ${label}${detail ? `：${detail}` : ""}`);
  }
};

const url = `http://127.0.0.1:${PORT}`;
try {
  await waitForService(url, 60_000);

  const health = await (await fetch(`${url}/healthz`)).json();
  check("/healthz ok", health.ok === true, JSON.stringify(health));
  const readyResponse = await fetch(`${url}/readyz`);
  const ready = await readyResponse.json();
  check("/readyz ok", readyResponse.status === 200 && ready.ok === true, JSON.stringify(ready));
  const version = await (await fetch(`${url}/version`)).json();
  check("/version rendererVersion", typeof version.rendererVersion === "string" && version.rendererVersion.includes("clay-three/2"), version.rendererVersion);
  check("/version three 0.187.0", version.threeVersion === "0.187.0", version.threeVersion);

  const requestBody = JSON.stringify({ ir: TEST_IR, requestId: "integration-1" });
  const firstResponse = await fetch(`${url}/v1/render`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: requestBody,
  });
  check("POST /v1/render 200", firstResponse.status === 200, `status=${firstResponse.status} ${await firstResponse.clone().text().catch(() => "")}`);
  const firstFrame = Buffer.from(await firstResponse.arrayBuffer());
  const first = parseFrame(firstFrame);
  check("receipt schemaVersion", first.receipt.schemaVersion === 1);
  check("receipt version", first.receipt.versions.presetVersion === "clay-preset/1");
  check("receipt kitVersion", first.receipt.versions.kitVersion === "clay-kit/3", String(first.receipt.versions.kitVersion));
  const expected = ["hero", "thumb", "front", "right", "back", "left"];
  check("images 6 张", first.receipt.images.map((entry) => entry.name).join(",") === expected.join(","), first.receipt.images.map((entry) => entry.name).join(","));
  const expectedSize = (name) => (name === "thumb" ? 512 : 1024);
  let identityOk = true;
  for (const name of expected) {
    const buffer = first.buffers.get(name);
    const meta = first.receipt.images.find((entry) => entry.name === name);
    const bufferOk = buffer !== undefined && buffer.byteLength > 100;
    check(`${name} 非空`, bufferOk, String(buffer?.byteLength));
    const metaOk =
      meta !== undefined &&
      meta.mime === "image/webp" &&
      meta.width === expectedSize(name) &&
      meta.height === expectedSize(name) &&
      meta.length === buffer?.byteLength &&
      /^[0-9a-f]{64}$/u.test(meta.sha256);
    const sha = meta !== undefined && buffer !== undefined ? createHash("sha256").update(buffer).digest("hex") : "";
    const shaOk = meta !== undefined && sha === meta.sha256;
    if (!metaOk || !shaOk) identityOk = false;
    check(`${name} 图像身份（尺寸/格式/sha）`, metaOk && shaOk, JSON.stringify(meta));
  }
  check("五视图图像身份完整（尺寸/格式/sha/耗时）", identityOk && Number(first.receipt.renderMs) > 0, `renderMs=${first.receipt.renderMs}`);
  check("receipt viewSet/renderer 版本", first.receipt.versions.viewSetVersion === "viewset/3" && String(first.receipt.versions.rendererVersion).includes("clay-three/2"), JSON.stringify(first.receipt.versions));
  const heroMeta = await sharp(first.buffers.get("hero")).metadata();
  check("hero 1024²", heroMeta.width === 1024 && heroMeta.height === 1024, `${heroMeta.width}x${heroMeta.height}`);
  const thumbMeta = await sharp(first.buffers.get("thumb")).metadata();
  check("thumb 512²", thumbMeta.width === 512 && thumbMeta.height === 512, `${thumbMeta.width}x${thumbMeta.height}`);
  const frontMeta = await sharp(first.buffers.get("front")).metadata();
  check("front 1024²", frontMeta.width === 1024 && frontMeta.height === 1024, `${frontMeta.width}x${frontMeta.height}`);
  check("hero webp 魔数", first.buffers.get("hero").subarray(8, 12).toString() === "WEBP");

  const secondResponse = await fetch(`${url}/v1/render`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ir: TEST_IR, requestId: "integration-2" }),
  });
  const second = parseFrame(Buffer.from(await secondResponse.arrayBuffer()));
  for (const name of expected) {
    check(`两次渲染 ${name} 逐字节一致`, first.buffers.get(name).equals(second.buffers.get(name)));
  }

  const badResponse = await fetch(`${url}/v1/render`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ir: { format: "nope" } }),
  });
  check("非法 IR 返回 400", badResponse.status === 400, `status=${badResponse.status}`);
  const badBody = await badResponse.json();
  check("非法 IR 错误码", badBody.code === "RENDER_INVALID_IR", JSON.stringify(badBody));
} catch (error) {
  failures.push(`unexpected:${error instanceof Error ? error.message : String(error)}`);
  console.error(error);
} finally {
  child.kill("SIGTERM");
  await new Promise((resolvePromise) => {
    const timer = setTimeout(resolvePromise, 15_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}

check("服务无 stderr 异常", stderr.trim().length === 0 || !/Error|error/u.test(stderr), stderr.slice(0, 500));
check("服务日志含 listening", stdout.includes("listening"), stdout.slice(0, 500));

if (failures.length > 0) {
  console.error(`\n${failures.length} 项失败：`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log("\n全部通过（renderer integration）");
}
