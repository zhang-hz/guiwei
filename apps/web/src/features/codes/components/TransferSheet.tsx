/**
 * TransferSheet：标签转移（把已打印的标签换贴到同类型另一实体）。
 *
 * 流程：选择同类型目标 → 确认影响（原实体将无码；目标原有标签作废；二维码纸不变）
 * → 勾选「已从原实体取下」→ 提交。不存在“先退役再 409”的死路：目标已有码由服务端
 * 同事务原子退役并返回 `replaced`。
 *
 * 边界：不实现退役/换码（RetireCodeDialog 负责）；不猜测服务端错误文案（model 映射）。
 */
import { useMemo, useState } from "react";

import type { LabelEntityType, TransferCodeResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { RowButton } from "../../../components/ui";
import { Sheet } from "../../../components/layout/Sheet";
import { ActionBar } from "../../../components/layout/ActionBar";
import { describeLabelError } from "../model";
import { useCodesPageQuery } from "../queries";
import { useTransferCodeMutation } from "../mutations";
import styles from "./codes.module.css";

export interface TransferSheetProps {
  open: boolean;
  onClose: () => void;
  /** 当前码 id（要移动的标签）。 */
  codeId: string;
  /** 当前码串（展示用）。 */
  code: string;
  entityType: LabelEntityType;
  /** 当前绑定实体（转移来源）。 */
  fromEntityId: string;
  fromName: string;
  /** 转移成功后回调（刷新数据；不负责关闭——成功页保持可见，由用户点「完成」收尾）。 */
  onTransferred: (result: TransferCodeResponse) => void;
  /** 成功页收尾动作：给原实体生成新编码（可选；缺省不渲染按钮）。 */
  onIssueSource?: () => void;
}

/** 目标行视图：从实体口径列表筛出可转移目标。 */
function useTransferTargets(entityType: LabelEntityType, fromEntityId: string, query: string) {
  const list = useCodesPageQuery({ entityType, q: query.trim() || undefined, limit: 20 });
  const rows = useMemo(
    () =>
      (list.data?.pages.flatMap((page) => page?.items ?? []) ?? []).filter(
        // 回收站软删实体不能成为转移目标（恢复前不可写）；来源实体自身也排除。
        (row) => row.entityId !== fromEntityId && !row.entityDeleted,
      ),
    [list.data, fromEntityId],
  );
  return { ...list, rows };
}

/** 渲染转移 Sheet。 */
export function TransferSheet({
  open,
  onClose,
  codeId,
  code,
  entityType,
  fromEntityId,
  fromName,
  onTransferred,
  onIssueSource,
}: TransferSheetProps) {
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<{ entityId: string; entityName: string; hasCode: boolean } | null>(
    null,
  );
  const [detached, setDetached] = useState(false);
  const [result, setResult] = useState<TransferCodeResponse | null>(null);
  const transfer = useTransferCodeMutation(codeId);
  const targets = useTransferTargets(entityType, fromEntityId, search);
  const noun = entityType === "item" ? "物品" : "收纳盒";
  const error = transfer.error ? describeLabelError(transfer.error) : null;

  const reset = () => {
    setSearch("");
    setTarget(null);
    setDetached(false);
    setResult(null);
    transfer.reset();
  };

  const close = () => {
    reset();
    onClose();
  };

  const submit = () => {
    if (!target || !detached) return;
    transfer.mutate(
      { entityType, entityId: target.entityId },
      {
        onSuccess: (response) => {
          setResult(response);
          onTransferred(response);
        },
      },
    );
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={result ? "标签已转移" : target ? "确认转移标签" : "转移标签"}
      subtitle={result ? undefined : `把 ${code} 从「${fromName}」取下，贴到另一${noun}上`}
      detent="large"
      testId="label-transfer-sheet"
      footer={
        result ? (
          <ActionBar
            primary={{ label: "完成", onClick: close, testId: "transfer-done" }}
            secondary={
              onIssueSource
                ? { label: "给原实体生成新编码", onClick: onIssueSource, testId: "transfer-issue-source" }
                : undefined
            }
          />
        ) : target ? (
          <ActionBar
            primary={{
              label: transfer.isPending ? "正在转移…" : "转移标签",
              onClick: submit,
              busy: transfer.isPending,
              disabled: !detached,
              testId: "transfer-submit",
            }}
            secondary={{ label: "换一个目标", onClick: () => setTarget(null), testId: "transfer-back" }}
          />
        ) : undefined
      }
    >
      {result ? (
        <div className={styles.transferResult} data-testid="transfer-result">
          <div className={styles.timeline}>
            <span>{result.from.entityName}</span>
            <Icon name="arrowRight" size={16} strokeWidth={2} />
            <span>{result.to.entityName}</span>
          </div>
          {result.replaced && (
            <p className={styles.warnNote}>
              目标原有标签（{result.replaced.code}）已作废，请取下销毁。
            </p>
          )}
          <p className={styles.resultText}>
            二维码纸不变，现在扫它会指向「{result.to.entityName}」。原{noun}需要时可以去生成新编码。
          </p>
          <p className={styles.resultText}>
            这张标签已经移到「{result.to.entityName}」；如需再打印一张，从目标实体详情页的标签行打开即可。
          </p>
        </div>
      ) : target ? (
        <div className={styles.transferConfirm} data-testid="transfer-confirm">
          <div className={styles.transferPair}>
            <span>
              从「{fromName}」
            </span>
            <Icon name="arrowRight" size={16} strokeWidth={2} />
            <span>到「{target.entityName}」</span>
          </div>
          <ul className={styles.transferEffects}>
            <li>「{fromName}」会变成没有标签码，需要时再生成新编码。</li>
            <li>二维码纸本身不变，无需重新打印。</li>
            {target.hasCode && <li className={styles.dangerText}>目标原有标签将被作废。</li>}
          </ul>
          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={detached}
              onChange={(event) => setDetached(event.target.checked)}
              data-testid="transfer-detached"
            />
            <span>我已把标签从原{noun}上取下</span>
          </label>
          {error && (
            <p className={styles.errorNote} role="alert">
              {error.title}
              {error.description ? ` ${error.description}` : ""}
            </p>
          )}
          {transfer.isPending && <p className={styles.mutedNote}>正在转移…</p>}
        </div>
      ) : (
        <div className={styles.transferPicker} data-testid="transfer-picker">
          <label className="form-row">
            <span className="form-label">搜索{noun}</span>
            <input
              className="form-input"
              type="search"
              value={search}
              placeholder={`输入${noun}名称`}
              onChange={(event) => setSearch(event.target.value)}
              data-testid="transfer-search"
            />
          </label>
          {targets.isPending && <p className={styles.mutedNote}>正在加载同类{noun}…</p>}
          {targets.isError && <p className={styles.errorNote}>没能加载同类{noun}，请重试。</p>}
          {!targets.isPending && !targets.isError && targets.rows.length === 0 && (
            <p className={styles.mutedNote}>没有找到可转移的{noun}。</p>
          )}
          {targets.rows.map((row) => (
            <RowButton
              key={row.entityId}
              layout="candidate"
              testId={`transfer-target-${row.entityId}`}
              onClick={() =>
                setTarget({
                  entityId: row.entityId,
                  entityName: row.entityName,
                  hasCode: row.code?.state === "active",
                })
              }
            >
              <span className={styles.targetBody}>
                <span className={styles.targetTitle}>{row.entityName}</span>
                <span className={styles.targetCaption}>
                  {row.locationShort ?? "还没有位置"}
                  {row.code?.state === "active" ? " · 已有标签" : ""}
                </span>
              </span>
              <Icon name="chevronRight" size={16} strokeWidth={2} />
            </RowButton>
          ))}
        </div>
      )}
    </Sheet>
  );
}
