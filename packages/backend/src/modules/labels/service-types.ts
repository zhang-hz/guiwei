/**
 * 标签域服务公共类型（作用域/请求元信息/模板解析端口）。
 *
 * 职责：定义 labels 三个服务（code/template/print）共用的家庭作用域、请求元信息与
 * 模板解析端口；API 层与创建路径接入只依赖这些类型。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.3（依赖方向与组合根）、
 * §4.9（labels 服务公共类型与事务边界）。
 *
 * 边界：不放入具体业务方法；模板解析实现位于 `template-service.ts`（端口由它实现）。
 */
import type { LabelTemplateKind } from '@guiwei/shared';

import type { TemplateRow } from './template-repository.js';

/** 家庭作用域（与 `FamilyScope` 同构，labels 内部不依赖 DB 层实现）。 */
export interface LabelsScope {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 用户 id。 */
  readonly userId: string;
  /** 家庭成员关系 id。 */
  readonly memberId: string;
  /** 家庭角色（API 层已做权限标签校验）。 */
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
}

/** 请求元信息（审计 request_id 与客户端证据）。 */
export interface LabelsMeta {
  /** 请求链路 id（`X-Request-Id`），写入审计。 */
  readonly requestId: string;
  /** 客户端 IP（审计可选）。 */
  readonly ip?: string | undefined;
  /** User-Agent（审计可选）。 */
  readonly userAgent?: string | undefined;
}

/** 模板解析端口：默认解析链 `显式 templateId → 家庭默认 → 系统内置`。 */
export interface LabelTemplateResolver {
  /**
   * 解析生效模板。
   *
   * @param familyId 家庭 id。
   * @param kind 模板种类（由码类型决定）。
   * @param templateId 显式模板 id（可选；跨家庭/不存在抛 NOT_FOUND）。
   * @returns 模板行（系统模板 `family_id=null`）。
   */
  resolve(familyId: string, kind: LabelTemplateKind, templateId?: string): Promise<TemplateRow>;
}
