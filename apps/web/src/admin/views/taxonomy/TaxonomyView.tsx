/**
 * 管理台「分类与标签」视图：家庭目录治理（分类层级/重命名/删除上移、系统分类只读、标签 CRUD）。
 *
 * 数据流：`GET /categories`、`GET /tags` + `POST/PATCH/DELETE` 目录写（editor 权限）。
 * 边界：
 * - 系统分类只读：不渲染改名/删除按钮并标注原因，而不是点击后才 403；
 * - 分类层级最多 3 级（根 0）；删除家庭分类时子分类上移、物品变未分类（服务端行为，确认层说明）；
 * - 标签名家庭内唯一；删除标签会从物品上移除（确认层说明件数）；
 * - 本视图不做「移动分类到另一父级」拖拽：MVP 通过删除后在新父级下新建达成，避免半成品交互。
 */
import { useMemo, useState } from "react";

import type { CategoryDTO, TagDTO } from "@guiwei/shared";

import { PageState } from "../../../app/states/PageState";
import { ConfirmFlow, useConfirmFlow } from "../../../components/patterns";
import { Button, TableRowAction } from "../../../components/ui";
import { Badge } from "../../../components/layout";
import { useOnlineStatus } from "../../../data/index";
import { useCan } from "../../../app/providers/SessionProvider";
import { useAdminToast } from "../../app/admin-runtime";
import { describeAdminError } from "../../../features/admin/model";
import {
  buildCategoryTree,
  canHaveChildren,
  categoryDeleteConfirmText,
  categoryWriteReason,
  flattenCategoryTree,
  isEditableCategory,
  tagDeleteConfirmText,
} from "../../../features/taxonomy/model";
import {
  useCreateCategoryMutation,
  useCreateTagMutation,
  usePatchCategoryMutation,
  usePatchTagMutation,
  useRemoveCategoryMutation,
  useRemoveTagMutation,
} from "../../../features/taxonomy/mutations";
import { useCategoriesQuery, useTagsQuery } from "../../../features/taxonomy/queries";
import "../../styles/views/taxonomy.css";

const CATEGORY_NAME_MAX = 40;
const TAG_NAME_MAX = 20;

type EditorKind = "category" | "tag";

interface EditorState {
  kind: EditorKind;
  /** 改名目标；新建时为 undefined。 */
  id?: string;
  /** 新建子分类的父分类 id；null/undefined = 根分类。 */
  parentId?: string | null;
  value: string;
}

