/**
 * 物品详情的编辑弹层（含 409 冲突处理）。
 *
 * 交互依据 05 §9.1：冲突条固定文案「家人刚修改过」+ 两个动作：
 * - 「重新加载」：放弃本地修改，载入服务端当前版本；
 * - 「保留我的修改」：以服务端当前版本为基底重放一次本地修改。
 *
 * 边界：弹层内修改名称/描述/分类/标签/单位/购买日期/保修至/到期日（位置、照片、库存、批次
 * 各走专用接口与卡片）；库存型物品的单位由库存维护，不在此提交。
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { ItemDTO, PatchItemRequest } from "@guiwei/shared";

import { useFamilyTimezone } from "../../../app/providers/use-family-timezone";
import { TaxonomyFields } from "../../taxonomy/components/TaxonomyFields";

import { Sheet } from "../../../components/layout/Sheet";
import { FormField } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import type { ItemConflictView } from "../edit-command";
import { useItemEditSave } from "../use-item-edit-save";
import styles from "../../../components/screens/ItemActions.module.css";
import "../item-actions.css";

/**
 * 冲突条（详情编辑弹层与编辑页共用）。
 *
 * 文案固定为「家人刚修改过」+ 最新版本事实 + 两个恢复动作（05 §9.1）。
 * 版本事实说「现在是第 N 版」而不是「服务端版本 N」：后者是接口字段口径，不是用户语言。
 */
export function ItemConflictBar({
  conflict,
  busy,
  onReload,
  onReplay,
  onDismiss,
}: {
  conflict: ItemConflictView;
  busy: boolean;
  onReload: () => void;
  onReplay: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className={`${styles.conflictRoot} item-conflict`} role="alert" data-testid="item-edit-conflict">
      <div className={`${styles.conflictHead} item-conflict__head`}>
        <Icon name="shield" size={15} strokeWidth={2} />
        <span className={styles.conflictTitle}>{conflict.title}</span>
      </div>
      <p className={`${styles.conflictDetail} item-conflict__detail`} data-testid="item-edit-conflict-detail">
        {conflict.detail}
      </p>
      {conflict.changedFields.length > 0 && (
        <p className={`${styles.conflictFields} item-conflict__fields`} data-testid="item-edit-conflict-fields">
          你的修改涉及：{conflict.changedFields.join("、")}
        </p>
      )}
      <div className="item-conflict__actions">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          data-testid="item-edit-conflict-reload"
          onClick={onReload}
        >
          重新加载
        </button>
        {conflict.replayAllowed ? (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            data-testid="item-edit-conflict-replay"
            disabled={busy}
            onClick={onReplay}
          >
            保留我的修改
          </button>
        ) : (
          <p className={`${styles.conflictReloadOnly} item-conflict__reload-only`} data-testid="item-edit-conflict-reload-only">
            保留我的修改只重放一次；请重新加载最新内容后再修改。
          </p>
        )}
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          data-testid="item-edit-conflict-dismiss"
          onClick={onDismiss}
        >
          稍后处理
        </button>
      </div>
    </div>
  );
}

