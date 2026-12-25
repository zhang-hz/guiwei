/**
 * 扫码结果 → 家庭商品目录表单（加入 / 编辑）。
 *
 * 数据流：
 * - 「加入我的商品目录」：`POST /catalog/family-products`（编辑权限、幂等）；
 * - 「编辑商品」：`PATCH /catalog/family-products/:id`（If-Match 商品版本）；
 * - 成功后把服务端返回的商品交给页面回填扫码结果，表单不自行拼商品。
 *
 * 边界：表单只编辑契约基础字段（名称/品牌/分类/条码/规格/包装/建议库存/建议位置）；
 * 系统目录与第三方缓存条目只读，本表单只创建家庭副本，不修改来源条目。
 * 单位位置：建议库存的「件」只作为框内后缀，标签保留「仅提示」且不重复单位。
 */
import { useEffect, useState } from "react";
import type { CatalogProduct } from "@guiwei/shared";

import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui/Button";
import catalogStyles from "../../../components/surfaces/scan/ScanCatalog.module.css";
import { Icon } from "../../../lib/icons";
import {
  catalogEntryLabel,
  catalogEntryMode,
  catalogScopeLabel,
  describeFamilyCatalogError,
  familyCatalogDraft,
  familyCatalogPatch,
  familyCatalogRequest,
  type CatalogEntryMode,
  type FamilyCatalogDraft,
} from "../catalog-form";
import {
  useCreateFamilyProductMutation,
  usePatchFamilyProductMutation,
} from "../mutations";

/** 表单视图属性（纯展示，组件测试直接渲染）。 */
export interface FamilyCatalogSheetViewProps {
  mode: CatalogEntryMode;
  draft: FamilyCatalogDraft;
  errors: readonly string[];
  busy: boolean;
  canWrite: boolean;
  online: boolean;
  onChange: (next: FamilyCatalogDraft) => void;
  onSubmit: () => void;
  onClose: () => void;
}

