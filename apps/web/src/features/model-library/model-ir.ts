/**
 * revision IR 读取：从 manifest 的 `ir.contentUrl` 拉取不可变 Clay Scene IR（3D 预览用）。
 *
 * 职责：把 manifest 给出的内容地址转换为可渲染 `ClayIR`，并对结构做最小校验；查询键按内容
 * 地址缓存（`staleTime: Infinity`，内容寻址资产不可变）。
 *
 * 边界：不构造资产 URL（只用 manifest 下发的 `contentUrl`）、不执行 Source、不做颜色/几何推导；
 * 不把 IR 加载失败升级为整页错误——调用方回退到五视图并显示明确不可用原因。
 *
 * 依赖方向：React Query + `@guiwei/shared` 的 ClayIR 类型；禁止依赖服务端模块。
 *
 * 关键不变量：内容地址为空/失败时返回错误态而不是占位几何；资产响应必须是 IR v2 根文档。
 */
import { useQuery } from "@tanstack/react-query";
import type { ClayIR } from "@guiwei/shared";

/** 最小结构校验：只接受 Clay Scene IR v2 根文档（渲染器另有完整 schema 校验）。 */
function isClayIr(value: unknown): value is ClayIR {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { format?: unknown; version?: unknown; root?: { kind?: unknown } };
  return (
    candidate.format === "guiwei.clay.scene" &&
    candidate.version === 2 &&
    typeof candidate.root === "object" &&
    candidate.root !== null &&
    candidate.root.kind === "group"
  );
}

/** IR 读取失败（可读原因，供预览面板展示）。 */
export class ModelIrError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ModelIrError";
    this.status = status;
  }
}

/**
 * 读取 manifest 指向的 IR。
 *
 * @param contentUrl manifest 的 `ir.contentUrl`；null 表示不请求。
 * @returns 查询结果；失败时 `error` 为 {@link ModelIrError}。
 */
export function useModelIrQuery(contentUrl: string | null) {
  return useQuery({
    queryKey: ["model", "ir", contentUrl ?? ""] as const,
    enabled: Boolean(contentUrl),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async ({ signal }): Promise<ClayIR> => {
      const response = await fetch(contentUrl ?? "", {
        headers: { accept: "application/json" },
        credentials: "same-origin",
        signal,
      });
      if (!response.ok) {
        throw new ModelIrError(response.status, "IR 资产不可用");
      }
      const payload: unknown = await response.json();
      if (!isClayIr(payload)) {
        throw new ModelIrError(422, "IR 结构不符合 Clay Scene IR v2");
      }
      return payload;
    },
  });
}
