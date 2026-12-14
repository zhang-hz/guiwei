/**
 * 模型库表单：创建模型、编辑公开元数据、创建生产 target、创建批次。
 *
 * 职责：受控表单渲染与客户端必填校验（命名为空、要求为空、标签数量）；提交由页面调用
 * `mutations` 执行，失败原因回填到表单错误槽。作用域不在表单里切换——由入口表面决定。
 *
 * 边界：不做服务端校验替身（422/409 由页面映射文案）、不上传文件（参考照片上传在
 * 生成表单 `ModelGenerationForm` 中完成）、不处理导航。
 *
 * 依赖方向：共享表单原语（Input/Textarea/Button）+ `view-model` 的 target 输入类型；
 * 禁止依赖页面。
 *
 * 关键不变量：创建表单不提供跨作用域切换控件；编辑表单不产生 revision、不触发审核。
 */
import { useState, type FormEvent } from "react";
import type { CreateModelRequest, ModelLibraryDetail, ModelLibraryScope } from "@guiwei/shared";

import { Input, Textarea } from "../../../components/fields";
import { Button } from "../../../components/ui";
import styles from "./ModelLibrary.module.css";
import type { ModelTargetInput } from "../view-model";

/** 标签输入：逗号/顿号分隔，最多 20 个、每个 ≤32 字符（服务端约束的客户端镜像）。 */
function parseTags(raw: string): string[] {
  return raw
    .split(/[,，、\n]/u)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, 20);
}

/** 表单外壳：错误摘要 + 操作行。 */
function FormFooter({
  pending,
  submitLabel,
  onCancel,
  onSubmit,
  disabled,
}: {
  pending: boolean;
  submitLabel: string;
  onCancel?: (() => void) | undefined;
  onSubmit: () => void;
  disabled: boolean;
}) {
  return (
    <div className={styles.detailActions}>
      <Button variant="primary" size="sm" loading={pending} disabled={disabled} onClick={onSubmit}>
        {submitLabel}
      </Button>
      {onCancel && (
        <Button variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          取消
        </Button>
      )}
    </div>
  );
}

/** 表单级错误摘要。 */
function FormError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className={styles.noticeBody} role="alert" data-testid="model-form-error">
      {error}
    </p>
  );
}

/** 创建模型表单属性。 */
export interface ModelCreateFormProps {
  /** 作用域：由入口表面决定（客户端家庭、管理台系统；管理员客户端仍为家庭）。 */
  readonly scope: ModelLibraryScope;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (input: CreateModelRequest) => void;
  readonly onCancel?: (() => void) | undefined;
}

/** 创建模型（草稿）。 */
export function ModelCreateForm({ scope, pending, error, onSubmit, onCancel }: ModelCreateFormProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState("");
  const emptyName = name.trim().length === 0;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (emptyName) return;
    onSubmit({
      scope,
      name: name.trim(),
      description: description.trim() === "" ? null : description.trim(),
      category: category.trim() === "" ? null : category.trim(),
      tags: parseTags(tags),
    });
  };

  return (
    <form className={styles.formStack} onSubmit={submit} data-testid="model-create-form">
      <p className={styles.formHint}>
        {scope === "family"
          ? "在家庭作用域创建草稿模型：生成完成后由家庭成员预览确认并发布。"
          : "在系统作用域创建草稿模型：审核通过后发布到系统目录。"}
      </p>
      <Input
        label="名称"
        value={name}
        onChange={setName}
        maxLength={80}
        placeholder="例如：藤编收纳篮"
        autoComplete="off"
        testId="model-create-name"
      />
      <Textarea
        label="简介"
        value={description}
        onChange={setDescription}
        rows={2}
        maxLength={2000}
        hint="≤2000 字符，可留空"
      />
      <Input
        label="分类"
        value={category}
        onChange={setCategory}
        maxLength={64}
        placeholder="例如：收纳"
        autoComplete="off"
        hint="可选；目录筛选使用"
      />
      <Input
        label="标签"
        value={tags}
        onChange={setTags}
        hint="逗号分隔，最多 20 个"
        placeholder="例如：编织、客厅"
        autoComplete="off"
      />
      <FormError error={error} />
      <FormFooter
        pending={pending}
        submitLabel="创建草稿"
        onCancel={onCancel}
        onSubmit={() => submit()}
        disabled={emptyName || pending}
      />
    </form>
  );
}

/** 编辑公开元数据表单属性。 */
export interface ModelMetadataFormProps {
  readonly detail: ModelLibraryDetail;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (patch: {
    name: string;
    description: string | null;
    category: string | null;
    tags: string[];
  }) => void;
  readonly onCancel?: (() => void) | undefined;
}

