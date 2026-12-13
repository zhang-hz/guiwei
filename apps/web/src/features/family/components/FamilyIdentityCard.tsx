/**
 * 家庭身份卡：`/family` 首屏第一块，回答「这个家是谁」。
 *
 * 职责：家庭名、成员头像堆叠、时区中文名与创建时间；末行是「空间」入口摘要
 * （房间/柜子/物品数量），把原独立统计卡合并为身份卡内的一行元信息。
 * 边界：不读取查询、不处理写操作；成员管理、设置入口各自独立成块。
 * 依赖方向：共享 DTO 类型 + `features/family` 纯展示映射；不依赖其它页面。
 *
 * 关键不变量：
 * - 家庭名单行省略且完整文本在 `title`；时区只显示中文名，不出现存储原文；
 * - 零值不显示死数字：0 的值直接省略；全零时给一句「还没有」而不是四个 0；
 * - 空间摘要整行可点（44 命中区），是空间页的入口而不是本页的第二份仪表盘；
 * - 成员数不在本卡重复（只在成员卡头与标题成组出现一次）。
 */
import type { FamilyResponse, HomeCounts, Member } from "@guiwei/shared";

import { AvatarStack } from "../../../components/Bits";
import { Icon } from "../../../lib/icons";
import { RowButton } from "../../../components/ui";
import { formatDateLabel } from "../model";
import { timezoneDisplayLabel } from "../timezones";
import { toAvatarMember } from "./member-view";

/**
 * 空间摘要文案：只展示有值的数字，0 不参与拼接。
 *
 * @param counts 首页聚合口径计数；`undefined` 表示尚未就绪（不显示 0 占位）。
 * @returns 一行中文摘要；全零时给出行动导向的事实描述。
 */
export function familySpacesText(counts?: HomeCounts): string {
  if (counts === undefined) return "空间：查看房间与柜子";
  const parts: string[] = [];
  if (counts.rooms > 0) parts.push(`${counts.rooms} 房间`);
  if (counts.cabinets > 0) parts.push(`${counts.cabinets} 柜子`);
  if (counts.items > 0) parts.push(`${counts.items} 物品`);
  if (parts.length === 0) return "空间：还没有房间和柜子 · 去创建";
  return `空间：${parts.join(" · ")}`;
}

/** 家庭身份卡。 */
export function FamilyIdentityCard({
  family,
  members,
  counts,
  onOpenSpaces,
}: {
  family: FamilyResponse["family"];
  members: readonly Member[];
  /** 首页聚合口径的空间计数；未就绪时 undefined（不显示假 0）。 */
  counts?: HomeCounts;
  /** 打开空间页；缺省时不渲染空间摘要行。 */
  onOpenSpaces?: () => void;
}) {
  const spacesText = familySpacesText(counts);
  return (
    <section className="card family-identity" data-testid="family-identity">
      <div className="family-identity__head">
        <AvatarStack members={members.map(toAvatarMember)} size={38} />
        <div className="family-identity__text">
          <div
            className="family-identity__name t-title-2 u-clamp-1"
            title={family.name}
            data-testid="family-name"
          >
            {family.name}
          </div>
          <div className="family-identity__meta t-footnote t-tertiary">
            家庭共享空间 · {timezoneDisplayLabel(family.timezone)}
          </div>
          <div className="family-identity__meta t-footnote t-tertiary">
            创建于 {formatDateLabel(family.createdAt)}
          </div>
        </div>
      </div>

      {onOpenSpaces !== undefined && (
        <RowButton
          layout="list"
          ariaLabel={`${spacesText}，打开空间`}
          testId="family-spaces-summary"
          onClick={onOpenSpaces}
        >
          <span className="list-row__body">
            <span className="list-row__title">{spacesText}</span>
          </span>
          <span className="list-row__trailing" aria-hidden="true">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        </RowButton>
      )}
    </section>
  );
}
