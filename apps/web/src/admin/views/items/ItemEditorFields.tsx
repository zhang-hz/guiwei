/**
 * 物品编辑字段（管理台共用）。
 *
 * 用于物品编辑对话框与物品 Inspector 右栏：字段清单、校验提示与上限全部来自
 * `features/item/editor-fields`，本组件只负责管理台的渲染与布局。
 * 分类/标签写实体关联（分类与标签目录选择器），单位/购买日期/保修至/到期日进入 PATCH；
 * 库存/批次/位置不进入 PATCH，分别由库存分区与移动操作维护，这里只做只读说明。
 * 字段标签不携带单位：可编辑输入的单位由控件在框内呈现——尺寸三边 `cm`、
 * 数量单位经 `QuantityStepper` 透传、价格保持 `¥`/`元`，本组件不追加框后或行尾单位。
 * 价格 `元` 后缀对读屏可见并由输入框 `aria-describedby` 关联（同时保留提示/错误描述），
 * `¥` 前缀仅装饰性隐藏。
 */
import { useId } from "react";
import type { ItemDTO } from "@guiwei/shared";

import { ColorPicker } from "../../../components/fields/ColorPicker";
import { PackagingEditor } from "../../../components/fields/PackagingEditor";
import { ITEM_COLOR_PALETTE } from "../../../features/item/options";
import { FormField } from "../../../components/layout";
import {
  ITEM_EDITOR_LIMITS,
  itemEditorStatusLabel,
  itemEditorStatusOptions,
  itemStatusEditable,
  type ItemEditorDraft,
  type ItemEditorFieldErrors,
} from "../../../features/item/editor-fields";
import { appendSpec, removeSpec } from "../../../features/item/item-info";
import { itemStatusLabel } from "../../../features/item/status";
import { DimensionGroup } from "../../../components/fields/DimensionGroup";
import { SpecRows } from "../../../components/fields/SpecRows";
import { StatusField } from "../../../components/fields/StatusField";
import { QuantityStepper } from "../../../components/fields/QuantityStepper";
import { AdminTaxonomyFields } from "./AdminTaxonomyFields";

export interface ItemEditorFieldsProps {
  draft: ItemEditorDraft;
  item: ItemDTO;
  fieldErrors: ItemEditorFieldErrors;
  onChange: (patch: Partial<ItemEditorDraft>) => void;
  /** 只读/离线时禁用全部控件并说明原因。 */
  disabledReason?: string | null;
}

/**
 * 物品编辑表单字段组。
 *
 * 单位在控件内呈现，标签不带单位；禁用/只读语义由各共享控件保持。
 */
