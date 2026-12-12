/**
 * 隔离浏览器最小冒烟验证。
 *
 * 覆盖四类约束：
 * 1. allowlist 行为：本机/局域网开发地址与 data:/blob:/about: 放行，外部与非法协议阻断；
 * 2. 现有原型脚本仍从唯一入口导入（静态检查，不执行重型脚本）；
 * 3. 浏览器锁：陈旧锁可回收、活跃锁被拒绝、进程内与跨进程重复启动都被拒绝；
 * 4. 真实 WebKit 一次：data: 页面可用；本机服务器请求能到达；非白名单本机地址被 route 阻断，
 *    不产生真实外网请求。
 *
 * 资源约束：整个脚本最多启动一个 WebKit 实例，不访问 dev server，不渲染 3D，
 * 浏览器在 finally 中关闭；被其他测试占用锁时直接 SKIP（退出码 5），不强行抢占。
 *
 * 用法（仓库根目录）：node scripts/gates/smoke-browser-isolation.mjs
 */
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { hostname as osHostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertBrowserSlotFree,
  getBrowserLockPath,
  isAllowedTargetUrl,
  launchIsolatedBrowser,
  readBrowserLockState,
} from "../../apps/web/scripts/isolated-browser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const webScriptsDir = path.join(repoRoot, "apps/web/scripts");
const isolatedBrowserSource = path.join(webScriptsDir, "isolated-browser.mjs");
const lockProbePath = path.join(here, "browser-lock-probe.mjs");

const failures = [];
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(name);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findDeadPid() {
  for (let pid = 999_999; pid > 900_000; pid -= 1) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === "ESRCH") return pid;
    }
  }
  throw new Error("无法找到一个确定不存在的 pid 用于陈旧锁模拟");
}

async function writeSyntheticLock(payload) {
  await writeFile(getBrowserLockPath(), `${JSON.stringify(payload)}\n`, "utf8");
}

/** 只清理本脚本写入的模拟锁（token 前缀 smoke-），绝不删除真实测试的锁。 */
async function removeSyntheticLockIfPresent() {
  try {
    const parsed = JSON.parse(await readFile(getBrowserLockPath(), "utf8"));
    if (String(parsed?.token ?? "").startsWith("smoke-")) await rm(getBrowserLockPath(), { force: true });
  } catch {
    // 锁不存在或已被回收，无需处理。
  }
}

function startProbeServer() {
  const hits = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? "/");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>probe-page</title><p>probe-ok</p>");
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "0.0.0.0", () => {
      resolve({ server, hits, port: server.address().port });
    });
  });
}

async function waitForHit(hits, pathname, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hits.includes(pathname)) return true;
    await sleep(50);
  }
  return false;
}

async function fetchFromPage(page, target) {
  return page.evaluate(async (url) => {
    try {
      await fetch(url, { mode: "no-cors", cache: "no-store" });
      return "settled";
    } catch (error) {
      return `rejected:${error?.name ?? "Error"}`;
    }
  }, target);
}

