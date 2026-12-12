/**
 * 分类与标签管理面板（家庭内维护）。
 *
 * 职责：分类树（系统分类只读、家庭分类可新建子分类/改名/删除）与标签列表（新建/改名/删除），
 * 写操作经 `features/taxonomy/mutations`；删除前确认并说明后果（子分类上移、物品变未分类或标签移除）。
 *
 * 边界：
 * - 系统分类不提供任何写入口（不显示按钮并标注原因），不是「点了才 403」；
 * - 改名/新建共用同一内联输入行，失败就地显示原因（409 重名等），不关闭面板；
 * - 移动分类（换父级）不在 MVP 内：删除后可在目标父分类下新建（后端已支持 parentId，但界面不暴露树拖拽）。
 *
 * 依赖方向：features/taxonomy → app/providers（权限）、components/{layout,patterns,ui}、data；
 * 不反向依赖 screens。
 */
import { useMemo, useState } from "react";
import type { CategoryDTO, TagDTO } from "@guiwei/shared";

import { useCan } from "../../../app/providers/SessionProvider";
import { Chip, FormField } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { ConfirmFlow, useConfirmFlow } from "../../../components/patterns";
import { Button, IconButton } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { useOnlineStatus } from "../../../data/index";
import {
  canHaveChildren,
  categoryDeleteConfirmText,
  categoryWriteReason,
  flattenCategoryTree,
  buildCategoryTree,
  isEditableCategory,
  tagDeleteConfirmText,
} from "../model";
import {
  useCreateCategoryMutation,
  useCreateTagMutation,
  usePatchCategoryMutation,
  usePatchTagMutation,
  useRemoveCategoryMutation,
  useRemoveTagMutation,
} from "../mutations";
import { useCategoriesQuery, useTagsQuery } from "../queries";
import "../taxonomy.css";

const CATEGORY_NAME_MAX = 40;
const TAG_NAME_MAX = 20;

type ManagerTab = "categories" | "tags";

/** 正在编辑的条目（新建或改名）；`parentId` 只用于新建子分类。 */
interface EditorState {
  kind: "create-category" | "rename-category" | "create-tag" | "rename-tag";
  /** 目标 id（改名时）。 */
  id?: string;
  /** 新建子分类的父分类 id；null = 根分类。 */
  parentId?: string | null;
  value: string;
}

export interface TaxonomyManagerSheetProps {
  open: boolean;
  onClose: () => void;
  disabledReason?: string | null;
}