/** 分类与标签管理视图。 */
export function TaxonomyView() {
  const online = useOnlineStatus();
  const canWrite = useCan("admin");
  const toast = useAdminToast();
  const categoriesQuery = useCategoriesQuery();
  const tagsQuery = useTagsQuery();
  const createCategory = useCreateCategoryMutation();
  const patchCategory = usePatchCategoryMutation();
  const removeCategory = useRemoveCategoryMutation();
  const createTag = useCreateTagMutation();
  const patchTag = usePatchTagMutation();
  const removeTag = useRemoveTagMutation();
  const confirm = useConfirmFlow();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: "category"; category: CategoryDTO } | { kind: "tag"; tag: TagDTO } | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const blocked = categoryWriteReason({ online, canWrite });
  const rows = useMemo(
    () => flattenCategoryTree(buildCategoryTree(categoriesQuery.data?.items ?? [])),
    [categoriesQuery.data],
  );
  const tags = tagsQuery.data?.items ?? [];

  const busy =
    createCategory.isPending ||
    patchCategory.isPending ||
    removeCategory.isPending ||
    createTag.isPending ||
    patchTag.isPending ||
    removeTag.isPending;

  const fail = (cause: unknown) => {
    const status = typeof cause === "object" && cause !== null && "status" in cause
      ? (cause as { status: number }).status
      : 0;
    setError(
      status === 409
        ? "同一层级下已有同名分类或标签。"
        : status === 403
          ? "当前角色不能修改目录（系统分类只读）。"
          : describeAdminError(cause),
    );
    setNotice(null);
  };

  const save = () => {
    if (!editor) return;
    const name = editor.value.trim();
    if (!name) {
      setError(editor.kind === "category" ? "请填写分类名" : "请填写标签名");
      return;
    }
    setError(null);
    const onSuccess = () => {
      setEditor(null);
      setNotice(editor.kind === "category" ? "分类已保存。" : "标签已保存。");
      toast.success(editor.kind === "category" ? "分类已保存" : "标签已保存");
    };
    if (editor.kind === "category") {
      if (editor.id) {
        patchCategory.mutate({ categoryId: editor.id, patch: { name } }, { onSuccess, onError: fail });
      } else {
        createCategory.mutate({ name, parentId: editor.parentId ?? null }, { onSuccess, onError: fail });
      }
      return;
    }
    if (editor.id) patchTag.mutate({ tagId: editor.id, patch: { name } }, { onSuccess, onError: fail });
    else createTag.mutate({ name }, { onSuccess, onError: fail });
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
      setNotice("已删除。");
    } catch (cause) {
      confirm.close();
      fail(cause);
    }
  };

  const requestDelete = (target: typeof pendingDelete) => {
    setPendingDelete(target);
    confirm.request();
  };

  const loading = categoriesQuery.isPending && tagsQuery.isPending;
  const loadError = categoriesQuery.error ?? tagsQuery.error;

  return (
    <div className="adm-view adm-taxonomy" data-testid="admin-view-taxonomy">
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 目录修改需要联网。
        </div>
      )}

      {notice && <div className="adm-inline-notice" data-testid="admin-taxonomy-notice">{notice}</div>}
      {error && (
        <div className="adm-inline-error" role="alert" data-testid="admin-taxonomy-error">
          {error}
        </div>
      )}

      {loading ? (
        <PageState state="loading" silent />
      ) : loadError ? (
        <PageState
          state="error"
          error={loadError}
          title="分类与标签没有加载出来"
          actionLabel="重试"
          onAction={() => {
            void categoriesQuery.refetch();
            void tagsQuery.refetch();
          }}
        />
      ) : (
        <div className="adm-taxonomy__grid">
          <section className="adm-panel" data-testid="admin-taxonomy-categories">
            <header className="adm-panel__head">
              <div>
                <h2 className="adm-panel__title">分类</h2>
                <p className="adm-panel__caption">
                  {rows.length} 个分类 · 系统分类只读；删除家庭分类后子分类上移
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                disabled={Boolean(blocked) || busy}
                title={blocked ?? "新建分类"}
                onClick={() => setEditor({ kind: "category", parentId: null, value: "" })}
                testId="admin-taxonomy-add-category"
              >
                新建分类
              </Button>
            </header>

            {editor?.kind === "category" && (
              <div className="adm-taxonomy__editor" data-testid="admin-taxonomy-category-editor">
                <input
                  className="adm-input"
                  value={editor.value}
                  maxLength={CATEGORY_NAME_MAX}
                  autoFocus
                  placeholder={editor.id ? "新分类名" : editor.parentId ? "子分类名" : "分类名"}
                  aria-label="分类名"
                  onChange={(event) => setEditor({ ...editor, value: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") save();
                    if (event.key === "Escape") setEditor(null);
                  }}
                  data-testid="admin-taxonomy-category-input"
                />
                <Button variant="primary" size="sm" disabled={busy} onClick={save} testId="admin-taxonomy-category-save">
                  保存
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setEditor(null)} testId="admin-taxonomy-category-cancel">
                  取消
                </Button>
              </div>
            )}

            <ul className="adm-taxonomy__list" data-testid="admin-taxonomy-category-list">
              {rows.map((row) => (
                <li
                  key={row.category.id}
                  className="adm-taxonomy__row"
                  style={{ paddingLeft: `${row.depth * 18}px` }}
                  data-testid={`admin-taxonomy-category-${row.category.id}`}
                >
                  <span className="adm-taxonomy__name u-clamp-1">
                    {row.category.name}
                    {row.category.isSystem && <Badge>系统</Badge>}
                  </span>
                  <span className="adm-taxonomy__meta">{row.category.itemCount} 件物品</span>
                  <span className="adm-taxonomy__actions">
                    {isEditableCategory(row.category) ? (
                      <>
                        {canHaveChildren(row.category) && (
                          <TableRowAction
                            disabled={Boolean(blocked) || busy}
                            onClick={() =>
                              setEditor({ kind: "category", parentId: row.category.id, value: "" })
                            }
                            title={`在「${row.category.name}」下新建子分类`}
                            testId={`admin-taxonomy-add-${row.category.id}`}
                          >
                            加子类
                          </TableRowAction>
                        )}
                        <TableRowAction
                          disabled={Boolean(blocked) || busy}
                          onClick={() =>
                            setEditor({ kind: "category", id: row.category.id, value: row.category.name })
                          }
                          testId={`admin-taxonomy-rename-${row.category.id}`}
                        >
                          改名
                        </TableRowAction>
                        <TableRowAction
                          tone="danger"
                          disabled={Boolean(blocked) || busy}
                          onClick={() => requestDelete({ kind: "category", category: row.category })}
                          testId={`admin-taxonomy-delete-${row.category.id}`}
                        >
                          删除
                        </TableRowAction>
                      </>
                    ) : (
                      <span className="adm-taxonomy__readonly">只读</span>
                    )}
                  </span>
                </li>
              ))}
              {rows.length === 0 && <li className="adm-hint">还没有分类。新建一个后即可给物品归类。</li>}
            </ul>
          </section>

          <section className="adm-panel" data-testid="admin-taxonomy-tags">
            <header className="adm-panel__head">
              <div>
                <h2 className="adm-panel__title">标签</h2>
                <p className="adm-panel__caption">{tags.length} 个标签 · 家庭内名称唯一；删除会从物品上移除</p>
              </div>
              <Button
                variant="primary"
                size="sm"
                disabled={Boolean(blocked) || busy}
                title={blocked ?? "新建标签"}
                onClick={() => setEditor({ kind: "tag", value: "" })}
                testId="admin-taxonomy-add-tag"
              >
                新建标签
              </Button>
            </header>

            {editor?.kind === "tag" && (
              <div className="adm-taxonomy__editor" data-testid="admin-taxonomy-tag-editor">
                <input
                  className="adm-input"
                  value={editor.value}
                  maxLength={TAG_NAME_MAX}
                  autoFocus
                  placeholder="标签名"
                  aria-label="标签名"
                  onChange={(event) => setEditor({ ...editor, value: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") save();
                    if (event.key === "Escape") setEditor(null);
                  }}
                  data-testid="admin-taxonomy-tag-input"
                />
                <Button variant="primary" size="sm" disabled={busy} onClick={save} testId="admin-taxonomy-tag-save">
                  保存
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setEditor(null)} testId="admin-taxonomy-tag-cancel">
                  取消
                </Button>
              </div>
            )}

            <ul className="adm-taxonomy__list" data-testid="admin-taxonomy-tag-list">
              {tags.map((tag) => (
                <li key={tag.id} className="adm-taxonomy__row" data-testid={`admin-taxonomy-tag-${tag.id}`}>
                  <span className="adm-taxonomy__name u-clamp-1">{tag.name}</span>
                  <span className="adm-taxonomy__meta">{tag.itemCount} 件物品</span>
                  <span className="adm-taxonomy__actions">
                    <TableRowAction
                      disabled={Boolean(blocked) || busy}
                      onClick={() => setEditor({ kind: "tag", id: tag.id, value: tag.name })}
                      testId={`admin-taxonomy-tag-rename-${tag.id}`}
                    >
                      改名
                    </TableRowAction>
                    <TableRowAction
                      tone="danger"
                      disabled={Boolean(blocked) || busy}
                      onClick={() => requestDelete({ kind: "tag", tag })}
                      testId={`admin-taxonomy-tag-delete-${tag.id}`}
                    >
                      删除
                    </TableRowAction>
                  </span>
                </li>
              ))}
              {tags.length === 0 && <li className="adm-hint">还没有标签。新建一个后即可给物品打标。</li>}
            </ul>
          </section>
        </div>
      )}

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
        testId="admin-taxonomy-delete-confirm"
      />
    </div>
  );
}

export default TaxonomyView;
