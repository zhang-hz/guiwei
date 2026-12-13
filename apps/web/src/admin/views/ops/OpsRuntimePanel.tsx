/**
 * 管理台「运维中心 · 运行时状态」区：模型库当前 RuntimeProfile 与健康，以及受控的
 * RuntimeProfile 预检/原子切换。
 *
 * 职责：
 * - 只读展示当前 RuntimeProfile、目录版本、模型计数与模型库健康计数（不可读时显示「不可读」）；
 * - 升级 RuntimeProfile：填写目标 → 0 写预检（缺口逐项阻塞）→ 最终危险确认 → 原子切换结果；
 * - 切换成功后刷新状态与健康，不伪造历史/回退；切换只在服务端单事务内完成。
 *
 * 边界：不发起应用发布、备份、恢复等宿主操作（仍在运维中心其他区块与 ops CLI）；
 * 不做版本历史、多 Profile 并存或回退入口；非管理员只读。
 *
 * 依赖方向：`features/model-library` 的 queries/mutations/视图函数、`features/session` 角色判断、
 * 管理台运维中心与壳层原语；不依赖客户端页面。
 *
 * 关键不变量：
 * - cutover 必须携带预检返回的 planDigest 与 revision 映射；计划过期提示重新预检；
 * - 缺口非空时禁止切换；不可读健康不显示为 0；
 * - 确认弹窗只承担最终危险确认，不承载预检/编辑流程。
 */
import { useState } from "react";
import type { ModelProfileGap, ModelProfilePlanView } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Banner } from "../../../components/layout";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { Button } from "../../../components/ui";
import { useSession } from "../../../app/providers/SessionProvider";
import { adminToast } from "../../app/admin-runtime";
import { sessionRole } from "../../../features/session/model";
import {
  describeModelLibraryError,
  formatModelTime,
  modelLibraryCapabilities,
} from "../../../features/model-library/view-model";
import { healthFacts } from "../../../features/model-library/components/model-facts";
import {
  useCutoverProfileMutation,
  usePreflightProfileMutation,
} from "../../../features/model-library/mutations";
import {
  useLibraryHealthQuery,
  useLibraryStateQuery,
} from "../../../features/model-library/queries";

/** Profile 缺口中文名。 */
const GAP_LABELS: Readonly<Record<ModelProfileGap["kind"], string>> = {
  uncompilable: "不可重编译",
  not_approved: "未通过审核",
  asset_missing: "资产缺失",
  binding_without_mapping: "绑定无映射",
};

/** 卡内只读指标：标签 + 值，沿用运维中心域卡的 dl 行结构。 */
function RuntimeMetric({
  label,
  value,
  testId,
}: {
  label: string;
  value: string | number;
  testId?: string;
}) {
  return (
    <div className="ocenter-card__metric" {...(testId ? { "data-testid": testId } : {})}>
      <dt className="t-caption t-tertiary">{label}</dt>
      <dd className="t-label adm-tabular">{value}</dd>
    </div>
  );
}

