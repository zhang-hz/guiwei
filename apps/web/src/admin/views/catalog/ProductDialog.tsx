/**
 * 家庭商品新建/编辑对话框。
 *
 * 复用 `features/catalog/catalog-form.ts` 的草稿、校验与请求组装：
 * 目录只保存建议字段（名称/品牌/分类/规格/包装/建议库存/建议位置），不写库存、不落位。
 * 编辑按钮只在家庭作用域可用状态出现；系统目录与第三方缓存不渲染编辑入口。
 * 单位位置：建议库存的「件」在输入框内（共享 Input 的 unit）；包装比例是纯比例，不加单位。
 */
import { useEffect, useState } from "react";
import type { CatalogProduct } from "@guiwei/shared";
import { Button } from "../../../components/ui/Button";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Input } from "../../../components/fields/Input";
import { FormField } from "../../../components/layout/FormField";
import {
  describeFamilyCatalogError,
  familyCatalogPatch,
  familyCatalogRequest,
  type FamilyCatalogDraft,
} from "../../../features/catalog/catalog-form";
import {
  useCreateFamilyProductMutation,
  usePatchFamilyProductMutation,
} from "../../../features/catalog/mutations";
import { draftFromProduct, emptyProductDraft } from "./catalog-view-model";
import styles from "../../../components/screens/AdminCatalog.module.css";