/** 编辑公开元数据（立即生效并推进目录版本）。 */
export function ModelMetadataForm({
  detail,
  pending,
  error,
  onSubmit,
  onCancel,
}: ModelMetadataFormProps) {
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description ?? "");
  const [category, setCategory] = useState(detail.category ?? "");
  const [tags, setTags] = useState(detail.tags.join("、"));

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (name.trim().length === 0) return;
    onSubmit({
      name: name.trim(),
      description: description.trim() === "" ? null : description.trim(),
      category: category.trim() === "" ? null : category.trim(),
      tags: parseTags(tags),
    });
  };

  return (
    <form className={styles.formStack} onSubmit={submit} data-testid="model-metadata-form">
      <Input label="名称" value={name} onChange={setName} maxLength={80} />
      <Textarea label="简介" value={description} onChange={setDescription} rows={2} maxLength={2000} />
      <Input label="分类" value={category} onChange={setCategory} maxLength={64} />
      <Input label="标签" value={tags} onChange={setTags} hint="逗号分隔，最多 20 个" />
      <p className={styles.formHint}>修改立即生效并推进目录版本；不会创建 revision，也不会触发审核。</p>
      <FormError error={error} />
      <FormFooter
        pending={pending}
        submitLabel="保存元数据"
        onCancel={onCancel}
        onSubmit={() => submit()}
        disabled={name.trim().length === 0 || pending}
      />
    </form>
  );
}

/** 创建 target 表单属性。 */
export interface ModelTargetFormProps {
  readonly modelName: string;
  /** 模型是否已有 revision：已有则沿用 `instruction`（按自然语言修订），否则 `create`。 */
  readonly hasRevision: boolean;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (input: ModelTargetInput) => void;
  readonly onCancel?: (() => void) | undefined;
  /** 参考照片文件 id（仅生成入口携带）。 */
  readonly referenceFileIds?: readonly string[];
}

/** 创建生产 target：同一模型同时至多一个未终结 target。 */
export function ModelTargetForm({
  modelName,
  hasRevision,
  pending,
  error,
  onSubmit,
  onCancel,
  referenceFileIds,
}: ModelTargetFormProps) {
  const [instruction, setInstruction] = useState("");
  const trimmed = instruction.trim();
  // 新建模型时生成要求可留空（页面用模型名称兜底）；对已有模型修订时仍必须说明改什么。
  const canSubmit = hasRevision ? trimmed.length > 0 : true;
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      mode: hasRevision ? "instruction" : "create",
      instruction: trimmed,
      ...(referenceFileIds === undefined ? {} : { referenceFileIds }),
    });
  };

  return (
    <form className={styles.formStack} onSubmit={submit} data-testid="model-target-form">
      <p className={styles.formHint}>
        为「{modelName}」创建新的生成。生成完成后会登记候选版本，在预览中审核或确认。
      </p>
      <Textarea
        label="生成要求"
        value={instruction}
        onChange={setInstruction}
        rows={3}
        maxLength={2000}
        hint={
          hasRevision
            ? "描述要修订的形状、用途与材质倾向；≤2000 字符"
            : "可选；留空时按模型名称生成"
        }
        placeholder="例如：带盖藤编收纳篮，圆角，暖色"
      />
      {referenceFileIds && referenceFileIds.length > 0 && (
        <p className={styles.formHint}>已附加 {referenceFileIds.length} 张参考照片。</p>
      )}
      <p className={styles.formHint}>
        同一模型同时最多一个进行中的生成；已有运行未结束时创建入口会被禁用。
      </p>
      <FormError error={error} />
      <FormFooter
        pending={pending}
        submitLabel="开始生成"
        onCancel={onCancel}
        onSubmit={() => submit()}
        disabled={!canSubmit || pending}
      />
    </form>
  );
}

/** 创建批次表单属性。 */
export interface ModelBatchFormProps {
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (name: string) => void;
  readonly onCancel?: (() => void) | undefined;
}

/** 创建批次（仅编组 target，不进入目录、不构成发布语义）。 */
export function ModelBatchForm({ pending, error, onSubmit, onCancel }: ModelBatchFormProps) {
  const [name, setName] = useState("");
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (name.trim().length === 0) return;
    onSubmit(name.trim());
  };
  return (
    <form className={styles.formStack} onSubmit={submit} data-testid="model-batch-form">
      <p className={styles.formHint}>批次把多个 target 编组便于批量跟踪；不导出、不进入目录、不构成发布语义。</p>
      <Input
        label="批次名称"
        value={name}
        onChange={setName}
        maxLength={80}
        placeholder="例如：春季收纳系列"
        autoComplete="off"
      />
      <FormError error={error} />
      <FormFooter
        pending={pending}
        submitLabel="创建批次"
        onCancel={onCancel}
        onSubmit={() => submit()}
        disabled={name.trim().length === 0 || pending}
      />
    </form>
  );
}