/** 运行时状态区。 */
export default function OpsRuntimePanel() {
  const { session } = useSession();
  const capabilities = modelLibraryCapabilities(sessionRole(session));
  const canManage = capabilities.admin;

  const state = useLibraryStateQuery(canManage);
  const health = useLibraryHealthQuery(canManage);
  const preflight = usePreflightProfileMutation();
  const cutover = useCutoverProfileMutation();

  const [targetProfile, setTargetProfile] = useState("");
  const [plan, setPlan] = useState<ModelProfilePlanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmCutover, setConfirmCutover] = useState(false);
  const [result, setResult] = useState<{
    applied: boolean;
    activeProfile: string;
    migratedBindings: number;
  } | null>(null);

  const refresh = () => {
    void state.refetch();
    void health.refetch();
  };

  /** 预检（0 写）：缺口阻塞切换，计划只保存在会话内。 */
  const handlePreflight = () => {
    if (targetProfile.trim().length === 0) return;
    setError(null);
    setPlan(null);
    setResult(null);
    preflight.mutate(
      { targetProfile: targetProfile.trim() },
      {
        onSuccess: (response) => setPlan(response),
        onError: (failure) => setError(describeModelLibraryError(failure)),
      },
    );
  };

  /** 原子切换（需最终确认 + 预检摘要与映射）。 */
  const handleCutover = () => {
    if (!plan) return;
    setError(null);
    cutover.mutate(
      {
        targetProfile: plan.targetProfile,
        planDigest: plan.planDigest,
        revisionMappings: plan.revisionMappings,
      },
      {
        onSuccess: (response) => {
          setConfirmCutover(false);
          setResult(response);
          setPlan(null);
          adminToast.info(
            response.applied ? "RuntimeProfile 已原子切换" : "目标 Profile 与当前值一致（no-op）",
            response.applied ? `当前值 ${response.activeProfile}` : "未写入任何数据。",
          );
          refresh();
        },
        onError: (failure) => {
          setConfirmCutover(false);
          setPlan(null);
          setError(describeModelLibraryError(failure));
        },
      },
    );
  };

  const healthData = health.data;
  const gaps = plan?.gaps ?? [];

  return (
    <section className="card ocenter-card" aria-label="运行时状态" data-testid="admin-ops-runtime">
      <header className="ocenter-card__head">
        <div className="ocenter-card__heading">
          <span className="ocenter-card__icon adm-tone-text" data-tone="muted" aria-hidden="true">
            <Icon name="cube" size={16} strokeWidth={1.9} />
          </span>
          <h2 className="t-title-3">运行时状态</h2>
          <span className="badge badge--neutral">模型库</span>
        </div>
        <div className="ocenter-card__actions">
          <Button
            variant="ghost"
            size="sm"
            icon="history"
            loading={state.isFetching || health.isFetching}
            loadingLabel="刷新中…"
            onClick={refresh}
            testId="admin-ops-runtime-refresh"
          >
            刷新
          </Button>
        </div>
      </header>

      <p className="ocenter-card__footnote t-footnote t-secondary">
        当前 RuntimeProfile 与模型库健康；升级先做 0 写预检，缺口清零后在单事务里原子切换。
      </p>

      {!canManage ? (
        <Banner
          role="note"
          icon="shield"
          title="需要管理员权限"
          caption="运行时状态与 RuntimeProfile 切换仅管理员可以查看和操作。"
        />
      ) : (
        <>
          {state.isError ? (
            <Banner
              role="alert"
              icon="shield"
              title="环境状态不可用"
              caption="不能把空值当正常；可以刷新或稍后再看。"
            />
          ) : state.data ? (
            <dl className="ocenter-card__metrics" data-testid="admin-ops-runtime-state">
              <RuntimeMetric
                label="当前 RuntimeProfile"
                value={state.data.activeRuntimeProfile}
                testId="admin-ops-runtime-profile"
              />
              <RuntimeMetric label="目录版本" value={state.data.catalogVersion} />
              <RuntimeMetric label="系统模型" value={state.data.modelCounts.system} />
              <RuntimeMetric label="家庭模型" value={state.data.modelCounts.family} />
              <RuntimeMetric
                label="最近发行摘要"
                value={
                  state.data.currentReleaseDigest === null
                    ? "无"
                    : state.data.currentReleaseDigest.replace(/^sha256:/u, "").slice(0, 8)
                }
              />
            </dl>
          ) : (
            <p className="ocenter-card__footnote t-caption t-tertiary" aria-busy="true">
              正在读取环境状态…
            </p>
          )}

          <h3 className="t-title-3">模型库健康</h3>
          {health.isError || healthData === undefined ? (
            health.isLoading ? (
              <p className="ocenter-card__footnote t-caption t-tertiary" aria-busy="true">
                正在读取健康计数…
              </p>
            ) : (
              <Banner
                role="alert"
                icon="shield"
                title="健康状态不可用"
                caption="不能把空值当正常；可以刷新或稍后再看。"
              />
            )
          ) : (
            <>
              <dl className="ocenter-card__metrics" data-testid="admin-ops-runtime-health">
                {healthFacts(healthData).map((fact) => (
                  <RuntimeMetric
                    key={fact.label}
                    label={fact.label}
                    value={fact.value === null ? "不可读" : fact.value}
                  />
                ))}
              </dl>
              <p className="ocenter-card__footnote t-caption t-tertiary">
                目录版本 {healthData.catalogVersion} · 当前 RuntimeProfile {healthData.activeRuntimeProfile}
                {state.data ? ` · 状态更新 ${formatModelTime(state.data.updatedAt)}` : ""}
              </p>
            </>
          )}

          <h3 className="t-title-3">RuntimeProfile 切换</h3>
          <div className="adm-code-field">
            <label className="adm-hint" htmlFor="admin-ops-runtime-target">
              目标 RuntimeProfile（与当前不同值；预检是 0 写操作）
            </label>
            <input
              id="admin-ops-runtime-target"
              className="field"
              value={targetProfile}
              onChange={(event) => setTargetProfile(event.target.value)}
              placeholder="例如 clay-kit/3"
              data-testid="admin-ops-runtime-target"
            />
            <div className="adm-row-actions adm-row-actions--wrap">
              <Button
                variant="secondary"
                size="sm"
                loading={preflight.isPending}
                disabled={targetProfile.trim().length === 0}
                onClick={handlePreflight}
                testId="admin-ops-runtime-preflight"
              >
                预检切换（0 写）
              </Button>
              {plan !== null && <span className="adm-hint">重新预检会丢弃当前计划。</span>}
            </div>
          </div>

          {error && (
            <p className="adm-inline-error" role="alert" data-testid="admin-ops-runtime-error">
              {error}
            </p>
          )}

          {plan && (
            <div className="adm-code-field" data-testid="admin-ops-runtime-plan">
              <dl className="ocenter-card__metrics">
                <RuntimeMetric label="当前" value={plan.activeProfile} />
                <RuntimeMetric label="目标" value={plan.targetProfile} />
                <RuntimeMetric label="revision 映射" value={plan.revisionMappings.length} />
                <RuntimeMetric label="待迁移绑定" value={plan.bindingCount} />
                <RuntimeMetric label="缺口" value={gaps.length} />
              </dl>
              {gaps.length > 0 ? (
                <div className="adm-form-errors" role="alert" data-testid="admin-ops-runtime-gaps">
                  缺口阻塞切换（补齐后重新预检）：
                  {gaps.map((gap, index) => (
                    <p key={`${gap.kind}-${index}`}>
                      {GAP_LABELS[gap.kind]}：{gap.detail}
                      {gap.modelId ? `（模型 ${gap.modelId.slice(0, 8)}）` : ""}
                      {gap.itemId ? `（物品 ${gap.itemId.slice(0, 8)}）` : ""}
                    </p>
                  ))}
                </div>
              ) : (
                <Banner
                  role="note"
                  icon="check"
                  title="无缺口，可以切换"
                  caption="切换是单事务原子操作；失败整体回滚。"
                />
              )}
              {plan.revisionMappings.length > 0 && (
                <div>
                  {plan.revisionMappings.map((mapping) => (
                    <p className="adm-hint" key={`${mapping.modelId}-${mapping.fromDigest}`}>
                      模型 {mapping.modelId.slice(0, 8)}：{mapping.fromDigest.slice(7, 15)} →{" "}
                      {mapping.toDigest.slice(7, 15)}
                    </p>
                  ))}
                </div>
              )}
              <div className="adm-row-actions adm-row-actions--wrap">
                <Button
                  variant="primary"
                  size="sm"
                  testId="admin-ops-runtime-cutover"
                  disabled={!plan.canApply}
                  onClick={() => setConfirmCutover(true)}
                >
                  切换 RuntimeProfile
                </Button>
                {plan.activeProfile === plan.targetProfile && (
                  <span className="adm-hint">目标与当前一致，切换为 no-op。</span>
                )}
              </div>
            </div>
          )}

          {result && (
            <Banner
              role="note"
              icon="check"
              title={result.applied ? "RuntimeProfile 已切换" : "目标 Profile 与当前值一致（no-op）"}
              caption={
                result.applied
                  ? `${result.activeProfile} · 迁移 ${result.migratedBindings} 条绑定`
                  : undefined
              }
            />
          )}

          <ConfirmDialog
            open={confirmCutover}
            title="切换 RuntimeProfile？"
            description="切换会在单事务内更新当前值、当前指针与绑定迁移；失败整体回滚，计划过期需要重新预检。切换后不存在指向原 Profile 的当前指针或绑定，也没有回退与兼容矩阵。"
            confirmLabel="切换 Profile"
            tone="danger"
            surface="dialog"
            pending={cutover.isPending}
            error={error}
            onCancel={() => setConfirmCutover(false)}
            onConfirm={handleCutover}
            testId="admin-ops-runtime-cutover-confirm"
          />
        </>
      )}
    </section>
  );
}
