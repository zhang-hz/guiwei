/**
 * 条码深链 `/add?barcode=` 的「条码商品」对话框交接（从页面抽出的状态机）。
 *
 * 职责：没有扫码页交接 state 时，用共享「条码商品」对话框查询一次；确认命中后把商品
 * 字段合入草稿并交给条码交接（prepare → 视觉 AI）；未命中/不可用/失败/关闭都只保留条码。
 *
 * 边界：
 * - 不渲染对话框、不导航；不在确认后再次查询；
 * - 不调用 `prepare` 或视觉 AI（由 `useAddItemBarcodeHandoff` 消费 `handoffProduct`）；
 * - 深链条码格式非法时不打开对话框，由表单校验处理。
 *
 * 依赖方向：features/item → features/catalog（共享对话框查询/图形）+ 同域静默合并；
 * 不依赖页面/组件。
 *
 * 关键不变量：
 * - 一次进入只挂载一次查询；确认/手动/关闭后查询观察者卸载，不再产生新请求；
 * - 商品命中时 `handoffProduct` 非空，未命中保持 null（条码仍写入草稿）。
 */
import { useMemo, useState, type MutableRefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CatalogProduct } from "@guiwei/shared";
import type { BarcodeFormat } from "@guiwei/shared/pure";
import { validateBarcode } from "@guiwei/shared/pure";

import { isAppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";
import { useBarcodeProductLookupQuery } from "../catalog/queries";
import { catalogResolveView } from "../catalog/model";
import {
  scannedBarcodeFromValidation,
  type ScannedBarcode,
} from "../catalog/scan-camera";
import type {
  BarcodeProductDialogState,
  BarcodeProductMissLookup,
} from "../catalog/components/BarcodeProductSheet";
import type { AddItemDraft } from "./add-model";
import type { BarcodeLookup } from "./add-route-state";
import { applyBarcodeDraft } from "./barcode-draft";

/** 深链对话框的稳定渲染属性；null 表示不打开对话框。 */
export interface AddItemDeepLinkDialog {
  /** 重绘图形使用的展示数字（UPC-A/UPC-E 保留原位数）。 */
  barcode: string;
  format: BarcodeFormat;
  state: BarcodeProductDialogState;
}

/** {@link useAddItemDeepLinkHandoff} 的依赖。 */
export interface AddItemDeepLinkHandoffDeps {
  /** URL 中的原始条码。 */
  barcode: string;
  /** 扫码页交接的查询结果；存在时表示对话框已在扫码页完成。 */
  routeLookup?: BarcodeLookup;
  /** 扫码页交接的命中商品。 */
  routeProduct: CatalogProduct | null;
  isEdit: boolean;
  online: boolean;
  draftRef: MutableRefObject<AddItemDraft>;
  setDraft: (updater: (current: AddItemDraft) => AddItemDraft) => void;
  /** 页面内提示（未收录/不可用/无图等）。 */
  onNotice: (notice: string | null) => void;
}

/** 深链对话框的待查询目标：一次进入只打开一次。 */
interface DeepLinkLookup extends ScannedBarcode {
  attempt: number;
}

/** 深链条码查询失败的可读原因；不展示状态码、端点或错误原文。 */
function barcodeLookupFailureMessage(error: unknown): string {
  if (isAppError(error) && error.status === 429) return "查询过于频繁，请稍后再试";
  return "商品查询失败，可以手动填写";
}

/**
 * 创建深链条码对话框交接。
 *
 * @param deps 条码、扫码页交接结果、在线/编辑态与草稿 setter。
 * @returns 对话框渲染属性、命中商品与确认/手动/关闭/重置命令。
 */
export function useAddItemDeepLinkHandoff(deps: AddItemDeepLinkHandoffDeps): {
  /** 对话框要渲染的属性；null 表示关闭。 */
  dialog: AddItemDeepLinkDialog | null;
  /** 命中商品；null 表示未命中或手动生成。由条码交接消费。 */
  handoffProduct: CatalogProduct | null;
  /** 规范化后的交接条码（UPC-A/UPC-E 已补齐）；供 prepare 与 AI 合并使用。 */
  handoffBarcode: string;
  confirm: (product: CatalogProduct) => void;
  manual: (lookup: BarcodeProductMissLookup) => void;
  close: () => void;
  reset: () => void;
} {
  const { barcode, routeLookup, routeProduct, isEdit, online, draftRef, setDraft, onNotice } = deps;
  const queryClient = useQueryClient();
  const [lookup, setLookup] = useState<DeepLinkLookup | null>(() => {
    if (isEdit || routeLookup !== undefined || routeProduct !== null || barcode.length === 0) {
      return null;
    }
    const validation = validateBarcode(barcode);
    if (!validation.ok) return null;
    const scanned = { ...scannedBarcodeFromValidation(validation), attempt: 1 };
    // 持久化缓存可能保留同一条码上一次深链结果；挂载查询前清掉，避免旧命中闪现。
    queryClient.removeQueries({
      queryKey: QK.catalog.resolve(scanned.barcode, scanned.attempt),
      exact: true,
    });
    return scanned;
  });
  const [handoffProduct, setHandoffProduct] = useState<CatalogProduct | null>(
    () => routeProduct ?? null,
  );
  const handoffBarcode = useMemo(() => {
    const validation = validateBarcode(barcode);
    return validation.ok ? scannedBarcodeFromValidation(validation).barcode : barcode.trim();
  }, [barcode]);

  const query = useBarcodeProductLookupQuery(
    lookup ? { barcode: lookup.barcode, attempt: lookup.attempt } : null,
    { enabled: online },
  );
  const state = useMemo<BarcodeProductDialogState>(() => {
    if (query.isError) {
      return { status: "failure", message: barcodeLookupFailureMessage(query.error) };
    }
    if (query.data) {
      const view = catalogResolveView(query.data);
      return view.status === "hit" ? { status: "hit", product: view.product } : { status: view.status };
    }
    if (!online) return { status: "offline" };
    return { status: "loading" };
  }, [online, query.data, query.error, query.isError]);

  const confirm = (product: CatalogProduct) => {
    if (!lookup) return;
    const next = applyBarcodeDraft(draftRef.current, {
      product,
      ai: null,
      barcode: lookup.barcode,
    });
    draftRef.current = next;
    setDraft(() => next);
    setLookup(null);
    setHandoffProduct(product);
    onNotice(null);
  };

  const manual = (nextLookup: BarcodeProductMissLookup) => {
    if (lookup) {
      const next = applyBarcodeDraft(draftRef.current, {
        product: null,
        ai: null,
        barcode: lookup.barcode,
      });
      draftRef.current = next;
      setDraft(() => next);
    }
    setLookup(null);
    setHandoffProduct(null);
    onNotice(
      nextLookup === "miss"
        ? "这个条码还没有收录，已保留条码；填写名称与分类后保存即可。"
        : "商品目录暂时不可用，已保留条码；手动填写后保存即可。",
    );
  };

  const close = () => setLookup(null);

  const reset = () => {
    setLookup(null);
    setHandoffProduct(null);
  };

  return {
    dialog: lookup
      ? { barcode: lookup.displayBarcode, format: lookup.format, state }
      : null,
    handoffProduct,
    handoffBarcode,
    confirm,
    manual,
    close,
    reset,
  };
}
