/**
 * 沙箱子进程入口（一次一请求）。
 *
 * 安全模型（03 文档 §3 定稿）：
 * - 全部内容以**单个经典脚本字符串**进入 `vm` context：props 字面量 + kit 运行时源码 + 用户 JS + 调用包装；
 *   **宿主不向 context 注入任何函数/对象**（连 props 也只作为脚本文本的一部分）；
 * - `codeGeneration.strings=false / wasm=false` 关闭 context 内 eval/Function/WASM；
 * - kit 运行时与用户代码同在 context realm 内执行；结果在 context 内 `JSON.stringify` 后以字符串回传；
 * - 超时由父进程与 `vm` 双层控制；OOM 由父侧启动参数 `--max-old-space-size` 控制；
 * - 本进程只 import Node 内建（vm），不 import 任何业务/第三方模块，不读环境变量、不写文件、不联网。
 *
 * 通信协议：父→子 `{ id, js, propsJson, kitRuntimeSource, timeoutMs }`；
 * 子→父 `{ id, ok, irJson?, kind?, code?, message?, durationMs }`。
 */
import vm from 'node:vm';

/** 父进程请求。 */
interface SandboxChildRequest {
  readonly id: number;
  readonly js: string;
  readonly propsJson: string;
  readonly kitRuntimeSource: string;
  readonly timeoutMs: number;
}

/** 子进程响应。 */
interface SandboxChildResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly irJson?: string;
  readonly kind?: 'eval' | 'timeout' | 'empty' | 'internal';
  readonly code?: string;
  readonly message?: string;
  readonly durationMs: number;
}

/** 截断错误消息（不泄露宿主堆栈/上下文）。 */
function sanitizeMessage(value: unknown): string {
  const text = typeof value === 'string' ? value : value instanceof Error ? value.message : String(value);
  return text.replace(/\s+/gu, ' ').slice(0, 500);
}

/** 从错误消息提取稳定分类码（消息以 `CLAY_*` 开头时使用之）。 */
function classifyMessage(message: string, fallback: string): string {
  const match = /^(CLAY_[A-Z_]+)/u.exec(message);
  return match?.[1] ?? fallback;
}

/** 拼装单个在 context 内执行的经典脚本。 */
function buildEvaluationScript(request: SandboxChildRequest): string {
  const propsLiteral = JSON.stringify(request.propsJson);
  const boilerplate = [
    'var __propsJson = ' + propsLiteral + ';',
    'var exports = {};',
    'var module = { exports: exports };',
    'var __clayMath = Object.create(Math);',
    '__clayMath.random = function () { throw new Error("CLAY_USE_FORBIDDEN: Math.random 禁止使用（配方必须确定性）"); };',
    'var Math = __clayMath;',
  ].join('\n');
  const wrapper = [
    '',
    'var __clayErrorName = null;',
    'var __clayErrorText = null;',
    'var __resultJson = null;',
    'try {',
    '  var __fn = module.exports && (module.exports.default || module.exports.recipe);',
    '  if (typeof __fn !== "function") { throw new Error("CLAY_DEFAULT_EXPORT_MISSING: 缺少默认导出 recipe 函数"); }',
    '  var __props = JSON.parse(__propsJson);',
    '  var __output = __fn(__props);',
    '  if (__output === undefined || __output === null) { throw new Error("CLAY_EVAL_EMPTY: recipe 返回空节点"); }',
    '  var __root = (typeof __output === "object" && __output !== null && __output.root) ? __output.root : __output;',
    '  if (typeof __root !== "object" || __root === null || Array.isArray(__root) || typeof __root.kind !== "string") {',
    '    throw new Error("CLAY_EVAL_FAILED: recipe 必须返回由 kit 组件构成的节点树");',
    '  }',
    '  var __scene = {',
    '    format: "guiwei.clay.scene", version: 2, kitVersion: __clayKitVersion, units: "cm",',
    '    palette: palette(), root: __root',
    '  };',
    '  __resultJson = JSON.stringify(__scene);',
    '} catch (error) {',
    '  __clayErrorName = String((error && error.name) ? error.name : "Error");',
    '  __clayErrorText = String((error && error.message) ? error.message : error);',
    '}',
  ].join('\n');
  return [boilerplate, request.kitRuntimeSource, request.js, wrapper].join('\n');
}

/** 执行一次编译请求。 */
function execute(request: SandboxChildRequest): SandboxChildResponse {
  const startedAt = Date.now();
  const context = vm.createContext(Object.create(null), {
    name: 'clay-compiler-context',
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate',
  });
  try {
    vm.runInContext(buildEvaluationScript(request), context, { timeout: request.timeoutMs, displayErrors: false });
    const sandbox = context as unknown as Record<string, unknown>;
    const errorText = typeof sandbox['__clayErrorText'] === 'string' ? (sandbox['__clayErrorText'] as string) : null;
    if (errorText !== null) {
      const message = sanitizeMessage(errorText);
      return {
        id: request.id,
        ok: false,
        kind: message.includes('CLAY_EVAL_EMPTY') ? 'empty' : 'eval',
        code: classifyMessage(message, 'CLAY_EVAL_FAILED'),
        message,
        durationMs: Date.now() - startedAt,
      };
    }
    const irJson = sandbox['__resultJson'];
    if (typeof irJson !== 'string' || irJson.length === 0) {
      return {
        id: request.id,
        ok: false,
        kind: 'internal',
        code: 'CLAY_EVAL_FAILED',
        message: '沙箱未产出 IR 序列化结果',
        durationMs: Date.now() - startedAt,
      };
    }
    return { id: request.id, ok: true, irJson, durationMs: Date.now() - startedAt };
  } catch (error: unknown) {
    const message = sanitizeMessage(error);
    const isTimeout =
      /timed out|timeout/iu.test(message) || (error as { code?: string } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT';
    return {
      id: request.id,
      ok: false,
      kind: isTimeout ? 'timeout' : 'internal',
      code: isTimeout ? 'CLAY_EVAL_TIMEOUT' : 'CLAY_EVAL_FAILED',
      message,
      durationMs: Date.now() - startedAt,
    };
  }
}

/** 响应并退出（一次一请求，父进程负责超时与池化）。 */
function sendAndExit(response: SandboxChildResponse): void {
  if (typeof process.send === 'function') {
    process.send(response, () => {
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
}

process.on('message', (message: unknown) => {
  if (typeof message !== 'object' || message === null) {
    return;
  }
  const request = message as Partial<SandboxChildRequest>;
  if (
    typeof request.id !== 'number' ||
    typeof request.js !== 'string' ||
    typeof request.propsJson !== 'string' ||
    typeof request.kitRuntimeSource !== 'string' ||
    typeof request.timeoutMs !== 'number'
  ) {
    sendAndExit({
      id: -1,
      ok: false,
      kind: 'internal',
      code: 'CLAY_SANDBOX_UNAVAILABLE',
      message: '沙箱请求格式非法',
      durationMs: 0,
    });
    return;
  }
  sendAndExit(execute(request as SandboxChildRequest));
});

process.on('disconnect', () => {
  process.exit(0);
});
