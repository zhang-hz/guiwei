/**
 * Passkey（WebAuthn）客户端封装。
 *
 * 权威依据：`05-system-flows.md` §3.3、`frontend.md` §8.2：
 * - 服务端返回的 WebAuthn 选项原样透传给认证器，客户端不自行构造 challenge/rpId；
 * - 注册/断言结果按 JSON 透传回服务端，由服务端校验签名后才可信；
 * - 用户取消、无凭据、超时、凭证失效映射为固定文案与恢复动作，不向用户暴露 DOM 异常。
 *
 * 依赖 `@simplewebauthn/browser` 只做 JSON ↔ ArrayBuffer 转换与 API 调用；
 * 该模块只被认证路由（懒加载 chunk）引用，不进入首屏包。
 * 认证器调用必须位于用户点击的同步路径（页面先预取挑战）；环境预检只读取
 * `window.isSecureContext`/HTTPS/`PublicKeyCredential`，不修改任何浏览器设置。
 */
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";

import type { WebAuthnOptions } from "@guiwei/shared";

/** Passkey 失败后的建议恢复动作。 */
export type PasskeyRecovery = "retry" | "password" | "recovery" | "support";

/** Passkey 失败的可读原因 + 恢复动作。 */
export interface PasskeyFailure {
  message: string;
  recovery: PasskeyRecovery;
  /** 原始异常仅用于开发排查，不展示。 */
  cause?: unknown;
}

/** 当前环境是否支持 WebAuthn（无浏览器环境返回 false）。 */
export function passkeySupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

/** Passkey 环境预检结果；`ok=false` 时 `reason` 必须是可操作文案。 */
export interface PasskeyEnvironment {
  /** 三项检查（安全上下文、HTTPS/本机回环、`PublicKeyCredential`）全部通过。 */
  ok: boolean;
  /** 浏览器是否处于安全上下文（HTTPS 或 localhost）。 */
  secureContext: boolean;
  /** 是否通过 HTTPS 或本机回环地址访问（WebAuthn 允许的传输层）。 */
  httpsOrLocalhost: boolean;
  /** 是否存在 `window.PublicKeyCredential`（浏览器是否实现 WebAuthn API）。 */
  hasPublicKeyCredential: boolean;
  /** 不可用时的可操作说明；可用时为 null。 */
  reason: string | null;
}

/** 环境预检的原始输入；与浏览器 API 解耦以便纯函数测试。 */
export interface PasskeyEnvironmentInput {
  secureContext: boolean;
  httpsOrLocalhost: boolean;
  hasPublicKeyCredential: boolean;
}

/**
 * 由环境事实推导 Passkey 可用性与可操作文案。
 *
 * 判定顺序：非 HTTPS/本机回环 → 非安全上下文 → 无 WebAuthn API。
 * 先报传输层问题，因为「用 HTTPS 正式域名打开」是用户可立即执行的动作；
 * API 缺失时则只能换浏览器或改用密码/恢复码。
 *
 * @param input 浏览器环境事实。
 * @returns 预检结果；`reason` 只含用户可执行的下一步，不暴露底层异常。
 */
export function describePasskeyEnvironment(input: PasskeyEnvironmentInput): PasskeyEnvironment {
  const base = {
    secureContext: input.secureContext,
    httpsOrLocalhost: input.httpsOrLocalhost,
    hasPublicKeyCredential: input.hasPublicKeyCredential,
  };
  if (!input.httpsOrLocalhost) {
    return {
      ...base,
      ok: false,
      reason:
        "这个页面不是从正式网址打开的，浏览器不会弹出 Face ID。请用家庭的正式网址重新打开；也可以使用密码或恢复码登录。",
    };
  }
  if (!input.secureContext) {
    return {
      ...base,
      ok: false,
      reason:
        "当前访问方式不能用 Face ID。请用家庭的正式网址重新打开；也可以使用密码或恢复码登录。",
    };
  }
  if (!input.hasPublicKeyCredential) {
    return {
      ...base,
      ok: false,
      reason:
        "此浏览器不支持 Passkey（Face ID/指纹）。请改用新版 Safari 或 Chrome 打开；也可以使用密码或恢复码登录。",
    };
  }
  return { ...base, ok: true, reason: null };
}

/** 读取当前浏览器环境并做 Passkey 预检；服务端渲染/测试无 `window` 时按不可用处理。 */
export function passkeyEnvironment(): PasskeyEnvironment {
  if (typeof window === "undefined") {
    return describePasskeyEnvironment({
      secureContext: false,
      httpsOrLocalhost: false,
      hasPublicKeyCredential: false,
    });
  }
  const { protocol, hostname } = window.location;
  const httpsOrLocalhost =
    protocol === "https:" ||
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]";
  return describePasskeyEnvironment({
    secureContext: window.isSecureContext === true,
    httpsOrLocalhost,
    hasPublicKeyCredential: typeof window.PublicKeyCredential === "function",
  });
}

