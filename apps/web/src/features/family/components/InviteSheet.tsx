/**
 * 邀请家人 Sheet：低频、低频操作收进二级入口，避免邀请表单常驻家庭页。
 *
 * 表单只负责受控输入；角色规则与有效期校验来自 `features/family/model`，
 * 创建/撤销命令来自 `mutations`。链接复制走平台适配的 `useInvitationLinkActions`。
 *
 * 关键不变量：token 明文只存在于本组件的 `createdLink` 状态，不写 localStorage/sessionStorage；
 * 关闭（完成/取消/关闭钮/遮罩/Esc）与父级把 `open` 置 false 时都清空，下次打开不残留上一条链接。
 * 单位随控件呈现：有效天数的单位是 `SliderField` 的读数/档位，可使用次数的「次」在
 * `NumberStepper` 框内；标签不追加单位，范围说明留在字段 hint。
 */
import { useEffect, useState } from "react";

import { Icon } from "../../../lib/icons";
import { Segmented } from "../../../components/Overlays";
import {
  ActionBar,
  FormField,
  NumberStepper,
  Sheet,
  SliderField,
} from "../../../components/layout";
import { isAppError } from "../../../data/http/app-error";
import { useInvitationLinkActions } from "../invite-link";
import {
  INVITE_MAX_USES_MAX,
  INVITE_MAX_USES_MIN,
  INVITE_ROLE_OPTIONS,
  INVITE_TTL_MAX,
  INVITE_TTL_MIN,
  validateInvitationDraft,
  type InvitationDraft,
} from "../model";
import { useCreateInvitationMutation } from "../mutations";
import type { SectionFeedback } from "./feedback";

/** 有效天数的常用档位：滑杆给连续取值，档位给一次点击的常用值。 */
const TTL_PRESETS = [1, 7, 14, 30] as const;

export function InviteSheet({
  open,
  onClose,
  onFeedback,
}: {
  open: boolean;
  onClose: () => void;
  onFeedback: SectionFeedback;
}) {
  const createInvitation = useCreateInvitationMutation();
  const linkActions = useInvitationLinkActions();
  const [draft, setDraft] = useState<InvitationDraft>({ role: "editor", ttlDays: 7, maxUses: 1 });
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setCreatedLink(null);
    setError(null);
    onClose();
  };

  // 兜底：父级可能直接收起 Sheet（如路由切换）而不经过 close()，明文 token 同样不得残留。
  useEffect(() => {
    if (open) return;
    setCreatedLink(null);
    setError(null);
  }, [open]);

  const submit = () => {
    const validation = validateInvitationDraft(draft);
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    setError(null);
    createInvitation.mutate(draft, {
      onSuccess: (result) => {
        setCreatedLink(linkActions.buildInviteLink(result.token));
        onFeedback({ tone: "notice", text: "邀请已创建，复制链接发给家人" });
      },
      onError: (failure) =>
        setError(isAppError(failure) ? failure.title : "邀请创建失败，请重试"),
    });
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title="邀请家人"
      subtitle="邀请链接默认 7 天有效（最长 30 天），只能授予可编辑或只读角色；终态记录 30 天后自动清理"
      footer={
        createdLink ? (
          <ActionBar
            primary={{ label: "完成", onClick: close, testId: "family-invite-done" }}
            secondary={{
              label: "复制链接",
              onClick: () => void linkActions.copy(createdLink),
              testId: "family-invite-copy",
            }}
            variant="pinned"
          />
        ) : (
          <ActionBar
            primary={{
              label: "生成邀请链接",
              busy: createInvitation.isPending,
              busyLabel: "正在生成…",
              onClick: submit,
              testId: "family-invite-create",
            }}
            secondary={{ label: "取消", onClick: close, testId: "family-invite-cancel" }}
            variant="pinned"
          />
        )
      }
    >
      <div className="form-stack" data-testid="family-invite-sheet">
        {createdLink ? (
          <div className="family-invite-result">
            <p className="inline-hint">把链接发给家人；对方打开后按提示加入家庭。</p>
            <span className="code-link" data-testid="family-invite-link">
              {createdLink}
            </span>
          </div>
        ) : (
          <>
            <FormField label="邀请角色" hint="管理员角色只能通过成员管理提升" width="full">
              <Segmented
                options={INVITE_ROLE_OPTIONS.map((option) => ({ ...option }))}
                value={draft.role}
                testIdPrefix="family-invite-role"
                onChange={(role) => setDraft({ ...draft, role })}
              />
            </FormField>
            <FormField
              label="有效天数"
              htmlFor="family-invite-ttl"
              width="full"
              hint={`${INVITE_TTL_MIN}–${INVITE_TTL_MAX} 天，可拖动或点选常用档位`}
            >
              <SliderField
                id="family-invite-ttl"
                value={draft.ttlDays}
                min={INVITE_TTL_MIN}
                max={INVITE_TTL_MAX}
                unit=" 天"
                presets={TTL_PRESETS}
                label="邀请有效天数"
                disabled={createInvitation.isPending}
                testId="family-invite-ttl"
                onChange={(ttlDays) => setDraft({ ...draft, ttlDays })}
              />
            </FormField>
            <FormField
              label="可使用次数"
              htmlFor="family-invite-max-uses"
              layout="inline"
              width="inline"
              hint={`${INVITE_MAX_USES_MIN}–${INVITE_MAX_USES_MAX} 次`}
            >
              <NumberStepper
                id="family-invite-max-uses"
                value={draft.maxUses}
                min={INVITE_MAX_USES_MIN}
                max={INVITE_MAX_USES_MAX}
                label="可使用次数"
                unit="次"
                disabled={createInvitation.isPending}
                testId="family-invite-max-uses"
                onChange={(maxUses) => setDraft({ ...draft, maxUses })}
              />
            </FormField>
            {error && (
              <div
                className="inline-feedback inline-feedback--error"
                role="alert"
                data-testid="family-invite-error"
              >
                <Icon name="shield" size={14} strokeWidth={2} />
                <span>{error}</span>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
