/**
 * 管理台新建物品对话框。
 *
 * 数据流：表单草稿 → `itemCreateRequestFromDraft` 校验/组装 → `useCreateItemMutation`（POST /items，幂等键内建）。
 * 边界：
 * - 位置固定提交待归位；创建后提示用表格的「移动到…」归位，不在这里选位置；
 * - 照片/扫码/模型/批次仍在客户端完成（管理台只做桌面表单能覆盖的字段）；
 * - 数量输入框把当前单位放在 `.field-affix` 框内后缀，并随上方单位输入实时更新；
 * - 离线时禁用提交并说明；服务端错误统一用 `describeAdminError` 转文案。
 */
import { useEffect, useState } from "react";

import type { ItemDTO } from "@guiwei/shared";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import { useCreateItemMutation } from "../../../features/item/mutations";
import { describeAdminError } from "../../../features/admin/model";
import { AdminTaxonomyFields } from "./AdminTaxonomyFields";
import {
  EMPTY_ITEM_CREATE_DRAFT,
  ITEM_CREATE_LIMITS,
  itemCreateRequestFromDraft,
  type ItemCreateDraft,
} from "./items-model";

export interface NewItemDialogProps {
  open: boolean;
  /** 浏览器在线状态；离线时提交禁用。 */
  online: boolean;
  onClose: () => void;
  /** 创建成功：视图负责行内反馈与刷新列表。 */
  onCreated: (item: ItemDTO) => void;
}

/** 新建物品对话框。 */
export function NewItemDialog({ open, online, onClose, onCreated }: NewItemDialogProps) {
  const [draft, setDraft] = useState<ItemCreateDraft>(EMPTY_ITEM_CREATE_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const mutation = useCreateItemMutation();

  // 每次打开重置：取消后再次打开不应残留上次输入。
  useEffect(() => {
    if (!open) return;
    setDraft(EMPTY_ITEM_CREATE_DRAFT);
    setError(null);
  }, [open]);

  const update = (patch: Partial<ItemCreateDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = () => {
    const validation = itemCreateRequestFromDraft(draft);
    if (!validation.ok) {
      setError(validation.errors.join("；"));
      return;
    }
    setError(null);
    mutation.mutate(
      { input: validation.request },
      {
        onSuccess: (response) => {
          onCreated(response.item);
          onClose();
        },
        onError: (mutationError) => setError(describeAdminError(mutationError)),
      },
    );
  };

  return (
    <DesktopDialog
      open={open}
      title="新建物品"
      subtitle="创建后进入待归位；可在表格中用「移动到…」放到具体格位"
      size="md"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            data-testid="admin-dialog-cancel"
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={submit}
            disabled={!online || mutation.isPending}
            title={!online ? "当前离线，新建物品需要联网" : "创建物品"}
            data-testid="admin-dialog-submit"
          >
            <Icon name="plus" size={14} strokeWidth={2} />
            {mutation.isPending ? "正在创建…" : "创建物品"}
          </button>
        </>
      }
    >
      <div className="adm-form" data-testid="admin-item-create">
        <FormField label="名称" htmlFor="adm-new-item-name" hint={`必填，最多 ${ITEM_CREATE_LIMITS.name} 个字符`}>
          <input
            id="adm-new-item-name"
            value={draft.name}
            maxLength={ITEM_CREATE_LIMITS.name}
            data-autofocus
            onChange={(event) => update({ name: event.target.value })}
            data-testid="admin-item-create-name"
          />
        </FormField>

        <AdminTaxonomyFields
          categoryId={draft.categoryId}
          tagIds={draft.tagIds}
          disabledReason={!online ? "当前离线，分类与标签需要联网后选择" : null}
          onChange={(patch) => update(patch)}
        />

        <div className="adm-form__row">
          <FormField label="单位" htmlFor="adm-new-item-unit" hint="库存计量单位，默认「件」">
            <input
              id="adm-new-item-unit"
              value={draft.unit}
              maxLength={ITEM_CREATE_LIMITS.unit}
              onChange={(event) => update({ unit: event.target.value })}
              data-testid="admin-item-create-unit"
            />
          </FormField>
          <FormField label="购买日期" htmlFor="adm-new-item-purchase" hint="可选">
            <input
              id="adm-new-item-purchase"
              type="date"
              value={draft.purchaseDate}
              onChange={(event) => update({ purchaseDate: event.target.value })}
              data-testid="admin-item-create-purchase-date"
            />
          </FormField>
        </div>

        <div className="adm-form__row">
          <FormField label="保修至" htmlFor="adm-new-item-warranty" hint="可选">
            <input
              id="adm-new-item-warranty"
              type="date"
              value={draft.warrantyUntil}
              onChange={(event) => update({ warrantyUntil: event.target.value })}
              data-testid="admin-item-create-warranty"
            />
          </FormField>
          <FormField label="有效期至" htmlFor="adm-new-item-expires" hint="可选；非库存型物品的临期依据">
            <input
              id="adm-new-item-expires"
              type="date"
              value={draft.expiresAt}
              onChange={(event) => update({ expiresAt: event.target.value })}
              data-testid="admin-item-create-expires-at"
            />
          </FormField>
        </div>

        <div className="adm-form__row">
          <FormField
            label="数量"
            htmlFor="adm-new-item-quantity"
            hint={`${ITEM_CREATE_LIMITS.quantityMin}–${ITEM_CREATE_LIMITS.quantityMax} 的整数`}
          >
            <span className="field-affix">
              <input
                id="adm-new-item-quantity"
                className="field-affix__input"
                type="number"
                min={ITEM_CREATE_LIMITS.quantityMin}
                max={ITEM_CREATE_LIMITS.quantityMax}
                value={draft.quantity}
                onChange={(event) => update({ quantity: event.target.value })}
                aria-describedby="adm-new-item-quantity-unit"
                data-testid="admin-item-create-quantity"
              />
              <span className="field-affix__suffix" id="adm-new-item-quantity-unit">
                {draft.unit}
              </span>
            </span>
          </FormField>

          <FormField label="品牌" htmlFor="adm-new-item-brand" hint="可选">
            <input
              id="adm-new-item-brand"
              value={draft.brand}
              maxLength={ITEM_CREATE_LIMITS.brand}
              onChange={(event) => update({ brand: event.target.value })}
              data-testid="admin-item-create-brand"
            />
          </FormField>
        </div>

        <FormField
          label="描述"
          htmlFor="adm-new-item-description"
          hint={`可选，最多 ${ITEM_CREATE_LIMITS.description} 个字符`}
        >
          <textarea
            id="adm-new-item-description"
            rows={4}
            value={draft.description}
            maxLength={ITEM_CREATE_LIMITS.description}
            onChange={(event) => update({ description: event.target.value })}
            data-testid="admin-item-create-description"
          />
        </FormField>

        <p className="adm-hint">
          照片、扫码、模型与批次在客户端完成；管理台负责桌面表单能覆盖的信息。
        </p>

        {!online && (
          <p className="adm-inline-notice" data-testid="admin-item-create-offline">
            离线 · 只读 — 联网后才能创建物品。
          </p>
        )}

        {error && (
          <div className="adm-inline-error" role="alert" data-testid="admin-item-create-error">
            {error}
          </div>
        )}
      </div>
    </DesktopDialog>
  );
}
