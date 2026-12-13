/**
 * 所有权转移入口与二次确认（仅 owner 可见）。
 *
 * 交互（05 §4.3 / fix-plan P-02）：
 * - owner 在成员列表打开「转移所有权」，选择目标成员 → 确认页 → 提交；
 * - 幂等键在进入确认页时生成，失败重试复用同一键，服务端幂等回放按成功处理；
 * - 成功后重新读取 `/auth/session` 并应用，当前角色立即降为 admin；家庭成员与通知由
 *   命令层失效重取。
 */
import { useState } from "react";
import type { ApiRole, Member } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { ActionBar, ChipsScroller, Sheet } from "../../../components/layout";
import { useSession } from "../../../app/providers/SessionProvider";
import { createIdempotencyKey } from "../../../data/http/request-id";
import { ownershipTransferCandidates, ROLE_LABELS } from "../model";
import { useTransferOwnershipMutation } from "../mutations";
import { transferOwnershipError } from "../security-model";
import type { SectionFeedback } from "./feedback";
import { SecurityError } from "./AccountSecurityForms";

type TransferStep = "select" | "confirm";

/** 所有权转移区块：入口行 + 选择/确认 Sheet。 */
export function OwnershipTransferSection({
  role,
  members,
  onFeedback,
}: {
  role: ApiRole | null;
  members: readonly Member[];
  onFeedback: SectionFeedback;
}) {
  const transfer = useTransferOwnershipMutation();
  const { applySession } = useSession();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<TransferStep>("select");
  const [targetId, setTargetId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  if (role !== "owner") return null;

  const candidates = ownershipTransferCandidates(role, members);
  const target = targetId ? candidates.find((member) => member.id === targetId) ?? null : null;

  const close = () => {
    setOpen(false);
    setStep("select");
    setTargetId(null);
    setIdempotencyKey("");
    setError(null);
  };

  const openSheet = () => {
    if (candidates.length === 0) {
      onFeedback({ tone: "notice", text: "还没有可接收所有权的成员，请先邀请家人" });
      return;
    }
    setOpen(true);
    setStep("select");
    setTargetId(null);
    setIdempotencyKey("");
    setError(null);
  };

  const confirm = () => {
    if (!target) return;
    setError(null);
    transfer.mutate(
      { targetMemberId: target.id, idempotencyKey: idempotencyKey || undefined },
      {
        onSuccess: (result) => {
          if (result.session) applySession(result.session);
          onFeedback({
            tone: "notice",
            text: `所有权已转移给 ${target.displayName}，你现在是管理员`,
          });
          close();
        },
        onError: (failure) => {
          if (failure.status === 422 || failure.status === 404) {
            // 目标已不可用：回到选择步骤，让用户重新选人。
            setStep("select");
            setTargetId(null);
            setIdempotencyKey("");
          }
          setError(transferOwnershipError(failure));
        },
      },
    );
  };

  return (
    <>
      <div className="list-group">
        <button
          type="button"
          className="list-row list-row--tap"
          data-testid="family-transfer-ownership"
          disabled={candidates.length === 0}
          onClick={openSheet}
        >
          <span className="list-row__icon">
            <Icon name="users" size={17} strokeWidth={1.9} />
          </span>
          <span className="list-row__body">
            <span className="list-row__title">转移所有权</span>
            <span className="list-row__caption u-wrap">
              {candidates.length > 0
                ? "把家庭所有者交给另一位成员，你将变为管理员"
                : "还没有可接收所有权的成员"}
            </span>
          </span>
          <span className="list-row__chevron">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        </button>
      </div>

      <Sheet
        open={open}
        onClose={close}
        title="转移所有权"
        subtitle={step === "select" ? "选择新的家庭所有者" : "确认转移"}
        footer={
          step === "select" ? (
            <ActionBar
              primary={{
                label: "下一步",
                onClick: () => {
                  setIdempotencyKey(createIdempotencyKey());
                  setStep("confirm");
                  setError(null);
                },
                disabled: !target,
                testId: "family-transfer-next",
              }}
              secondary={{ label: "取消", onClick: close }}
              variant="pinned"
            />
          ) : (
            <ActionBar
              primary={{
                label: "确认转移所有权",
                busy: transfer.isPending,
                busyLabel: "正在转移…",
                onClick: confirm,
                disabled: !target,
                testId: "family-transfer-confirm",
              }}
              secondary={{
                label: "上一步",
                onClick: () => {
                  setStep("select");
                  setError(null);
                },
                disabled: transfer.isPending,
                testId: "family-transfer-back",
              }}
              variant="pinned"
            />
          )
        }
      >
        <div data-testid="family-transfer-sheet">
          {step === "select" ? (
            <div className="form-stack">
              <p className="inline-hint">转移后你将变为管理员，不能再执行所有者专属操作。</p>
              <ChipsScroller label="选择新的所有者" fade="card">
                {candidates.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    role="radio"
                    aria-checked={targetId === member.id}
                    className="chip"
                    data-testid={`family-transfer-target-${member.id}`}
                    onClick={() => {
                      setTargetId(member.id);
                      setError(null);
                    }}
                  >
                    {member.displayName}
                    <span className="chip__caption">{ROLE_LABELS[member.role]}</span>
                  </button>
                ))}
              </ChipsScroller>
              <SecurityError text={error} testId="family-transfer-error" />
            </div>
          ) : (
            <div className="form-stack">
              <p className="security-warning">
                确认把家庭所有权转移给「{target?.displayName}」？转移后你将成为管理员，此操作不可撤销。
              </p>
              <SecurityError text={error} testId="family-transfer-error" />
            </div>
          )}
        </div>
      </Sheet>
    </>
  );
}
