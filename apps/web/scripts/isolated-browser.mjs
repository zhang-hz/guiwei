import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { hostname as osHostname, tmpdir } from "node:os";
import path from "node:path";
import { webkit } from "playwright";

/**
 * 唯一允许的自动化浏览器入口。
 *
 * 约束（来自 AGENTS.md §7 与 docs/architecture/test-automation-safety.md）：
 * - 只用 Playwright 自带的 WebKit，禁止 channel/executablePath 指向系统 Edge/Chrome；
 * - 强制 headless，禁止 headed；本函数不接受任何启动参数，调用方无法注入危险选项；
 * - 同一时间只允许一个浏览器实例：进程内用模块状态拦截，跨进程用临时目录锁文件拦截；
 * - 每个 context 只放行本机/局域网开发地址与 data:/blob:/about:，其余 HTTP(S) 请求一律 abort；
 * - WebSocket 在 Playwright 中不经过 page.route，这里另注册 routeWebSocket 做第二道闸，
 *   外部地址直接关闭连接（HTTP 层仍是权威拦截，WebSocket 层是纵深防御）；
 * - 进程退出或收到 SIGINT/SIGTERM/SIGBREAK 时尽力关闭浏览器并释放锁。
 *
 * 锁文件设计：
 * - 位置：系统临时目录下的 guiwei-isolated-browser.lock，内容为 JSON（pid、hostname、
 *   startedAt、token、script、cwd），不含任何凭据；
 * - 获取：open(..., "wx") 原子创建，因此两个进程不可能同时成功；
 * - 陈旧判定：持有进程 pid 已不存在、或 pid 属于当前进程但本进程没有活动浏览器
 *   （启动失败未释放锁、或操作系统复用崩溃进程 pid）视为陈旧，可通过「隔离 + 校验 token」
 *   的方式回收；持有进程仍存活则拒绝启动；
 * - 无心跳 TTL：浏览器测试可能合法运行很久，不能按时间强行抢占；进程死亡才是回收依据。
 */

const BROWSER_LOCK_FILENAME = "guiwei-isolated-browser.lock";
/** 锁文件正在被写入的极短窗口内可能读到不完整 JSON，此时按「占用中」处理，超过该宽限期才视为损坏可回收。 */
const CORRUPT_LOCK_GRACE_MS = 30_000;
const LOCK_ACQUIRE_ATTEMPTS = 3;

/** 字面 IP / 本机名白名单：127.0.0.1、localhost、::1（URL.hostname 会带方括号）、.50 开发主机、.51 部署主机。 */
const ALLOWED_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
  "[::1]",
  "192.0.2.50",
  "192.0.2.51",
]);
/** 局域网开发域名：必须解析到本机或 .50/.51 才放行，避免域名被改写后把测试导向外部站点。 */
const LOCAL_DOMAIN_NAMES = new Set(["ab.invalid", "guiwei.home.invalid"]);
const LOCAL_DOMAIN_SUFFIXES = [".ab.invalid", ".guiwei.home.invalid"];
/** DNS 结果允许落在的本机/局域网目标地址。 */
const ALLOWED_RESOLVED_ADDRESSES = new Set(["127.0.0.1", "::1", "192.0.2.50", "192.0.2.51"]);
/** 无网络语义的浏览器内部 URL：不产生外部请求，直接放行。 */
const SELF_CONTAINED_SCHEMES = new Set(["data:", "blob:", "about:"]);
/** 允许的联网协议；ws/wss 由 WebSocket 路由处理，其余协议（file: 等）一律阻断。 */
const NETWORK_SCHEMES = new Set(["http:", "https:", "ws:", "wss:"]);

const domainResolutionCache = new Map();
const warnedOnce = new Set();

let activeBrowser = null;
let launchInProgress = false;
let processCleanupCloser = null;
let processCleanupRegistered = false;

function warnOnce(key, message) {
  if (warnedOnce.has(key)) return;
  warnedOnce.add(key);
  console.warn(`[isolated-browser] ${message}`);
}

function browserBusyError(detail) {
  return new Error(
    `已有隔离浏览器在运行，禁止并发启动浏览器测试。${detail ? `（${detail}）` : ""}` +
      " 请等待当前测试结束；若确认是异常退出遗留，先检查持锁进程是否真的不存在。",
  );
}

