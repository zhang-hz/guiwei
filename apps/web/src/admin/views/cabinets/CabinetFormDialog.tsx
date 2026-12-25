/**
 * 柜子新建/编辑对话框。
 *
 * 复用共享柜子定义模型（`features/cabinet/definition.ts`）与可视化结构编辑器
 * （`CabinetLayoutDesigner`）：
 * - 新建提交完整结构（服务端再次校验并生成格位）；
 * - 编辑先 PATCH 属性（If-Match），结构变化走 validate → 展示迁移影响 → apply（If-Match + 幂等）；
 * - 结构比例/规模/格位规则全部来自共享纯函数，本对话框不重算格位或容量。
 */
import { useEffect, useState } from "react";
import {
  CABINET_STRUCTURE_LIMITS,
  type CabinetDTO,
  type CabinetStructure,
  type Room,
} from "@guiwei/shared";

import { IsoCabinet } from "../../../components/IsoCabinet";
import { FormField } from "../../../components/layout/FormField";
import { NumberStepper } from "../../../components/layout";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { CabinetLayoutDesigner } from "../../../features/cabinet/CabinetLayoutDesigner";
import { CabinetPreview } from "../../../features/cabinet/CabinetPreview";
import {
  CABINET_DIMENSION_LIMITS,
  CABINET_DOOR_OPTIONS,
  CABINET_MATERIAL_OPTIONS,
  CABINET_TEMPLATE_PRESETS,
  applyCabinetTemplate,
  cabinetDimensionErrors,
  cabinetDefinitionFromDto,
  cabinetDefinitionStats,
  cabinetPatchRequest,
  cabinetStructureFromDefinition,
  cabinetWriteRequest,
  createCabinetDefinition,
  describeCabinetWriteError,
  isCabinetStructureDirty,
  validateCabinetDefinition,
  type CabinetDefinitionState,
  type DefinitionRow,
  type DefinitionSection,
} from "../../../features/cabinet/definition";
import type { CabinetSectionConfig } from "../../../features/cabinet/model";
import { describeAdminError } from "../../../features/admin/model";
import {
  useApplyCabinetStructureMutation,
  useCreateCabinetMutation,
  usePatchCabinetMutation,
  useValidateCabinetStructureMutation,
} from "../../../features/cabinet/mutations";
import type { StructureValidateResponse } from "@guiwei/shared";

import { structureImpactLabel } from "./cabinet-view-model";
import styles from "../../../components/screens/AdminCabinets.module.css";

/** 已校验、等待确认应用的结构。 */
interface PendingStructure {
  version: number;
  structure: CabinetStructure;
  validation: StructureValidateResponse;
}

