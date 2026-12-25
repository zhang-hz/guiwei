/**
 * 物品表单中段字段：单位与日期、数量与批次、存放位置、备注。
 *
 * 职责：把添加/编辑物品页的四个中段分组拆成可独立测试的纯渲染组件；
 * 分组头、字段栅格与说明文案全部走共享 FieldGroup/FormGrid/FormField，
 * 页面与 AddItemForm 只负责顺序与状态注入。
 *
 * 边界：
 * - 不持有草稿：值、错误与变更回调都由 `AddItemForm` 传入（状态在 `screens/AddItem`）；
 * - 不判断权限/联网之外的业务规则：只读原因由调用方给出可读文案；
 * - 批次编辑/只读仍由 `AddItemLots` / `EditItemLots` 承担，本文件只做分组与数量行。
 *
 * 依赖方向：features/item/components → components/layout、components/fields；
 * 不依赖 screens/路由。
 *
 * 关键不变量：
 * - 日期只接受原生 `YYYY-MM-DD` 字符串（空串=未设置）；
 * - 库存型物品数量只读（数量由库存卡结算），单位与到期日同样由库存/批次维护；
 * - 每个字段错误只出现在对应字段槽位（错误替换提示），不新增页面级错误条。
 */
import type { LotDTO } from "@guiwei/shared";

import { FieldGroup, FormField, FormGrid } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import { DateField } from "../../../components/fields/DateField";
import { QuantityStepper } from "../../../components/fields/QuantityStepper";
import type { AddItemDraft, AddItemFieldErrors } from "../add-model";
import { AddItemLots, EditItemLots } from "./AddItemLots";
import { UnitField } from "./UnitField";
import styles from "./AddItemFormFields.module.css";

/** 单位与日期分组。 */
export interface ItemUnitDateFieldsProps {
  draft: AddItemDraft;
  fieldErrors: AddItemFieldErrors;
  onChange: (patch: Partial<AddItemDraft>) => void;
  /** 单位只读原因（库存型物品的单位由库存维护）。 */
  unitLockedReason?: string | null;
  /** 有效期只读原因（库存型物品的到期日按批次维护）。 */
  expiresLockedReason?: string | null;
}

/**
 * 渲染「单位与日期」分组：单位/购买日期与保修至/有效期至两组两列。
 */
export function ItemUnitDateFields({
  draft,
  fieldErrors,
  onChange,
  unitLockedReason = null,
  expiresLockedReason = null,
}: ItemUnitDateFieldsProps) {
  return (
    <FieldGroup
      id="add-step-unit"
      title="单位与日期"
      aside="日期可留空"
      testId="add-unit-dates"
    >
      <FormGrid>
        <UnitField
          value={draft.unit}
          error={fieldErrors.unit}
          lockedReason={unitLockedReason}
          onChange={(unit) => onChange({ unit })}
        />
        <FormField label="购买日期" htmlFor="add-purchase-date" error={fieldErrors.purchaseDate}>
          <DateField
            id="add-purchase-date"
            value={draft.purchaseDate}
            ariaLabel="购买日期"
            invalid={Boolean(fieldErrors.purchaseDate)}
            testId="add-purchase-date"
            onChange={(purchaseDate) => onChange({ purchaseDate })}
          />
        </FormField>
        <FormField label="保修至" htmlFor="add-warranty" error={fieldErrors.warrantyUntil}>
          <DateField
            id="add-warranty"
            value={draft.warrantyUntil}
            ariaLabel="保修截止日期"
            invalid={Boolean(fieldErrors.warrantyUntil)}
            testId="add-warranty"
            onChange={(warrantyUntil) => onChange({ warrantyUntil })}
          />
        </FormField>
        <FormField
          label="有效期至"
          htmlFor="add-expires-at"
          error={fieldErrors.expiresAt}
          hint={
            expiresLockedReason ?? (draft.trackInventory && draft.lots.length > 0 ? "库存型物品按批次到期计算" : "临期提醒按该日期计算")
          }
        >
          <DateField
            id="add-expires-at"
            value={expiresLockedReason ? "" : draft.expiresAt}
            ariaLabel="有效期至"
            disabled={Boolean(expiresLockedReason)}
            invalid={Boolean(fieldErrors.expiresAt)}
            testId="add-expires-at"
            onChange={(expiresAt) => onChange({ expiresAt })}
          />
        </FormField>
      </FormGrid>
    </FieldGroup>
  );
}

