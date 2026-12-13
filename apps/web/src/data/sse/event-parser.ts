/**
 * SSE 帧解析器（纯函数）。
 *
 * 权威依据：`data-and-api.md` §6.9 与 `frontend.md` §6.5：事件类型只有 progress/done/error，
 * 心跳是注释行 `: ping`；`id` 为 `job_events.seq`，用于 `Last-Event-ID` 续传。
 *
 * 实现要点：网络分块不保证按行到达，解析器按行缓冲；只在空行时分发事件；
 * 多行 `data:` 以换行拼接；注释行（心跳）不产生事件。解析器不建立连接、不管理重连。
 */

/** 单个 SSE 帧。 */
export interface SseFrame {
  /** 事件名；缺省为 `message`。 */
  event: string;
  /** 事件 id（可选）。 */
  id?: string;
  /** 数据体（多行 data 以 `\n` 拼接）。 */
  data: string;
  /** 服务端建议的重连间隔（毫秒）；收到时更新。 */
  retry?: number;
}

export class SseParser {
  private buffer = "";
  private readonly eventName: string[] = [];
  private readonly dataLines: string[] = [];
  private lastEventId: string | undefined;
  private retryMs: number | undefined;

  /**
   * 输入一个网络分块，返回其中已完整成帧的事件。
   *
   * @param chunk 解码后的文本分块（可含任意换行组合）。
   */
  push(chunk: string): SseFrame[] {
    this.buffer += chunk;
    const frames: SseFrame[] = [];
    for (;;) {
      const lineEnd = findLineEnd(this.buffer);
      if (lineEnd < 0) break;
      const line = this.buffer.slice(0, lineEnd);
      this.buffer = this.buffer.slice(lineEnd + (this.buffer[lineEnd] === "\r" ? 2 : 1));
      const frame = this.consumeLine(line);
      if (frame) frames.push(frame);
    }
    return frames;
  }

  /** 连接结束时冲刷缓冲区：无空行结尾的最后一帧按规范丢弃，不猜测半帧。 */
  flush(): SseFrame[] {
    this.buffer = "";
    this.eventName.length = 0;
    this.dataLines.length = 0;
    return [];
  }

  private consumeLine(line: string): SseFrame | null {
    if (line.length === 0) return this.dispatch();
    if (line.startsWith(":")) return null; // 注释/心跳
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    switch (field) {
      case "event":
        this.eventName.push(value);
        return null;
      case "data":
        this.dataLines.push(value);
        return null;
      case "id":
        this.lastEventId = value;
        return null;
      case "retry": {
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed >= 0) this.retryMs = parsed;
        return null;
      }
      default:
        return null;
    }
  }

  private dispatch(): SseFrame | null {
    if (this.dataLines.length === 0 && this.eventName.length === 0) return null;
    const frame: SseFrame = {
      event: this.eventName[this.eventName.length - 1] ?? "message",
      data: this.dataLines.join("\n"),
    };
    if (this.lastEventId !== undefined) frame.id = this.lastEventId;
    if (this.retryMs !== undefined) frame.retry = this.retryMs;
    this.eventName.length = 0;
    this.dataLines.length = 0;
    return frame;
  }
}

/** 查找下一个行结束位置（`\n` 或 `\r\n` 中的 `\r`）；不存在返回 -1。 */
function findLineEnd(buffer: string): number {
  for (let index = 0; index < buffer.length; index += 1) {
    const char = buffer[index];
    if (char === "\n" || char === "\r") return index;
  }
  return -1;
}
