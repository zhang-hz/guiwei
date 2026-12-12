import type { FastifyInstance } from 'fastify';

import { registerAdminRoutes } from './admin.js';
import { registerCodesRoutes } from './codes.js';
import { registerLabelsRoutes } from './labels.js';
import { registerClayRenderClientRoutes } from './clay-render.js';
import { registerAdminModelLibraryRoutes } from './admin-model-library.js';
import { registerModelsCatalogRoutes } from './models-catalog.js';
import { registerModelsCommandRoutes } from './models-commands.js';
import { registerAuthFamilyRoutes } from './auth-family.js';
import { registerPairRoutes } from './auth-pair.js';
import { registerHealthRoutes } from './health.js';
import { registerJobRoutes } from './jobs.js';
import { registerHomeRoutes } from './home.js';
import { registerInventoryRoutes } from './inventory.js';
import { registerItemRoutes } from './items.js';
import { registerSpacesRoutes } from './spaces.js';
import { registerTaxonomyRoutes } from './taxonomy.js';
import { registerMediaRoutes } from './media.js';
import { registerAiRoutes } from './ai.js';
import { registerSearchRoutes } from './search.js';
import { registerCatalogRoutes } from './catalog.js';
import { registerNotifyRoutes } from './notify.js';
import { registerSecurityRoutes } from './security.js';

/**
 * 路由注册入口：每个业务模块一个文件，按模块边界装配到同一 Fastify 实例。
 *
 * 职责：集中注册顺序（健康检查 → 任务 → 认证与家庭），避免 app.ts 随模块增长而膨胀；
 * 新模块（spaces/items/inventory 等）在此追加一行注册，路由文件内部再按端点分组。
 *
 * 边界：不在此处写端点实现；公开路由与成员路由的权限标签由各路由定义自带。
 */
export function registerApiRoutes(
  app: FastifyInstance,
  options: { readonly exposeHealth: boolean } = { exposeHealth: true },
): void {
  if (options.exposeHealth) {
    registerHealthRoutes(app);
  }
  registerSecurityRoutes(app);
  registerJobRoutes(app);
  registerAuthFamilyRoutes(app);
  registerPairRoutes(app);
  registerSpacesRoutes(app);
  registerItemRoutes(app);
  registerCodesRoutes(app);
  registerLabelsRoutes(app);
  registerTaxonomyRoutes(app);
  registerHomeRoutes(app);
  registerInventoryRoutes(app);
  registerMediaRoutes(app);
  registerModelsCatalogRoutes(app);
  registerModelsCommandRoutes(app);
  registerAdminModelLibraryRoutes(app);
  registerClayRenderClientRoutes(app);
  registerAiRoutes(app);
  registerSearchRoutes(app);
  registerAdminRoutes(app);
  registerCatalogRoutes(app);
  registerNotifyRoutes(app);
}
