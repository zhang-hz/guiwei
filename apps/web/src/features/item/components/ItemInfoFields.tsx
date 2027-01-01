/**
 * 添加/编辑物品的核心信息与属性输入区（共享表单骨架）。
 *
 * 职责：
 * - 核心信息：品牌/厂家双列、型号整行；价格（¥ 前缀 + 元后缀内联在控件外壳内）、
 *   条码（数字键盘、8/12/13/14 位提示）；
 * - 属性：颜色（常驻 8 色 + 更多颜色分组 + 当前值槽位 + 无颜色）、尺寸（三边 cm 在各自输入框内）、
 *   规格、包装；
 * - 只上报草稿变更，不直接发请求；校验与 payload 映射在 `add-model` / `item-info`。
 *
 * 边界：
 * - 字段间距/分组节奏由共享 FieldGroup/FormGrid 提供，本组件不写页面级 margin；
 * - 价格输入保持字符串（元），提交时才转分；不限制小数输入中的半成品状态；
 * - 尺寸三边通过 `sizeText` 草稿保存，避免用户输入一半时被回填逻辑清空；
 * - 字段标签不携带单位；可编辑输入的单位只在输入框内部呈现（价格 `¥`/`元`、尺寸 `cm`），
 *   不渲染框后或行尾单位；价格 `元` 后缀对读屏可见并由输入框 `aria-describedby` 关联，
 *   `¥` 前缀仅装饰性隐藏；只读展示与提示文案中的单位不受此限；
 * - 物品数据模型不携带形状字段：本组件不渲染形状输入，保存请求也不写任何形状扩展键；
 * - 规格行可留空；填写一半或超长由字段错误提示，保存入口统一拦截。
 */
import type { ItemInfoDraft } from "../item-info";
import { FieldGroup, FormGrid, FormField } from "../../../components/layout";
import {
  appendSpec,
  BARCODE_MAX,
  BRAND_MAX,
  MANUFACTURER_MAX,
  MODEL_NAME_MAX,
  removeSpec,
  sizeTextFromCm,
  SPEC_MAX_ROWS,
} from "../item-info";
import type { AddItemDraft, AddItemFieldErrors } from "../add-model";
import { ITEM_COLOR_PALETTE } from "../options";
import { ColorPicker } from "../../../components/fields/ColorPicker";
import { DimensionGroup } from "../../../components/fields/DimensionGroup";
import { SpecRows } from "../../../components/fields/SpecRows";
import { PackagingEditor } from "../../../components/fields/PackagingEditor";
import { packagingDraftFromItem, parsePackagingDraft } from "../packaging";
import { useEffect, useId, useState } from "react";

export interface ItemInfoFieldsProps {
  draft: AddItemDraft;
  fieldErrors: AddItemFieldErrors;
  onChange: (patch: Partial<AddItemDraft>) => void;
}

/**
 * 核心信息分组（基本信息 + 价格与条码）。
 *
 * @param props 草稿、字段错误与变更回调。
 * @returns 两个 FieldGroup；两个分组都允许留空。
 */
export function ItemInfoCoreFields({ draft, fieldErrors, onChange }: ItemInfoFieldsProps) {
  const reactId = useId();
  const priceId = `${reactId}-price`;
  const priceUnitId = `${priceId}-unit`;
  const priceMessageId = `${priceId}-${fieldErrors.purchasePriceCents ? "error" : "hint"}`;
  const updateInfo = (patch: Partial<ItemInfoDraft>) => {
    onChange({ info: { ...draft.info, ...patch } });
  };

  return (
    <>
      <FieldGroup id="item-info-core" title="基本信息" aside="可留空" testId="item-info-core">
        <FormGrid>
          <FormField label="品牌" htmlFor="add-brand" error={fieldErrors.brand}>
            <input
              id="add-brand"
              className="form-input"
              value={draft.info.brand}
              maxLength={BRAND_MAX}
              placeholder="如：清风"
              aria-invalid={fieldErrors.brand ? true : undefined}
              onChange={(event) => updateInfo({ brand: event.target.value })}
              data-testid="add-brand"
            />
          </FormField>
          <FormField label="厂家" htmlFor="add-manufacturer" error={fieldErrors.manufacturer}>
            <input
              id="add-manufacturer"
              className="form-input"
              value={draft.info.manufacturer}
              maxLength={MANUFACTURER_MAX}
              placeholder="生产厂家"
              aria-invalid={fieldErrors.manufacturer ? true : undefined}
              onChange={(event) => updateInfo({ manufacturer: event.target.value })}
              data-testid="add-manufacturer"
            />
          </FormField>
        </FormGrid>
        <FormField label="型号" htmlFor="add-model-name" error={fieldErrors.modelName}>
          <input
            id="add-model-name"
            className="form-input"
            value={draft.info.modelName}
            maxLength={MODEL_NAME_MAX}
            placeholder="如：3 层 100 抽"
            aria-invalid={fieldErrors.modelName ? true : undefined}
            onChange={(event) => updateInfo({ modelName: event.target.value })}
            data-testid="add-model-name"
          />
        </FormField>
      </FieldGroup>

      <FieldGroup id="item-price-barcode" title="价格与条码" aside="可留空">
        <FormGrid>
          <FormField
            label="价格"
            htmlFor={priceId}
            hint="最多两位小数"
            error={fieldErrors.purchasePriceCents}
          >
            <span className="field-affix">
              <span className="field-affix__prefix" aria-hidden="true">
                ¥
              </span>
              <input
                id={priceId}
                className="field-affix__input"
                inputMode="decimal"
                value={draft.info.priceYuan}
                placeholder="0.00"
                aria-invalid={fieldErrors.purchasePriceCents ? true : undefined}
                aria-describedby={`${priceMessageId} ${priceUnitId}`}
                onChange={(event) => updateInfo({ priceYuan: event.target.value })}
                data-testid="add-price"
              />
              <span className="field-affix__suffix" id={priceUnitId}>
                元
              </span>
            </span>
          </FormField>
          <FormField
            label="条码"
            htmlFor="add-barcode"
            hint="8、12、13 或 14 位数字"
            error={fieldErrors.barcode}
          >
            <input
              id="add-barcode"
              className="form-input"
              inputMode="numeric"
              value={draft.barcode}
              maxLength={BARCODE_MAX}
              placeholder="扫码或手动输入"
              aria-invalid={fieldErrors.barcode ? true : undefined}
              onChange={(event) => onChange({ barcode: event.target.value })}
              data-testid="add-barcode"
            />
          </FormField>
        </FormGrid>
      </FieldGroup>
    </>
  );
}