/** 对话框属性。 */
export interface ProductDialogProps {
  open: boolean;
  /** 编辑对象；为空表示新建家庭商品。 */
  product: CatalogProduct | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/** 家庭商品新建/编辑对话框。 */
export function ProductDialog({ open, product, onClose, onSaved }: ProductDialogProps) {
  const editing = product !== null;
  const [draft, setDraft] = useState<FamilyCatalogDraft>(() => emptyProductDraft());
  const [errors, setErrors] = useState<string[]>([]);
  const create = useCreateFamilyProductMutation();
  const patch = usePatchFamilyProductMutation();
  const busy = create.isPending || patch.isPending;

  useEffect(() => {
    if (!open) return;
    setDraft(product ? draftFromProduct(product) : emptyProductDraft());
    setErrors([]);
  }, [open, product]);

  const update = (next: Partial<FamilyCatalogDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
  };

  const submit = () => {
    setErrors([]);
    const validated = familyCatalogRequest(draft);
    if (!validated.ok) {
      setErrors(validated.errors);
      return;
    }
    if (!editing || !product) {
      create.mutate(validated.request, {
        onSuccess: (response) => {
          onSaved(`已创建家庭商品「${response.product.name}」`);
          onClose();
        },
        onError: (error) => setErrors([describeFamilyCatalogError(error)]),
      });
      return;
    }
    const patchBody = familyCatalogPatch(draft);
    if (!patchBody) {
      setErrors(["请检查填写内容"]);
      return;
    }
    patch.mutate(
      { productId: product.id, version: product.version, patch: patchBody },
      {
        onSuccess: (response) => {
          onSaved(`已保存商品「${response.product.name}」`);
          onClose();
        },
        onError: (error) => setErrors([describeFamilyCatalogError(error)]),
      },
    );
  };

  const updateSpec = (index: number, key: "label" | "value", value: string) => {
    setDraft((current) => ({
      ...current,
      specs: current.specs.map((spec, rowIndex) =>
        rowIndex === index ? { ...spec, [key]: value } : spec,
      ),
    }));
  };

  return (
    <DesktopDialog
      open={open}
      size="lg"
      title={editing ? `编辑商品「${product?.name ?? ""}」` : "新建家庭商品"}
      subtitle={
        editing
          ? `版本 ${product?.version ?? "—"}；条码创建后不可修改`
          : "目录只保存商品建议信息，不写入库存或位置"
      }
      onClose={onClose}
      testId="admin-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} testId="admin-dialog-cancel">
            取消
          </Button>
          <Button variant="primary" size="sm" onClick={submit} disabled={busy} testId="admin-dialog-submit">
            {busy ? "正在保存…" : editing ? "保存修改" : "创建商品"}
          </Button>
        </>
      }
    >
      <div className="cat-form" data-testid="admin-product-dialog">
        <div className="cat-form__grid">
          <FormField label="商品名称" htmlFor="cat-name">
            <input
              id="cat-name"
              value={draft.name}
              data-autofocus
              data-testid="admin-product-name"
              onChange={(event) => update({ name: event.target.value })}
            />
          </FormField>
          <FormField label="品牌" htmlFor="cat-brand">
            <input
              id="cat-brand"
              value={draft.brand}
              data-testid="admin-product-brand"
              onChange={(event) => update({ brand: event.target.value })}
            />
          </FormField>
          <FormField label="分类" htmlFor="cat-category">
            <input
              id="cat-category"
              value={draft.category}
              data-testid="admin-product-category"
              onChange={(event) => update({ category: event.target.value })}
            />
          </FormField>
          <FormField
            label={editing ? "条码（创建后只读）" : "条码（8–14 位数字）"}
            htmlFor="cat-barcode"
          >
            <input
              id="cat-barcode"
              value={draft.barcode}
              readOnly={editing}
              data-testid="admin-product-barcode"
              onChange={(event) => update({ barcode: event.target.value })}
            />
          </FormField>
        </div>

        <section className={`cat-form__section ${styles.formSection}`}>
          <div className="cat-form__section-head">
            <span className={styles.sectionTitle}>规格</span>
            <Button variant="ghost" size="sm" onClick={() =>
                update({ specs: [...draft.specs, { label: "", value: "" }] })
              } disabled={draft.specs.length >= 20} testId="admin-product-spec-add">
              加一条
            </Button>
          </div>
          {draft.specs.length === 0 ? (
            <p className={styles.hint}>还没有规格，可留空。</p>
          ) : (
            draft.specs.map((spec, index) => (
              <div className="cat-form__spec-row" key={`spec-${index}`}>
                <input
                  aria-label={`规格 ${index + 1} 标签`}
                  value={spec.label}
                  data-testid={`admin-product-spec-label-${index}`}
                  onChange={(event) => updateSpec(index, "label", event.target.value)}
                />
                <input
                  aria-label={`规格 ${index + 1} 值`}
                  value={spec.value}
                  data-testid={`admin-product-spec-value-${index}`}
                  onChange={(event) => updateSpec(index, "value", event.target.value)}
                />
                <Button variant="ghost" size="sm" onClick={() =>
                    update({
                      specs: draft.specs.filter((_, rowIndex) => rowIndex !== index),
                    })
                  }>
                  删除
                </Button>
              </div>
            ))
          )}
        </section>

        <section className={`cat-form__section ${styles.formSection}`}>
          <label className={`cat-form__check ${styles.checkLabel}`}>
            <input
              type="checkbox"
              checked={draft.packagingEnabled}
              data-testid="admin-product-packaging-enabled"
              onChange={(event) => update({ packagingEnabled: event.target.checked })}
            />
            使用三层包装（外包装 → 内包装 → 最小单位）
          </label>
          {draft.packagingEnabled && (
            <>
              <div className="cat-form__grid cat-form__grid--three">
                <FormField label="外包装" htmlFor="cat-pack-outer">
                  <input
                    id="cat-pack-outer"
                    value={draft.packagingOuter}
                    data-testid="admin-product-packaging-outer"
                    onChange={(event) => update({ packagingOuter: event.target.value })}
                  />
                </FormField>
                <FormField label="内包装" htmlFor="cat-pack-inner">
                  <input
                    id="cat-pack-inner"
                    value={draft.packagingInner}
                    data-testid="admin-product-packaging-inner"
                    onChange={(event) => update({ packagingInner: event.target.value })}
                  />
                </FormField>
                <FormField label="最小单位" htmlFor="cat-pack-base">
                  <input
                    id="cat-pack-base"
                    value={draft.packagingBase}
                    data-testid="admin-product-packaging-base"
                    onChange={(event) => update({ packagingBase: event.target.value })}
                  />
                </FormField>
              </div>
              <div className="cat-form__grid cat-form__grid--three">
                <FormField label="每外包装含内包装" htmlFor="cat-pack-per-outer">
                  <input
                    id="cat-pack-per-outer"
                    inputMode="numeric"
                    value={draft.packagingPerOuter}
                    data-testid="admin-product-packaging-per-outer"
                    onChange={(event) => update({ packagingPerOuter: event.target.value })}
                  />
                </FormField>
                <FormField label="每内包装含最小单位" htmlFor="cat-pack-per-inner">
                  <input
                    id="cat-pack-per-inner"
                    inputMode="numeric"
                    value={draft.packagingPerInner}
                    data-testid="admin-product-packaging-per-inner"
                    onChange={(event) => update({ packagingPerInner: event.target.value })}
                  />
                </FormField>
                <FormField label="记账层" htmlFor="cat-pack-level">
                  <select
                    id="cat-pack-level"
                    value={draft.packagingLevel}
                    data-testid="admin-product-packaging-level"
                    onChange={(event) =>
                      update({
                        packagingLevel: event.target.value as FamilyCatalogDraft["packagingLevel"],
                      })
                    }
                  >
                    <option value="outer">外包装</option>
                    <option value="inner">内包装</option>
                    <option value="base">最小单位</option>
                  </select>
                </FormField>
              </div>
            </>
          )}
        </section>

        <div className="cat-form__grid">
          <Input
            label="建议库存（仅提示）"
            id="cat-suggested-stock"
            value={draft.suggestedStock}
            inputMode="numeric"
            unit="件"
            testId="admin-product-suggested-stock"
            onChange={(value) => update({ suggestedStock: value })}
          />
          <FormField label="建议位置（仅提示）" htmlFor="cat-suggested-place">
            <input
              id="cat-suggested-place"
              value={draft.suggestedPlace}
              data-testid="admin-product-suggested-place"
              onChange={(event) => update({ suggestedPlace: event.target.value })}
            />
          </FormField>
        </div>

        {errors.length > 0 && (
          <div className="adm-form-errors" role="alert" data-testid="admin-feedback">
            {errors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        )}

        <p className={styles.hint}>
          合并/批量导入导出/快照不在本页提供入口；停用只影响后续条码解析，不影响已创建物品。
        </p>
      </div>
    </DesktopDialog>
  );
}
