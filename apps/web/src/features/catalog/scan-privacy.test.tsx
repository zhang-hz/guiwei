import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { ScanPrivacyNote } from "./ScanPrivacyNote";
import {
  SCAN_PRIVACY_STORAGE_KEY,
  readScanPrivacyDismissed,
  writeScanPrivacyDismissed,
  type PrivacyStorage,
} from "./scan-privacy";

/** 内存 Storage：只实现脚注用到的两个方法。 */
function createStorage(initial: Record<string, string> = {}): PrivacyStorage & {
  values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("扫码隐私脚注持久化", () => {
  it("默认未关闭；关闭后写入本地偏好并可再次读到", () => {
    const storage = createStorage();
    expect(readScanPrivacyDismissed(storage)).toBe(false);
    writeScanPrivacyDismissed(storage);
    expect(storage.values.get(SCAN_PRIVACY_STORAGE_KEY)).toBe("1");
    expect(readScanPrivacyDismissed(storage)).toBe(true);
  });

  it("存储缺失/抛错时按未关闭处理，不影响扫码", () => {
    expect(readScanPrivacyDismissed(null)).toBe(false);
    const broken: PrivacyStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readScanPrivacyDismissed(broken)).toBe(false);
    expect(() => writeScanPrivacyDismissed(broken)).not.toThrow();
    expect(() => writeScanPrivacyDismissed(null)).not.toThrow();
  });
});

describe("扫码隐私脚注视图", () => {
  it("未关闭时展示 FR-605 文案与关闭按钮", () => {
    const html = renderToStaticMarkup(
      <ScanPrivacyNote onDismiss={vi.fn()} />
    );
    expect(html).toContain('data-testid="scan-privacy-note"');
    expect(html).toContain("条码查询可关闭；照片不上传商品目录");
    expect(html).toContain('data-testid="scan-privacy-dismiss"');
    expect(html).toContain('aria-label="关闭隐私提示"');
  });

  it("已关闭时不渲染节点", () => {
    expect(renderToStaticMarkup(<ScanPrivacyNote dismissed />)).toBe("");
  });
});
