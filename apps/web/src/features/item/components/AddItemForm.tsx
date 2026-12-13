/**
 * 添加/编辑物品表单（统一表单骨架）。
 *
 * 职责：按「身份块 → 吸顶分组大纲 → 照片 → 基本信息 → 价格与条码 → 分类与标签 →
 * 单位与日期 → 数量与批次 → 属性 → 存放位置 → 备注」编排表单；字段分组由共享
 * FieldGroup/FormGrid 承担，字段控件由 `ItemInfoFields` / 中段字段组件渲染。
 * 表单状态与命令由 `screens/AddItem` 持有，本组件只上报变更与保存意图。
 *
 * 边界：
 * - 不读路由/数据源，不发请求；照片、模型推荐、识别提示与冲突条由页面以槽位注入；
 * - 不做校验：`fieldErrors` 来自共享纯函数，本组件只把错误放回字段/分组同槽位；
 * - 形状字段已按产品确认删除：本组件不渲染形状选择，3D 预览仍读取草稿里的既有形状；
 * - 页面级间距只由 `features/item/add-page.css` 的页面骨架承担，本组件不写 margin 链。
 *
 * 依赖方向：features/item/components → components/{layout,screens}、features/taxonomy；
 * 不依赖 screens/路由。
 *
 * 关键不变量：
 * - 首屏身份块先于字段：照片/名称/元信息必须在第一个分组之前；
 * - 分组大纲吸顶且与 FieldGroup 的 scroll-margin-top 对齐，长表单永远知道自己在哪一组；
 * - 字段错误替换提示占同一槽位（不把控件向下推），保存失败时滚到第一个错误字段；
 * - 每页唯一主操作在 ActionDock（页面底部），表单内不出现第二个 primary。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LotDTO } from "@guiwei/shared";

import { Badge, FieldGroup, FormOutline, SettingsRow, Sheet } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { useBindableModelsQuery } from "../queries";
import { ModelBindingPanel } from "./ModelBindingSheet";
import { usePrefersReducedMotion } from "../../../lib/use-reduced-motion";
import { AddNote } from "../../../components/screens/AddFlowPanels";
import styles from "../../../components/screens/AddItemForm.module.css";
import { ItemPreview } from "../../../components/ItemPreview";
import type { Item } from "../../../data/model";
import type {
  AddItemDraft,
  AddItemFieldErrors,
  AddItemPreselectedModel,
} from "../add-model";
import { ItemInfoAttributeFields, ItemInfoCoreFields } from "./ItemInfoFields";
import {
  ItemLocationField,
  ItemNoteField,
  ItemQuantityBatchFields,
  ItemUnitDateFields,
} from "./AddItemFormFields";
import { TaxonomyFields } from "../../taxonomy/components/TaxonomyFields";

/** 长表单的分组大纲：顺序与渲染顺序一致，只做滚动定位，不改提交结构。 */
const FORM_OUTLINE_ITEMS = [
  { id: "add-step-photo", label: "照片" },
  { id: "item-info-core", label: "基本信息" },
  { id: "item-price-barcode", label: "价格条码" },
  { id: "add-taxonomy-section", label: "分类标签" },
  { id: "add-step-unit", label: "单位日期" },
  { id: "add-step-quantity", label: "数量批次" },
  { id: "item-info-appearance", label: "外观" },
  { id: "item-info-dimensions", label: "尺寸" },
  { id: "item-info-specs", label: "规格" },
  { id: "item-info-packaging", label: "包装" },
  { id: "add-model-section", label: "模型" },
  { id: "add-step-location", label: "位置" },
  { id: "add-step-note", label: "备注" },
] as const;

/** 字段错误按此顺序决定「跳到第一个问题」的目标，保证与视觉顺序一致。 */
const ERROR_FIELD_ORDER: readonly string[] = [
  "name",
  "categoryId",
  "tagIds",
  "unit",
  "quantity",
  "lots",
  "placement",
  "photo",
  "tags",
  "note",
  "barcode",
  "brand",
  "model",
  "color",
];

