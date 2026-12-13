import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import {
  extractInviteToken,
  InviteForm,
  PasswordForm,
  RecoveryCodesPanel,
} from "./AuthForms";

describe("认证表单组件", () => {
  it("密码表单渲染字段、错误与禁用态", () => {
    const html = renderToStaticMarkup(
      <PasswordForm busy error="登录标识或密码不正确" onSubmit={() => undefined} onBack={() => undefined} onRecovery={() => undefined} />,
    );
    expect(html).toContain("登录标识");
    expect(html).toContain("密码");
    expect(html).toContain("登录标识或密码不正确");
    expect(html).toContain('disabled=""');
    expect(html).toContain("aria-invalid");
  });

  it("恢复码展示 10 组并提供保存动作", () => {
    const codes = Array.from({ length: 10 }, (_, index) => `CODE${index}`);
    const html = renderToStaticMarkup(
      <RecoveryCodesPanel codes={codes} onDone={() => undefined} />,
    );
    expect(html).toContain("CODE0");
    expect(html).toContain("CODE9");
    expect(html).toContain("我已保存，继续");
    expect(html).toContain("只显示这一次");
  });

  it("受邀加入复用已有会话时只渲染确认加入", () => {
    const html = renderToStaticMarkup(
      <InviteForm
        preview={{
          familyName: "林家的小窝",
          role: "editor",
          valid: true,
          reason: null,
          expiresAt: "2099-01-01T00:00:00Z",
          inviterName: "林太",
        }}
        busy={false}
        existingSession
        onSubmit={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(html).toContain("林家的小窝");
    expect(html).toContain("你已经登录");
    expect(html).not.toContain("你的称呼");
  });
});

describe("邀请链接解析", () => {
  it("完整链接提取 token，普通邀请码直接接受", () => {
    expect(extractInviteToken("https://ab.invalid/join/abcDEF1234567890")).toBe("abcDEF1234567890");
    expect(extractInviteToken("abcDEF1234567890")).toBe("abcDEF1234567890");
  });

  it("非法输入返回 null，不误判外部地址", () => {
    expect(extractInviteToken("https://ab.invalid/items/1")).toBeNull();
    expect(extractInviteToken("short")).toBeNull();
    expect(extractInviteToken("")).toBeNull();
  });
});