/** 浏览器锁文件路径；测试脚本与门禁脚本必须共用这一约定。 */
export function getBrowserLockPath() {
  return path.join(tmpdir(), BROWSER_LOCK_FILENAME);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM 说明进程存在但当前用户无权发信号，仍视为存活；ESRCH 才是已退出。
    return error?.code === "EPERM";
  }
}

function readLockPayload(lockPath) {
  try {
    const raw = readFileSync(lockPath, "utf8");
    return { raw, payload: JSON.parse(raw) };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return { raw: "", payload: null, parseError: error instanceof SyntaxError };
  }
}

/**
 * 判定锁文件当前状态，供获取、诊断与冒烟脚本共用。
 * 返回 state: free | active | stale；具体原因写在 reason，便于失败信息直接指出恢复方式。
 */
function inspectBrowserLock(lockPath = getBrowserLockPath()) {
  const file = readLockPayload(lockPath);
  if (!file) return { state: "free", reason: "锁文件不存在" };

  if (!file.payload || !Number.isInteger(file.payload.pid)) {
    let ageMs = 0;
    try {
      ageMs = Date.now() - statSync(lockPath).mtimeMs;
    } catch {
      return { state: "free", reason: "锁文件已消失" };
    }
    if (ageMs < CORRUPT_LOCK_GRACE_MS) {
      return { state: "active", reason: "锁文件正在写入或已损坏（宽限期内按占用处理）", ageMs };
    }
    return { state: "stale", reason: "锁文件不可解析且超过宽限期", ageMs, payload: null };
  }

  const payload = file.payload;
  if (payload.pid === process.pid) {
    // 当前进程通常不会碰到自己的锁；只有在「本进程启动失败但锁没释放」或操作系统复用了
    // 崩溃进程的 pid 时才会出现。本进程已有活动浏览器说明锁由本进程启动时创建，属于正常占用；
    // 否则视为陈旧，允许下一次启动回收，避免自己把自己锁死。
    if (activeBrowser) return { state: "active", reason: "当前进程持有浏览器锁", payload };
    return { state: "stale", reason: "锁的 pid 属于当前进程，但本进程没有活动浏览器", payload };
  }
  if (payload.hostname && payload.hostname !== osHostname()) {
    // 临时目录不应跨主机共享；出现他机 pid 时无法验证存活，保守视为占用。
    return { state: "active", reason: `锁由另一台主机（${payload.hostname}）写入，无法验证进程`, payload };
  }
  if (!isProcessAlive(payload.pid)) {
    return { state: "stale", reason: `持锁进程 pid=${payload.pid} 已退出`, payload };
  }
  return { state: "active", reason: `持锁进程 pid=${payload.pid} 仍在运行`, payload };
}

/** 诊断用只读视图：门禁与冒烟脚本据此判断是否需要拒绝/等待，不做任何清锁动作。 */
export function readBrowserLockState() {
  const lockPath = getBrowserLockPath();
  return { lockPath, ...inspectBrowserLock(lockPath) };
}

/**
 * 回收陈旧锁：先把锁文件重命名到隔离路径，再校验内容 token 是否仍是刚才判定为陈旧的那一份。
 * 若在「判定」与「重命名」之间锁被另一个进程替换成新锁，校验会发现 token 不符并尝试放回，
 * 从而避免误删正在运行的浏览器锁。并发回收冲突通过抛错交回调用方重试，不静默抢占。
 */
function reclaimStaleBrowserLock(lockPath, inspection) {
  const expectedToken = inspection.payload?.token ?? null;
  const quarantine = `${lockPath}.stale-${process.pid}-${randomUUID().slice(0, 8)}`;
  try {
    renameSync(lockPath, quarantine);
  } catch (error) {
    if (error?.code === "ENOENT") return; // 已被别的进程回收，交给下一轮重新判定
    throw error;
  }
  let moved = null;
  try {
    moved = JSON.parse(readFileSync(quarantine, "utf8"));
  } catch {
    moved = null;
  }
  const matchesExpected = expectedToken === null ? moved === null : moved?.token === expectedToken;
  if (!matchesExpected) {
    try {
      if (!existsSync(lockPath)) renameSync(quarantine, lockPath);
    } catch {
      throw new Error(`浏览器锁并发恢复冲突，且无法放回原锁；请人工检查 ${quarantine} 与 ${lockPath}`);
    }
    throw new Error("浏览器锁在恢复过程中被其他进程替换，已放回原锁；请稍后重试。");
  }
  try {
    unlinkSync(quarantine);
  } catch {
    // 隔离文件删除失败不影响主锁状态，留给操作系统的临时目录清理。
  }
}

