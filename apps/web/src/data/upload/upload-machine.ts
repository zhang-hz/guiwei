/**
 * 上传会话状态机（纯函数）。
 *
 * 权威依据：`docs/architecture/implementation/frontend.md` §10.3。
 * 状态链：idle → selecting → creating → uploading → completing → processing → done；
 * 任一步失败进入 failed（可重试同一会话），用户取消进入 canceled。
 *
 * 约束：状态迁移只由显式事件驱动，UI 不从状态字符串自行推断下一步；
 * 进度是展示值（0–1），成功与否以 `done`/`failed` 为准。
 */
import type { CreateUploadRequest } from "@guiwei/shared";

/** 上传用途取值（共享契约白名单）。 */
export type UploadKind = CreateUploadRequest["kind"];

/** 上传会话状态。 */
export type UploadStatus =
  | "idle"
  | "selecting"
  | "creating"
  | "uploading"
  | "completing"
  | "processing"
  | "done"
  | "failed"
  | "canceled";

/** 允许的迁移表；新增状态必须同步扩展本表并由测试覆盖。 */
export const UPLOAD_TRANSITIONS: Readonly<Record<UploadStatus, readonly UploadStatus[]>> = {
  idle: ["selecting", "canceled"],
  selecting: ["creating", "failed", "canceled"],
  creating: ["uploading", "failed", "canceled"],
  uploading: ["completing", "failed", "canceled"],
  completing: ["processing", "done", "failed"],
  processing: ["done", "failed"],
  done: [],
  failed: ["creating", "selecting", "canceled"],
  canceled: [],
};

/** 上传会话条目：本地 id + 服务端会话字段 + 展示进度。 */
export interface UploadTask {
  /** 客户端本地 id（同一页面内稳定，用于列表 key 与并发控制）。 */
  localId: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  kind: UploadKind;
  status: UploadStatus;
  /** 0–1 的展示进度；服务端处理阶段不增加。 */
  progress: number;
  /** 服务端会话 id（creating 成功后写入）。 */
  uploadId?: string;
  /** 服务端内容上传地址。 */
  contentUrl?: string;
  /** 完成后拿到的文件 id。 */
  fileId?: string;
  /** 完成后的派生资产引用（缩略图等）。 */
  derivatives?: unknown;
  /** 失败原因；仅 failed 态有意义。 */
  error?: { code: string; message: string };
}

/** 上传事件；由 {@link reduceUploadTask} 消费。 */
export type UploadEvent =
  | { type: "select"; fileName: string; mime: string; sizeBytes: number; kind: UploadKind }
  | { type: "precheck-failed"; code: string; message: string }
  | { type: "creating" }
  | { type: "session-created"; uploadId: string; contentUrl: string }
  | { type: "progress"; receivedBytes: number }
  | { type: "content-written" }
  | { type: "completed"; fileId: string; derivatives?: unknown }
  | { type: "failed"; code: string; message: string }
  | { type: "cancel" }
  | { type: "reset" };

/** 判断迁移是否合法；非法迁移由调用方忽略并记录，不进入新状态。 */
export function canTransition(from: UploadStatus, to: UploadStatus): boolean {
  return UPLOAD_TRANSITIONS[from].includes(to);
}

/** 生成空闲任务（未选择文件）。 */
export function createUploadTask(localId: string): UploadTask {
  return {
    localId,
    fileName: "",
    mime: "",
    sizeBytes: 0,
    kind: "item_photo",
    status: "idle",
    progress: 0,
  };
}

/**
 * 推进上传任务状态。
 *
 * 非法迁移返回原任务（不抛错）：网络回调可能乱序到达，丢弃过期事件比中断会话更安全。
 * `reset` 是显式回到 idle 的唯一入口，用于重新选择文件。
 */
export function reduceUploadTask(task: UploadTask, event: UploadEvent): UploadTask {
  switch (event.type) {
    case "select": {
      const next: UploadTask = {
        ...task,
        fileName: event.fileName,
        mime: event.mime,
        sizeBytes: event.sizeBytes,
        kind: event.kind,
        status: "selecting",
        progress: 0,
        error: undefined,
      };
      return canTransition(task.status, "selecting") || task.status === "idle" ? next : task;
    }
    case "precheck-failed":
      if (!canTransition(task.status, "failed")) return task;
      return { ...task, status: "failed", error: { code: event.code, message: event.message } };
    case "creating":
      if (!canTransition(task.status, "creating")) return task;
      return { ...task, status: "creating" };
    case "session-created":
      if (!canTransition(task.status, "uploading")) return task;
      return {
        ...task,
        uploadId: event.uploadId,
        contentUrl: event.contentUrl,
        status: "uploading",
      };
    case "progress": {
      if (task.status !== "uploading" || task.sizeBytes <= 0) return task;
      const ratio = Math.min(1, event.receivedBytes / task.sizeBytes);
      return { ...task, progress: ratio };
    }
    case "content-written":
      if (!canTransition(task.status, "completing")) return task;
      return { ...task, status: "completing", progress: 1 };
    case "completed":
      if (!canTransition(task.status, "done")) return task;
      return {
        ...task,
        status: "done",
        progress: 1,
        fileId: event.fileId,
        derivatives: event.derivatives,
      };
    case "failed":
      if (task.status === "done" || task.status === "canceled") return task;
      return { ...task, status: "failed", error: { code: event.code, message: event.message } };
    case "cancel":
      if (task.status === "done" || task.status === "canceled") return task;
      return { ...task, status: "canceled" };
    case "reset":
      return createUploadTask(task.localId);
    default:
      return task;
  }
}