/** 对话框属性。 */
export interface CabinetFormDialogProps {
  open: boolean;
  /** 编辑对象；为空表示新建。 */
  cabinet: CabinetDTO | null;
  rooms: readonly Room[];
  /** 新建时的默认房间。 */
  defaultRoomId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/** 编辑器分区 → 定义分区（保留既有分区/行 id，保证结构 apply 后 cellKey 稳定）。 */
function sectionsFromDesigner(sections: CabinetSectionConfig[]): DefinitionSection[] {
  return sections.map((section) => ({
    id: section.id,
    widthRatio: section.widthRatio,
    rows: section.rows.map((row) => {
      const definitionRow: DefinitionRow = {
        kind: row.kind,
        slots: row.slots,
        heightRatio: row.heightRatio,
        ...(row.capacity === undefined ? {} : { capacity: row.capacity }),
      };
      if (row.id) definitionRow.id = row.id;
      return definitionRow;
    }),
  }));
}

/** 结构校验错误 → 可读文案。 */
function structureErrors(validation: StructureValidateResponse): string[] {
  if (validation.errors.length === 0) return ["柜体结构不合法，请检查分区与层板"];
  return validation.errors.map((issue) =>
    issue.path ? `${issue.path}：${issue.message}` : issue.message,
  );
}

/** 柜子新建/编辑对话框。 */
export function CabinetFormDialog({
  open,
  cabinet,
  rooms,
  defaultRoomId,
  onClose,
  onSaved,
}: CabinetFormDialogProps) {
  const editing = cabinet !== null;
  const [definition, setDefinition] = useState<CabinetDefinitionState>(() =>
    createCabinetDefinition(defaultRoomId),
  );
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [structureTouched, setStructureTouched] = useState(false);
  const [pendingStructure, setPendingStructure] = useState<PendingStructure | null>(null);
  const create = useCreateCabinetMutation();
  const patch = usePatchCabinetMutation();
  const validate = useValidateCabinetStructureMutation();
  const apply = useApplyCabinetStructureMutation();
  const busy = create.isPending || patch.isPending || validate.isPending || apply.isPending;
  const stats = cabinetDefinitionStats(definition);
  const dimensionErrors = cabinetDimensionErrors(definition);

  useEffect(() => {
    if (!open) return;
    setDefinition(
      cabinet ? cabinetDefinitionFromDto(cabinet) : createCabinetDefinition(defaultRoomId),
    );
    setNote(cabinet?.note ?? "");
    setErrors([]);
    setStructureTouched(false);
    setPendingStructure(null);
  }, [open, cabinet, defaultRoomId]);

  const update = (next: Partial<CabinetDefinitionState>) => {
    setDefinition((current) => ({ ...current, ...next }));
  };

  const updateSections = (sections: CabinetSectionConfig[]) => {
    setStructureTouched(true);
    setDefinition((current) => ({ ...current, sections: sectionsFromDesigner(sections) }));
  };

  const save = async () => {
    setErrors([]);
    setPendingStructure(null);
    const validationErrors = validateCabinetDefinition(definition);
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }
    const trimmedNote = note.trim() || null;

    if (!editing) {
      const request = cabinetWriteRequest(definition);
      if (!request) {
        setErrors(["柜体结构不合法，请检查尺寸与分区"]);
        return;
      }
      try {
        const response = await create.mutateAsync({
          input: { ...request, note: trimmedNote },
        });
        onSaved(`已创建柜子「${response.cabinet.name}」`);
        onClose();
      } catch (error) {
        setErrors([editing ? describeAdminError(error) : describeCabinetWriteError(error)]);
      }
      return;
    }

    const structure = cabinetStructureFromDefinition(definition);
    if (!structure) {
      setErrors(["柜体结构不合法，请检查尺寸与分区"]);
      return;
    }

    let version = cabinet.version;
    try {
      const patchBody = cabinetPatchRequest(definition, cabinet) ?? {};
      if (trimmedNote !== (cabinet.note ?? null)) patchBody.note = trimmedNote;
      if (Object.keys(patchBody).length > 0) {
        const patched = await patch.mutateAsync({
          cabinetId: cabinet.id,
          version,
          patch: patchBody,
        });
        version = patched.cabinet.version;
      }

      const dirty = structureTouched && isCabinetStructureDirty(definition, cabinet);
      if (!dirty) {
        if (Object.keys(patchBody).length === 0) {
          setErrors(["没有需要保存的修改"]);
          return;
        }
        onSaved(`已保存柜子「${definition.name.trim()}」`);
        onClose();
        return;
      }

      const result = await validate.mutateAsync({
        cabinetId: cabinet.id,
        version,
        structure,
      });
      if (!result.ok) {
        setErrors(structureErrors(result));
        return;
      }
      setPendingStructure({ version, structure, validation: result });
    } catch (error) {
      setErrors([describeCabinetWriteError(error)]);
    }
  };

  const confirmApplyStructure = async () => {
    if (!pendingStructure || !cabinet) return;
    setErrors([]);
    try {
      const response = await apply.mutateAsync({
        cabinetId: cabinet.id,
        version: pendingStructure.version,
        input: { structure: pendingStructure.structure },
      });
      const migration = response.migration;
      onSaved(
        `已应用柜子「${definition.name.trim()}」的新结构：保留 ${migration.kept} 个格位、` +
          `新增 ${migration.added}、移除 ${migration.removed}；${migration.movedToInbox} 件物品、` +
          `${migration.containersMovedToInbox} 个收纳盒进入待归位。`,
      );
      onClose();
    } catch (error) {
      setErrors([describeCabinetWriteError(error)]);
    }
  };

