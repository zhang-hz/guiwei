/** 成员 DTO → 基础头像组件的展示字段；只取渲染字段，不复制业务数据。 */
import type { Member } from "@guiwei/shared";

import { ROLE_LABELS } from "../model";

export function toAvatarMember(member: Member) {
  return {
    id: member.id,
    name: member.displayName,
    role: member.role,
    roleLabel: ROLE_LABELS[member.role],
    color: member.color,
    initial: member.initial,
  };
}
