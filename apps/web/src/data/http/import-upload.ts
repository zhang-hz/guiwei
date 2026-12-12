/**
 * 导入 CSV 内容的原始字节流写入（`PUT /admin/items/import/uploads/:id/content`）。
 *
 * 职责：把本地文件以 `text/csv` 字节流写入已创建的上传会话，并在浏览器中报告进度、
 * 支持取消；解析成功响应为 `AdminImportUploadCompleteResponse`。
 *
 * 边界：
 * - 不创建会话、不登记媒体文件、不做 CSRF 之外的鉴权：会话由 `POST …/uploads` 创建，
 *   服务端按会话归属校验；本函数只负责内容传输；
 * - 不走 JSON HTTP 客户端：内容端点是原始字节流（`text/csv`），JSON 客户端的
 *   请求体/错误解析不适用；错误仍复用共享 `AppError` 形状；
 * - 进度不可得（XHR 不可用或服务端未给长度）时按 0/总量报告，界面按「已上传字节」展示；
 * - 取消通过 `AbortSignal` 触发；取消不会删除会话，调用方用 `abortImportUpload` 显式取消。
 */
import { API_HEADERS } from "@guiwei/shared/http";
import type { AdminImportUploadCompleteResponse } from "@guiwei/shared";

import { AppError, appErrorFromNetwork, appErrorFromParse, appErrorFromProblem } from "./app-error";

/** 内容写入参数。 */
export interface ImportContentUploadOptions {
  /** 上传进度（已发送字节 / 总字节；总字节未知时为 0）。 */
  onProgress?: (loaded: number, total: number) => void;
  /** 取消信号；中止后 Promise 以 AbortError 拒绝。 */
  signal?: AbortSignal;
  /** 请求关联 id（审计链路）；缺省由 XHR 层不发送。 */
  requestId?: string;
}

/** 内容写入函数签名；HTTP 与预览数据源都实现为同一形状。 */
export type ImportContentWriter = (
  contentUrl: string,
  content: Blob,
  options?: ImportContentUploadOptions,
) => Promise<AdminImportUploadCompleteResponse>;

/** XHR 上传错误时读取响应体（Problem+JSON 或纯文本）。 */
function parseXhrError(request: XMLHttpRequest, requestId?: string): AppError {
  const contentType = request.getResponseHeader("Content-Type") ?? "";
  const headerRequestId =
    request.getResponseHeader(API_HEADERS.requestId) ?? requestId ?? undefined;
  const body: unknown = request.responseText;
  if (contentType.includes("json") && typeof body === "string" && body.trim().length > 0) {
    try {
      const payload: unknown = JSON.parse(body);
      if (payload && typeof payload === "object") {
        return appErrorFromProblem(payload, request.status, headerRequestId);
      }
    } catch {
      // 非法 JSON 按纯文本处理，避免把解析错误当成业务错误。
    }
  }
  return new AppError({
    code: request.status === 0 ? "INTERNAL" : "VALIDATION_FAILED",
    status: request.status,
    title: request.status === 0 ? "网络连接失败" : "上传没有完成",
    detail: typeof body === "string" && body.trim().length > 0 ? body.slice(0, 300) : undefined,
    requestId: headerRequestId,
  });
}

/**
 * 创建真实内容写入器（浏览器 XHR；缺失 XHR 时回退 fetch 但无进度）。
 *
 * @returns 可注入 `AdminApi.importContentWriter` 的写入函数。
 */
export function createImportContentWriter(): ImportContentWriter {
  return async (contentUrl, content, options = {}) => {
    if (typeof XMLHttpRequest === "undefined") {
      // SSR/测试环境：无进度，语义与浏览器一致（失败抛 AppError）。
      try {
        const response = await fetch(contentUrl, {
          method: "PUT",
          credentials: "include",
          headers: {
            "Content-Type": "text/csv",
            ...(options.requestId ? { [API_HEADERS.requestId]: options.requestId } : {}),
          },
          body: content,
          signal: options.signal,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          if (payload && typeof payload === "object") {
            return Promise.reject(appErrorFromProblem(payload, response.status));
          }
          throw new AppError({ code: "INTERNAL", status: response.status, title: "上传没有完成" });
        }
        options.onProgress?.(content.size, content.size);
        return payload as AdminImportUploadCompleteResponse;
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw appErrorFromNetwork(error);
      }
    }

    return new Promise<AdminImportUploadCompleteResponse>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("PUT", contentUrl, true);
      request.withCredentials = true;
      request.setRequestHeader("Content-Type", "text/csv");
      request.setRequestHeader("Accept", "application/json");
      if (options.requestId) request.setRequestHeader(API_HEADERS.requestId, options.requestId);

      const onAbort = () => request.abort();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      const cleanup = () => {
        options.signal?.removeEventListener("abort", onAbort);
      };

      request.upload.onprogress = (event) => {
        if (event.lengthComputable) options.onProgress?.(event.loaded, event.total);
        else options.onProgress?.(event.loaded, 0);
      };
      request.onload = () => {
        cleanup();
        if (request.status >= 200 && request.status < 300) {
          options.onProgress?.(content.size, content.size);
          try {
            const payload: unknown = JSON.parse(request.responseText);
            resolve(payload as AdminImportUploadCompleteResponse);
          } catch (error) {
            reject(appErrorFromParse(error, request.getResponseHeader(API_HEADERS.requestId) ?? undefined));
          }
          return;
        }
        reject(parseXhrError(request, options.requestId));
      };
      request.onerror = () => {
        cleanup();
        reject(appErrorFromNetwork(new Error("上传连接失败")));
      };
      request.onabort = () => {
        cleanup();
        const error = new Error("上传已取消");
        error.name = "AbortError";
        reject(error);
      };
      request.ontimeout = () => {
        cleanup();
        reject(appErrorFromNetwork(new Error("上传超时"), { timeout: true }));
      };
      request.send(content);
    });
  };
}
