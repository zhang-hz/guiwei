/**
 * 模型生成表单：参考照片 + 模型名称 + 可选生成要求 → 一次提交完成模型、生成与运行启动。
 *
 * 职责：收集生成所需的最小输入（参考照片 ≤4 张、名称必填、文字要求可选），把上传完成的
 * `fileId` 与名称/要求交给页面编排；上传进度/失败就地展示，不影响已完成的其他照片。
 *
 * 边界：不创建模型、不创建生成目标、不启动运行（页面经 `useStartGeneration` 编排）；
 * 不实现运行面板与确认发布（在模型库）；参考照片只用于内容链生产，不提供 GLB/扫描等外部网格入口。
 *
 * 依赖方向：`features/model-library/reference-upload`（上传编排）、`data/index`、共享原语；
 * 禁止依赖页面。
 *
 * 关键不变量：
 * - 名称必填；生成要求可留空，编排层以模型名称兜底为 `instruction`；
 * - 上传中或提交中不能提交；照片失败只影响该张；
 * - 提交失败保留表单与已上传参考照片。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ModelLibraryScope } from "@guiwei/shared";

import { Input, Textarea } from "../../../components/fields";
import { FormField } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { useDataSource, createXhrContentWriter } from "../../../data/index";
import type { UploadStatus, UploadTask } from "../../../data/index";
import styles from "./ModelLibrary.module.css";
import { createReferenceUploader } from "../reference-upload";

/** 单张参考照片的页面状态（本地 id 只用于页面进度关联）。 */
interface ReferencePhotoItem {
  readonly localId: string;
  readonly fileName: string;
  status: UploadStatus;
  progress: number;
  fileId?: string;
  error?: string;
  readonly file: File;
}

/** 上传中的状态集合。 */
const UPLOADING_STATUSES: ReadonlySet<UploadStatus> = new Set([
  "selecting",
  "creating",
  "uploading",
  "completing",
  "processing",
]);

/** 上传状态中文名。 */
const STATUS_LABELS: Partial<Record<UploadStatus, string>> = {
  selecting: "准备中",
  creating: "创建上传会话",
  uploading: "上传中",
  completing: "完成上传",
  processing: "处理中",
  done: "已上传",
  failed: "上传失败",
  canceled: "已取消",
};

/** 参考照片上限（与内容链 target spec 一致）。 */
const MAX_REFERENCE_PHOTOS = 4;

/** 生成表单提交值。 */
export interface ModelGenerationInput {
  /** 模型名称（必填；也作为生成要求留空时的兜底 instruction）。 */
  readonly name: string;
  /** 生成要求；空串表示留空，由编排层用名称兜底。 */
  readonly instruction: string;
  /** 已上传参考照片的 fileId（≤4）。 */
  readonly referenceFileIds: string[];
}

/** 生成表单属性。 */
export interface ModelGenerationFormProps {
  /** 作用域：客户端为家庭，管理台为系统；只影响提交给服务端的 `scope`。 */
  readonly scope: ModelLibraryScope;
  /** 提交中（页面正在创建模型/生成目标/启动运行）。 */
  readonly pending: boolean;
  /** 页面级提交失败原因。 */
  readonly error: string | null;
  /** 提交：名称、生成要求与已上传参考照片 id。 */
  readonly onSubmit: (input: ModelGenerationInput) => void;
  /** 取消（关闭生成表单）。 */
  readonly onCancel: () => void;
  /** 只建草稿：关闭生成表单并打开新建草稿表单；不提供时不渲染该次级动作。 */
  readonly onDraft?: (() => void) | undefined;
}

/**
 * 模型生成表单。
 *
 * @param props 见 {@link ModelGenerationFormProps}。
 */