/** 表单顶部反馈条：保存失败或校验提示。 */
export type { AddItemFormFeedback } from "./AddItemActionDock";

/** 预选模型目录 Sheet：复用共享目录选择器，选择只回传目录项，不产生写请求。 */
function ModelPreselectSheet({
  open,
  online,
  selected,
  onClose,
  onSelect,
  onClear,
}: {
  open: boolean;
  online: boolean;
  selected: AddItemPreselectedModel | null;
  onClose: () => void;
  onSelect: (value: AddItemPreselectedModel) => void;
  onClear: () => void;
}) {
  const query = useBindableModelsQuery(open);
  const currentModelId = selected?.modelId ?? null;
  const currentRevisionDigest = selected?.revisionDigest ?? null;
  const choose = (modelId: string, revisionDigest: string) => {
    const entry = query.data?.items.find((item) => item.id === modelId);
    if (!entry) return;
    onSelect({
      modelId: entry.id,
      revisionDigest,
      modelName: entry.name,
      scope: entry.scope,
    });
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="选择模型"
      subtitle="给这件物品选一个模型"
      detent="large"
      testId="add-model-preselect-sheet"
    >
      <ModelBindingPanel
        currentModelId={currentModelId}
        currentRevisionDigest={currentRevisionDigest}
        busy={false}
        online={online}
        error={null}
        onClose={onClose}
        onBind={choose}
        onUnbind={onClear}
        backLabel="取消"
        selectedLabel="已选择"
        unbindLabel="不关联模型"
      />
    </Sheet>
  );
}

export interface AddItemFormProps {
  draft: AddItemDraft;
  preview: Item;
  badgeText: string;
  badgeTone: "ai" | "manual";
  aiNotice: string | null;
  locationText: string;
  fieldErrors: AddItemFieldErrors;
  /** 编辑模式：标题/保存按钮文案与动作不同，照片与冲突区由页面注入。 */
  isEdit?: boolean;
  /** 编辑模式下位置在详情页调整，这里只展示不可改。 */
  locationLocked?: boolean;
  /** 库存型物品数量走库存命令，表单不能改。 */
  quantityLocked?: boolean;
  /** 当前角色是否可写；viewer 不渲染批次编辑区。 */
  canWrite?: boolean;
  /** 浏览器在线状态；离线时批次输入禁用并说明。 */
  online?: boolean;
  /** 编辑模式的已有批次（只读展示，不随 PATCH 提交）。 */
  editLots?: readonly LotDTO[];
  /** 批次数量单位（编辑模式展示；新建固定以「件」提交）。 */
  unit?: string;
  /** 照片管理区（新建为本地草稿，编辑为服务端照片）。 */
  photoSection?: ReactNode;
  /** 添加页预选模型（只保存在本地，保存后由成功阶段关联）。 */
  modelPreselect?: AddItemPreselectedModel | null;
  /** 预选模型变化；null 表示移除预选。 */
  onPreselectModel?: (value: AddItemPreselectedModel | null) => void;
  /** 409 冲突条（编辑模式）。 */
  conflictBar?: ReactNode;
  /** 身份块元信息（分类/状态/数量）；由页面按当前数据生成。 */
  metaText?: string;
  /** 照片分组说明（计数）；由页面按当前照片数生成（保留 add-photo-count 契约）。 */
  photoSummary?: ReactNode;
  /** 身份块第二行说明（AI 状态/编辑提示）；由页面生成，缺省按编辑/新建给默认文案。 */
  identityHint?: string;
  /** 单位只读原因（库存型物品）。 */
  unitLockedReason?: string | null;
  /** 有效期只读原因（库存型物品按批次到期）。 */
  expiresLockedReason?: string | null;
  onChange: (patch: Partial<AddItemDraft>) => void;
  onOpenLocation: () => void;
}

