/**
 * 域注册项组合：全部 §7 域 schema 组件与端点。
 *
 * 职责：把两批域 schema 与端点注册项汇总为 `document.ts` 可合并的形状；
 * 域端点按 `data-and-api` 表格逐条登记，路径/权限/幂等/If-Match 与文档一致。
 *
 * 权威文档：ADR-150；`docs/architecture/implementation/data-and-api.md` §7.1–§7.16。
 *
 * 约束：新增域必须同时登记 schema 与端点，并在契约测试中断言数量与引用完整性。
 */
import { DOMAIN_SCHEMAS } from './domain-schemas.js';
import { PLATFORM_SCHEMAS } from './domain2-schemas.js';
import { AUTH_ENDPOINTS } from './endpoints-auth.js';
import { CONTAINER_ENDPOINTS, CABINET_ENDPOINTS, ROOM_ENDPOINTS } from './endpoints-spaces.js';
import { FAMILY_ENDPOINTS } from './endpoints-family.js';
import { INVENTORY_ENDPOINTS } from './endpoints-inventory.js';
import { ITEM_ENDPOINTS } from './endpoints-items.js';
import { PLATFORM_ENDPOINTS } from './endpoints-platform.js';
import { LABEL_ENDPOINTS, LABEL_SCHEMAS } from './endpoints-labels.js';
import { MANAGEMENT_ENDPOINTS, MANAGEMENT_SCHEMAS } from './endpoints-management.js';
import type { OpenApiEndpointRegistration, OpenApiSchemaRegistration } from './types.js';

/** 第一批域端点（认证/家庭/空间/容器/物品/库存）。 */
export const FIRST_BATCH_ENDPOINTS: readonly OpenApiEndpointRegistration[] = [
  ...AUTH_ENDPOINTS,
  ...FAMILY_ENDPOINTS,
  ...ROOM_ENDPOINTS,
  ...CABINET_ENDPOINTS,
  ...CONTAINER_ENDPOINTS,
  ...ITEM_ENDPOINTS,
  ...INVENTORY_ENDPOINTS,
];

/** 全部域端点注册项（两批合计；数量以 `openapi` 契约测试断言为准）。 */
export const DOMAIN_ENDPOINTS: readonly OpenApiEndpointRegistration[] = [
  ...FIRST_BATCH_ENDPOINTS,
  ...PLATFORM_ENDPOINTS,
  ...MANAGEMENT_ENDPOINTS,
  ...LABEL_ENDPOINTS,
];

/** 域注册项集合；由文档组合根与基础注册项合并。 */
export interface DomainRegistrations {
  /** 域 schema 组件。 */
  readonly schemas: readonly OpenApiSchemaRegistration[];
  /** 域端点。 */
  readonly endpoints: readonly OpenApiEndpointRegistration[];
}

/**
 * 收集全部域注册项。
 *
 * @returns 两批域 schema 组件与端点列表（不含基础组件与标签表）。
 */
export function collectDomainRegistrations(): DomainRegistrations {
  return {
    schemas: [...DOMAIN_SCHEMAS, ...PLATFORM_SCHEMAS, ...MANAGEMENT_SCHEMAS, ...LABEL_SCHEMAS],
    endpoints: DOMAIN_ENDPOINTS,
  };
}