/** 分类与标签管理面板。 */
export function TaxonomyManagerSheet({ open, onClose, disabledReason = null }: TaxonomyManagerSheetProps) {
  const online = useOnlineStatus();
  const canWrite = useCan("editor");
  const blocked = disabledReason ?? categoryWriteReason({ online, canWrite });
  const categories = useCategoriesQuery(open);
  const tags = useTagsQuery(open);
  const createCategory = useCreateCategoryMutation();
  const patchCategory = usePatchCategoryMutation();
  const removeCategory = useRemoveCategoryMutation();
  const createTag = useCreateTagMutation();
  const patchTag = usePatchTagMutation();
  const removeTag = useRemoveTagMutation();
  const confirm = useConfirmFlow();
  const [tab, setTab] = useState<ManagerTab>("categories");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "category"; category: CategoryDTO }
    | { kind: "tag"; tag: TagDTO }
    | null
  >(null);

  const rows = useMemo(() => flattenCategoryTree(buildCategoryTree(categories.data?.items ?? [])), [categories.data]);
  const tagList = tags.data?.items ?? [];

  const reset = () => {
    setEditor(null);
    setError(null);
    confirm.close();
    setPendingDelete(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const save = () => {
    if (!editor) return;
    const name = editor.value.trim();
    if (!name) {
      setError(editor.kind.endsWith("tag") ? "请填写标签名" : "请填写分类名");
      return;
    }
    const onError = (cause: unknown) =>
      setError(
        typeof cause === "object" && cause !== null && "status" in cause && (cause as { status: number }).status === 409
          ? "同一层级下已有同名分类或标签。"
          : "没有保存成功，请稍后重试。",
      );
    const onSuccess = () => reset();
    if (editor.kind === "create-category") {
      createCategory.mutate(
        { name, parentId: editor.parentId ?? null },
        { onSuccess, onError },
      );
      return;
    }
    if (editor.kind === "rename-category" && editor.id) {
      patchCategory.mutate({ categoryId: editor.id, patch: { name } }, { onSuccess, onError });
      return;
    }
    if (editor.kind === "create-tag") {
      createTag.mutate({ name }, { onSuccess, onError });
      return;
    }
    if (editor.kind === "rename-tag" && editor.id) {
      patchTag.mutate({ tagId: editor.id, patch: { name } }, { onSuccess, onError });
    }
  };

  const beginCreateCategory = (parentId: string | null) => {
    setError(null);
    setEditor({ kind: "create-category", parentId, value: "" });
  };
  const beginRenameCategory = (category: CategoryDTO) => {
    setError(null);
    setEditor({ kind: "rename-category", id: category.id, value: category.name });
  };
  const beginCreateTag = () => {
    setError(null);
    setEditor({ kind: "create-tag", value: "" });
  };
  const beginRenameTag = (tag: TagDTO) => {
    setError(null);
    setEditor({ kind: "rename-tag", id: tag.id, value: tag.name });
  };
  const requestDelete = (target: { kind: "category"; category: CategoryDTO } | { kind: "tag"; tag: TagDTO }) => {
    setPendingDelete(target);
    confirm.request();
  };
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      if (pendingDelete.kind === "category") {
        await removeCategory.mutateAsync({ categoryId: pendingDelete.category.id });
      } else {
        await removeTag.mutateAsync({ tagId: pendingDelete.tag.id });
      }
      confirm.close();
      setPendingDelete(null);
    } catch {
      setError("删除没有完成，请重试。");
      confirm.close();
    }
  };

  const busy =
    createCategory.isPending ||
    patchCategory.isPending ||
    removeCategory.isPending ||
    createTag.isPending ||
    patchTag.isPending ||
    removeTag.isPending;

  const editorLabel =
    editor?.kind === "create-category"
      ? editor.parentId
        ? "新建子分类"
        : "新建分类"
      : editor?.kind === "rename-category"
        ? "重命名分类"
        : editor?.kind === "create-tag"
          ? "新建标签"
          : "重命名标签";

  return (
    <Sheet
      open={open}
      onClose={close}
      title="管理分类与标签"
      subtitle="分类可多层；标签是扁平的，可给任意物品打标"
      detent="large"
      testId="taxonomy-manager"
      footer={
        <div className="taxonomy-manager__footer">
          <Button variant="ghost" size="sm" onClick={close} testId="taxonomy-manager-close">
            完成
          </Button>
        </div>
      }
    >
      <div className="taxonomy-manager" data-testid="taxonomy-manager-body">
        {blocked && (
          <p className="taxonomy-status" data-testid="taxonomy-manager-blocked">
            {blocked}
          </p>
        )}
        <div className="chip-row" role="tablist" aria-label="分类或标签">
          <Chip
            tone={tab === "categories" ? "tinted" : "plain"}
            active={tab === "categories"}
            onClick={() => {
              setTab("categories");
              reset();
            }}
            testId="taxonomy-tab-categories"
          >
            分类（{rows.length}）
          </Chip>
          <Chip
            tone={tab === "tags" ? "tinted" : "plain"}
            active={tab === "tags"}
            onClick={() => {
              setTab("tags");
              reset();
            }}
            testId="taxonomy-tab-tags"
          >
            标签（{tagList.length}）
          </Chip>
        </div>

        {editor ? (
          <div className="taxonomy-editor" data-testid="taxonomy-editor">
            <FormField label={editorLabel} htmlFor="taxonomy-editor-input">
              <input
                id="taxonomy-editor-input"
                className="form-input"
                value={editor.value}
                maxLength={editor.kind.endsWith("tag") ? TAG_NAME_MAX : CATEGORY_NAME_MAX}
                autoFocus
                onChange={(event) => {
                  setEditor((current) => (current ? { ...current, value: event.target.value } : current));
                  setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    save();
                  }
                }}
                data-testid="taxonomy-editor-input"
              />
            </FormField>
            <div className="taxonomy-editor__actions">
              <Button variant="primary" size="sm" onClick={save} disabled={busy} testId="taxonomy-editor-save">
                保存
              </Button>
              <Button variant="ghost" size="sm" onClick={reset} testId="taxonomy-editor-cancel">
                取消
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={Boolean(blocked)}
            onClick={() => (tab === "categories" ? beginCreateCategory(null) : beginCreateTag())}
            testId="taxonomy-create-root"
          >
            {tab === "categories" ? "新建分类" : "新建标签"}
          </Button>
        )}

        {error && (
          <p className="taxonomy-status taxonomy-status--error" role="alert" data-testid="taxonomy-manager-error">
            {error}
          </p>
        )}

        {tab === "categories" ? (
          <ul className="taxonomy-manager__list" data-testid="taxonomy-category-list">
            {rows.map((row) => (
              <li
                key={row.category.id}
                className="taxonomy-manager__row"
                style={{ paddingLeft: `${row.depth * 16}px` }}
                data-testid={`taxonomy-category-${row.category.id}`}
              >
                <span className="taxonomy-manager__name u-clamp-1">
                  {row.category.depth > 0 && (
                    <Icon name="chevronRight" size={12} strokeWidth={2} aria-hidden="true" />
                  )}
                  {row.category.name}
                  {row.category.isSystem && <span className="taxonomy-manager__tag">系统</span>}
                  <span className="taxonomy-manager__count">{row.category.itemCount} 件</span>
                </span>
                {isEditableCategory(row.category) ? (
                  <span className="taxonomy-manager__actions">
                    {canHaveChildren(row.category) && (
                      <IconButton
                        label={`在「${row.category.name}」下新建子分类`}
                        icon="plus"
                        size="sm"
                        disabled={Boolean(blocked)}
                        onClick={() => beginCreateCategory(row.category.id)}
                        testId={`taxonomy-category-add-${row.category.id}`}
                      />
                    )}
                    <IconButton
                      label={`重命名「${row.category.name}」`}
                      icon="pencil"
                      size="sm"
                      disabled={Boolean(blocked)}
                      onClick={() => beginRenameCategory(row.category)}
                      testId={`taxonomy-category-rename-${row.category.id}`}
                    />
                    <IconButton
                      label={`删除「${row.category.name}」`}
                      icon="trash"
                      tone="danger"
                      size="sm"
                      disabled={Boolean(blocked)}
                      onClick={() => requestDelete({ kind: "category", category: row.category })}
                      testId={`taxonomy-category-delete-${row.category.id}`}
                    />
                  </span>
                ) : (
                  <span className="taxonomy-manager__readonly">只读</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <ul className="taxonomy-manager__list" data-testid="taxonomy-tag-list">
            {tagList.map((tag) => (
              <li key={tag.id} className="taxonomy-manager__row" data-testid={`taxonomy-tag-row-${tag.id}`}>
                <span className="taxonomy-manager__name u-clamp-1">
                  {tag.name}
                  <span className="taxonomy-manager__count">{tag.itemCount} 件</span>
                </span>
                <span className="taxonomy-manager__actions">
                  <IconButton
                    label={`重命名「${tag.name}」`}
                    icon="pencil"
                    size="sm"
                    disabled={Boolean(blocked)}
                    onClick={() => beginRenameTag(tag)}
                    testId={`taxonomy-tag-rename-${tag.id}`}
                  />
                  <IconButton
                    label={`删除「${tag.name}」`}
                    icon="trash"
                    tone="danger"
                    size="sm"
                    disabled={Boolean(blocked)}
                    onClick={() => requestDelete({ kind: "tag", tag })}
                    testId={`taxonomy-tag-delete-${tag.id}`}
                  />
                </span>
              </li>
            ))}
            {tagList.length === 0 && (
              <li className="taxonomy-status">还没有标签。新建一个后，就能给物品打标。</li>
            )}
          </ul>
        )}
      </div>

      <ConfirmFlow
        open={confirm.open}
        title={pendingDelete?.kind === "category" ? "删除分类" : "删除标签"}
        description={
          pendingDelete?.kind === "category"
            ? categoryDeleteConfirmText(pendingDelete.category)
            : pendingDelete?.kind === "tag"
              ? tagDeleteConfirmText(pendingDelete.tag)
              : undefined
        }
        confirmLabel="删除"
        tone="danger"
        onConfirm={confirmDelete}
        onClose={() => {
          confirm.close();
          setPendingDelete(null);
        }}
        testId="taxonomy-delete-confirm"
      />
    </Sheet>
  );
}