function createLockPayload(token) {
  return {
    token,
    pid: process.pid,
    hostname: osHostname(),
    startedAt: new Date().toISOString(),
    script: path.resolve(process.argv[1] ?? "unknown"),
    cwd: process.cwd(),
  };
}

function acquireBrowserLock() {
  const lockPath = getBrowserLockPath();
  for (let attempt = 0; attempt < LOCK_ACQUIRE_ATTEMPTS; attempt += 1) {
    const inspection = inspectBrowserLock(lockPath);
    if (inspection.state === "active") {
      throw browserBusyError(
        `锁文件 ${lockPath} 被占用：${inspection.reason}${inspection.payload?.script ? `，持有者脚本 ${inspection.payload.script}` : ""}`,
      );
    }
    if (inspection.state === "stale") reclaimStaleBrowserLock(lockPath, inspection);

    const token = randomUUID();
    try {
      const fd = openSync(lockPath, "wx");
      try {
        writeSync(fd, `${JSON.stringify(createLockPayload(token))}\n`);
      } finally {
        closeSync(fd);
      }
      return { lockPath, token };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  throw browserBusyError(`锁文件 ${lockPath} 在 ${LOCK_ACQUIRE_ATTEMPTS} 次尝试内持续被抢占`);
}

/** 仅当锁仍属于发起它的进程（token 一致）时删除，避免误删后继进程的锁。 */
function releaseBrowserLock(lock) {
  if (!lock) return;
  try {
    const current = readLockPayload(lock.lockPath);
    if (current?.payload?.token === lock.token) unlinkSync(lock.lockPath);
  } catch {
    // 释放失败不应掩盖测试本身的异常；陈旧锁会在下次启动时按 pid 存活情况回收。
  }
}

/**
 * 重型截图/性能/E2E 脚本在启动 dev server 等重活之前可调用本函数预检；
 * 发现活跃锁立即抛错，发现陈旧锁则就地回收，避免把资源浪费在注定被拒绝的启动上。
 */
export function assertBrowserSlotFree() {
  const lockPath = getBrowserLockPath();
  const inspection = inspectBrowserLock(lockPath);
  if (inspection.state === "active") throw browserBusyError(inspection.reason);
  if (inspection.state === "stale") reclaimStaleBrowserLock(lockPath, inspection);
}

function normalizeHostname(rawHostname) {
  return String(rawHostname ?? "").toLowerCase().replace(/\.$/, "");
}

function isLocalDomainName(hostname) {
  if (LOCAL_DOMAIN_NAMES.has(hostname)) return true;
  return LOCAL_DOMAIN_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

async function resolvesToLocalAddress(hostname) {
  if (!domainResolutionCache.has(hostname)) {
    // Promise.resolve().then 包一层，确保 lookup 的同步参数错误也会走 catch，不会让路由处理器抛异常。
    const resolution = Promise.resolve()
      .then(() => lookup(hostname, { all: true, verbatim: true, signal: AbortSignal.timeout(2000) }))
      .then((addresses) => addresses.some((entry) => ALLOWED_RESOLVED_ADDRESSES.has(entry.address)))
      .catch(() => false);
    domainResolutionCache.set(hostname, resolution);
  }
  return domainResolutionCache.get(hostname);
}

/**
 * 判定一个目标 URL 是否允许通过隔离层。异步仅因为局域网域名需要 DNS 校验；
 * 字面 IP/本机名走同步快路径，因此现有测试脚本（只访问 127.0.0.1）不增加额外延迟。
 * 校验失败一律返回 false：默认阻断比错误放行安全。
 */
export async function isAllowedTargetUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (SELF_CONTAINED_SCHEMES.has(parsed.protocol)) return true;
  if (!NETWORK_SCHEMES.has(parsed.protocol)) return false;
  const host = normalizeHostname(parsed.hostname);
  if (ALLOWED_HOSTS.has(host)) return true;
  if (isLocalDomainName(host)) return resolvesToLocalAddress(host);
  return false;
}

/** 给 context 安装 HTTP 请求闸门：允许目标 continue，外部请求 abort("blockedbyclient")。 */
async function installHttpIsolation(context) {
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (await isAllowedTargetUrl(url)) return route.continue();
    return route.abort("blockedbyclient");
  });
}

