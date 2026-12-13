/**
 * 生成入口表单 `/import`：参考照片上传 + 目标名称 + 生成要求。
 *
 * 职责：收集生成所需的最小输入（参考照片 ≤4 张、名称、文字要求），把上传完成的 `fileId`
 * 交给页面编排「创建家庭草稿 → 创建 target → 启动 run」；上传进度/失败就地展示，不影响已
 * 完成的其他照片。
 *
 * 边界：不创建模型/target、不启动 run（页面编排）；不实现 Run 处理与确认发布（进入模型库）；
 * 参考照片只用于内容链生产，不提供 GLB/扫描等外部网格入口。
 *
 * 依赖方向：`features/model-library/reference-upload`（上传编排）、`data/index`、共享原语；
 * 禁止依赖页面。
 *
 * 关键不变量：
 * - 上传中或没有文字要求时不能提交；照片失败只影响该张；
 * - 提交失败保留表单与已上传参考照片。
 */
import { useEffect, useMemo, useRef, useState } from "react";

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

/** 生成入口表单属性。 */
export interface ImportModelFormProps {
  /** 提交中（页面正在创建模型/target/run）。 */
  readonly pending: boolean;
  /** 页面级提交失败原因。 */
  readonly error: string | null;
  /** 提交：名称、要求与已上传参考照片 id。 */
  readonly onSubmit: (input: {
    name: string;
    instruction: string;
    referenceFileIds: string[];
  }) => void;
  /** 取消（返回上一页）。 */
  readonly onCancel: () => void;
}

/**
 * 生成入口表单。
 *
 * @param props 见 {@link ImportModelFormProps}。
 */
export function ImportModelForm({ pending, error, onSubmit, onCancel }: ImportModelFormProps) {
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
  const canSubmit = name.trim().length > 0 && instruction.trim().length > 0 && !uploading && !pending;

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

  /** 提交时清空上一轮页面错误。 */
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
      data-testid="import-model-form"
    >
      <p className={styles.formHint}>
        提交后会在家庭作用域创建草稿模型、创建 target 并启动生成，随后进入模型库 Run 面板；
        确认与发布留在模型库，不在本页完成。
      </p>
      <FormField label="参考照片" htmlFor="import-reference-input" hint="≤4 张；可选，用于内容链理解目标">
        <div className={styles.formRow}>
          <input
            ref={inputRef}
            id="import-reference-input"
            className="field"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            disabled={pending}
            onChange={(event) => selectFiles(event.target.files)}
          />
          {items.length > 0 && (
            <ul className={styles.statusList} data-testid="import-reference-list">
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
        testId="import-model-name"
      />
      <Textarea
        label="生成要求"
        value={instruction}
        onChange={setInstruction}
        rows={3}
        maxLength={2000}
        disabled={pending}
        hint="描述用途、形状、材质与颜色倾向；≤2000 字符"
        placeholder="例如：原木色折叠桌，桌面圆角，带提手"
        testId="import-model-instruction"
      />
      {(localError || error) && (
        <p className={styles.noticeBody} role="alert" data-testid="import-form-error">
          {localError ?? error}
        </p>
      )}
      <div className={styles.detailActions}>
        <Button type="submit" variant="primary" size="sm" loading={pending} disabled={!canSubmit}>
          开始生成
        </Button>
        <Button variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  );
}
