/**
 * DEV 预览模型内容夹具：内容摘要、内联五视图 SVG、最小合法 Clay IR 与 manifest 数据 URL。
 *
 * 职责：给 DEV 预览的物品绑定 / 模型库端口提供**不依赖后端**的精确 revision 内容：
 * `manifestUrl` 指向内联 manifest JSON，manifest 的 `ir.contentUrl` 指向内联 IR，预览图为内联 SVG。
 *
 * 边界：不执行真实生成/编译/渲染；摘要由种子稳定推导（不是真实哈希），仅用于预览会话语义闭环。
 * 不写入生产构建（仅被 dev-preview 模块引用）。
 *
 * 依赖方向：仅 Node 无关的纯字符串/JSON 工具；不依赖 React/数据层。
 *
 * 关键不变量：同一 `(modelId, digest)` 的 manifest/IR 地址稳定；IR 为 Clay Scene IR v2 最小合法根文档。
 */

/** 由种子生成稳定的 `sha256:` 摘要（预览不计算真实哈希，只保证格式与唯一性）。 */
export function previewDigest(seed: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const chunk = hash.toString(16).padStart(8, "0");
  return `sha256:${chunk.repeat(8).slice(0, 64)}`;
}

/** 内联 SVG 预览（五视图使用不同视图标签，避免伪装真实资产）。 */
export function previewSvg(label: string, view: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240"><rect width="320" height="240" fill="#f4efe6"/><rect x="90" y="66" width="140" height="108" rx="18" fill="#c9805c"/><rect x="90" y="66" width="140" height="18" rx="9" fill="#d99a74"/><text x="160" y="206" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#6b6258">${label} · ${view}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** 最小合法 Clay IR（单盒）数据 URL：让 DEV 预览的 3D 预览有可渲染内容。 */
export function previewIrUrl(seed: string): string {
  const palette = {
    primary: "#c9805c",
    secondary: "#b87856",
    accent: "#d49a74",
    paper: "#f2ecdf",
    ink: "#2d3138",
    light: "#fffaf0",
    dark: "#2a2118",
    rubber: "#3b3732",
    glow: "#ffcf70",
  };
  const ir = {
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: "clay-kit/3",
    units: "cm",
    palette,
    root: {
      kind: "group",
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      children: [
        {
          kind: "box",
          transform: { position: [0, 8.6, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [30.08, 17.2, 22.56],
          radius: 1.2,
          chamfer: 0,
          smoothness: 3,
          material: { color: palette.primary, roughness: 0.86, metalness: 0 },
        },
      ],
    },
    seed,
  };
  return `data:application/json,${encodeURIComponent(JSON.stringify(ir))}`;
}

/**
 * 精确 revision manifest 数据 URL（模型库 manifest 读投影的最小形状）。
 *
 * @param input.modelId 模型 id。
 * @param input.contentDigest revision 内容摘要。
 * @param input.name 模型名（预览图标签）。
 * @param input.measurements 测量摘要（缺省为演示盒尺寸）。
 * @returns manifest JSON 的 data URL。
 */
export function previewManifestUrl(input: {
  readonly modelId: string;
  readonly contentDigest: string;
  readonly name: string;
  readonly measurements?: Readonly<Record<string, unknown>>;
}): string {
  const manifest = {
    modelId: input.modelId,
    contentDigest: input.contentDigest,
    runtimeProfile: "clay-kit/3",
    ir: {
      assetDigest: previewDigest(`${input.contentDigest}:ir`),
      sizeBytes: 512,
      mime: "application/json",
      contentUrl: previewIrUrl(input.contentDigest),
    },
    previews: (["hero", "front", "right", "back", "left"] as const).map((view) => ({
      view,
      assetDigest: previewDigest(`${input.contentDigest}:${view}`),
      contentUrl: previewSvg(input.name, view),
    })),
    evidence: {
      assetDigests: [previewDigest(`${input.contentDigest}:evidence`)],
      evaluation: { verdict: "pass" },
    },
    versionVector: { ir: "2", kit: "clay-kit/3" },
    measurements: input.measurements ?? { widthCm: 30.1, heightCm: 17.2, depthCm: 22.6 },
    published: true,
  };
  return `data:application/json,${encodeURIComponent(JSON.stringify(manifest))}`;
}


/** 物品模型引用（`ItemModelRef` 形状）的 DEV 预览值：精确 revision + 内联 manifest。 */
export function previewItemModelRef(input: {
  readonly modelId: string;
  readonly name: string;
  readonly scope: "system" | "family";
  readonly seed: string;
  readonly overrides?: Readonly<Record<string, unknown>>;
}) {
  const revisionDigest = previewDigest(`${input.seed}:revision`);
  return {
    modelId: input.modelId,
    modelName: input.name,
    scope: input.scope,
    revisionDigest,
    currentRevisionDigest: revisionDigest,
    thumbUrl: previewSvg(input.name, "hero"),
    manifestUrl: previewManifestUrl({
      modelId: input.modelId,
      contentDigest: revisionDigest,
      name: input.name,
    }),
    overrides: input.overrides ?? {},
    resolvedStatus: "exact" as const,
    unavailableReason: null,
  };
}
