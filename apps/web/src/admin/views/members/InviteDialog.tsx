/**
 * 成员视图 · 邀请对话框（editor/viewer）。
 *
 * 契约：`POST /family/invitations` 角色只允许 editor/viewer，ttl 1–30 天、次数 1–20；
 * token 明文只在创建响应返回一次，客户端不持久化，因此关闭对话框后不能再次查看。
 * 表单单位随控件呈现：有效期「天」与使用次数「次」是 `.field-affix` 框内只读后缀，
 * 通过 `aria-describedby` 连同范围提示一起关联；标签只写字段名。两个整数字段保留
 * 本地草稿（允许清空与临时越界），键入合法值时实时写入，失焦/Enter 再按范围收敛。
 *
 * 复用：
 * - 参数校验只用 `features/family/model.validateInvitationDraft`（不复制范围常量）；
 * - 链接构造/复制只用 `features/family/invite-link` 的纯函数（管理台不挂客户端 Toast 宿主）；
 * - 创建写入 `useCreateInvitationMutation`，成功后刷新邀请列表由 mutation 内建。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { InvitationCreatedResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Button } from "../../../components/ui";
import { Segmented } from "../../../components/Overlays";
import { Banner } from "../../../components/layout/Banner";
import { FormField } from "../../../components/layout/FormField";
import {
  parseIntegerDraft,
  resolveIntegerDraft,
  sanitizeIntegerDraft,
} from "../../../components/layout/controls-math";
import {
  adminToast,
} from "../../app/admin-runtime";
import { copyToClipboard, inviteLinkForToken } from "../../../features/family/invite-link";
import {
  INVITE_MAX_USES_MAX,
  INVITE_MAX_USES_MIN,
  INVITE_ROLE_OPTIONS,
  INVITE_TTL_MAX,
  INVITE_TTL_MIN,
} from "../../../features/family/model";
import { useCreateInvitationMutation } from "../../../features/family/mutations";
import { describeAdminError, formatDateTime } from "../../../features/admin/model";
import { inviteDraftError, inviteRoleLabel } from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 邀请对话框属性。 */
export interface InviteDialogProps {
  open: boolean;
  /** 当前是否在线；离线时禁用创建（复制链接不受影响）。 */
  online: boolean;
  onClose: () => void;
  /** 创建成功后的行内反馈（由父组件展示）。 */
  onCreated: (message: string) => void;
  /** 复制链接后的行内反馈（可选；默认走管理台 Toast）。 */
  onCopied?: (message: string) => void;
  /**
   * 重新创建邀请时的预填参数（可选）：历史 token 不可再取，只能按原参数创建新邀请。
   * null/缺省表示新建。
   */
  initialDraft?: { role: "editor" | "viewer"; ttlDays: number; maxUses: number } | null;
}

