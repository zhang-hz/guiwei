/**
 * OpenAPI 文档组合根。
 *
 * 职责：把基础注册项与各域注册项合并，产出唯一的 OpenAPI 文档与生成物文本；
 * `scripts/generate-openapi.ts` 与契约测试只从本文件取文档，不直接接触注册细节。
 *
 * 权威文档：ADR-150、data-and-api §7（端点契约）；生成物路径：`packages/shared/openapi.json`。
 *
 * 约束：域 schema 与端点按域文件注册后在此合并；新增域必须同时登记 schema、端点与契约测试，
 * 不得在生成脚本内直接拼接文档。
 */
import { collectBaseRegistrations } from './base.js';
import { collectDomainRegistrations } from './domains.js';
import { buildOpenApiDocument, serializeOpenApiDocument } from './registry.js';
import type { OpenApiDocument, OpenApiRegistrations } from './types.js';

/**
 * 收集完整注册项（基础 + 各域）。
 *
 * @returns 可交给 {@link buildOpenApiDocument} 的全部 schema、端点与标签。
 */
export function collectGuiweiRegistrations(): OpenApiRegistrations {
  const base = collectBaseRegistrations();
  const domain = collectDomainRegistrations();
  return {
    schemas: [...base.schemas, ...domain.schemas],
    endpoints: [...base.endpoints, ...domain.endpoints],
    tags: [...base.tags],
  };
}

/**
 * 构建归位服务端 OpenAPI 3.1 文档。
 *
 * @returns 完整文档对象；同一份注册项重复构建结果逐字节一致。
 */
export function buildGuiweiOpenApiDocument(): OpenApiDocument {
  return buildOpenApiDocument(collectGuiweiRegistrations());
}

/**
 * 构建并序列化 OpenAPI 文档。
 *
 * @returns 提交到仓库的 `openapi.json` 文本（2 空格缩进、LF、以换行结尾）。
 */
export function serializeGuiweiOpenApiDocument(): string {
  return serializeOpenApiDocument(buildGuiweiOpenApiDocument());
}