/** 表单视图。 */
export function FamilyCatalogSheetView({
  mode,
  draft,
  errors,
  busy,
  canWrite,
  online,
  onChange,
  onSubmit,
  onClose,
}: FamilyCatalogSheetViewProps) {
  const writeReason = !canWrite
    ? "你是只读成员，不能加入或编辑商品目录。"
    : !online
      ? "当前离线，商品目录写入需要联网。"
      : null;
  const editing = mode === "edit";

  const update = (patch: Partial<FamilyCatalogDraft>) => onChange({ ...draft, ...patch });

  const updateSpec = (index: number, key: "label" | "value", value: string) => {
    onChange({
      ...draft,
      specs: draft.specs.map((spec, rowIndex) =>
        rowIndex === index ? { ...spec, [key]: value } : spec,
      ),
    });
  };

  return (
    <div
      className={catalogStyles.sheet}
      data-testid="family-catalog-sheet"
      data-mode={mode}
      data-readonly={writeReason === null ? "0" : "1"}
    >
      <div className={catalogStyles.meta}>
        <span className={catalogStyles.scope} data-testid="family-catalog-scope">
          {mode === "edit" ? "家庭目录" : "加入家庭目录"}
        </span>
        <span className={catalogStyles.hint}>
          {editing
            ? "保存后用最新信息回填扫码结果"
            : "只保存商品建议信息，不写入库存或位置"}
        </span>
      </div>

      {writeReason && (
        <p className={catalogStyles.reason} data-testid="family-catalog-permission" role="status">
          {writeReason}
        </p>
      )}

      <div className={catalogStyles.row}>
        <label className={catalogStyles.field}>
          <span>名称</span>
          <input
            className="form-input"
            value={draft.name}
            maxLength={80}
            disabled={writeReason !== null || busy}
            onChange={(event) => update({ name: event.target.value })}
            data-testid="family-catalog-name"
          />
        </label>
        <label className={catalogStyles.field}>
          <span>品牌</span>
          <input
            className="form-input"
            value={draft.brand}
            maxLength={80}
            disabled={writeReason !== null || busy}
            onChange={(event) => update({ brand: event.target.value })}
            data-testid="family-catalog-brand"
          />
        </label>
      </div>

      <div className={catalogStyles.row}>
        <label className={catalogStyles.field}>
          <span>分类</span>
          <input
            className="form-input"
            value={draft.category}
            maxLength={80}
            disabled={writeReason !== null || busy}
            onChange={(event) => update({ category: event.target.value })}
            data-testid="family-catalog-category"
          />
        </label>
        <label className={catalogStyles.field}>
          <span>{editing ? "条码（不可修改）" : "条码（可修改）"}</span>
          <input
            className="form-input"
            value={draft.barcode}
            inputMode="numeric"
            maxLength={14}
            readOnly={editing}
            disabled={writeReason !== null || busy}
            onChange={(event) =>
              update({ barcode: event.target.value.replace(/\D/gu, "").slice(0, 14) })
            }
            data-testid="family-catalog-barcode"
          />
        </label>
      </div>

      <div className={catalogStyles.section}>
        <div className={catalogStyles.sectionHead}>
          <span className={catalogStyles.label}>规格</span>
          <button
            type="button"
            className={catalogStyles.link}
            disabled={writeReason !== null || busy || draft.specs.length >= 20}
            onClick={() => update({ specs: [...draft.specs, { label: "", value: "" }] })}
            data-testid="family-catalog-spec-add"
          >
            加一条
          </button>
        </div>
        {draft.specs.length === 0 && (
          <p className={catalogStyles.muted}>还没有规格；可留空。</p>
        )}
        {draft.specs.map((spec, index) => (
          <div className={catalogStyles.specRow} key={`spec-${index}`}>
            <input
              className="form-input"
              value={spec.label}
              placeholder="标签"
              aria-label={`规格 ${index + 1} 标签`}
              disabled={writeReason !== null || busy}
              onChange={(event) => updateSpec(index, "label", event.target.value)}
              data-testid={`family-catalog-spec-label-${index}`}
            />
            <input
              className="form-input"
              value={spec.value}
              placeholder="值"
              aria-label={`规格 ${index + 1} 值`}
              disabled={writeReason !== null || busy}
              onChange={(event) => updateSpec(index, "value", event.target.value)}
              data-testid={`family-catalog-spec-value-${index}`}
            />
            <button
              type="button"
              className={catalogStyles.remove}
              aria-label={`删除规格 ${index + 1}`}
              disabled={writeReason !== null || busy}
              onClick={() => update({ specs: draft.specs.filter((_, row) => row !== index) })}
              data-testid={`family-catalog-spec-remove-${index}`}
            >
              <Icon name="close" size={13} strokeWidth={2.2} />
            </button>
          </div>
        ))}
      </div>

      <div className={catalogStyles.section}>
        <label className={catalogStyles.check}>
          <input
            type="checkbox"
            checked={draft.packagingEnabled}
            disabled={writeReason !== null || busy}
            onChange={(event) => update({ packagingEnabled: event.target.checked })}
            data-testid="family-catalog-packaging-enabled"
          />
          使用三层包装（外包装 → 内包装 → 最小单位）
        </label>
        {draft.packagingEnabled && (
          <>
            <div className={`${catalogStyles.row} ${catalogStyles.rowThree}`}>
              <label className={catalogStyles.field}>
                <span>外包装</span>
                <input
                  className="form-input"
                  value={draft.packagingOuter}
                  maxLength={10}
                  disabled={writeReason !== null || busy}
                  onChange={(event) => update({ packagingOuter: event.target.value })}
                  data-testid="family-catalog-packaging-outer"
                />
              </label>
              <label className={catalogStyles.field}>
                <span>内包装</span>
                <input
                  className="form-input"
                  value={draft.packagingInner}
                  maxLength={10}
                  disabled={writeReason !== null || busy}
                  onChange={(event) => update({ packagingInner: event.target.value })}
                  data-testid="family-catalog-packaging-inner"
                />
              </label>
              <label className={catalogStyles.field}>
                <span>最小单位</span>
                <input
                  className="form-input"
                  value={draft.packagingBase}
                  maxLength={10}
                  disabled={writeReason !== null || busy}
                  onChange={(event) => update({ packagingBase: event.target.value })}
                  data-testid="family-catalog-packaging-base"
                />
              </label>
            </div>
            <div className={`${catalogStyles.row} ${catalogStyles.rowThree}`}>
              <label className={catalogStyles.field}>
                <span>每外包装含内包装</span>
                <input
                  className="form-input"
                  inputMode="numeric"
                  value={draft.packagingPerOuter}
                  disabled={writeReason !== null || busy}
                  onChange={(event) => update({ packagingPerOuter: event.target.value })}
                  data-testid="family-catalog-packaging-per-outer"
                />
              </label>
              <label className={catalogStyles.field}>
                <span>每内包装含最小单位</span>
                <input
                  className="form-input"
                  inputMode="numeric"
                  value={draft.packagingPerInner}
                  disabled={writeReason !== null || busy}
                  onChange={(event) => update({ packagingPerInner: event.target.value })}
                  data-testid="family-catalog-packaging-per-inner"
                />
              </label>
              <label className={catalogStyles.field}>
                <span>记账层</span>
                <select
                  className="form-input"
                  value={draft.packagingLevel}
                  disabled={writeReason !== null || busy}
                  onChange={(event) =>
                    update({ packagingLevel: event.target.value as FamilyCatalogDraft["packagingLevel"] })
                  }
                  data-testid="family-catalog-packaging-level"
                >
                  <option value="outer">外包装</option>
                  <option value="inner">内包装</option>
                  <option value="base">最小单位</option>
                </select>
              </label>
            </div>
          </>
        )}
      </div>

      <div className={catalogStyles.row}>
        <label className={catalogStyles.field}>
          <span>建议库存（仅提示）</span>
          <span
            className="field-affix"
            data-disabled={writeReason !== null || busy ? "1" : "0"}
          >
            <input
              className="field-affix__input"
              inputMode="numeric"
              value={draft.suggestedStock}
              disabled={writeReason !== null || busy}
              aria-label="建议库存（仅提示）"
              aria-describedby="family-catalog-suggested-stock-unit"
              onChange={(event) => update({ suggestedStock: event.target.value })}
              data-testid="family-catalog-suggested-stock"
            />
            <span className="field-affix__suffix" id="family-catalog-suggested-stock-unit">
              件
            </span>
          </span>
        </label>
        <label className={catalogStyles.field}>
          <span>建议位置（仅提示）</span>
          <input
            className="form-input"
            value={draft.suggestedPlace}
            maxLength={80}
            disabled={writeReason !== null || busy}
            onChange={(event) => update({ suggestedPlace: event.target.value })}
            data-testid="family-catalog-suggested-place"
          />
        </label>
      </div>

      {errors.length > 0 && (
        <div className={catalogStyles.error} data-testid="family-catalog-error" role="alert">
          {errors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}

      <p className={catalogStyles.footnote}>
        合并、批量导入与快照为后续能力；本表单只维护当前商品。
      </p>

      <div className={catalogStyles.actions}>
        <Button
          variant="ghost"
          onClick={onClose}
          disabled={busy}
          testId="family-catalog-cancel"
        >
          取消
        </Button>
        <Button
          variant="primary"
          onClick={onSubmit}
          disabled={busy || writeReason !== null}
          testId="family-catalog-submit"
        >
          {busy ? "正在保存…" : editing ? "保存商品" : catalogEntryLabel(mode)}
        </Button>
      </div>
    </div>
  );
}

/** 连接数据源的加入/编辑表单。 */
export function FamilyCatalogSheet({
  open,
  product,
  barcode,
  canWrite,
  online,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** 命中的商品；未收录（miss）时为 null。 */
  product: CatalogProduct | null;
  /** 扫描到的条码（未收录时用于预填）。 */
  barcode: string;
  canWrite: boolean;
  online: boolean;
  onClose: () => void;
  onSaved: (product: CatalogProduct) => void;
}) {
  const mode = catalogEntryMode(product);
  const create = useCreateFamilyProductMutation();
  const patch = usePatchFamilyProductMutation();
  const [draft, setDraft] = useState<FamilyCatalogDraft>(() =>
    familyCatalogDraft(product, barcode),
  );
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setDraft(familyCatalogDraft(product, barcode));
    setErrors([]);
    // 只在打开时初始化：条码解析在后台重取会换 product 引用，但不能覆盖用户正在编辑的草稿。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const submit = () => {
    setErrors([]);
    if (!canWrite) {
      setErrors(["当前角色不能修改家庭商品目录，需要编辑成员权限。"]);
      return;
    }
    if (!online) {
      setErrors(["当前离线，商品目录写入需要联网。"]);
      return;
    }
    const validated = familyCatalogRequest(draft, mode === "add" ? product : null);
    if (!validated.ok) {
      setErrors(validated.errors);
      return;
    }
    if (mode === "edit") {
      if (!product) {
        setErrors(["没有可编辑的商品，请重新扫码。"]);
        return;
      }
      const patchBody = familyCatalogPatch(draft);
      if (!patchBody) {
        setErrors(["请检查填写内容。"]);
        return;
      }
      patch.mutate(
        { productId: product.id, version: product.version, patch: patchBody },
        {
          onSuccess: (response) => onSaved(response.product),
          onError: (error) => setErrors([describeFamilyCatalogError(error)]),
        },
      );
      return;
    }
    create.mutate(validated.request, {
      onSuccess: (response) => onSaved(response.product),
      onError: (error) => setErrors([describeFamilyCatalogError(error)]),
    });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={mode === "edit" ? `编辑商品「${product?.name ?? ""}」` : "加入我的商品目录"}
      subtitle={
        product
          ? `条码 ${draft.barcode} · ${catalogScopeLabel(product)}`
          : `条码 ${draft.barcode} · 未收录`
      }
      detent="large"
    >
      <FamilyCatalogSheetView
        mode={mode}
        draft={draft}
        errors={errors}
        busy={create.isPending || patch.isPending}
        canWrite={canWrite}
        online={online}
        onChange={setDraft}
        onSubmit={submit}
        onClose={onClose}
      />
    </Sheet>
  );
}