/** 编辑表单视图（纯展示，组件测试直接渲染）。 */
export function ItemEditForm({
  name,
  description,
  canWrite,
  online,
  busy,
  error,
  conflict,
  onNameChange,
  onDescriptionChange,
  onSave,
  onReload,
  onReplay,
  onDismissConflict,
  extra,
}: {
  name: string;
  description: string;
  canWrite: boolean;
  online: boolean;
  busy: boolean;
  error: string | null;
  conflict: ItemConflictView | null;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onSave: () => void;
  onReload: () => void;
  onReplay: () => void;
  onDismissConflict: () => void;
  /** 额外字段区（分类/标签/单位/日期）；由弹层注入，纯渲染组件自身不读取数据。 */
  extra?: ReactNode;
}) {
  const writeReason = !online
    ? "当前离线，编辑需要联网；恢复网络后再试。"
    : !canWrite
      ? "你是只读成员，不能编辑物品。"
      : null;

  return (
    <div className="item-edit" data-testid="item-edit-form">
      <FormField label="名称" htmlFor="item-edit-name">
        <input
          id="item-edit-name"
          className="form-input"
          value={name}
          maxLength={80}
          data-testid="item-edit-name"
          onChange={(event) => onNameChange(event.target.value)}
        />
      </FormField>
      <FormField label="描述" htmlFor="item-edit-description">
        <textarea
          id="item-edit-description"
          className="form-textarea"
          rows={3}
          value={description}
          maxLength={2000}
          data-testid="item-edit-description"
          onChange={(event) => onDescriptionChange(event.target.value)}
        />
      </FormField>

      {extra}

      {conflict && (
        <ItemConflictBar
          conflict={conflict}
          busy={busy}
          onReload={onReload}
          onReplay={onReplay}
          onDismiss={onDismissConflict}
        />
      )}

      {error && (
        <p className={`${styles.editError} item-edit__error`} role="alert" data-testid="item-edit-error">
          {error}
        </p>
      )}
      {writeReason && (
        <p className={`${styles.editReason} item-edit__reason`} data-testid="item-edit-write-reason">
          {writeReason}
        </p>
      )}

      <button
        type="button"
        className="btn btn--primary btn--block"
        data-testid="item-edit-save"
        disabled={busy || writeReason !== null}
        onClick={onSave}
      >
        {busy ? "保存中…" : "保存修改"}
      </button>
    </div>
  );
}

