/**
 * 首页域（home）后端模块：`GET /home/summary` 聚合。
 *
 * 职责：暴露 `HomeService`，聚合 spaces/containers/items 的既有 service 输出；不拥有表结构。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.15；
 * `docs/architecture/backend/inventory-and-catalog.md` §6。
 */
export {
  HomeService,
  type HomeInventoryPort,
  type HomeNotifySummaryPort,
  type HomeScope,
  type HomeServiceOptions,
} from './home-service.js';
export { createHomeInventoryPort } from './inventory-port.js';
