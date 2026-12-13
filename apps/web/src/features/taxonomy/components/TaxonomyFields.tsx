/**
 * 分类/标签选择控件（客户端表单：添加物品、编辑物品、物品中心筛选）。
 *
 * 职责：渲染分类单选（服务端目录，系统/家庭分类同列，展示「父 / 子」路径）与标签多选 chips，
 * 并提供「管理分类与标签」入口（打开 `TaxonomyManagerSheet`）。
 *
 * 边界：
 * - 只写 `categoryId` / `tagIds`（服务端实体关联），不再把分类/标签写进 attributes 文字；
 * - 目录加载失败时不伪造选项：展示错误行与重试，允许清空已选值继续保存；
 * - 权限/离线由调用方传 `disabledReason`；管理入口按同一原因禁用。
 *
 * 依赖方向：features/taxonomy → data（queries/mutations）、components/{layout,ui}；
 * 不反向依赖 screens。
 */
import { useId, useState } from "react";
import type { CategoryDTO, TagDTO } from "@guiwei/shared";

import { Button } from "../../../components/ui";
import { Chip } from "../../../components/layout";
import { FormField } from "../../../components/layout";
import { canSelectMoreTags, categoryOptionLabel, categoryOptions } from "../model";
import { useCategoriesQuery, useTagsQuery } from "../queries";
import { TaxonomyManagerSheet } from "./TaxonomyManagerSheet";
import "../taxonomy.css";

export interface TaxonomyFieldsProps {
  /** 已选分类 id；null 表示未分类。 */
  categoryId: string | null;
  /** 已选标签 id（顺序即展示顺序）。 */
  tagIds: readonly string[];
  onChange: (patch: { categoryId?: string | null; tagIds?: string[] }) => void;
  /** 只读/离线原因；提供时禁用控件并说明。 */
  disabledReason?: string | null;
  /** 分类/标签加载失败时的重试；缺省只展示错误。 */
  onRetry?: () => void;
}

/** 目录加载/失败状态行。 */
function CatalogStatus({
  isPending,
  error,
  onRetry,
  label,
}: {
  isPending: boolean;
  error: unknown;
  onRetry?: () => void;
  label: string;
}) {
  if (isPending) return <p className="taxonomy-status">正在读取{label}…</p>;
  if (!error) return null;
  return (
    <p className="taxonomy-status taxonomy-status--error" role="alert">
      {label}暂时没读出来。
      {onRetry && (
        <Button variant="link" size="sm" onClick={onRetry}>
          重试
        </Button>
      )}
    </p>
  );
}

/** 分类/标签选择 + 管理入口。 */
export function TaxonomyFields({
  categoryId,
  tagIds,
  onChange,
  disabledReason = null,
  onRetry,
}: TaxonomyFieldsProps) {
  const id = useId();
  const categories = useCategoriesQuery(true);
  const tags = useTagsQuery(true);
  const [managerOpen, setManagerOpen] = useState(false);

  const categoryList: CategoryDTO[] = categories.data?.items ?? [];
  const tagList: TagDTO[] = tags.data?.items ?? [];
  const options = categoryOptions(categoryList);
  // 分类来源用 optgroup 分组表达，值本身只保留「父 / 子」路径（不把来源写进值）。
  const systemOptions = options.filter((option) => option.isSystem);
  const familyOptions = options.filter((option) => !option.isSystem);
  const disabled = Boolean(disabledReason);
  const selectedTags = tagIds
    .map((tagId) => tagList.find((tag) => tag.id === tagId))
    .filter((tag): tag is TagDTO => tag !== undefined);

  const toggleTag = (tag: TagDTO) => {
    if (tagIds.includes(tag.id)) {
      onChange({ tagIds: tagIds.filter((tagId) => tagId !== tag.id) });
      return;
    }
    if (!canSelectMoreTags(tagIds.length)) return;
    onChange({ tagIds: [...tagIds, tag.id] });
  };

  return (
    <div className="taxonomy-fields" data-testid="taxonomy-fields">
      <FormField label="分类" htmlFor={`${id}-category`} hint="系统分类与家庭分类都可选">
        <select
          id={`${id}-category`}
          className="form-input"
          value={categoryId ?? ""}
          disabled={disabled || categories.isPending}
          onChange={(event) => onChange({ categoryId: event.target.value || null })}
          data-testid="taxonomy-category-select"
        >
          <option value="">未分类</option>
          {systemOptions.length > 0 && (
            <optgroup label="系统分类">
              {systemOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {categoryOptionLabel(option)}
                </option>
              ))}
            </optgroup>
          )}
          {familyOptions.length > 0 && (
            <optgroup label="家庭分类">
              {familyOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {categoryOptionLabel(option)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </FormField>
      <CatalogStatus isPending={categories.isPending} error={categories.error} onRetry={onRetry ?? (() => void categories.refetch())} label="分类" />
      {options.length === 0 && !categories.isPending && !categories.error && (
        <p className="taxonomy-status">
          还没有分类。可在「管理分类与标签」里新建家庭分类。
        </p>
      )}

      <div className="form-label" id={`${id}-tags-label`}>
        标签
      </div>
      <div className="chip-row" role="group" aria-labelledby={`${id}-tags-label`} data-testid="taxonomy-tag-options">
        {tagList.map((tag) => {
          const selected = tagIds.includes(tag.id);
          return (
            <Chip
              key={tag.id}
              tone={selected ? "tinted" : "plain"}
              active={selected}
              disabled={disabled}
              onClick={() => toggleTag(tag)}
              testId={`taxonomy-tag-${tag.id}`}
            >
              {tag.name}
              {tag.itemCount > 0 ? <span className="taxonomy-tag-count">{tag.itemCount}</span> : null}
            </Chip>
          );
        })}
        {tagList.length === 0 && !tags.isPending && !tags.error && (
          <span className="taxonomy-status">还没有标签</span>
        )}
      </div>
      <CatalogStatus isPending={tags.isPending} error={tags.error} onRetry={onRetry ?? (() => void tags.refetch())} label="标签" />

      {selectedTags.length > 0 && (
        <p className="taxonomy-selected" data-testid="taxonomy-selected-tags">
          已选：{selectedTags.map((tag) => tag.name).join("、")}
        </p>
      )}
      {disabledReason && <p className="taxonomy-status">{disabledReason}</p>}

      <Button
        variant="ghost"
        size="sm"
        icon="tag"
        disabled={disabled}
        onClick={() => setManagerOpen(true)}
        testId="taxonomy-manage-open"
      >
        管理分类与标签
      </Button>

      <TaxonomyManagerSheet
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        disabledReason={disabledReason}
      />
    </div>
  );
}
