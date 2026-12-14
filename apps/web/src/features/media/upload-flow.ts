/**
 * 物品照片上传编排（feature 层唯一上传入口）。
 *
 * 职责：把 `data/upload` 的会话状态机包装成页面可消费的结果——本地预检、创建会话、
 * 写入字节（带进度）、完成上传；失败时保留已创建的会话，页面可用同一个任务重试。
 *
 * 约束：
 * - 页面不直接构造 `UploadClient`，也不接触上传协议字段；
 * - 失败返回结构化结果而不是抛异常，上传是可恢复流程；
 * - 重试复用同一会话（`uploadId` / `contentUrl`）时，先把任务视图恢复到 `uploading`：
 *   `UploadClient` 的续传路径不会重发 `creating`/`uploading` 事件，失败态直接写内容
 *   会被状态机丢弃；没有会话的失败则从头开始，避免用默认 MIME 误建会话；
 * - 客户端不限制上传总时长：仅在内容写入阶段按「无进度」计时，进度事件重置计时器；
 *   上传会话自身的 1 小时 TTL 仍由服务端裁决；
 * - 上传取消单独标记，页面不应把取消当作错误提示。
 */
import {
  createUploadTask,
  createXhrContentWriter,
  precheckUploadFile,
  reduceUploadTask,
  UploadClient,
  type DataSource,
  type MediaApi,
  type UploadContentWriter,
  type UploadTask,
} from "../../data/index";

/** 上传失败的稳定错误码与可读原因。 */
export interface PhotoUploadError {
  code: string;
  message: string;
}

/** 一次照片上传的结果：成功带 fileId，失败带可重试任务与原因。 */
export type PhotoUploadResult =
  | { ok: true; fileId: string; task: UploadTask }
  | { ok: false; task: UploadTask; error: PhotoUploadError; canceled: boolean };

/** 内容写入的默认无进度超时（毫秒）；覆盖「会话已创建但内容写入永远不返回」的挂起场景。 */
export const DEFAULT_UPLOAD_IDLE_TIMEOUT_MS = 60_000;

/** 上传选项：`resumeFrom` 为重试入口，`onTaskChange` 用于进度展示。 */
export interface PhotoUploadOptions {
  /** 客户端本地任务 id；同一文件的重试应复用。 */
  localId?: string;
  /** 上一次失败的任务（含会话时续传）。 */
  resumeFrom?: UploadTask;
  signal?: AbortSignal;
  onTaskChange?: (task: UploadTask) => void;
  /**
   * 内容写入的无进度超时（毫秒）；默认 60 秒，`0` 关闭。
   *
   * 它不是总时长上限：内容传输持续有进度时不会超时；创建会话与完成校验使用各自请求超时。
   */
  timeoutMs?: number;
}

/** 照片上传器：页面按数据源创建一次，复用其中的 UploadClient。 */
export interface PhotoUploader {
  upload(file: File, options?: PhotoUploadOptions): Promise<PhotoUploadResult>;
}

/** 无会话的失败任务不能作为续传起点：重新走预检与创建会话。 */
function resumableTask(task: UploadTask | undefined): UploadTask | undefined {
  if (!task?.uploadId || !task.contentUrl) return undefined;
  return { ...task, status: "uploading", progress: 0, error: undefined };
}

/** 生成本地任务 id；仅用于同一页面内的进度与重试关联。 */
function createLocalId(): string {
  return `item-photo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 创建照片上传器。
 *
 * @param media 数据源的媒体上传分组。
 * @param writer 字节写入器；浏览器默认 XHR，测试可注入假实现。
 */
export function createPhotoUploader(
  media: MediaApi,
  writer: UploadContentWriter = createXhrContentWriter(),
): PhotoUploader {
  const client = new UploadClient(media, writer);
  return {
    async upload(file, options = {}) {
      const localId = options.localId ?? createLocalId();
      const precheck = precheckUploadFile({
        fileName: file.name,
        mime: file.type,
        sizeBytes: file.size,
        kind: "item_photo",
      });
      if (!precheck.ok) {
        let task = createUploadTask(localId);
        task = reduceUploadTask(task, {
          type: "select",
          fileName: file.name,
          mime: file.type,
          sizeBytes: file.size,
          kind: "item_photo",
        });
        task = reduceUploadTask(task, {
          type: "precheck-failed",
          code: precheck.code,
          message: precheck.message,
        });
        return {
          ok: false,
          task,
          error: { code: precheck.code, message: precheck.message },
          canceled: false,
        };
      }

      // 上传状态机自身不设超时。这里只用独立 AbortController 监测内容写入的无进度挂起：
      // 不限制总时长，进度事件会重置计时；超时后把任务归一为可续传的 failed。
      const controller = new AbortController();
      const forwardAbort = () => controller.abort();
      if (options.signal?.aborted) controller.abort();
      else options.signal?.addEventListener("abort", forwardAbort, { once: true });
      let timedOut = false;
      const timeoutMs = options.timeoutMs ?? DEFAULT_UPLOAD_IDLE_TIMEOUT_MS;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const clearIdleTimer = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      };
      const armIdleTimer = () => {
        clearIdleTimer();
        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs);
        }
      };
      let task: UploadTask;
      try {
        // 续传路径不会先发出 creating/uploading 事件；先起表，正常流程的首个事件会按阶段重置/停表。
        armIdleTimer();
        task = await client.upload(
          {
            fileName: file.name,
            mime: precheck.mime,
            sizeBytes: file.size,
            data: file,
          },
          {
            kind: "item_photo",
            localId,
            resumeFrom: resumableTask(options.resumeFrom),
            signal: controller.signal,
            onTaskChange: (next) => {
              // 只有内容写入阶段存在无进度挂起风险；创建、完成校验与处理阶段由各自请求超时约束。
              if (next.status === "uploading") armIdleTimer();
              else clearIdleTimer();
              options.onTaskChange?.(next);
            },
          },
        );
      } finally {
        clearIdleTimer();
        options.signal?.removeEventListener("abort", forwardAbort);
      }

      if (timedOut && task.status !== "done") {
        const seconds = Math.max(1, Math.round(timeoutMs / 1000));
        const timeoutTask: UploadTask = {
          ...task,
          status: "failed",
          error: {
            code: "UPLOAD_TIMEOUT",
            message: `上传超时（${seconds} 秒无进度），请检查网络后重试。`,
          },
        };
        return {
          ok: false,
          task: timeoutTask,
          error: timeoutTask.error ?? { code: "UPLOAD_TIMEOUT", message: "上传超时，请重试。" },
          canceled: false,
        };
      }

      if (task.status === "done" && task.fileId) {
        return { ok: true, fileId: task.fileId, task };
      }
      return {
        ok: false,
        task,
        error:
          task.error ?? {
            code: "INTERNAL",
            message: task.status === "canceled" ? "上传已取消" : "上传未完成，请重试。",
          },
        canceled: task.status === "canceled",
      };
    },
  };
}

/**
 * 一次性照片上传便捷入口。
 *
 * 页面若连续上传多张照片，应复用 {@link createPhotoUploader}，避免每次新建客户端；
 * 本函数面向单文件的一次性调用。
 */
export async function uploadPhoto(
  dataSource: Pick<DataSource, "media">,
  file: File,
  options: PhotoUploadOptions = {},
): Promise<PhotoUploadResult> {
  return createPhotoUploader(dataSource.media).upload(file, options);
}
