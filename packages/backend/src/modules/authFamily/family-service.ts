import { FamilyServiceCore, type FamilyServiceOptions } from './family-core.js';
import { FamilyCrudMethods } from './family-crud.js';
import { FamilyInvitationMethods } from './family-invitations.js';
import { FamilyMemberMethods } from './family-members.js';
import { FamilyOwnerMethods } from './family-ownership.js';
import { FamilyPreferenceMethods } from './family-preferences.js';

/**
 * 家庭服务门面：以 mixin 组合五个职责文件的公共方法。
 *
 * 职责：保持拆分前的公共 API 不变（构造函数 + 家庭 CRUD/成员/邀请/所有权/偏好方法），
 * API 依赖容器与测试仍注入单一 `FamilyService` 实例。
 *
 * 边界：不在此实现业务逻辑；行为/错误码与拆分前逐字等价（实现位于同目录职责文件）。
 */
export { deepMerge } from './family-dto.js';
export type { FamilyServiceOptions };

/** 混合进门面的职责类列表。 */
const FAMILY_METHOD_MIXINS = [
  FamilyCrudMethods,
  FamilyMemberMethods,
  FamilyInvitationMethods,
  FamilyOwnerMethods,
  FamilyPreferenceMethods,
] as const;

/**
 * 家庭服务（公共 API 门面）。
 *
 * @remarks 方法由 {@link FAMILY_METHOD_MIXINS} 在原型上组合；类型由同名 interface 合并声明。
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export class FamilyService extends FamilyServiceCore {}

/** 门面类型合并：声明组合后的公共方法签名（mixin 惯用形态；原型方法由 applyMixins 注入）。 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export interface FamilyService
  extends FamilyCrudMethods,
    FamilyMemberMethods,
    FamilyInvitationMethods,
    FamilyOwnerMethods,
    FamilyPreferenceMethods {}

/** 把职责类原型方法复制到门面原型（不复制构造函数）。 */
function applyMixins(target: { prototype: object }, sources: readonly { prototype: object }[]): void {
  for (const source of sources) {
    for (const name of Object.getOwnPropertyNames(source.prototype)) {
      if (name === 'constructor') {
        continue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(source.prototype, name);
      if (descriptor !== undefined) {
        Object.defineProperty(target.prototype, name, descriptor);
      }
    }
  }
}

applyMixins(FamilyService, FAMILY_METHOD_MIXINS);
