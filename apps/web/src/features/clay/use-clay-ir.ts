/**
 * 模型 IR 数据 hook（features/clay）：把物品绑定的精确 revision manifest 解析为可渲染 Clay IR。
 *
 * 链路：`manifestUrl`（精确 revision 的不可变 manifest）→ manifest JSON 的 `ir.contentUrl`
 * → 内容寻址 IR 资产。绑定身份是内容摘要，manifest 与 IR 资产均不可变，因此成功结果可长期缓存。
 *
 * 职责：只读解析、最小结构校验与缓存；失败返回结构化 `ClayIrFetchError`，页面显示明确
 * 不可用状态，不回退其他 revision 或库内置形状冒充绑定内容。
 *
 * 边界：不渲染、不改绑定、不做颜色重映射（由 `clay-model-source`/渲染组件承担）；
 * 不构造资产 URL（只用 manifest 下发的 `contentUrl`）。
 *
 * 依赖方向：`@tanstack/react-query`、`@guiwei/shared` IR/manifest 类型、同目录类型；
 * 禁止依赖页面。
 *
 * 关键不变量：manifest 或 IR 缺失/非法时向上抛结构化错误；不伪造内容。
 *
 * @remarks 物品 DTO 只提供绑定 revision 的 manifest 地址；IR 与测量都从该精确内容读取，
 * 因此物品展示不会随模型后续发布漂移。
 */
import { useQuery } from "@tanstack/react-query";

import type { ClayIR, ModelRevisionManifest } from "@guiwei/shared";

import type { ClayIrData, ClayIrError, ClayIrQueryResult } from "./types";

/** 模型库查询键根（持久化白名单使用）。 */
export const CLAY_QUERY_ROOT = "models" as const;

/** 结构化 IR 加载错误。 */
export class ClayIrFetchError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, retryable: boolean) {
    super(message);
    this.name = "ClayIrFetchError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/** 读取 JSON；失败映射为结构化错误（不回显服务端 detail）。 */
async function fetchJson<T>(url: string, signal: AbortSignal | undefined): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json" },
      credentials: "same-origin",
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ClayIrFetchError(0, "CLAY_IR_NETWORK_ERROR", "IR 资产网络不可达", true);
  }
  if (!response.ok) {
    const retryable = response.status >= 500;
    throw new ClayIrFetchError(
      response.status,
      response.status === 404 ? "NOT_FOUND" : "CLAY_IR_UNAVAILABLE",
      response.status === 404 ? "模型内容不存在" : "模型内容资产不可用",
      retryable,
    );
  }
  return (await response.json()) as T;
}

/** 最小结构校验：只接受 Clay Scene IR v2 根文档（完整 schema 由渲染层校验）。 */
function assertClayIr(value: unknown): asserts value is ClayIR {
  if (typeof value !== "object" || value === null) {
    throw new ClayIrFetchError(422, "CLAY_IR_INVALID", "IR 内容为空", false);
  }
  const candidate = value as { format?: unknown; version?: unknown; root?: { kind?: unknown } };
  if (
    candidate.format !== "guiwei.clay.scene" ||
    candidate.version !== 2 ||
    typeof candidate.root !== "object" ||
    candidate.root === null ||
    candidate.root.kind !== "group"
  ) {
    throw new ClayIrFetchError(422, "CLAY_IR_INVALID", "IR 结构不符合 Clay Scene IR v2", false);
  }
}

/**
 * 由精确 revision manifest 地址读取 IR。
 *
 * @param manifestUrl 绑定 revision 的不可变 manifest 地址。
 * @param signal 取消信号。
 * @returns IR 数据（hash 使用 manifest 内容摘要）。
 * @throws {@link ClayIrFetchError} manifest/IR 缺失、不可读或结构非法。
 */
export async function fetchClayIr(
  manifestUrl: string,
  signal?: AbortSignal,
): Promise<ClayIrData> {
  const manifest = await fetchJson<ModelRevisionManifest>(manifestUrl, signal);
  const irPayload = await fetchJson<unknown>(manifest.ir.contentUrl, signal);
  assertClayIr(irPayload);
  return {
    ir: irPayload,
    irHash: manifest.contentDigest,
    kitVersion: irPayload.kitVersion,
    version: null,
    stats: null,
    paletteRemap: [],
    etag: null,
  };
}

/** 把任意异常归一为 UI 可消费的错误描述。 */
function toClayIrError(error: unknown): ClayIrError {
  if (error instanceof ClayIrFetchError) {
    return { status: error.status, code: error.code, message: error.message, retryable: error.retryable };
  }
  return {
    status: 0,
    code: "CLAY_IR_INTERNAL",
    message: error instanceof Error ? error.message : String(error),
    retryable: true,
  };
}

/**
 * 读取精确 revision 的 IR（TanStack Query）。
 *
 * @param manifestUrl manifest 地址；null/空串表示未绑定，不请求。
 * @param enabled 额外开关。
 * @returns 状态 + 数据 + 重试。
 */
export function useClayIr(manifestUrl: string | null, enabled = true): ClayIrQueryResult {
  const active = enabled && manifestUrl !== null && manifestUrl.length > 0;
  const query = useQuery({
    queryKey: [CLAY_QUERY_ROOT, "manifest-ir", manifestUrl],
    queryFn: ({ signal }) => fetchClayIr(manifestUrl ?? "", signal),
    enabled: active,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  return {
    status: query.isLoading ? "loading" : query.isError ? "error" : active ? "ready" : "idle",
    data: query.data ?? null,
    error: query.error === null || query.error === undefined ? null : toClayIrError(query.error),
    fromCache: false,
    retry: () => {
      void query.refetch();
    },
  };
}
