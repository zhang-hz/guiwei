/**
 * 添加物品页的条码交接编排（从页面抽出的状态机）。
 *
 * 职责：扫码确认后按「`prepare` 读取商品图 → 有图则视觉 AI → 目录/AI 静默合并」执行一次；
 * 无图、下载失败或 AI 失败都保持目录预填，绝不阻塞表单。
 *
 * 边界：
 * - 不发起 `GET /catalog/resolve`（条码商品已由扫码对话框交接）；
 * - 不渲染、不导航、不保存；只写页面传入的草稿、识别结果与提示；
 * - 模型建议由页面在识别成功后独立触发，本模块不感知模型目录。
 *
 * 依赖方向：features/item → features/catalog（prepare 查询）+ features/ai（识别命令）
 * + `barcode-draft` 纯函数；不依赖页面/组件。
 *
 * 关键不变量：
 * - 同一次进入只处理一次（条码 + 商品 id 作键），避免重复追加商品图或重复调用 AI；
 * - 商品图由 `withCatalogPhoto` 固定到用户照片之后；已满 10 张时不加入但保留目录字段；
 * - AI 草稿只覆盖用户未编辑字段；条码始终是扫描值。
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { CatalogProduct, RecognizeResponse } from "@guiwei/shared";

import { useBarcodePrepareQuery } from "../catalog/queries";
import { recognizeOutcome, type RecognizeOutcome } from "../ai/recognize";
import {
  withCatalogPhoto,
  type AddItemDraft,
  type AddItemMergeField,
} from "./add-model";
import { applyBarcodeDraft, barcodeRecognizeHint } from "./barcode-draft";

/** 视觉识别命令（`useRecognizeDraftMutation` 的最小接口）。 */
interface RecognizeCommand {
  mutateAsync: (input: { fileId: string; hint?: string | null }) => Promise<RecognizeResponse>;
}

/** 条码交接的待处理目标：一次进入只处理一个条码 + 商品组合。 */
interface HandoffTarget {
  barcode: string;
  product: CatalogProduct;
}

/** {@link useAddItemBarcodeHandoff} 的依赖。 */
export interface AddItemBarcodeHandoffDeps {
  /** 路由交接的规范化条码。 */
  barcode: string;
  /** 扫码对话框确认的商品；未命中为 null。 */
  product: CatalogProduct | null;
  online: boolean;
  isEdit: boolean;
  /** AI 三层可用性已合成；false 时只做目录预填。 */
  aiUsable: boolean;
  /** 当前草稿（用于同步读取照片与字段）。 */
  draftRef: MutableRefObject<AddItemDraft>;
  /** 用户已编辑字段；AI 合并时保持这些字段不变。 */
  editedFieldsRef: MutableRefObject<ReadonlySet<AddItemMergeField>>;
  recognize: RecognizeCommand;
  setDraft: (updater: (current: AddItemDraft) => AddItemDraft) => void;
  setRecognition: (outcome: RecognizeOutcome | null) => void;
  setCatalogNotice: (notice: string | null) => void;
}

/** 无图/下载失败时的用户可读提示；不出现端点、缓存或状态码。 */
const PREPARE_FALLBACK_NOTICE = "商品图没能下载，仍可保存；已按商品资料填入。";
const NO_IMAGE_NOTICE = "没有可用的商品图，已按商品资料填入，可以手动修改。";
const PHOTO_LIMIT_NOTICE = "已有 10 张照片，商品图没有加入；已按商品资料填入。";
const AI_UNAVAILABLE_NOTICE = "AI 当前不可用，已按商品资料填入，可以手动修改。";
const AI_FALLBACK_NOTICE = "AI 识别没有完成，已按商品资料填入，可以手动修改。";

/** 合并两条提示，保持先出现的提示在前。 */
function joinNotice(first: string | null, second: string | null): string | null {
  const parts = [first, second].filter((part): part is string => Boolean(part?.trim()));
  return parts.length > 0 ? parts.join("；") : null;
}

/**
 * 创建条码交接流程。
 *
 * @param deps 条码/商品、在线与 AI 可用性、页面状态 setter。
 * @returns 无返回值；页面的条码深链对话框确认后只需更新 `product` 即可触发。
 */
