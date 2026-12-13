import { describe, expect, it } from "vitest";

import { describePasskeyEnvironment } from "./webauthn";

describe("Passkey 环境预检", () => {
  it("HTTPS/安全上下文/PublicKeyCredential 全部具备才可用", () => {
    const env = describePasskeyEnvironment({
      secureContext: true,
      httpsOrLocalhost: true,
      hasPublicKeyCredential: true,
    });
    expect(env.ok).toBe(true);
    expect(env.reason).toBeNull();
  });

  it("非正式网址先给出可执行的换用提示", () => {
    const env = describePasskeyEnvironment({
      secureContext: false,
      httpsOrLocalhost: false,
      hasPublicKeyCredential: true,
    });
    expect(env.ok).toBe(false);
    expect(env.reason).toContain("正式网址");
    expect(env.reason).toContain("密码或恢复码");
  });

  it("安全连接不可用时只给用户下一步，不暴露浏览器术语", () => {
    const env = describePasskeyEnvironment({
      secureContext: false,
      httpsOrLocalhost: true,
      hasPublicKeyCredential: true,
    });
    expect(env.ok).toBe(false);
    expect(env.reason).toContain("Face ID");
    expect(env.reason).not.toContain("安全上下文");
  });

  it("浏览器没有 PublicKeyCredential 时提示换浏览器", () => {
    const env = describePasskeyEnvironment({
      secureContext: true,
      httpsOrLocalhost: true,
      hasPublicKeyCredential: false,
    });
    expect(env.ok).toBe(false);
    expect(env.reason).toContain("不支持 Passkey");
    expect(env.reason).toContain("Safari");
  });
});