  return (
    <DesktopDialog
      open={open}
      size="xl"
      title={editing ? `编辑柜子「${cabinet?.name ?? ""}」` : "新建柜子"}
      subtitle={
        editing
          ? `版本 ${cabinet?.version ?? "—"} · 结构修订 ${cabinet?.structureRevision ?? "—"}；结构变化会先评估迁移影响`
          : "模板、尺寸与结构会同步生成真实柜体；保存后留在管理台继续查看 3D"
      }
      onClose={onClose}
      testId="admin-dialog"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            data-testid="admin-dialog-cancel"
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy || pendingStructure !== null}
            onClick={() => void save()}
            data-testid="admin-dialog-submit"
          >
            {busy ? "正在保存…" : editing ? "保存修改" : "创建柜子"}
          </button>
        </>
      }
    >
      <div className="cab-form" data-testid="admin-cabinet-dialog">
        <div className="cab-form__main">
          {!editing && (
            <div className="cab-templates" role="group" aria-label="柜子模板">
              {CABINET_TEMPLATE_PRESETS.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className={`cab-template ${styles.template}`}
                  aria-pressed={definition.templateId === template.id}
                  onClick={() => setDefinition((current) => applyCabinetTemplate(current, template.id))}
                  data-testid={`admin-cabinet-template-${template.id}`}
                >
                  <IsoCabinet variant={template.glyph} tint="#C9805C" />
                  <span className={styles.templateName}>{template.name}</span>
                  <span className={styles.templateCaption}>{template.caption}</span>
                </button>
              ))}
            </div>
          )}

          <div className="cab-form__grid">
            <FormField label="柜子名称" htmlFor="cab-name">
              <input
                id="cab-name"
                value={definition.name}
                maxLength={40}
                data-autofocus
                data-testid="admin-cabinet-name"
                onChange={(event) => update({ name: event.target.value })}
              />
            </FormField>
            <FormField
              label="房间"
              htmlFor="cab-room"
              hint={
                rooms.length === 0 ? "还没有房间，先到客户端创建房间后再新建柜子" : undefined
              }
            >
              <select
                id="cab-room"
                value={definition.roomId}
                data-testid="admin-cabinet-room"
                onChange={(event) => update({ roomId: event.target.value })}
              >
                <option value="">选择房间</option>
                {rooms.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="cab-form__grid cab-form__grid--three">
            {(
              [
                ["width", "宽", CABINET_DIMENSION_LIMITS.width],
                ["height", "高", CABINET_DIMENSION_LIMITS.height],
                ["depth", "深", CABINET_DIMENSION_LIMITS.depth],
              ] as const
            ).map(([key, label, limits]) => {
              const error = dimensionErrors[key];
              const ariaLabel =
                key === "width" ? "宽度" : key === "height" ? "高度" : "深度";
              const hint = `范围 ${limits.min}–${limits.max} cm，最多 ${CABINET_STRUCTURE_LIMITS.dimensionDecimals} 位小数`;
              return (
                <FormField
                  key={key}
                  label={label}
                  htmlFor={`cab-${key}`}
                  hint={hint}
                  error={error ?? null}
                >
                  <NumberStepper
                    id={`cab-${key}`}
                    value={definition[key]}
                    min={limits.min}
                    max={limits.max}
                    label={ariaLabel}
                    unit="cm"
                    describedBy={`cab-${key}-${error ? "error" : "hint"}`}
                    invalid={Boolean(error)}
                    testId={`admin-cabinet-${key}`}
                    onChange={(next) => {
                      setStructureTouched(true);
                      update({ [key]: next } as Partial<CabinetDefinitionState>);
                    }}
                  />
                </FormField>
              );
            })}
          </div>

          <div className="cab-form__grid">
            <FormField label="门型" htmlFor="cab-doors">
              <select
                id="cab-doors"
                value={definition.doors}
                data-testid="admin-cabinet-doors"
                onChange={(event) => {
                  setStructureTouched(true);
                  update({ doors: event.target.value as CabinetDefinitionState["doors"] });
                }}
              >
                {CABINET_DOOR_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="材质" htmlFor="cab-material">
              <select
                id="cab-material"
                value={definition.material}
                data-testid="admin-cabinet-material"
                onChange={(event) => {
                  setStructureTouched(true);
                  update({
                    material: event.target.value as CabinetDefinitionState["material"],
                  });
                }}
              >
                {CABINET_MATERIAL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="备注" htmlFor="cab-note">
              <input
                id="cab-note"
                value={note}
                maxLength={2000}
                data-testid="admin-cabinet-note"
                onChange={(event) => setNote(event.target.value)}
              />
            </FormField>
          </div>

          <div className={`cab-form__structure ${styles.structure}`}>
            <div className="cab-form__structure-head">
              <span className={styles.structureTitle}>结构（拖动隔板调整，分区可不对称）</span>
              <span className={styles.structureMeta} data-testid="admin-cabinet-stats">
                {stats.sections} 个分区 · {stats.rows} 层 · {stats.cells} 个格位
              </span>
            </div>
            <CabinetLayoutDesigner
              sections={definition.sections}
              widthCm={definition.width}
              heightCm={definition.height}
              onChange={updateSections}
              variant="desktop"
            />
          </div>

          {errors.length > 0 && (
            <div className="adm-form-errors" role="alert" data-testid="admin-feedback">
              {errors.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          )}

          {pendingStructure && (
            <div className={`cab-form__confirm ${styles.confirm}`} data-testid="admin-cabinet-structure-confirm">
              <p className={styles.confirmTitle}>结构已通过校验，确认应用？</p>
              <p className={styles.confirmText}>
                {structureImpactLabel({
                  itemsMovedToInbox: pendingStructure.validation.impact.itemsMovedToInbox,
                  containersMovedToInbox: pendingStructure.validation.impact.containersMovedToInbox,
                  added: pendingStructure.validation.cells.added,
                  removed: pendingStructure.validation.cells.removed,
                })}
                。被移除格位上的物品会进入待归位，不会删除物品。
              </p>
              {pendingStructure.validation.warnings.length > 0 && (
                <ul className={styles.warnings}>
                  {pendingStructure.validation.warnings.map((warning) => (
                    <li key={`${warning.code}-${warning.cellKey ?? ""}`}>{warning.message}</li>
                  ))}
                </ul>
              )}
              <div className="cab-form__confirm-actions">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={busy}
                  onClick={() => void confirmApplyStructure()}
                  data-testid="admin-cabinet-structure-apply"
                >
                  {apply.isPending ? "正在应用…" : "确认应用结构"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busy}
                  onClick={() => setPendingStructure(null)}
                >
                  返回修改
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className={`cab-form__preview ${styles.preview}`} aria-label="柜体预览">
          <div className={`cab-form__preview-stage ${styles.previewStage}`}>
            <CabinetPreview state={definition} />
          </div>
          <div className="cab-form__facts">
            <div className={styles.fact}>
              <span>格位</span>
              <b>{stats.cells}</b>
            </div>
            <div className={styles.fact}>
              <span>层数</span>
              <b>{stats.rows}</b>
            </div>
            <div className={styles.fact}>
              <span>分区</span>
              <b>{stats.sections}</b>
            </div>
          </div>
          <p className={styles.summary}>
            {editing
              ? "编辑结构会重新生成格位：被移除格位上的物品与收纳盒进入待归位（先在客户端确认迁移影响）。"
              : "保存后由服务端生成真实格位；容量只展示，不阻止保存。"}
          </p>
        </aside>
      </div>
    </DesktopDialog>
  );
}
