/**
 * 浏览器内容写入器（XHR 流式上传）。
 *
 * 选择 XHR 而非 fetch：首版需要在浏览器展示真实上传进度（`xhr.upload.onprogress`），
 * fetch 的请求体进度在 Safari 中不可用。约束：
 * - Content-Type 固定 `application/octet-stream`，大小必须与会话声明一致；
 * - 支持 AbortSignal 取消；取消以 AbortError 结束，由上传编排识别为 canceled；
 * - 网络失败归一为 `AppError`（status=0），界面显示失败原因并允许重试同一会话。
 */
import { appErrorFromNetwork, appErrorFromProblem } from "../http/app-error";
import type { UploadContentWriter } from "./upload-client";

/** 创建浏览器内容写入器；仅浏览器运行时可用，数据层测试注入假实现。 */
export function createXhrContentWriter(): UploadContentWriter {
  return {
    write({ url, data, onProgress, signal }) {
      return new Promise<void>((resolve, reject) => {
        if (typeof XMLHttpRequest === "undefined") {
          reject(appErrorFromNetwork(new Error("当前环境不支持 XHR 上传")));
          return;
        }
        const request = new XMLHttpRequest();
        request.open("PUT", url, true);
        request.setRequestHeader("Content-Type", "application/octet-stream");
        request.withCredentials = true;

        const onAbortSignal = () => request.abort();
        if (signal?.aborted) {
          reject(new DOMException("上传已取消", "AbortError"));
          return;
        }
        signal?.addEventListener("abort", onAbortSignal, { once: true });

        const finish = (callback: () => void) => {
          signal?.removeEventListener("abort", onAbortSignal);
          callback();
        };

        request.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress?.(event.loaded);
        };
        request.onload = () => {
          finish(() => {
            if (request.status >= 200 && request.status < 300) {
              resolve();
              return;
            }
            let payload: unknown = null;
            try {
              payload = JSON.parse(request.responseText) as unknown;
            } catch {
              payload = null;
            }
            reject(appErrorFromProblem(payload, request.status));
          });
        };
        request.onerror = () => {
          finish(() => reject(appErrorFromNetwork(new Error("上传网络中断"))));
        };
        request.ontimeout = () => {
          finish(() => reject(appErrorFromNetwork(new Error("上传超时"), { timeout: true })));
        };
        request.onabort = () => {
          finish(() => reject(new DOMException("上传已取消", "AbortError")));
        };
        request.send(data);
      });
    },
  };
}
