/**
 * 管理台分类/标签选择控件（新建与编辑物品表单共用）。
 *
 * 职责：分类单选（系统 + 家庭目录，展示「父 / 子」路径）与标签多选 chips；目录读写走
 * `features/taxonomy` 的查询/写操作，管理入口在管理台「分类与标签」视图。
 *
 * 边界：只上报 `categoryId`/`tagIds`（服务端实体关联），不写文字属性；目录加载失败时
 * 展示错误并提供重试；只读/离线由调用方传 `disabledReason`。
 *
 * 依赖方向：admin/views/items → features/taxonomy、components/layout；不反向依赖。
 */
import type { CategoryDTO, TagDTO } from "@guiwei/shared";

import { Chip, FormField } from "../../../components/layout";
import { canSelectMoreTags } from "../../../features/taxonomy/model";
import { useCategoriesQuery, useTagsQuery } from "../../../features/taxonomy/queries";

export interface AdminTaxonomyFieldsProps {
  categoryId: string | null;
  tagIds: readonly string[];
  onChange: (patch: { categoryId?: string | null; tagIds?: string[] }) => void;
  disabledReason?: string | null;
}

/** 管理台分类/标签选择。 */
export function AdminTaxonomyFields({
  categoryId,
  tagIds,
  onChange,
  disabledReason = null,
}: AdminTaxonomyFieldsProps) {
  const categories = useCategoriesQuery();
  const tags = useTagsQuery();
  const disabled = Boolean(disabledReason);
  const categoryList: CategoryDTO[] = categories.data?.items ?? [];
  const tagList: TagDTO[] = tags.data?.items ?? [];

  const toggleTag = (tag: TagDTO) => {
    if (tagIds.includes(tag.id)) {
      onChange({ tagIds: tagIds.filter((tagId) => tagId !== tag.id) });
      return;
    }
    if (!canSelectMoreTags(tagIds.length)) return;
    onChange({ tagIds: [...tagIds, tag.id] });
  };

  return (
    <div className="adm-form__row" data-testid="admin-item-taxonomy">
      <FormField
        label="分类"
        htmlFor="adm-item-category"
        hint={categories.isError ? "分类目录没有读出来，可稍后重试；当前不提交新的分类" : "系统分类与家庭分类都可选"}
      >
        <select
          id="adm-item-category"
          value={categoryId ?? ""}
          disabled={disabled || categories.isPending}
          onChange={(event) => onChange({ categoryId: event.target.value || null })}
          data-testid="admin-item-category"
        >
          <option value="">未分类</option>
          {categoryList.map((category) => (
            <option key={category.id} value={category.id}>
              {category.path}
              {category.isSystem ? "（系统）" : ""}
            </option>
          ))}
        </select>
      </FormField>

      <FormField label="标签" hint={`最多 20 个，已选 ${tagIds.length} 个`} error={undefined}>
        <div className="adm-form__chips" data-testid="admin-item-tags">
          {tagList.map((tag) => {
            const selected = tagIds.includes(tag.id);
            return (
              <Chip
                key={tag.id}
                tone={selected ? "tinted" : "plain"}
                active={selected}
                disabled={disabled}
                onClick={() => toggleTag(tag)}
                testId={`admin-item-tag-${tag.id}`}
              >
                {tag.name}
              </Chip>
            );
          })}
          {tagList.length === 0 && !tags.isPending && (
            <span className="adm-hint">{tags.isError ? "标签没有读出来" : "还没有标签"}</span>
          )}
        </div>
      </FormField>
      {disabledReason && <p className="adm-hint">{disabledReason}</p>}
    </div>
  );
}