export function ItemEditorFields({
  draft,
  item,
  fieldErrors,
  onChange,
  disabledReason = null,
}: ItemEditorFieldsProps) {
  const id = useId();
  const disabled = Boolean(disabledReason);
  const statusEditable = itemStatusEditable(item);
  const statusOptions = itemEditorStatusOptions(item);
  const priceId = `${id}-price`;
  const priceUnitId = `${priceId}-unit`;
  const priceMessageId = `${priceId}-${fieldErrors.priceYuan ? "error" : "hint"}`;


  return (
    <div className="adm-form" data-testid="admin-item-editor-fields">
      <p className="adm-hint" data-testid="admin-item-editor-sync-hint">
        信息与客户端物品编辑一致；位置、库存与批次走各自入口，不随本表单保存。
      </p>
      {disabledReason && (
        <p className="adm-inline-notice" data-testid="admin-item-editor-disabled">
          {disabledReason}
        </p>
      )}

      <section className="form-block">
        <header className="form-block__head">
          <h3 className="form-block__title">基本信息</h3>
          <span className="form-block__aside">名称、价格与识别信息</span>
        </header>
        <div className="form-block__body">
      <FormField
        label="名称"
        htmlFor={`${id}-name`}
        hint={`最多 ${ITEM_EDITOR_LIMITS.name} 个字符`}
        error={fieldErrors.name}
      >
        <input
          id={`${id}-name`}
          value={draft.name}
          maxLength={ITEM_EDITOR_LIMITS.name}
          disabled={disabled}
          onChange={(event) => onChange({ name: event.target.value })}
          data-testid="admin-item-editor-name"
        />
      </FormField>

      <div className="adm-form__row adm-form__row--short">
        <FormField
          label="价格"
          htmlFor={priceId}
          hint="按元填写，最多两位小数"
          error={fieldErrors.priceYuan}
        >
          <div className="field-affix">
            <span className="field-affix__prefix" aria-hidden="true">
              ¥
            </span>
            <input
              id={priceId}
              className="field-affix__input"
              inputMode="decimal"
              value={draft.priceYuan}
              disabled={disabled}
              aria-describedby={`${priceMessageId} ${priceUnitId}`}
              onChange={(event) => onChange({ priceYuan: event.target.value })}
              data-testid="admin-item-editor-price"
            />
            <span className="field-affix__suffix" id={priceUnitId}>
              元
            </span>
          </div>
        </FormField>
        <FormField
          label="条码"
          htmlFor={`${id}-barcode`}
          hint="8、12、13 或 14 位数字"
          error={fieldErrors.barcode}
        >
          <input
            id={`${id}-barcode`}
            inputMode="numeric"
            value={draft.barcode}
            maxLength={ITEM_EDITOR_LIMITS.barcode}
            disabled={disabled}
            onChange={(event) => onChange({ barcode: event.target.value })}
            data-testid="admin-item-editor-barcode"
          />
        </FormField>
      </div>

      <FormField label="品牌" htmlFor={`${id}-brand`} error={fieldErrors.brand}>
        <input
          id={`${id}-brand`}
          value={draft.brand}
          maxLength={ITEM_EDITOR_LIMITS.brand}
          disabled={disabled}
          onChange={(event) => onChange({ brand: event.target.value })}
          data-testid="admin-item-editor-brand"
        />
      </FormField>

      <div className="adm-form__row">
        <FormField label="厂家" htmlFor={`${id}-manufacturer`} error={fieldErrors.manufacturer}>
          <input
            id={`${id}-manufacturer`}
            value={draft.manufacturer}
            maxLength={ITEM_EDITOR_LIMITS.manufacturer}
            disabled={disabled}
            onChange={(event) => onChange({ manufacturer: event.target.value })}
            data-testid="admin-item-editor-manufacturer"
          />
        </FormField>
        <FormField label="型号" htmlFor={`${id}-model`} error={fieldErrors.modelName}>
          <input
            id={`${id}-model`}
            value={draft.modelName}
            maxLength={ITEM_EDITOR_LIMITS.modelName}
            disabled={disabled}
            onChange={(event) => onChange({ modelName: event.target.value })}
            data-testid="admin-item-editor-model"
          />
        </FormField>
      </div>

      <div className="adm-form__row">
        <FormField label="颜色" error={fieldErrors.color}>
          <ColorPicker
            value={draft.color.trim() ? draft.color : null}
            pinned={ITEM_COLOR_PALETTE.pinned}
            moreGroups={ITEM_COLOR_PALETTE.moreGroups}
            disabled={disabled}
            testId="admin-item-editor-color"
            onChange={(color) => onChange({ color: color ?? "" })}
          />
        </FormField>
        <FormField
          label="状态"
          htmlFor={`${id}-status`}
          hint={
            statusEditable
              ? "状态会随本次保存一起提交；若家人刚改过这件物品，会提示冲突并让你重新加载"
              : `「${itemStatusLabel(item.status)}」不可在编辑中修改`
          }
        >
          <StatusField
            id={`${id}-status`}
            value={draft.status}
            editable={statusEditable}
            readOnlyLabel={itemStatusLabel(item.status)}
            disabled={disabled}
            options={statusOptions.map((status) => ({ value: status, label: itemEditorStatusLabel(status) }))}
            testIdPrefix="admin-item-editor-status"
            onChange={(next) => onChange({ status: next as ItemEditorDraft["status"] })}
          />
        </FormField>
      </div>

      <FormField label="材质" htmlFor={`${id}-material`} hint="最多 40 个字符" error={fieldErrors.material}>
        <input
          id={`${id}-material`}
          value={draft.material}
          maxLength={40}
          disabled={disabled}
          onChange={(event) => onChange({ material: event.target.value })}
          data-testid="admin-item-editor-material"
        />
      </FormField>

      <FormField label="尺寸" error={fieldErrors.sizeText}>
        <DimensionGroup
          value={draft.sizeText}
          disabled={disabled}
          testIdPrefix="admin-item-editor-size"
          onChange={(next) => onChange({ sizeText: next })}
        />
      </FormField>
        </div>
      </section>

      <section className="form-block" data-testid="admin-item-editor-specs">
        <header className="form-block__head">
          <h3 className="form-block__title">规格</h3>
          <span className="form-block__aside">最多 20 条</span>
        </header>
        <div className="form-block__body">
          <SpecRows
            rows={draft.specs}
            error={fieldErrors.specs}
            disabled={disabled}
            testIdPrefix="admin-item-editor-spec"
            onChange={(specs) => onChange({ specs })}
            onAdd={() => onChange({ specs: appendSpec(draft.specs) })}
            onRemove={(index) => onChange({ specs: removeSpec(draft.specs, index) })}
          />
        </div>
      </section>

      <section className="form-block" data-testid="admin-item-editor-taxonomy">
        <header className="form-block__head">
          <h3 className="form-block__title">分类与标签</h3>
          <span className="form-block__aside">系统分类只读；标签最多 {ITEM_EDITOR_LIMITS.tagCount} 个</span>
        </header>
        <div className="form-block__body">
          <AdminTaxonomyFields
            categoryId={draft.categoryId}
            tagIds={draft.tagIds}
            disabledReason={disabledReason}
            onChange={onChange}
          />
          {(fieldErrors.categoryId || fieldErrors.tagIds) && (
            <p className="form-field__error" role="alert">
              {fieldErrors.categoryId ?? fieldErrors.tagIds}
            </p>
          )}
        </div>
      </section>

      <section className="form-block" data-testid="admin-item-editor-dates">
        <header className="form-block__head">
          <h3 className="form-block__title">单位与日期</h3>
          <span className="form-block__aside">临期提醒按到期日与批次到期计算</span>
        </header>
        <div className="form-block__body">
          <div className="adm-form__row">
            <FormField
              label="单位"
              htmlFor={`${id}-unit`}
              hint={item.inventory ? "库存型物品的单位由库存维护" : "1–10 个字符"}
              error={fieldErrors.unit}
            >
              <input
                id={`${id}-unit`}
                value={draft.unit}
                maxLength={10}
                disabled={disabled || Boolean(item.inventory)}
                onChange={(event) => onChange({ unit: event.target.value })}
                data-testid="admin-item-editor-unit"
              />
            </FormField>
            <FormField label="购买日期" htmlFor={`${id}-purchase`} error={fieldErrors.purchaseDate}>
              <input
                id={`${id}-purchase`}
                type="date"
                value={draft.purchaseDate}
                disabled={disabled}
                onChange={(event) => onChange({ purchaseDate: event.target.value })}
                data-testid="admin-item-editor-purchase-date"
              />
            </FormField>
          </div>
          <div className="adm-form__row">
            <FormField label="保修至" htmlFor={`${id}-warranty`} error={fieldErrors.warrantyUntil}>
              <input
                id={`${id}-warranty`}
                type="date"
                value={draft.warrantyUntil}
                disabled={disabled}
                onChange={(event) => onChange({ warrantyUntil: event.target.value })}
                data-testid="admin-item-editor-warranty"
              />
            </FormField>
            <FormField
              label="有效期至"
              htmlFor={`${id}-expires`}
              hint={item.inventory ? "库存型物品按批次到期计算" : "非库存型物品的临期依据"}
              error={fieldErrors.expiresAt}
            >
              <input
                id={`${id}-expires`}
                type="date"
                value={draft.expiresAt}
                disabled={disabled || Boolean(item.inventory)}
                onChange={(event) => onChange({ expiresAt: event.target.value })}
                data-testid="admin-item-editor-expires-at"
              />
            </FormField>
          </div>
        </div>
      </section>

      <section className="form-block" data-testid="admin-item-editor-packaging-section">
        <header className="form-block__head">
          <h3 className="form-block__title">包装</h3>
          <span className="form-block__aside">外 / 内 / 基础单位</span>
        </header>
        <div className="form-block__body">
          <PackagingEditor
            value={draft.packaging}
            disabled={disabled}
            error={fieldErrors.packaging}
            testIdPrefix="admin-item-editor-packaging"
            onChange={(packaging) => onChange({ packaging })}
          />
        </div>
      </section>

      <section className="form-block">
        <header className="form-block__head">
          <h3 className="form-block__title">备注</h3>
        </header>
        <div className="form-block__body">
          <FormField label="数量" error={fieldErrors.quantity}>
            <QuantityStepper
              value={Number(draft.quantity) || 1}
              trackInventory={Boolean(item.inventory)}
              unit={item.unit}
              disabled={disabled}
              testId="admin-item-editor-quantity"
              onChange={(quantity) => onChange({ quantity: String(quantity) })}
            />
          </FormField>

          <FormField
            label="备注"
            htmlFor={`${id}-description`}
            hint={`最多 ${ITEM_EDITOR_LIMITS.description} 个字符`}
            error={fieldErrors.description}
          >
            <textarea
              id={`${id}-description`}
              rows={4}
              value={draft.description}
              maxLength={ITEM_EDITOR_LIMITS.description}
              disabled={disabled}
              onChange={(event) => onChange({ description: event.target.value })}
              data-testid="admin-item-editor-description"
            />
          </FormField>

          <p className="adm-hint" data-testid="admin-item-editor-readonly-note">
            库存与批次统一在「物品状态」区维护；位置走「移动到…」；本表单只编辑物品资料。
          </p>
        </div>
      </section>
    </div>
  );
}