/** 编辑弹层（连接数据源与冲突重放）。 */
export function ItemEditSheet({
  open,
  item,
  canWrite,
  online,
  onClose,
  onSaved,
  onConflict,
}: {
  open: boolean;
  item: ItemDTO;
  canWrite: boolean;
  online: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  /** 409 冲突时的页面提示（冲突条同时留在表单内）。 */
  onConflict?: (message: string) => void;
}) {
  const timezone = useFamilyTimezone();
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState(item.description ?? "");
  const [categoryId, setCategoryId] = useState<string | null>(item.categoryId);
  const [tagIds, setTagIds] = useState<string[]>(item.tags.map((tag) => tag.id));
  const [unit, setUnit] = useState(item.unit);
  const [purchaseDate, setPurchaseDate] = useState(item.purchaseDate ?? "");
  const [warrantyUntil, setWarrantyUntil] = useState(item.warrantyUntil ?? "");
  const [expiresAt, setExpiresAt] = useState(item.expiresAt ?? "");
  const save = useItemEditSave(item.id, {
    onSaved: () => {
      onSaved("已保存修改");
      onClose();
    },
    onConflict: (server, view) =>
      onConflict?.(
        view.replayAllowed
          ? `家人刚修改过这件物品（现在是第 ${server.version} 版），可以重新加载或保留我的修改`
          : `这件物品又被修改了一次（现在是第 ${server.version} 版）；重放只执行一次，请重新加载最新内容`,
      ),
  });

  const resetFrom = (source: ItemDTO) => {
    setName(source.name);
    setDescription(source.description ?? "");
    setCategoryId(source.categoryId);
    setTagIds(source.tags.map((tag) => tag.id));
    setUnit(source.unit);
    setPurchaseDate(source.purchaseDate ?? "");
    setWarrantyUntil(source.warrantyUntil ?? "");
    setExpiresAt(source.expiresAt ?? "");
  };

  // 每次打开或切换到另一件物品时，用服务端当前值重置草稿。
  // 依赖故意不含 item.name/description：冲突时会把服务端最新值写回详情缓存，
  // 若跟随这些字段重置会丢掉用户尚未重放的本地修改。
  useEffect(() => {
    if (!open) return;
    resetFrom(item);
    save.dismissConflict();
    save.setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id]);

  /**
   * 组装 PATCH：只提交本表单维护的字段。
   *
   * - 库存型物品不提交 `unit`（单位由库存维护，服务端 422）；
   * - 库存型物品的到期日以批次为准，不提交 `expiresAt`；
   * - 空日期提交 null（清空）；分类 null 表示未分类；标签整体替换。
   */
  const buildPatch = (source: ItemDTO): PatchItemRequest => {
    const patch: PatchItemRequest = {
      name: name.trim(),
      description: description.trim() || null,
      categoryId,
      tagIds,
      purchaseDate: purchaseDate || null,
      warrantyUntil: warrantyUntil || null,
    };
    if (!source.inventory) {
      patch.unit = unit.trim() || source.unit;
      patch.expiresAt = expiresAt || null;
    }
    return patch;
  };

  const submit = () => {
    if (!name.trim()) {
      save.setError("名称不能为空");
      return;
    }
    const unitValue = unit.trim();
    if (!item.inventory && (unitValue.length === 0 || [...unitValue].length > 10)) {
      save.setError("单位需为 1–10 个字符");
      return;
    }
    void save.submit((source) => buildPatch(source), item, item.version);
  };

  const extra = useMemo(
    () => (
      <div className="item-edit__extra" data-testid="item-edit-extra-fields">
        <TaxonomyFields
          categoryId={categoryId}
          tagIds={tagIds}
          disabledReason={!online ? "当前离线，分类与标签需要联网后修改" : !canWrite ? "只读成员不能修改分类与标签" : null}
          onChange={(patch) => {
            if (patch.categoryId !== undefined) setCategoryId(patch.categoryId);
            if (patch.tagIds !== undefined) setTagIds(patch.tagIds);
          }}
        />
        <div className="item-edit__row">
          <FormField label="单位" htmlFor="item-edit-unit" hint={item.inventory ? "库存型物品的单位由库存维护" : "如：件 / 盒 / 瓶"}>
            <input
              id="item-edit-unit"
              className="form-input"
              value={item.inventory ? item.inventory.unit : unit}
              maxLength={10}
              disabled={Boolean(item.inventory) || !online || !canWrite}
              onChange={(event) => setUnit(event.target.value)}
              data-testid="item-edit-unit"
            />
          </FormField>
          <FormField label="购买日期" htmlFor="item-edit-purchase">
            <input
              id="item-edit-purchase"
              className="form-input"
              type="date"
              value={purchaseDate}
              disabled={!online || !canWrite}
              onChange={(event) => setPurchaseDate(event.target.value)}
              data-testid="item-edit-purchase-date"
            />
          </FormField>
        </div>
        <div className="item-edit__row">
          <FormField label="保修至" htmlFor="item-edit-warranty">
            <input
              id="item-edit-warranty"
              className="form-input"
              type="date"
              value={warrantyUntil}
              disabled={!online || !canWrite}
              onChange={(event) => setWarrantyUntil(event.target.value)}
              data-testid="item-edit-warranty"
            />
          </FormField>
          <FormField
            label="有效期至"
            htmlFor="item-edit-expires"
            hint={item.inventory ? "库存型物品的到期日按批次维护" : "临期提醒按该日期计算"}
          >
            <input
              id="item-edit-expires"
              className="form-input"
              type="date"
              value={item.inventory ? "" : expiresAt}
              disabled={Boolean(item.inventory) || !online || !canWrite}
              onChange={(event) => setExpiresAt(event.target.value)}
              data-testid="item-edit-expires-at"
            />
          </FormField>
        </div>
        <p className="item-edit__hint">日期按家庭时区（{timezone}）的自然日保存。</p>
      </div>
    ),
    [canWrite, categoryId, expiresAt, item, online, purchaseDate, tagIds, timezone, unit, warrantyUntil],
  );

  return (
    <Sheet open={open} onClose={onClose} title="编辑物品" subtitle={item.name} detent="large">
      <ItemEditForm
        name={name}
        description={description}
        canWrite={canWrite}
        online={online}
        busy={save.busy}
        error={save.error}
        conflict={save.conflict?.view ?? null}
        onNameChange={setName}
        onDescriptionChange={setDescription}
        onSave={submit}
        onReload={() => {
          const server = save.takeServerVersion();
          if (!server) return;
          resetFrom(server);
          save.setError("已载入家人刚保存的最新内容，你的本地修改已放弃。");
        }}
        onReplay={() => void save.replay((source) => buildPatch(source))}
        onDismissConflict={() => save.dismissConflict()}
        extra={extra}
      />
    </Sheet>
  );
}
