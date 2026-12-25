/**
 * 借出登记面板（物品详情底部 Sheet）。
 *
 * 职责：编辑借出人（家庭内成员或家庭外姓名）、数量、约定归还日与备注；校验后调用
 * `POST /items/:id/borrow`，成功后关闭并把成功反馈交给调用方（页面在详情顶部显示）。
 *
 * 边界：
 * - 只做借出；归还由 `BorrowStatusCard` 的归还入口处理；
 * - 数量上限取物品当前可借数量（库存型取剩余量），最终由服务端裁决；
 * - 数量输入框的单位取物品 `unit`（框内后缀），上限提示同步使用该单位；单位只展示，
 *   不写入借出请求；
 * - 约定归还日按家庭时区自然日输入，提交时转 UTC；
 * - 离线/只读/已借出会禁用提交并说明原因，不隐藏入口。
 */
import { useEffect, useId, useState } from "react";
import type { ItemDTO, Member } from "@guiwei/shared";

import { useFamilyTimezone } from "../../../app/providers/use-family-timezone";
import { Input } from "../../../components/fields";
import { Chip, FormField } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { useFamilyMembersQuery } from "../../family/queries";
import {
  borrowBlockedReason,
  borrowRequestFromDraft,
  borrowableQuantity,
  defaultBorrowDraft,
  describeBorrowError,
  todayInTimezone,
  type BorrowDraft,
  type BorrowFieldErrors,
} from "../model";
import { useBorrowItemMutation } from "../mutations";

/** 借出人下拉只依赖成员的最小展示字段。 */
type MemberOption = Pick<Member, "id" | "displayName" | "isSelf">;

/** 借出登记面板属性；`item.unit` 只用于展示借出数量的计量单位。 */
export interface BorrowSheetProps {
  open: boolean;
  item: Pick<ItemDTO, "id" | "name" | "quantity" | "unit" | "inventory" | "status" | "deletedAt">;
  online: boolean;
  canWrite: boolean;
  onClose: () => void;
  onBorrowed: (message: string) => void;
}

/**
 * 借出登记面板。
 *
 * @param props 见 {@link BorrowSheetProps}。
 * @returns 底部 Sheet；数量输入的单位在框内显示，提交请求仍只携带数字。
 */