async function main() {
  // ---------- 1. allowlist 纯函数行为（不启动浏览器） ----------
  const allowedCases = [
    "http://127.0.0.1:5177/?still=1",
    "http://localhost:5173/",
    "http://[::1]:5177/",
    "http://192.0.2.50/",
    "http://192.0.2.51/",
    "data:text/html,<title>x</title>",
    "blob:http://127.0.0.1:5177/abc",
    "about:blank",
    "ws://127.0.0.1:5177/",
  ];
  for (const url of allowedCases) {
    check(`放行白名单地址 ${url}`, await isAllowedTargetUrl(url));
  }
  const blockedCases = [
    "https://example.com/",
    "http://evil.ab.invalid.example.com/",
    "http://192.0.2.52/",
    "http://192.0.2.2/",
    "file:///C:/Windows/win.ini",
    "ftp://127.0.0.1/",
    "ws://evil.example/",
  ];
  for (const url of blockedCases) {
    check(`阻断非白名单地址 ${url}`, !(await isAllowedTargetUrl(url)));
  }
  const lanDomain = await isAllowedTargetUrl("https://ab.invalid/");
  console.log(
    `INFO  ab.invalid 当前判定=${lanDomain}（仅当 DNS 解析到 127.0.0.1/::1/192.0.2.50/.51 时放行；本机未配置该域名属预期）`,
  );

  // ---------- 2. 现有脚本仍从唯一入口导入 + 入口无危险启动参数 ----------
  const consumerFiles = [];
  for (const file of await readdir(webScriptsDir)) {
    if (!file.endsWith(".mjs") || file === "isolated-browser.mjs") continue;
    const text = await readFile(path.join(webScriptsDir, file), "utf8");
    if (text.includes('from "./isolated-browser.mjs"')) {
      consumerFiles.push(file);
      check(`消费脚本 ${file} 仍导入 launchIsolatedBrowser`, text.includes("launchIsolatedBrowser"));
    }
  }
  check("至少 10 个现有脚本沿用唯一入口", consumerFiles.length >= 10, `${consumerFiles.length} 个`);

  const source = await readFile(isolatedBrowserSource, "utf8");
  check("入口未使用 channel 启动参数", !/(^|\s)channel\s*:/m.test(source));
  check("入口未使用 executablePath", !/(^|\s)executablePath\s*:/m.test(source));
  check("入口固定 headless WebKit", /webkit\.launch\(\{\s*headless:\s*true\s*\}\)/.test(source));

  // ---------- 3. 锁机制（不启动浏览器） ----------
  const initialLock = readBrowserLockState();
  if (initialLock.state === "active") {
    console.log(`SKIP  浏览器锁被占用：${initialLock.reason}`);
    process.exitCode = 5;
    return;
  }
  if (initialLock.state === "stale") assertBrowserSlotFree();
  check("初始锁状态为空闲", readBrowserLockState().state === "free");

  const deadPid = findDeadPid();
  await writeSyntheticLock({
    token: "smoke-stale",
    pid: deadPid,
    hostname: osHostname(),
    startedAt: new Date(0).toISOString(),
    script: "smoke-browser-isolation",
    cwd: repoRoot,
  });
  let staleRecovered = false;
  try {
    assertBrowserSlotFree();
    staleRecovered = readBrowserLockState().state === "free";
  } catch (error) {
    check("陈旧锁回收时抛出意外异常", false, error?.message ?? String(error));
  }
  check("陈旧锁（pid 已退出）可自动回收", staleRecovered);
  await removeSyntheticLockIfPresent();

  await writeSyntheticLock({
    token: "smoke-active",
    pid: process.ppid,
    hostname: osHostname(),
    startedAt: new Date().toISOString(),
    script: "smoke-browser-isolation",
    cwd: repoRoot,
  });
  let activeRefused = false;
  try {
    assertBrowserSlotFree();
  } catch {
    activeRefused = true;
  }
  check("活跃锁（存活进程）拒绝启动", activeRefused);
  check("活跃锁未被误删", readBrowserLockState().state === "active");
  await removeSyntheticLockIfPresent();

  // ---------- 4. 真实浏览器一次：页面、路由闸门、进程内/跨进程互斥 ----------
  let browser = null;
  let serverHandle = null;
  try {
    serverHandle = await startProbeServer();
    browser = await launchIsolatedBrowser();
    check("启动后锁进入占用状态", readBrowserLockState().state === "active");

    let inProcessRefused = false;
    try {
      await launchIsolatedBrowser();
    } catch {
      inProcessRefused = true;
    }
    check("同进程重复启动被拒绝（未创建第二个浏览器）", inProcessRefused);

    const probe = spawnSync(process.execPath, [lockProbePath, "launch"], {
      cwd: repoRoot,
      stdio: ["ignore", "inherit", "inherit"],
      timeout: 120_000,
    });
    check("跨进程持锁启动被拒绝", probe.status === 3, `子进程退出码=${probe.status}`);

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("data:text/html,<title>isolated-smoke</title><p id='ok'>ok</p>");
    check("data: 页面可正常打开", (await page.title()) === "isolated-smoke");

    // 以白名单本机页面为基座验证路由闸门：data: 文档的 origin 为 null，跨源请求可能被
    // 混合内容/CORS 规则干扰，无法区分「被隔离层阻断」与「被浏览器自身规则拒绝」。
    const baseUrl = `http://127.0.0.1:${serverHandle.port}`;
    await page.goto(`${baseUrl}/page`);
    check("白名单本机页面可导航", (await page.title()) === "probe-page");

    await fetchFromPage(page, `${baseUrl}/allowed`);
    check(
      "白名单本机地址的请求可到达本机服务",
      await waitForHit(serverHandle.hits, "/allowed"),
      `端口 ${serverHandle.port}`,
    );

    const blockedProbe = `http://127.0.0.2:${serverHandle.port}/blocked`;
    await fetchFromPage(page, blockedProbe);
    await sleep(800);
    check(
      "非白名单本机地址的请求被 route 阻断（未到达服务）",
      !serverHandle.hits.includes("/blocked"),
      serverHandle.hits.includes("/blocked") ? "请求穿透了隔离层" : "无穿透",
    );

    await context.close();
  } catch (error) {
    check("浏览器阶段未抛出意外异常", false, error?.stack ?? String(error));
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (serverHandle) await new Promise((resolve) => serverHandle.server.close(resolve));
  }
  check("关闭浏览器后锁已释放", readBrowserLockState().state === "free");

  await removeSyntheticLockIfPresent();
}

await main();

console.log("");
console.log(`隔离冒烟：${results.length - failures.length}/${results.length} 通过`);
if (failures.length > 0) {
  console.log(`失败项：${failures.join("；")}`);
  process.exit(1);
}