export function useAddItemBarcodeHandoff(deps: AddItemBarcodeHandoffDeps): void {
  const {
    barcode,
    product,
    online,
    isEdit,
    aiUsable,
    draftRef,
    editedFieldsRef,
    recognize,
    setDraft,
    setRecognition,
    setCatalogNotice,
  } = deps;
  const [target, setTarget] = useState<HandoffTarget | null>(null);
  const startedRef = useRef<string | null>(null);
  const handledRef = useRef<string | null>(null);
  /** 当前活动交接键；重置后迟到的 AI 结果不再写入新草稿。 */
  const activeKeyRef = useRef<string | null>(null);

  // 没有待交接商品（手动新建、继续添加后重置）时清掉目标，避免遗留旧的 prepare 查询。
  useEffect(() => {
    if (product) return;
    setTarget(null);
    activeKeyRef.current = null;
  }, [product]);

  useEffect(() => {
    if (isEdit || !online || !product) return;
    const normalized = barcode.trim();
    if (!normalized) return;
    const key = `${normalized}:${product.id}`;
    if (startedRef.current === key) return;
    startedRef.current = key;
    activeKeyRef.current = key;
    setTarget({ barcode: normalized, product });
  }, [barcode, isEdit, online, product]);

  const prepare = useBarcodePrepareQuery(target?.barcode ?? null, {
    enabled: target !== null && online,
  });

  const applyVisualDraft = useCallback(
    async (currentTarget: HandoffTarget, imageFileId: string, baseNotice: string | null) => {
      try {
        const response = await recognize.mutateAsync({
          fileId: imageFileId,
          hint: barcodeRecognizeHint(currentTarget.product),
        });
        // 页面已重置/切换到别的条码：迟到的识别结果不写回当前草稿。
        if (
          activeKeyRef.current !== `${currentTarget.barcode}:${currentTarget.product.id}`
        ) {
          return;
        }
        const outcome = recognizeOutcome(response);
        if (outcome.status !== "recognized" || outcome.draft === null) {
          setCatalogNotice(joinNotice(baseNotice, AI_FALLBACK_NOTICE));
          return;
        }
        const next = applyBarcodeDraft(
          draftRef.current,
          {
            product: currentTarget.product,
            ai: outcome.draft,
            barcode: currentTarget.barcode,
          },
          { skipFields: editedFieldsRef.current },
        );
        draftRef.current = next;
        setDraft(() => next);
        setRecognition(outcome);
        setCatalogNotice(joinNotice(baseNotice, outcome.notice));
      } catch {
        // 视觉 AI 失败不改变表单可用性；目录预填已经生效。
        setCatalogNotice(joinNotice(baseNotice, AI_FALLBACK_NOTICE));
      }
    },
    [draftRef, editedFieldsRef, recognize, setCatalogNotice, setDraft, setRecognition],
  );

  useEffect(() => {
    if (!target) return;
    if (prepare.isPending) return;
    // 查询尚未开始（离线）时保持未处理，联网后同一目标继续。
    if (!prepare.data && !prepare.isError) return;
    const key = `${target.barcode}:${target.product.id}`;
    if (handledRef.current === key) return;
    handledRef.current = key;

    if (prepare.isError || !prepare.data) {
      setCatalogNotice(PREPARE_FALLBACK_NOTICE);
      return;
    }
    const response = prepare.data;
    const warning = response.warning?.trim() || null;
    const imageFileId = response.imageFileId;
    if (!imageFileId) {
      setCatalogNotice(warning ? (warning.endsWith("。") ? warning : `${warning}。`) : NO_IMAGE_NOTICE);
      return;
    }

    const result = withCatalogPhoto(draftRef.current, imageFileId);
    if (result.added) {
      draftRef.current = result.draft;
      setDraft(() => result.draft);
    }
    const baseNotice = result.added
      ? warning
      : joinNotice(PHOTO_LIMIT_NOTICE, warning);
    setCatalogNotice(baseNotice);
    if (!aiUsable) {
      setCatalogNotice(joinNotice(baseNotice, AI_UNAVAILABLE_NOTICE));
      return;
    }
    void applyVisualDraft(target, imageFileId, baseNotice);
  }, [
    aiUsable,
    applyVisualDraft,
    draftRef,
    prepare.data,
    prepare.isError,
    prepare.isPending,
    setCatalogNotice,
    setDraft,
    target,
  ]);
}