export function BorrowSheet({ open, item, online, canWrite, onClose, onBorrowed }: BorrowSheetProps) {
  const timezone = useFamilyTimezone();
  const id = useId();
  const membersQuery = useFamilyMembersQuery(open);
  const mutation = useBorrowItemMutation(item.id);
  const [draft, setDraft] = useState<BorrowDraft>(defaultBorrowDraft);
  const [fieldErrors, setFieldErrors] = useState<BorrowFieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  // 每次打开重置草稿：上一次借出信息不应带入下一次（借给谁、约定日都不同）。
  useEffect(() => {
    if (open) {
      setDraft(defaultBorrowDraft());
      setFieldErrors({});
      setError(null);
      mutation.reset();
    }
    // mutation 在 item.id 变化时会重建；此处只需打开时重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id]);

  const blocked = borrowBlockedReason(item, { online, canWrite });
  const max = borrowableQuantity(item);
  const members: MemberOption[] = (membersQuery.data?.items ?? []).map((member) => ({
    id: member.id,
    displayName: member.displayName,
    isSelf: member.isSelf,
  }));
  const today = todayInTimezone(timezone, new Date());

  const update = (patch: Partial<BorrowDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
    setFieldErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch) as (keyof BorrowDraft)[]) delete next[key];
      return next;
    });
  };

  const submit = () => {
    const result = borrowRequestFromDraft(draft, item, { timezone });
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      setError(result.errors[0] ?? "请先修正借出信息。");
      return;
    }
    setFieldErrors({});
    setError(null);
    mutation.mutate(result.request, {
      onSuccess: () => {
        onBorrowed(
          draft.dueDate
            ? `已登记借出，约定 ${draft.dueDate} 归还。`
            : `已登记借出给${draft.mode === "member" ? "家人" : draft.borrowerName.trim()}。`,
        );
        onClose();
      },
      onError: (cause) => setError(describeBorrowError(cause)),
    });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="登记借出"
      subtitle={`${item.name} · 可借 ${max} ${item.unit}`}
      detent="large"
      testId="borrow-sheet"
      footer={
        <div className="borrow-sheet__footer">
          <Button variant="ghost" onClick={onClose} size="sm" testId="borrow-cancel">
            取消
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={Boolean(blocked) || mutation.isPending}
            title={blocked ?? "登记借出"}
            testId="borrow-submit"
          >
            {mutation.isPending ? "正在登记…" : "确认借出"}
          </Button>
        </div>
      }
    >
      <div className="borrow-sheet" data-testid="borrow-form">
        {blocked && (
          <p className="borrow-sheet__blocked" role="status" data-testid="borrow-blocked">
            <Icon name="shield" size={14} strokeWidth={2} />
            {blocked}
          </p>
        )}

        <fieldset className="borrow-sheet__fieldset">
          <legend className="form-label">借给谁</legend>
          <div className="chip-row" role="radiogroup" aria-label="借出人类型">
            <Chip
              tone={draft.mode === "member" ? "tinted" : "plain"}
              active={draft.mode === "member"}
              onClick={() => update({ mode: "member" })}
              testId="borrow-mode-member"
            >
              家人
            </Chip>
            <Chip
              tone={draft.mode === "external" ? "tinted" : "plain"}
              active={draft.mode === "external"}
              onClick={() => update({ mode: "external" })}
              testId="borrow-mode-external"
            >
              家庭外的人
            </Chip>
          </div>

          {draft.mode === "member" ? (
            <FormField
              label="家庭成员"
              htmlFor={`${id}-member`}
              error={fieldErrors.borrowerMemberId}
              hint={membersQuery.isPending ? "正在读取家庭成员…" : undefined}
            >
              <select
                id={`${id}-member`}
                className="form-input"
                value={draft.borrowerMemberId}
                disabled={Boolean(blocked) || membersQuery.isPending}
                onChange={(event) => update({ borrowerMemberId: event.target.value })}
                data-testid="borrow-member"
              >
                <option value="">选择成员</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                    {member.isSelf ? "（我）" : ""}
                  </option>
                ))}
              </select>
            </FormField>
          ) : (
            <FormField
              label="借出人姓名"
              htmlFor={`${id}-name`}
              error={fieldErrors.borrowerName}
              hint="最多 40 个字符；不会创建家庭账号"
            >
              <input
                id={`${id}-name`}
                className="form-input"
                value={draft.borrowerName}
                maxLength={40}
                disabled={Boolean(blocked)}
                placeholder="如：邻居王阿姨"
                onChange={(event) => update({ borrowerName: event.target.value })}
                data-testid="borrow-borrower-name"
              />
            </FormField>
          )}
        </fieldset>

        <div className="borrow-sheet__row">
          <Input
            label="数量"
            id={`${id}-quantity`}
            inputMode="numeric"
            value={draft.quantity}
            disabled={Boolean(blocked)}
            hint={`最多 ${max} ${item.unit}`}
            error={fieldErrors.quantity}
            unit={item.unit}
            onChange={(quantity) => update({ quantity })}
            testId="borrow-quantity"
          />
          <FormField
            label="约定归还日"
            htmlFor={`${id}-due`}
            error={fieldErrors.dueDate}
            hint="可选；到期前会提醒"
          >
            <input
              id={`${id}-due`}
              className="form-input"
              type="date"
              min={today}
              value={draft.dueDate}
              disabled={Boolean(blocked)}
              onChange={(event) => update({ dueDate: event.target.value })}
              data-testid="borrow-due-date"
            />
          </FormField>
        </div>

        <FormField label="备注" htmlFor={`${id}-note`} error={fieldErrors.note} hint="可选，最多 500 字">
          <textarea
            id={`${id}-note`}
            className="form-input"
            rows={3}
            value={draft.note}
            maxLength={500}
            disabled={Boolean(blocked)}
            placeholder="如：露营回来再还"
            onChange={(event) => update({ note: event.target.value })}
            data-testid="borrow-note"
          />
        </FormField>

        {error && (
          <p className="borrow-sheet__error" role="alert" data-testid="borrow-error">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
