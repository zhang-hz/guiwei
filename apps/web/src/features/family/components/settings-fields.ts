/**
 * 家庭设置字段组共用的 props 契约。
 *
 * 设置页「基本信息」栏目拆成「家庭资料 / 容量默认件位 / 提醒默认」三个字段组，
 * 草稿与保存由 `SettingsBasicPanel` 单点持有：字段组只负责渲染控件并把变更回写为局部 patch。
 */
import type { FamilySettingsDraft } from "../model";

export interface SettingsFieldsProps {
  draft: FamilySettingsDraft;
  canManage: boolean;
  errors: Record<string, string>;
  /** 局部更新草稿（顶层字段或整个 capacityPoints 记录）。 */
  onChange: (patch: Partial<FamilySettingsDraft>) => void;
}
