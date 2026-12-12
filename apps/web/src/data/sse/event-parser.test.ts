import { describe, expect, it } from "vitest";

import { SseParser } from "./event-parser";

describe("SseParser", () => {
  it("解析基础帧并忽略心跳注释", () => {
    const parser = new SseParser();
    const frames = parser.push(
      ': ping\nevent: progress\nid: 43\ndata: {"progress":72}\n\nevent: done\nid: 57\ndata: {"status":"done"}\n\n',
    );
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({
      event: "progress",
      id: "43",
      data: '{"progress":72}',
    });
    expect(frames[1]?.event).toBe("done");
    expect(frames[1]?.id).toBe("57");
  });

  it("跨分块行缓冲：半帧不提前分发", () => {
    const parser = new SseParser();
    expect(parser.push("event: progress\ndata: {\"pro")).toHaveLength(0);
    const frames = parser.push('gress":10}\n\n');
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toBe('{"progress":10}');
  });

  it("多行 data 以换行拼接，CRLF 兼容", () => {
    const parser = new SseParser();
    const frames = parser.push("event: progress\r\ndata: line1\r\ndata: line2\r\n\r\n");
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toBe("line1\nline2");
  });

  it("缺省事件名为 message，retry 字段回传", () => {
    const parser = new SseParser();
    const frames = parser.push("retry: 3000\ndata: hello\n\n");
    expect(frames[0]?.event).toBe("message");
    expect(frames[0]?.retry).toBe(3000);
  });

  it("flush 丢弃不完整帧", () => {
    const parser = new SseParser();
    expect(parser.push("event: progress\ndata: {")).toHaveLength(0);
    expect(parser.flush()).toEqual([]);
    expect(parser.push("event: done\ndata: {}\n\n")).toHaveLength(1);
  });
});