export function ModelGenerationForm({
  scope,
  pending,
  error,
  onSubmit,
  onCancel,
  onDraft,
}: ModelGenerationFormProps) {
  const dataSource = useDataSource();
  const uploader = useMemo(
    () => createReferenceUploader(dataSource.media, dataSource.media.devContentWriter ?? createXhrContentWriter()),
    [dataSource],
  );
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [items, setItems] = useState<ReferencePhotoItem[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const fileIds = items
    .filter((item) => item.status === "done" && item.fileId !== undefined)
    .map((item) => item.fileId as string);
  const uploading = items.some((item) => UPLOADING_STATUSES.has(item.status));
  const canSubmit = name.trim().length > 0 && !uploading && !pending;

  /** 选择文件：本地预检按单张失败展示，不整体失败。 */
  const selectFiles = (files: FileList | null) => {
    if (!files) return;
    const remaining = MAX_REFERENCE_PHOTOS - items.length;
    const selected = [...files].slice(0, Math.max(0, remaining));
    if (selected.length === 0) {
      setLocalError(`最多上传 ${MAX_REFERENCE_PHOTOS} 张参考照片`);
      return;
    }
    for (const file of selected) {
      const localId = `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      setItems((previous) => [
        ...previous,
        { localId, fileName: file.name, status: "selecting", progress: 0, file },
      ]);
      void uploader
        .upload(file, {
          localId,
          onTaskChange: (task: UploadTask) => {
            setItems((previous) =>
              previous.map((item) =>
                item.localId === localId
                  ? {
                      ...item,
                      status: task.status,
                      progress: task.progress,
                      ...(task.fileId === undefined ? {} : { fileId: task.fileId }),
                      ...(task.error === undefined ? {} : { error: task.error.message }),
                    }
                  : item,
              ),
            );
          },
        })
        .then((result) => {
          if (!result.ok && !result.canceled) {
            setLocalError(result.error.message);
          }
        });
    }
    if (inputRef.current) inputRef.current.value = "";
  };

  /** 输入变化时清空上一轮页面错误。 */
  useEffect(() => {
    setLocalError(null);
  }, [name, instruction]);

  return (
    <form
      className={styles.formStack}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        onSubmit({ name: name.trim(), instruction: instruction.trim(), referenceFileIds: fileIds });
      }}
      data-testid="model-generation-form"
      data-scope={scope}
    >
      <p className={styles.formHint}>
        提交后创建模型并启动生成，随后进入运行面板；确认与发布在模型库完成。
      </p>
      <FormField
        label="参考照片"
        htmlFor="model-generation-reference-input"
        hint="≤4 张；可选，用于内容链理解目标"
      >
        <div className={styles.formRow}>
          <input
            ref={inputRef}
            id="model-generation-reference-input"
            className="field"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            disabled={pending}
            onChange={(event) => selectFiles(event.target.files)}
          />
          {items.length > 0 && (
            <ul className={styles.statusList} data-testid="model-generation-reference-list">
              {items.map((item) => (
                <li key={item.localId} className={styles.statusItem}>
                  <span className="u-clamp-1" title={item.fileName}>
                    {item.fileName}
                  </span>
                  <span className="u-clamp-1">
                    {STATUS_LABELS[item.status] ?? item.status}
                    {item.status === "uploading" ? ` ${Math.round(item.progress * 100)}%` : ""}
                  </span>
                  {item.error && (
                    <span className="u-clamp-1" title={item.error}>
                      {item.error}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </FormField>
      <Input
        label="模型名称"
        value={name}
        onChange={setName}
        maxLength={80}
        disabled={pending}
        placeholder="例如：露营折叠桌"
        autoComplete="off"
        testId="model-generation-name"
      />
      <Textarea
        label="生成要求"
        value={instruction}
        onChange={setInstruction}
        rows={3}
        maxLength={2000}
        disabled={pending}
        hint="可选；留空时按模型名称生成"
        placeholder="例如：原木色折叠桌，桌面圆角，带提手"
        testId="model-generation-instruction"
      />
      {(localError || error) && (
        <p className={styles.noticeBody} role="alert" data-testid="model-generation-error">
          {localError ?? error}
        </p>
      )}
      <div className={styles.detailActions}>
        <Button type="submit" variant="primary" size="sm" loading={pending} disabled={!canSubmit}>
          开始生成
        </Button>
        {onDraft && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={onDraft}>
            只建草稿
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  );
}
