/**
 * 商品目录查询：条码解析与商品列表。
 *
 * 约束：条码是查询键的一部分；空条码不发起请求（`enabled=false`），
 * 解析失败由页面转手动兜底，不在这里吞错误。
 */
import { useQuery } from "@tanstack/react-query";
import type { CatalogProductListResponse, CatalogProductsQuery, ResolveResponse } from "@guiwei/shared";

import { QK, STALE_TIMES } from "../../data/index";
import { useDataSource } from "../../data/datasource/context";

/** 条码解析（`GET /catalog/resolve?barcode=`）；返回完整的 hit/miss/unavailable 视图。 */
export function useBarcodeResolveQuery(barcode: string | null) {
  const dataSource = useDataSource();
  const normalized = barcode?.trim() ?? "";
  return useQuery({
    queryKey: QK.catalog.resolve(normalized),
    enabled: normalized.length > 0,
    staleTime: STALE_TIMES.search,
    queryFn: async ({ signal }) => {
      const result = await dataSource.catalog.resolve(normalized, { signal });
      return result.data as ResolveResponse;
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