/**
 * 属性分组：颜色、尺寸、规格与包装。
 *
 * 尺寸由 `DimensionGroup` 在长/宽/高三个输入框内各自显示 `cm`，分组标签只写「尺寸」；
 * 颜色是契约里的单值字符串（≤20 字符，可空）；命名色板只负责可读展示，
 * 已有的未知自定义值保留在当前值槽位并显示「自定义颜色」，不静默改写。
 */
export function ItemInfoAttributeFields({ draft, fieldErrors, onChange }: ItemInfoFieldsProps) {
  const sizeText = draft.sizeText ?? sizeTextFromCm(draft.sizeCm) ?? ["", "", ""];
  const [packagingDraft, setPackagingDraft] = useState(() => packagingDraftFromItem(draft.packaging));
  const [packagingError, setPackagingError] = useState<string | undefined>(undefined);
  // 外部回填（进入编辑模式/保存后刷新）时同步本地草稿。
  useEffect(() => {
    setPackagingDraft(packagingDraftFromItem(draft.packaging));
  }, [draft.packaging]);
  const onPackagingChange = (next: typeof packagingDraft) => {
    setPackagingDraft(next);
    const parsed = parsePackagingDraft(next);
    setPackagingError(parsed.ok ? undefined : parsed.error);
    if (parsed.ok) onChange({ packaging: parsed.value });
  };

  return (
    <>
      <FieldGroup id="item-info-appearance" title="外观" testId="item-info-appearance">
        <FormField label="颜色" error={fieldErrors.color}>
          <ColorPicker
            value={draft.color.trim() ? draft.color : null}
            pinned={ITEM_COLOR_PALETTE.pinned}
            moreGroups={ITEM_COLOR_PALETTE.moreGroups}
            testId="add-item-color"
            onChange={(color) => onChange({ color: color ?? "" })}
          />
        </FormField>
      </FieldGroup>

      <FieldGroup id="item-info-dimensions" title="尺寸" testId="item-info-dimensions">
        <FormField label="尺寸">
          <DimensionGroup
            value={sizeText}
            testIdPrefix="add-size"
            error={fieldErrors.dimensionsCm}
            onChange={(next) => onChange({ sizeText: next })}
          />
        </FormField>
      </FieldGroup>

      <FieldGroup id="item-info-specs" title="规格" testId="item-info-specs">
        <FormField label="规格">
          <SpecRows
            rows={draft.specs}
            disabled={false}
            maxRows={SPEC_MAX_ROWS}
            error={fieldErrors.specs}
            testIdPrefix="add-spec"
            rowTestId={(index) => `add-spec-${index}`}
            rowError={(index) =>
              fieldErrors[`specs.${index}.label`] ?? fieldErrors[`specs.${index}.value`]
            }
            onChange={(specs) => onChange({ specs })}
            onAdd={() => onChange({ specs: appendSpec(draft.specs) })}
            onRemove={(index) => onChange({ specs: removeSpec(draft.specs, index) })}
          />
        </FormField>
      </FieldGroup>

      <FieldGroup id="item-info-packaging" title="包装" testId="item-info-packaging">
        <FormField label="包装">
          <PackagingEditor
            value={packagingDraft}
            error={packagingError ?? fieldErrors.packaging}
            testIdPrefix="add-packaging"
            onChange={onPackagingChange}
          />
        </FormField>
      </FieldGroup>
    </>
  );
}

/** 组合视图（测试/独立复用；页面按分组分别插入）。 */
export function ItemInfoFields(props: ItemInfoFieldsProps) {
  return (
    <>
      <ItemInfoCoreFields {...props} />
      <ItemInfoAttributeFields {...props} />
    </>
  );
}
