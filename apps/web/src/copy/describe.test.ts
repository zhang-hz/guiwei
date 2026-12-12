/**
 * 术语字典测试：确保普通页面拿到的永远是用户语言，原始枚举/UA/版本标识不外泄。
 */
import { describe, expect, it } from "vitest";

import {
  describeCatalogStatus,
  describeDeviceKind,
  describeDeviceName,
  describeEndpoint,
  describeJobStatus,
  describeJobType,
  describeLoginMethod,
  describeModelRunStatus,
  describeModelWorkspaceStatus,
  describeReviewDecision,
  describeRevision,
  describeSiteVersion,
  describeUserAgent,
} from "./describe";

describe("登录方式/设备", () => {
  it("后端登录方式转用户语言，未知值给可解释兜底", () => {
    expect(describeLoginMethod("password")).toBe("密码登录");
    expect(describeLoginMethod("pair")).toBe("扫码登录（手机批准）");
    expect(describeLoginMethod("passkey")).toBe("Passkey 登录");
    expect(describeLoginMethod("recovery")).toBe("恢复码登录");
    expect(describeLoginMethod(null)).toContain("无法识别登录方式");
    expect(describeLoginMethod("future_method")).not.toBe("future_method");
  });

  it("设备类型与设备名永不直出原始 UA", () => {
    expect(describeDeviceKind("phone")).toBe("手机");
    expect(describeDeviceKind("desktop")).toBe("电脑");
    expect(describeDeviceKind("unknown")).toBe("其他设备");
    const rawUa =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
    const name = describeDeviceName(rawUa, rawUa);
    expect(name).toBe("Chrome · Windows");
    expect(name).not.toContain("Mozilla");
    expect(describeDeviceName(null, null)).toContain("无法识别的设备");
    expect(describeDeviceName("", "Mozilla/5.0")).not.toContain("Mozilla");
  });
});

describe("状态/任务/审查", () => {
  it("模型生成与工作区状态使用统一词", () => {
    expect(describeModelRunStatus("running")).toBe("生成中");
    expect(describeModelRunStatus("done")).toBe("已完成");
    expect(describeModelWorkspaceStatus("ready_for_confirmation")).toBe("等待确认");
    expect(describeModelRunStatus("weird")).toBe("状态未知");
  });

  it("目录/任务/审查状态不直出英文枚举", () => {
    expect(describeCatalogStatus("published")).toBe("已发布");
    expect(describeJobStatus("dead")).toBe("失败");
    expect(describeReviewDecision("changes_requested")).toBe("需要修改");
    expect(describeCatalogStatus("brand_new")).toBe("状态未知");
  });

  it("任务类型翻译为动作短语，未知值不暴露点号标识", () => {
    expect(describeJobType("clay.generate")).toBe("生成模型");
    expect(describeJobType("media.thumbnail")).toBe("生成缩略图");
    expect(describeJobType("vendor.new_task")).toBe("其他任务");
    expect(describeJobType("vendor.new_task")).not.toContain(".");
  });
});

describe("版本与端点", () => {
  it("revision 统一为「第 N 版」", () => {
    expect(describeRevision(1)).toBe("第 1 版");
    expect(describeRevision(12)).toBe("第 12 版");
    expect(describeRevision(null)).toBe("版本未知");
    expect(describeRevision(0)).toBe("版本未知");
  });

  it("站点版本识别语义化/本地构建/发布形态，不回显长标识", () => {
    expect(describeSiteVersion("2.3.4")).toBe("v2.3.4");
    expect(describeSiteVersion("v1.9.0")).toBe("v1.9.0");
    expect(describeSiteVersion("local-abcdef123456-cdn")).toBe("本地构建 · abcdef1");
    expect(describeSiteVersion("release-2026.11")).toBe("发布 2026.11");
    expect(describeSiteVersion("r3")).toBe("第 3 版");
    expect(describeSiteVersion("")).toBe("版本未知");
    expect(describeSiteVersion("some-opaque-id")).toBe("自定义版本");
  });

  it("端点映射到人话动作，未知路径不回显原始 path", () => {
    expect(describeEndpoint("GET", "/api/v1/auth/session")).toBe("读取登录状态");
    expect(describeEndpoint("POST", "/api/v1/clay/model-runs/abc/confirm")).toBe("生成模型");
    expect(describeEndpoint("GET", "/api/v1/unknown/resource")).toBe("读取数据");
    expect(describeEndpoint("DELETE", "/api/v1/unknown")).toBe("删除数据");
    expect(describeEndpoint(null, null)).toBe("读取数据");
    expect(describeEndpoint("GET", "/api/v1/unknown/resource")).not.toContain("/api/");
  });

  it("UA 摘要与共享纯函数一致", () => {
    expect(describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1")).toContain(
      "Safari",
    );
    expect(describeUserAgent(null)).toBe("未知设备");
  });
});