/** 数量与批次分组的渲染参数。 */
export interface ItemQuantityBatchFieldsProps {
  draft: AddItemDraft;
  fieldErrors: AddItemFieldErrors;
  onChange: (patch: Partial<AddItemDraft>) => void;
  /** 编辑模式：已有批次只读展示。 */
  isEdit?: boolean;
  /** 库存型物品：数量只读并指向详情页库存卡。 */
  quantityLocked?: boolean;
  /** 当前角色是否可写；viewer 不渲染批次编辑区。 */
  canWrite?: boolean;
  /** 浏览器在线状态；离线时批次输入禁用并说明。 */
  online?: boolean;
  /** 编辑模式的已有批次（只读展示，不随 PATCH 提交）。 */
  editLots?: readonly LotDTO[];
  /** 批次数量单位（新建逐批数量框内后缀与编辑只读合计展示）。 */
  unit?: string;
}

/**
 * 渲染「数量与批次」分组：数量为唯一字段行，批次在其下方按新建/编辑分两种形态。
 */
export function ItemQuantityBatchFields({
  draft,
  fieldErrors,
  onChange,
  isEdit = false,
  quantityLocked = false,
  canWrite = true,
  online = true,
  editLots = [],
  unit = "件",
}: ItemQuantityBatchFieldsProps) {
  return (
    <FieldGroup id="add-step-quantity" title="数量与批次" testId="add-quantity-batches">
      <FormField
        label="数量"
        layout="inline"
        htmlFor="add-quantity"
        error={fieldErrors.quantity}
      >
        {quantityLocked ? (
          <span className={styles.quantityLocked} data-testid="add-quantity-locked">
            {draft.quantity} {unit}
            <span className={styles.quantityHint}> · 库存型物品请在详情页库存卡调整</span>
          </span>
        ) : (
          <QuantityStepper
            value={draft.quantity}
            min={1}
            max={9999}
            unit={unit}
            testId="add-quantity-stepper"
            onChange={(quantity) => onChange({ quantity })}
          />
        )}
      </FormField>
      {isEdit
        ? canWrite && <EditItemLots lots={editLots} unit={unit} />
        : canWrite && (
            <AddItemLots
              lots={draft.lots}
              quantity={draft.quantity}
              unit={unit}
              fieldErrors={fieldErrors}
              trackInventory={draft.trackInventory}
              disabled={!online}
              onChange={(lots) => onChange({ lots })}
              onTrackInventoryChange={(trackInventory) => onChange({ trackInventory })}
            />
          )}
    </FieldGroup>
  );
}

/** 位置分组参数；只读（编辑）与选择（新建）共用同一行结构。 */
export interface ItemLocationFieldProps {
  locationText: string;
  /** 编辑模式：位置在详情页调整，这里只读。 */
  locationLocked: boolean;
  /** 位置错误（新建选择后仍无效时）。 */
  error?: string;
  onOpenLocation: () => void;
}

/**
 * 渲染「存放位置」分组。
 */
export function ItemLocationField({
  locationText,
  locationLocked,
  error,
  onOpenLocation,
}: ItemLocationFieldProps) {
  return (
    <FieldGroup id="add-step-location" title="存放位置">
      {locationLocked ? (
        <div className={styles.locationRow} data-testid="add-location-locked" aria-disabled="true">
          <span className={styles.locationIcon}>
            <Icon name="pin" size={18} strokeWidth={2} />
          </span>
          <span className={styles.locationBody}>
            <span className={styles.locationCaption}>当前位置</span>
            <span className={styles.locationText}>{locationText}</span>
          </span>
          <span className={styles.locationEdit}>详情页调整</span>
        </div>
      ) : (
        <button
          className={styles.locationRow}
          type="button"
          onClick={onOpenLocation}
          data-testid="add-location"
        >
          <span className={styles.locationIcon}>
            <Icon name="pin" size={18} strokeWidth={2} />
          </span>
          <span className={styles.locationBody}>
            <span className={styles.locationCaption}>放置到</span>
            <span className={styles.locationText}>{locationText}</span>
          </span>
          <span className={styles.locationEdit}>更改</span>
        </button>
      )}
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </FieldGroup>
  );
}

/** 备注分组参数。 */
export interface ItemNoteFieldProps {
  draft: AddItemDraft;
  fieldErrors: AddItemFieldErrors;
  onChange: (patch: Partial<AddItemDraft>) => void;
}

/**
 * 渲染「备注」分组：多行文本，最多 2000 字。
 */
export function ItemNoteField({ draft, fieldErrors, onChange }: ItemNoteFieldProps) {
  const error = fieldErrors.note ?? fieldErrors.description;
  return (
    <FieldGroup id="add-step-note" title="备注" aside="可留空">
      <textarea
        id="add-note"
        className="form-textarea"
        value={draft.note}
        onChange={(event) => onChange({ note: event.target.value })}
        rows={3}
        maxLength={2000}
        placeholder="比如：放在最上层，小孩够不到"
        aria-label="备注"
        aria-invalid={error ? true : undefined}
        data-testid="add-note"
      />
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </FieldGroup>
  );
}
