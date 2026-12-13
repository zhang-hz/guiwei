/**
 * 商品目录查询：条码商品对话框解析、条码商品图准备与商品列表。
 *
 * 约束：条码是查询键的一部分；空条码不发起请求（`enabled=false`），
 * 解析失败由页面转手动兜底，不在这里吞错误。对话框与商品图准备都按「一次生成」
 * 关闭自动重试与聚焦重取，保证同一条码不会因重新聚焦产生额外查询。
 *
 * 依赖方向：features/catalog → data（DataSource 注入、查询键）；不依赖页面/组件。
 */
import { useQuery } from "@tanstack/react-query";
import type {
  BarcodePrepareResponse,
  CatalogProductListResponse,
  CatalogProductsQuery,
  ResolveResponse,
} from "@guiwei/shared";

import { QK, STALE_TIMES } from "../../data/index";
import { useDataSource } from "../../data/datasource/context";

/** 「条码商品」对话框的一次查询输入。 */
export interface BarcodeProductLookupInput {
  /** 规范化查询值（UPC-A / UPC-E 已补 0）。 */
  barcode: string;
  /** 打开次数；同一条码重新打开对话框时递增，避免复用上一次结果。 */
  attempt: number;
}

/**
 * 「条码商品」对话框查询：一次打开只发起一次逻辑查询。
 *
 * 查询层不新增重试：失败即停，页面只保留「手动生成物品」，不在弹窗内追加自动重试；
 * 弹窗存续期间不因窗口聚焦/重连再次取数；关闭时 `gcTime: 0` 立即释放结果。
 *
 * @param input 当前打开的条码与打开次数；`null` 表示没有对话框，不发起请求。
 * @param options.enabled 是否允许发起查询（离线时为 false，保留查询键以便联网后补查一次）。
 * @returns 标准查询结果；调用方按 hit/miss/unavailable/error 渲染对话框。
 */
export function useBarcodeProductLookupQuery(
  input: BarcodeProductLookupInput | null,
  options: { enabled?: boolean } = {},
) {
  const dataSource = useDataSource();
  const normalized = input?.barcode.trim() ?? "";
  const attempt = input?.attempt ?? 0;
  return useQuery({
    queryKey: QK.catalog.resolve(normalized, attempt),
    enabled: normalized.length > 0 && (options.enabled ?? true),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    // 每次挂载（= 每次打开对话框）都取数：持久化缓存可能来自上一次生成，不能让它
    // 阻止新一次逻辑查询；弹窗存续期间则不再因聚焦/重连重复请求。
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const result = await dataSource.catalog.resolve(normalized, { signal });
      return result.data as ResolveResponse;
    },
  });
}

/**
 * 条码商品图准备：只读永久缓存并下载商品图（`POST /catalog/barcode/prepare`）。
 *
 * 服务端不调用第三方来源；失败与无图都返回 200 + warning，由页面降级为目录预填。
 * 结果只在当前生成流程内消费：关闭自动重试、不因聚焦重取，卸载即释放缓存。
 *
 * @param barcode 规范化条码；空值不发起请求。
 * @param options.enabled 离线或尚未确认商品时为 false。
 * @returns 商品图准备结果查询。
 */
export function useBarcodePrepareQuery(
  barcode: string | null,
  options: { enabled?: boolean } = {},
) {
  const dataSource = useDataSource();
  const normalized = barcode?.trim() ?? "";
  return useQuery({
    queryKey: QK.catalog.prepare(normalized),
    enabled: normalized.length > 0 && (options.enabled ?? true),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const result = await dataSource.catalog.prepare({ barcode: normalized }, { signal });
      return result.data as BarcodePrepareResponse;
    },
  });
}

/** 商品列表（管理/目录浏览用；扫码页不消费）。 */
export function useCatalogProductsQuery(query: CatalogProductsQuery) {
  const dataSource = useDataSource();
  return useQuery({
    queryKey: QK.catalog.products(query),
    staleTime: STALE_TIMES.models,
    queryFn: async ({ signal }) => {
      const result = await dataSource.catalog.listProducts(query, { signal });
      return result.data as CatalogProductListResponse;
    },
  });
}