/** WebSocket 闸门：本地页面（如 Vite HMR）放行并自动转发，外部地址直接关闭连接。 */
async function installWebSocketIsolation(context) {
  if (typeof context.routeWebSocket !== "function") {
    warnOnce(
      "websocket-route-unsupported",
      "当前 Playwright 版本不支持 WebSocket 路由；外部 WebSocket 不受 allowlist 约束，仅 HTTP(S) 被阻断。",
    );
    return;
  }
  try {
    await context.routeWebSocket(/.*/, async (webSocketRoute) => {
      try {
        if (await isAllowedTargetUrl(webSocketRoute.url())) {
          webSocketRoute.connectToServer();
          return;
        }
        webSocketRoute.close({ code: 1008, reason: "blocked by guiwei test isolation" });
      } catch {
        // 判定异常时按外部连接处理，优先保证不把测试流量放出去。
        try {
          webSocketRoute.close({ code: 1008, reason: "blocked by guiwei test isolation" });
        } catch {
          // 连接已结束时 close 会抛错，忽略即可。
        }
      }
    });
  } catch (error) {
    warnOnce("websocket-route-failed", `WebSocket 隔离注册失败：${error?.message ?? error}`);
  }
}

/** 包装原始 Browser 实例：拦截 newContext 安装隔离，close 时释放锁并清理进程钩子。 */
function wrapBrowser(browser, lock) {
  const originalClose = browser.close.bind(browser);
  const originalNewContext = browser.newContext.bind(browser);
  let closed = false;
  let lockReleased = false;

  const releaseLockOnce = () => {
    if (lockReleased) return;
    lockReleased = true;
    releaseBrowserLock(lock);
  };

  browser.close = async () => {
    if (closed) return;
    closed = true;
    if (activeBrowser === browser) activeBrowser = null;
    try {
      await originalClose();
    } finally {
      // 关闭失败（例如浏览器已崩溃）也必须释放锁，否则后续测试会被永久挡住。
      releaseLockOnce();
    }
  };

  /** 退出/信号路径专用：先同步释放锁，再尽力发起关闭（退出流程无法 await）。 */
  const syncCleanup = () => {
    releaseLockOnce();
    browser.close().catch(() => undefined);
  };

  browser.newContext = async (options = {}) => {
    const context = await originalNewContext(options);
    await installHttpIsolation(context);
    await installWebSocketIsolation(context);
    return context;
  };

  browser.once("disconnected", () => {
    if (closed) return;
    closed = true;
    if (activeBrowser === browser) activeBrowser = null;
    releaseLockOnce();
  });

  processCleanupCloser = syncCleanup;
  return browser;
}

function registerProcessCleanup() {
  if (processCleanupRegistered) return;
  processCleanupRegistered = true;
  const closeActiveBrowser = () => {
    const closer = processCleanupCloser;
    if (!closer) return;
    try {
      closer();
    } catch {
      // 退出路径只做尽力清理，任何异常都不应改变原进程的退出行为。
    }
  };
  process.once("exit", closeActiveBrowser);
  process.once("SIGINT", () => {
    closeActiveBrowser();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    closeActiveBrowser();
    process.exit(143);
  });
  process.once("SIGBREAK", () => {
    closeActiveBrowser();
    process.exit(149);
  });
}

/**
 * 启动唯一允许的自动化浏览器。同一进程重复调用（包括并发 Promise.all）与跨进程重复启动
 * 都会在创建浏览器之前被拒绝；跨进程锁在临时目录，进程异常退出后由下一次启动按 pid 回收。
 */
export async function launchIsolatedBrowser() {
  if (activeBrowser || launchInProgress) throw browserBusyError();
  launchInProgress = true;
  try {
    const lock = acquireBrowserLock();
    let browser;
    try {
      // 固定 headless 且不传 channel/executablePath：Playwright 只会使用自带的 WebKit。
      browser = await webkit.launch({ headless: true });
    } catch (error) {
      releaseBrowserLock(lock);
      throw error;
    }
    try {
      const managed = wrapBrowser(browser, lock);
      activeBrowser = managed;
      registerProcessCleanup();
      return managed;
    } catch (error) {
      await browser.close().catch(() => undefined);
      releaseBrowserLock(lock);
      throw error;
    }
  } finally {
    launchInProgress = false;
  }
}
