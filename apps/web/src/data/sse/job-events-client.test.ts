import { describe, expect, it } from "vitest";

import type { FetchLike } from "../http/types";
import { JobEventsClient, type JobEvent } from "./job-events-client";

/** 构造一次性 SSE 流响应。 */
function streamResponse(text: string, status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

/** 收集事件直到终态或超时。 */
function collect(
  client: JobEventsClient,
  jobId: string,
): { events: JobEvent[]; finished: Promise<JobEvent[]>; stop: () => void } {
  const events: JobEvent[] = [];
  let stop: () => void = () => undefined;
  const finished = new Promise<JobEvent[]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("事件流未在预期时间内结束")), 2000);
    stop = client.subscribe(jobId, {
      onEvent: (event) => {
        events.push(event);
        if (event.type === "done" || event.type === "error") {
          clearTimeout(timer);
          resolve(events);
        }
      },
    });
  });
  return { events, finished, stop };
}

describe("JobEventsClient", () => {
  it("解析 SSE 并消费到终态", async () => {
    const fetchImpl: FetchLike = async () =>
      streamResponse(
        [
          'event: progress\nid: 1\ndata: {"jobId":"job_1","status":"running","stage":"rendering","progress":40}\n\n',
          'event: done\nid: 2\ndata: {"jobId":"job_1","status":"done","stage":"done","progress":100}\n\n',
        ].join(""),
      );
    const client = new JobEventsClient({ fetchImpl, sleep: async () => undefined });
    const { finished, stop } = collect(client, "job_1");
    const events = await finished;
    stop();

    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe("progress");
    expect(events[1]?.type).toBe("done");
  });

  it("SSE 不可用时降级为轮询直到终态", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new TypeError("network down");
    };
    const polled: string[] = [];
    const client = new JobEventsClient({
      fetchImpl,
      sleep: async () => undefined,
      maxReconnects: 0,
      poller: {
        poll: async (jobId) => {
          polled.push(jobId);
          const done = polled.length >= 2;
          return {
            job: {
              id: jobId,
              status: done ? "done" : "running",
              stage: done ? "done" : "rendering",
              progress: done ? 100 : 50,
            },
          } as never;
        },
      },
    });
    const { finished, stop } = collect(client, "job_2");
    const events = await finished;
    stop();

    expect(events[0]?.type).toBe("progress");
    expect(events[events.length - 1]?.type).toBe("done");
    expect(polled).toEqual(["job_2", "job_2"]);
  });

  it("取消订阅后不再产生事件", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: progress\ndata: {"jobId":"job_3","status":"running","stage":"rendering","progress":10}\n\n',
          ),
        );
      },
    });
    const fetchImpl: FetchLike = async () =>
      new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    const client = new JobEventsClient({ fetchImpl, sleep: async () => undefined });
    const events: JobEvent[] = [];
    const stop = client.subscribe("job_3", { onEvent: (event) => events.push(event) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events.length).toBeLessThanOrEqual(1);
  });
});