/** 邀请对话框。 */
export default function InviteDialog({
  open,
  online,
  onClose,
  onCreated,
  onCopied,
  initialDraft = null,
}: InviteDialogProps) {
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [ttlDays, setTtlDays] = useState(7);
  const [maxUses, setMaxUses] = useState(1);
  const [ttlDraft, setTtlDraft] = useState<string | null>(null);
  const [maxUsesDraft, setMaxUsesDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<InvitationCreatedResponse | null>(null);
  const mutation = useCreateInvitationMutation();

  // 打开时应用预填参数（重新创建）或回落默认值；关闭不清空草稿由 reset 负责。
  useEffect(() => {
    if (!open) return;
    setRole(initialDraft?.role ?? "editor");
    setTtlDays(initialDraft?.ttlDays ?? 7);
    setMaxUses(initialDraft?.maxUses ?? 1);
    setTtlDraft(null);
    setMaxUsesDraft(null);
    setError(null);
    setCreated(null);
  }, [open, initialDraft]);

  const validError = useMemo(
    () => inviteDraftError({ role, ttlDays, maxUses }),
    [role, ttlDays, maxUses],
  );
  const ttlError = validError?.includes("有效期") ? validError : undefined;
  const usesError = validError?.includes("使用次数") ? validError : undefined;
  const ttlDescribedBy = `admin-invite-days-${ttlError ? "error" : "hint"} admin-invite-days-unit`;
  const usesDescribedBy = `admin-invite-uses-${usesError ? "error" : "hint"} admin-invite-uses-unit`;
  const link = created ? inviteLinkForToken(created.token) : "";

  const changeDraft = (
    raw: string,
    setDraft: (value: string) => void,
    setValue: (value: number) => void,
    min: number,
    max: number,
  ) => {
    const next = sanitizeIntegerDraft(raw, false);
    setDraft(next);
    setError(null);
    const parsed = parseIntegerDraft(next);
    if (parsed === null || parsed < min || parsed > max) return;
    setValue(parsed);
  };

  const commitTtlDraft = () => {
    setTtlDays(resolveIntegerDraft(ttlDraft ?? "", ttlDays, INVITE_TTL_MIN, INVITE_TTL_MAX));
    setTtlDraft(null);
  };

  const commitUsesDraft = () => {
    setMaxUses(resolveIntegerDraft(maxUsesDraft ?? "", maxUses, INVITE_MAX_USES_MIN, INVITE_MAX_USES_MAX));
    setMaxUsesDraft(null);
  };

  const submit = useCallback(() => {
    if (!online) {
      setError("当前离线，创建邀请需要联网。");
      return;
    }
    if (validError) {
      setError(validError);
      return;
    }
    setError(null);
    mutation.mutate(
      { role, ttlDays, maxUses },
      {
        onSuccess: (response) => {
          setCreated(response);
          onCreated("邀请已创建；链接只显示这一次，请现在复制。");
          adminToast.success("邀请已创建", "链接只显示一次，关闭后无法再次查看。");
        },
        onError: (cause) => {
          const text = describeAdminError(cause);
          setError(text);
          adminToast.error("创建邀请失败", text);
        },
      },
    );
  }, [online, validError, mutation, role, ttlDays, maxUses, onCreated]);

  const copyLink = useCallback(async () => {
    if (!link) return;
    const copied = await copyToClipboard(link);
    const message = copied ? "邀请链接已复制" : "复制失败，请手动选中链接复制";
    if (copied) adminToast.success(message);
    else adminToast.error(message);
    onCopied?.(message);
  }, [link, onCopied]);

  const close = useCallback(() => {
    setCreated(null);
    setError(null);
    onClose();
  }, [onClose]);

  return (
    <DesktopDialog
      open={open}
      title="邀请成员"
      subtitle="被邀请人加入后按所选角色获得权限；管理员角色只能由 owner 转移或授予。"
      onClose={close}
      testId="admin-invite-dialog"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={close} testId="admin-invite-dialog-close">
            {created ? "完成" : "取消"}
          </Button>
          {!created && (
            <Button
              variant="primary"
              onClick={submit}
              disabled={mutation.isPending || !online}
              title={!online ? "当前离线，创建邀请需要联网" : undefined}
              testId="admin-invite-create"
            >
              {mutation.isPending ? "正在创建…" : "创建邀请"}
            </Button>
          )}
        </>
      }
    >
      {created ? (
        <div className="adm-members__form" data-testid="admin-invite-result">
          <Banner
            role="alert"
            icon="shield"
            title="邀请链接仅显示一次"
            caption="邀请链接只显示这一次。关闭后 token 无法再次查看；需要时请重新创建。"
          />
          <FormField label="邀请链接" htmlFor="admin-invite-link">
            <input
              id="admin-invite-link"
              className="adm-input"
              readOnly
              value={link}
              onFocus={(event) => event.target.select()}
              data-testid="admin-invite-link"
            />
          </FormField>
          <div className="adm-members__invite-meta">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void copyLink()}
              testId="admin-invite-copy"
            >
              <Icon name="share" size={13} strokeWidth={2} />
              复制链接
            </Button>
            <span className={`adm-members__hint ${styles.hint}`}>
              角色 {inviteRoleLabel(created.invitation.role)} · 上限 {created.invitation.maxUses} 次 · 到期{" "}
              {formatDateTime(created.invitation.expiresAt)}
            </span>
          </div>
        </div>
      ) : (
        <div className="adm-members__form">
          <div className="adm-members__field">
            <span className={`adm-members__label ${styles.fieldLabel}`}>角色</span>
            <div data-testid="admin-invite-role">
              <Segmented<"editor" | "viewer">
                options={INVITE_ROLE_OPTIONS.map((option) => ({
                  value: option.value,
                  label: option.label,
                }))}
                value={role}
                onChange={setRole}
              />
            </div>
            <span className={`adm-members__hint ${styles.hint}`}>邀请只能授予可编辑或只读；管理员角色仅 owner 可授予。</span>
          </div>

          <div className="adm-members__form-row">
            <FormField
              label="有效期"
              htmlFor="admin-invite-days"
              hint={`${INVITE_TTL_MIN}–${INVITE_TTL_MAX} 天`}
              error={ttlError}
            >
              <span className="field-affix" data-invalid={ttlError ? "1" : "0"}>
                <input
                  id="admin-invite-days"
                  className="field-affix__input"
                  type="number"
                  min={INVITE_TTL_MIN}
                  max={INVITE_TTL_MAX}
                  value={ttlDraft ?? String(ttlDays)}
                  aria-invalid={ttlError ? true : undefined}
                  aria-describedby={ttlDescribedBy}
                  onFocus={() => setTtlDraft(String(ttlDays))}
                  onChange={(event) =>
                    changeDraft(
                      event.target.value,
                      setTtlDraft,
                      setTtlDays,
                      INVITE_TTL_MIN,
                      INVITE_TTL_MAX,
                    )
                  }
                  onBlur={commitTtlDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitTtlDraft();
                  }}
                  data-testid="admin-invite-days"
                />
                <span className="field-affix__suffix" id="admin-invite-days-unit">天</span>
              </span>
            </FormField>
            <FormField
              label="使用次数"
              htmlFor="admin-invite-uses"
              hint={`${INVITE_MAX_USES_MIN}–${INVITE_MAX_USES_MAX} 次`}
              error={usesError}
            >
              <span className="field-affix" data-invalid={usesError ? "1" : "0"}>
                <input
                  id="admin-invite-uses"
                  className="field-affix__input"
                  type="number"
                  min={INVITE_MAX_USES_MIN}
                  max={INVITE_MAX_USES_MAX}
                  value={maxUsesDraft ?? String(maxUses)}
                  aria-invalid={usesError ? true : undefined}
                  aria-describedby={usesDescribedBy}
                  onFocus={() => setMaxUsesDraft(String(maxUses))}
                  onChange={(event) =>
                    changeDraft(
                      event.target.value,
                      setMaxUsesDraft,
                      setMaxUses,
                      INVITE_MAX_USES_MIN,
                      INVITE_MAX_USES_MAX,
                    )
                  }
                  onBlur={commitUsesDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitUsesDraft();
                  }}
                  data-testid="admin-invite-uses"
                />
                <span className="field-affix__suffix" id="admin-invite-uses-unit">次</span>
              </span>
            </FormField>
          </div>

          {error && (
            <p className={`adm-members__error ${styles.errorText}`} role="alert" data-testid="admin-invite-error">
              {error}
            </p>
          )}
          <p className={`adm-members__hint ${styles.hint}`}>
            邀请链接由当前站点 origin + `/join/&lt;token&gt;` 组成；复制失败时可手动选中链接。
          </p>
        </div>
      )}
    </DesktopDialog>
  );
}