/** 注册 Passkey：选项来自 `POST /auth/register/begin`，结果原样返回 JSON。 */
export async function createPasskey(options: WebAuthnOptions) {
  return startRegistration({
    optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"],
  });
}

/** 登录 Passkey：选项来自 `POST /auth/passkey/begin`，结果原样返回 JSON。 */
export async function getPasskey(options: WebAuthnOptions) {
  return startAuthentication({
    optionsJSON: options as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"],
  });
}

/** 把 simplewebauthn 的强类型响应转为服务端接收的 JSON 记录。 */
export function credentialToRecord(credential: unknown): Record<string, unknown> {
  return credential as Record<string, unknown>;
}

/** Passkey 验证失败：页面据此展示恢复动作（重试/改密码/恢复码）。 */
export class PasskeyVerificationError extends Error {
  readonly failure: PasskeyFailure;

  constructor(failure: PasskeyFailure) {
    super(failure.message);
    this.name = "PasskeyVerificationError";
    this.failure = failure;
  }
}

/** 判断是否为 Passkey 验证失败（含恢复动作）。 */
export function isPasskeyVerificationError(error: unknown): error is PasskeyVerificationError {
  return error instanceof PasskeyVerificationError;
}

/**
 * 执行一次 WebAuthn 调用并把异常归一化为 {@link PasskeyVerificationError}。
 *
 * 只包裹认证器阶段；网络/服务端错误保持原样，由页面按错误码映射文案。
 */
export async function runPasskey<T>(action: () => Promise<T>): Promise<T> {
  if (!passkeySupported()) {
    throw new PasskeyVerificationError(describePasskeyFailure(new Error("unsupported")));
  }
  try {
    return await action();
  } catch (error) {
    if (error instanceof PasskeyVerificationError) throw error;
    throw new PasskeyVerificationError(describePasskeyFailure(error));
  }
}

/**
 * 在调用方手势内启动注册。
 *
 * 调用即同步进入 `navigator.credentials.create()`（第一个 await 之前），
 * 满足 Safari 对 WebAuthn「必须在用户手势内调用」的约束；返回的 Promise 已带
 * 归一化异常，调用方可以直接交给后续提交逻辑。
 */
export function startPasskeyRegistration(
  options: WebAuthnOptions,
): Promise<Record<string, unknown>> {
  return runPasskey(async () => credentialToRecord(await createPasskey(options)));
}

/**
 * 在调用方手势内启动登录断言。
 *
 * 与 {@link startPasskeyRegistration} 相同：调用即同步进入 `navigator.credentials.get()`，
 * 满足 Safari 对 WebAuthn「必须在用户手势内调用」的约束；挑战必须由页面预先取好，
 * 不能在点击处理器里先 `await begin`。
 */
export function startPasskeyAuthentication(
  options: WebAuthnOptions,
): Promise<Record<string, unknown>> {
  return runPasskey(async () => credentialToRecord(await getPasskey(options)));
}

/**
 * 归一化 WebAuthn/DOM 异常。
 *
 * 映射依据 05 §3.3 的失败路径表；未知异常按「验证未完成」处理并建议重试。
 */
export function describePasskeyFailure(error: unknown): PasskeyFailure {
  if (!passkeySupported()) {
    return {
      message: "此浏览器不支持 Face ID 登录，请使用密码或恢复码",
      recovery: "support",
      cause: error,
    };
  }
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotAllowedError":
        return {
          message: "已取消验证，或此设备没有可用的 Face ID 凭据",
          recovery: "retry",
          cause: error,
        };
      case "TimeoutError":
        return { message: "验证超时，请再试一次", recovery: "retry", cause: error };
      case "InvalidStateError":
        return {
          message: "这张凭据已失效，请用密码或恢复码登录",
          recovery: "recovery",
          cause: error,
        };
      case "SecurityError":
        return {
          message: "当前页面不允许使用 Face ID，请检查访问地址后重试",
          recovery: "support",
          cause: error,
        };
      case "AbortError":
        return { message: "已取消验证", recovery: "retry", cause: error };
      default:
        break;
    }
  }
  if (error instanceof Error && error.name === "AbortError") {
    return { message: "已取消验证", recovery: "retry", cause: error };
  }
  return { message: "验证没有完成，请重试", recovery: "retry", cause: error };
}