export function AddItemForm({
  draft,
  preview,
  badgeText,
  badgeTone,
  aiNotice,
  locationText,
  fieldErrors,
  isEdit = false,
  locationLocked = false,
  quantityLocked = false,
  canWrite = true,
  online = true,
  editLots = [],
  unit = "件",
  photoSection = null,
  modelPreselect = null,
  onPreselectModel,
  conflictBar = null,
  metaText,
  photoSummary,
  identityHint,
  unitLockedReason = null,
  expiresLockedReason = null,
  onChange,
  onOpenLocation,
}: AddItemFormProps) {
  const placementError = fieldErrors.placement;
  const reducedMotion = usePrefersReducedMotion();
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const formRef = useRef<HTMLDivElement | null>(null);
  const lastErrorKeyRef = useRef<string | null>(null);
  const fallbackMeta = `${draft.category.trim() || "未分类"} · ${draft.quantity} ${unit}`;

  // 保存失败/校验失败后把第一个错误字段滚入视口：错误在长页中段时，
  // 用户点底部保存看不到提示，会误以为按钮没生效。滚动目标按错误出现顺序，
  // 滚动位置扣掉吸顶大纲高度，标题不会被大纲盖住。
  useEffect(() => {
    const keys = ERROR_FIELD_ORDER.filter((key) => Boolean(fieldErrors[key]));
    const first = keys[0] ?? Object.keys(fieldErrors)[0];
    if (!first) {
      lastErrorKeyRef.current = null;
      return;
    }
    if (lastErrorKeyRef.current === first) return;
    lastErrorKeyRef.current = first;
    const frame = window.requestAnimationFrame(() => {
      const form = formRef.current;
      if (!form) return;
      const invalid =
        form.querySelector<HTMLElement>(
          '[aria-invalid="true"], .form-field__error, .form-field__error-text',
        ) ?? null;
      const target = invalid?.closest<HTMLElement>("[data-field-group]") ?? invalid;
      // jsdom 等无布局环境没有 scrollIntoView；真实浏览器中用于把首个错误字段滚入视野。
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });
      }
      if (invalid instanceof HTMLInputElement || invalid instanceof HTMLTextAreaElement) {
        invalid.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fieldErrors, reducedMotion]);

  const nameError = fieldErrors.name;

  return (
    <div className={`add-body add-body--form ${styles.cards}`} data-testid="add-form" ref={formRef}>
      <div className={styles.identity} data-invalid={nameError ? "1" : undefined}>
        <div className={styles.previewCanvas}>
          <ItemPreview item={preview} size={88} />
        </div>
        <div className={styles.identityBody}>
          <span
            className={`badge ${badgeTone === "ai" ? "badge--accent" : ""}`}
            data-testid="add-ai-badge"
            data-tone={badgeTone}
          >
            {badgeText}
          </span>
          <div className={styles.nameRow}>
            <input
              className={`${styles.name} tap-input`}
              value={draft.name}
              onChange={(event) => onChange({ name: event.target.value })}
              placeholder="物品名称"
              aria-label="物品名称（必填）"
              aria-required="true"
              aria-invalid={nameError ? true : undefined}
              maxLength={80}
              data-testid="add-name"
            />
            <span className="form-field__required" aria-hidden="true">
              必填
            </span>
          </div>
          <span className={styles.identityMeta}>{metaText ?? fallbackMeta}</span>
          {nameError ? (
            <p className={styles.identityError} role="alert">
              {nameError}
            </p>
          ) : (
            <span className={styles.identityMeta}>
              {identityHint ?? (isEdit ? "点击名称可直接修改" : "识别或手动填写，保存后归位")}
            </span>
          )}
        </div>
      </div>

      {aiNotice && (
        <AddNote
          icon="sparkle"
          role="status"
          testId="add-ai-notice"
          data={{ "data-badge-tone": badgeTone }}
        >
          {aiNotice}
        </AddNote>
      )}

      {draft.barcode.length > 0 && (
        <div className="scan-product-card">
          <span className="scan-product-card__badge">扫码录入</span>
          <span className="scan-product-card__name">条码已带入，保存后可在详情核对</span>
          <span className="scan-product-card__barcode">{draft.barcode}</span>
        </div>
      )}

      {conflictBar}

      <FormOutline items={FORM_OUTLINE_ITEMS} testId="add-form-outline" />

      <div className="add-form-groups" data-testid="add-form-groups">
        <FieldGroup
          id="add-step-photo"
          title="照片"
          aside={photoSummary}
          testId="add-photo-group"
        >
          {photoSection}
        </FieldGroup>

        <ItemInfoCoreFields draft={draft} fieldErrors={fieldErrors} onChange={onChange} />

        <FieldGroup id="add-taxonomy-section" title="分类与标签" testId="add-taxonomy-section">
          <TaxonomyFields
            categoryId={draft.categoryId}
            tagIds={draft.tagIds}
            disabledReason={
              !online
                ? "当前离线，分类与标签需要联网后才能选择"
                : !canWrite
                  ? "只读成员不能修改分类与标签"
                  : null
            }
            onChange={(patch) => {
              if (patch.categoryId !== undefined) onChange({ categoryId: patch.categoryId });
              if (patch.tagIds !== undefined) onChange({ tagIds: patch.tagIds });
            }}
          />
        </FieldGroup>

        <ItemUnitDateFields
          draft={draft}
          fieldErrors={fieldErrors}
          onChange={onChange}
          unitLockedReason={unitLockedReason}
          expiresLockedReason={expiresLockedReason}
        />

        <ItemQuantityBatchFields
          draft={draft}
          fieldErrors={fieldErrors}
          onChange={onChange}
          isEdit={isEdit}
          quantityLocked={quantityLocked}
          canWrite={canWrite}
          online={online}
          editLots={editLots}
          unit={unit}
        />

        <ItemInfoAttributeFields draft={draft} fieldErrors={fieldErrors} onChange={onChange} />

        {onPreselectModel ? (
          <FieldGroup
            id="add-model-section"
            title="模型"
            aside="可选"
            testId="add-model-section"
          >
            <SettingsRow
              density="compact"
              label="模型"
              testId="add-model-row"
              value={
                modelPreselect ? (
                  <span data-testid="add-model-preselected">
                    <Badge tone={modelPreselect.scope === "system" ? "accent" : "neutral"}>
                      {modelPreselect.scope === "system" ? "系统" : "家庭"}
                    </Badge>{" "}
                    <span title={modelPreselect.modelName}>{modelPreselect.modelName}</span>
                  </span>
                ) : (
                  <span data-testid="add-model-empty">未选择</span>
                )
              }
              control={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setModelPickerOpen(true)}
                  disabled={!online}
                  title={!online ? "当前离线，选择模型需要联网" : undefined}
                  testId={modelPreselect ? "add-model-change" : "add-model-select"}
                >
                  {modelPreselect ? "更换" : "选择模型"}
                </Button>
              }
              description={
                !online
                  ? "当前离线，选择模型需要联网。"
                  : "保存后，物品详情会显示这个模型的 3D 外观；之后可随时更换。"
              }
            />
          </FieldGroup>
        ) : null}

        <ItemLocationField
          locationText={locationText}
          locationLocked={locationLocked}
          error={placementError}
          onOpenLocation={onOpenLocation}
        />

        <ItemNoteField draft={draft} fieldErrors={fieldErrors} onChange={onChange} />
      </div>

      {modelPickerOpen && (
        <ModelPreselectSheet
          open
          online={online}
          selected={modelPreselect}
          onClose={() => setModelPickerOpen(false)}
          onSelect={(value) => onPreselectModel?.(value)}
          onClear={() => {
            onPreselectModel?.(null);
            setModelPickerOpen(false);
          }}
        />
      )}
    </div>
  );
}

