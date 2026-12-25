/**
 * 新建/编辑柜子 `/new-cabinet`（真实数据版）。
 *
 * 数据流：
 * - 房间来自 `GET /rooms`（`features/rooms/queries`），不读取 store/mock；
 * - 提交新建经 `POST /cabinets`（幂等键），成功后跳转真实 `/cabinets/<id>`；
 * - 编辑模式（`?edit=<id>`，由柜体页「编辑柜子定义」进入）先 `GET /cabinets/:id`，
 *   属性走 PATCH（If-Match），结构变化走 PUT `/structure`（If-Match + 幂等键）；
 * - 结构由共享契约生成（`features/cabinet/definition`），格位数量用共享纯函数展示，
 *   页面不计算容量、不把容量当写入门槛。
 *
 * 页面态：loading / ready / empty（没有房间的引导）/ error；房间列表失败不渲染半可用表单。
 *
 * 布局：根结构是 ScreenScaffold（pushed 变体）。导航固定、内容只在 `[data-scroll-root]`
 * 内滚动；保存区由公共 ActionBar 承担内容流末端语义（结构编辑器/容量/提示都在它之前），
 * 不再由页面写导航留白或底部安全区。
 *
 * 视觉：页面专属视觉在 `components/surfaces/cabinet/NewCabinet.module.css`（预览/模板卡/
 * 尺寸卡/材质 chip）与 `CabinetPreview.module.css`；本文件与 `definition.css` 只保留布局。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import type { StructureApplyResponse } from "@guiwei/shared";

import { PageState } from "../app/states/PageState";
import { useSession } from "../app/providers/SessionProvider";
import { Sheet } from "../components/layout/Sheet";
import { Banner } from "../components/layout/Banner";
import { Button } from "../components/ui";
import {
  ActionDock,
  ChipsScroller,
  FieldGroup,
  FormField,
  FormOutline,
  NumberStepper,
  ScreenScaffold,
  SettingsRow,
  Stack,
} from "../components/layout";
import { Icon } from "../lib/icons";
import { useOnlineStatus } from "../data/index";
import { isAppError } from "../data/http/app-error";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { can } from "../features/session/model";
import { useRoomsQuery } from "../features/rooms/queries";
import { CabinetLayoutDesigner } from "../features/cabinet/CabinetLayoutDesigner";
import { CabinetPreview } from "../features/cabinet/CabinetPreview";
import { CabinetMigrationSummary } from "../features/cabinet/CabinetMigrationSummary";
import {
  CABINET_DIMENSION_LIMITS,
  CABINET_DOOR_OPTIONS,
  CABINET_MATERIAL_OPTIONS,
  CABINET_TEMPLATE_PRESETS,
  applyCabinetTemplate,
  cabinetDimensionErrors,
  cabinetDefinitionFromDto,
  cabinetDefinitionStats,
  cabinetDetailPath,
  cabinetPatchRequest,
  cabinetStructureFromDefinition,
  cabinetWriteRequest,
  createCabinetDefinition,
  describeCabinetWriteError,
  emptyRoomsGuidance,
  isCabinetStructureDirty,
  resolveDefinitionPageState,
  validateCabinetDefinition,
} from "../features/cabinet/definition";
import {
  useApplyCabinetStructureMutation,
  useCreateCabinetMutation,
  usePatchCabinetMutation,
} from "../features/cabinet/mutations";
import { useCabinetDefinitionQuery } from "../features/cabinet/queries";
import styles from "../components/surfaces/cabinet/NewCabinet.module.css";
import "../features/cabinet/definition.css";

type Feedback = { tone: "error" | "notice"; text: string };

/** 尺寸滑杆步进（cm）；精确微调由共享 NumberStepper 的 1 cm 步进承担。 */
const DIMENSION_SLIDER_STEP = 5;

/** 尺寸步进器步进（cm）。 */
const DIMENSION_STEPPER_STEP = 1;

/** 结构保存成功后的迁移摘要（Sheet 打开时持有，关闭即离开编辑页）。 */
type MigrationSheet = {
  cabinetId: string;
  migration: StructureApplyResponse["migration"];
};

/** 自定义滑杆样式变量（与全局 `.slider` 轨道渐变共用）。 */
function sliderStyle(percent: number): CSSProperties {
  return { "--pct": `${Math.min(100, Math.max(0, percent))}%` } as CSSProperties;
}

/** 尺寸滑杆的百分比。 */
function dimensionPercent(value: number, min: number, max: number): number {
  return ((value - min) / (max - min)) * 100;
}

/** 长表单的分组大纲：顺序与渲染顺序一致，只做滚动定位，不改提交结构。 */
const FORM_OUTLINE_ITEMS = [
  { id: "new-cabinet-template", label: "模板" },
  { id: "new-cabinet-basic", label: "名称房间" },
  { id: "new-cabinet-dimensions", label: "尺寸" },
  { id: "new-cabinet-structure", label: "结构" },
  { id: "new-cabinet-appearance", label: "外观" },
] as const;

/** 新建/编辑柜子页。 */
export function NewCabinetScreen() {
  const navigate = usePlatformNavigate();
  const goBack = usePlatformBack("/spaces");
  const [params] = useSearchParams();
  const editingId = params.get("edit");
  const { session } = useSession();
  const online = useOnlineStatus();
  // 会话未就绪时不做拒绝（路由守卫负责），viewer 由共享权限矩阵判定为只读。
  const canEditRole = can(session, "editor");
  const canWrite = canEditRole && online;

  const rooms = useRoomsQuery();
  const editingQuery = useCabinetDefinitionQuery(editingId);
  const editing = editingQuery.data?.cabinet;

  const [form, setForm] = useState(() => createCabinetDefinition());
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [migrationSheet, setMigrationSheet] = useState<MigrationSheet | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [conflictReload, setConflictReload] = useState(false);
  const loadedEditId = useRef<string | null>(null);
  const createBaseline = useRef<string | null>(null);

  const createCabinet = useCreateCabinetMutation();
  const patchCabinet = usePatchCabinetMutation();
  const applyStructure = useApplyCabinetStructureMutation();
  const saving = createCabinet.isPending || patchCabinet.isPending || applyStructure.isPending;

  // 编辑数据到达后填充一次；后续用户输入不被重取覆盖。
  useEffect(() => {
    if (!editing || loadedEditId.current === editing.id) return;
    loadedEditId.current = editing.id;
    setForm(cabinetDefinitionFromDto(editing));
  }, [editing]);

  /**
   * 409 后放弃本地版本：重取柜体并回填；即使结构共享让 `editing` 引用不变，
   * 也直接使用响应数据，保证用户看到服务端最新结构修订后再确认迁移。
   */
  const reloadLatest = () => {
    setFeedback(null);
    void editingQuery.refetch().then((result) => {
      const latest = result.data?.cabinet;
      if (!latest) return;
      loadedEditId.current = latest.id;
      setForm(cabinetDefinitionFromDto(latest));
      setConflictReload(false);
      setFeedback({
        tone: "notice",
        text: "已重新加载最新柜体；结构若仍有变化，保存后会再次展示结构变更说明。",
      });
    });
  };

  const roomItems = rooms.data?.items ?? [];
  const fallbackRoomId = editingId ? "" : (roomItems[0]?.id ?? "");
  const effectiveRoomId = form.roomId || fallbackRoomId;
  const effectiveForm = useMemo(
    () => (effectiveRoomId === form.roomId ? form : { ...form, roomId: effectiveRoomId }),
    [form, effectiveRoomId],
  );

  // 新建页的基线只记录一次（分区 id 含本地序号，不能每次渲染重新生成），
  // 用户改动后才在返回时二次确认；编辑页以服务端 DTO 回填结果为基线。
  useEffect(() => {
    if (editingId) return;
    if (createBaseline.current === null && effectiveRoomId) {
      createBaseline.current = JSON.stringify({ ...form, roomId: effectiveRoomId });
    }
  }, [editingId, effectiveRoomId, form]);
  const baseline = editing
    ? JSON.stringify(cabinetDefinitionFromDto(editing))
    : createBaseline.current;
  const dirty = baseline !== null && JSON.stringify(effectiveForm) !== baseline;

  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  const requestBack = () => {
    if (dirty) {
      setLeaveConfirm(true);
      return;
    }
    goBack();
  };

  const pageState = resolveDefinitionPageState({
    editing: Boolean(editingId),
    roomsPending: rooms.isPending,
    roomsError: rooms.isError ? rooms.error : null,
    roomCount: roomItems.length,
    editPending: Boolean(editingId) && editingQuery.isPending,
    editError: Boolean(editingId) && editingQuery.isError ? editingQuery.error : null,
  });

  const errors = useMemo(() => validateCabinetDefinition(effectiveForm), [effectiveForm]);
  const dimensionErrors = useMemo(
    () => cabinetDimensionErrors(effectiveForm),
    [effectiveForm],
  );
  const stats = useMemo(() => cabinetDefinitionStats(effectiveForm), [effectiveForm]);
  const selectedRoom = roomItems.find((room) => room.id === effectiveRoomId);
  const roomMissing = Boolean(effectiveRoomId) && roomItems.length > 0 && !selectedRoom;

  const update = (patch: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...patch }));
    setFeedback(null);
  };

  const changeTemplate = (templateId: typeof form.templateId) => {
    setForm((current) => applyCabinetTemplate(current, templateId));
    setFeedback(null);
  };

  const retryLoad = () => {
    void rooms.refetch();
    if (editingId) void editingQuery.refetch();
  };

  const save = async () => {
    if (!canEditRole) {
      setFeedback({ tone: "notice", text: "你是只读成员，不能新建或修改柜子。" });
      return;
    }
    if (!online) {
      setFeedback({ tone: "notice", text: "离线时只能查看，联网后才能创建或修改柜子。" });
      return;
    }
    if (errors.length > 0) {
      setFeedback({ tone: "error", text: errors[0] ?? "请检查柜子名称、房间与结构" });
      return;
    }
    if (roomMissing) {
      setFeedback({ tone: "error", text: "这个房间已不存在，请重新选择房间" });
      return;
    }

    if (!editing) {
      const input = cabinetWriteRequest(effectiveForm);
      if (!input) {
        setFeedback({ tone: "error", text: "柜体结构不合法，请调整分区或层数" });
        return;
      }
      createCabinet.mutate(
        { input },
        {
          onSuccess: (response) => {
            navigate(cabinetDetailPath(response.cabinet.id), { replace: true });
          },
          onError: (error) => {
            setFeedback({ tone: "error", text: describeCabinetWriteError(error) });
          },
        },
      );
      return;
    }

    // 编辑：属性与结构分开提交；先 PATCH 拿新版本，再以 If-Match apply 结构。
    try {
      let version = editing.version;
      const patch = cabinetPatchRequest(effectiveForm, editing);
      if (patch) {
        const patched = await patchCabinet.mutateAsync({
          cabinetId: editing.id,
          patch,
          version,
        });
        version = patched.cabinet.version;
      }
      let structureResult: StructureApplyResponse | null = null;
      if (isCabinetStructureDirty(effectiveForm, editing)) {
        const structure = cabinetStructureFromDefinition(effectiveForm);
        if (!structure) throw new Error("柜体结构不合法");
        structureResult = await applyStructure.mutateAsync({
          cabinetId: editing.id,
          input: { structure },
          version,
        });
      }
      // 结构变化时先展示迁移摘要（服务端报告里的真实数字），由用户决定去待归位还是看柜子。
      if (structureResult) {
        setMigrationSheet({ cabinetId: editing.id, migration: structureResult.migration });
        return;
      }
      navigate(cabinetDetailPath(editing.id), { replace: true });
    } catch (error) {
      setFeedback({ tone: "error", text: describeCabinetWriteError(error) });
      if (isAppError(error) && error.status === 409) setConflictReload(true);
    }
  };

  /** 关闭迁移摘要：离开编辑页，进入柜体或待归位收件箱（不退回已提交的旧表单）。 */
  const leaveMigrationSheet = (destination: "cabinet" | "inbox") => {
    const cabinetId = migrationSheet?.cabinetId ?? editing?.id;
    setMigrationSheet(null);
    if (!cabinetId) {
      navigate("/spaces", { replace: true });
      return;
    }
    navigate(destination === "inbox" ? "/inbox" : cabinetDetailPath(cabinetId), { replace: true });
  };

  const stateTitle = editingId ? "编辑柜子" : "新建柜子";
  const stateNode =
    pageState === "loading" ? (
      <PageState state="loading" silent />
    ) : pageState === "error" ? (
      <PageState
        state="error"
        error={rooms.error ?? editingQuery.error}
        actionLabel="重试"
        onAction={retryLoad}
        secondaryActionLabel="回空间页"
        onSecondaryAction={() => goBack()}
      />
    ) : pageState === "empty" ? (
      <PageState
        state="empty"
        title={emptyRoomsGuidance().title}
        description={emptyRoomsGuidance().description}
        actionLabel={canWrite ? "去建房间" : undefined}
        onAction={canWrite ? () => navigate("/rooms") : undefined}
        secondaryActionLabel="回空间页"
        onSecondaryAction={() => goBack()}
      />
    ) : null;

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      navSize="roomy"
      className={`new-cabinet-screen ${styles.screen}`}
      testId="new-cabinet-screen"
      title={stateTitle}
      onBack={requestBack}
      state={stateNode}
      actionDock={
        <ActionDock
          variant="form"
          testId="new-cabinet-save-bar"
          notice={
            errors.length > 0
              ? errors[0]
              : !online
                ? "当前离线，保存需要联网；恢复网络后再试。"
                : !canWrite
                  ? "你是只读成员，不能新建或修改柜子。"
                  : undefined
          }
          noticeTone={errors.length > 0 || !online || !canWrite ? "blocked" : "muted"}
          primary={{
            label: editingId ? "保存柜子定义" : "创建并打开 3D",
            onClick: () => void save(),
            busy: saving,
            busyLabel: "正在保存…",
            disabled: !canWrite || errors.length > 0 || roomMissing,
            icon: "check",
            title: errors[0] ?? (!canWrite ? "你是只读成员" : undefined),
            testId: "new-cabinet-save",
          }}
        />
      }
    >
      <div
        className="new-cabinet-page"
        data-state={pageState === "ready" && !online ? "offline-readonly" : pageState}
      >
        <div className="new-cabinet-body">
            {!online && (
              <Banner
                title="离线 · 只读"
                caption="联网后才能创建或修改柜子"
                testId="new-cabinet-offline"
              />
            )}
            <div className={`new-cabinet-preview ${styles.preview}`} data-testid="new-cabinet-preview">
              <CabinetPreview state={form} />
              <div className={styles.previewMeta}>
                <span className="badge badge--accent">
                  {stats.sections} 个分区 · {stats.rows} 层 · {stats.cells} 个格位
                </span>
                <span>
                  {CABINET_DOOR_OPTIONS.find((option) => option.value === form.doors)?.label} ·{" "}
                  {CABINET_MATERIAL_OPTIONS.find((option) => option.value === form.material)?.label}
                </span>
                <span className="t-tertiary">
                  {form.width} × {form.height} × {form.depth} cm
                </span>
              </div>
            </div>

            <FormOutline items={FORM_OUTLINE_ITEMS} testId="new-cabinet-form-outline" />

            {/* 分组栈：FieldGroup 只保证组内节奏，组间 24 由页面在这里承担（与物品表单同一契约）。 */}
            <div className="new-cabinet-groups">
            <FieldGroup id="new-cabinet-template" title="模板" aside="内置结构" testId="new-cabinet-template-group">
            <div className="template-grid">
              {CABINET_TEMPLATE_PRESETS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={styles.templateCard}
                  data-testid={`new-cabinet-template-${entry.id}`}
                  aria-pressed={entry.id === form.templateId}
                  onClick={() => changeTemplate(entry.id)}
                >
                  <CabinetPreview
                    state={applyCabinetTemplate(createCabinetDefinition(effectiveRoomId), entry.id)}
                    compact
                  />
                  <span className={styles.templateName}>{entry.name}</span>
                  <span className={styles.templateCaption}>{entry.caption}</span>
                </button>
              ))}
            </div>
            </FieldGroup>

            <FieldGroup id="new-cabinet-basic" title="名称与房间">
              <FormField label="名称" htmlFor="new-cabinet-name">
                <input
                  id="new-cabinet-name"
                  className="form-input"
                  data-testid="new-cabinet-name"
                  value={form.name}
                  maxLength={40}
                  onChange={(event) => update({ name: event.target.value })}
                  placeholder="比如：客厅收纳柜"
                />
              </FormField>

              <div className="form-label">放在哪个房间</div>
              <ChipsScroller label="放在哪个房间" testId="new-cabinet-rooms">
                {roomItems.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    className="chip chip--plain"
                    data-testid={`new-cabinet-room-${room.id}`}
                data-room-id={room.id}
                data-room-name={room.name}
                    aria-pressed={room.id === effectiveRoomId}
                    onClick={() => update({ roomId: room.id })}
                  >
                    {room.name}
                  </button>
                ))}
              </ChipsScroller>
              {roomMissing && (
                <span className={`definition-hint ${styles.hint}`} data-tone="error">
                  当前房间已不在列表中，请重新选择
                </span>
              )}
              <button
                type="button"
                className={`definition-link ${styles.link} tap-target`}
                onClick={() => navigate("/rooms")}
              >
                管理房间
                <Icon name="chevronRight" size={13} strokeWidth={2} />
              </button>
            </FieldGroup>

            <FieldGroup id="new-cabinet-dimensions" title="尺寸">
            <div className={styles.dimensionsCard}>
              {(
                [
                  { key: "width", label: "宽", value: form.width, limit: CABINET_DIMENSION_LIMITS.width },
                  { key: "height", label: "高", value: form.height, limit: CABINET_DIMENSION_LIMITS.height },
                  { key: "depth", label: "深", value: form.depth, limit: CABINET_DIMENSION_LIMITS.depth },
                ] as const
              ).map((entry) => {
                const error = dimensionErrors[entry.key];
                const hintId = `new-cabinet-${entry.key}-hint`;
                return (
                  <div key={entry.key} className={styles.dimensionRow}>
                    <SettingsRow
                      density="compact"
                      label={entry.label}
                      control={
                        <span className={styles.dimensionControl}>
                          <input
                            className="slider"
                            data-testid={`new-cabinet-${entry.key}`}
                            type="range"
                            min={entry.limit.min}
                            max={entry.limit.max}
                            step={DIMENSION_SLIDER_STEP}
                            value={entry.value}
                            aria-label={`${entry.label}度（厘米）`}
                            aria-describedby={hintId}
                            style={sliderStyle(
                              dimensionPercent(entry.value, entry.limit.min, entry.limit.max),
                            )}
                            onChange={(event) =>
                              update({ [entry.key]: Number(event.target.value) })
                            }
                          />
                          <span className={styles.dimensionStepper}>
                            <NumberStepper
                              value={entry.value}
                              min={entry.limit.min}
                              max={entry.limit.max}
                              step={DIMENSION_STEPPER_STEP}
                              label={`${entry.label}度`}
                              unit="cm"
                              describedBy={hintId}
                              invalid={Boolean(error)}
                              testId={`new-cabinet-${entry.key}-input`}
                              onChange={(next) => update({ [entry.key]: next })}
                            />
                          </span>
                        </span>
                      }
                    />
                    <p
                      id={hintId}
                      className={styles.dimensionHint}
                      data-tone={error ? "error" : undefined}
                      role={error ? "alert" : undefined}
                    >
                      {error ??
                        `范围 ${entry.limit.min}–${entry.limit.max} cm；滑杆按 ${DIMENSION_SLIDER_STEP} cm 调整，步进按 ${DIMENSION_STEPPER_STEP} cm 微调。`}
                    </p>
                  </div>
                );
              })}
            </div>
            </FieldGroup>

            <FieldGroup id="new-cabinet-structure" title="结构" testId="new-cabinet-structure">
              <CabinetLayoutDesigner
                sections={form.sections}
                widthCm={form.width}
                heightCm={form.height}
                onChange={(next) => update({ sections: next })}
              />
            </FieldGroup>

            <FieldGroup id="new-cabinet-appearance" title="外观">
              <div className="form-label">门</div>
              <ChipsScroller label="门">
                {CABINET_DOOR_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="chip chip--plain"
                    aria-pressed={form.doors === option.value}
                    onClick={() => update({ doors: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </ChipsScroller>

              <div className="form-label">材质</div>
              <ChipsScroller label="材质">
                {CABINET_MATERIAL_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`${styles.materialChip} tap-target`}
                    aria-pressed={form.material === option.value}
                    onClick={() => update({ material: option.value })}
                  >
                    <span className={styles.materialDot} style={{ background: option.color }} />
                    {option.label}
                  </button>
                ))}
              </ChipsScroller>
            </FieldGroup>
            </div>

            <div className={`new-cabinet-note ${styles.note}`}>
              <Icon name="sparkle" size={14} strokeWidth={2} />
              {editingId
                ? "保存后会展示结构变更说明：格位变化与移入待归位的物品。"
                : "保存后即可在 3D 柜体里查看并放入物品。"}
            </div>

            {conflictReload && (
              <div
                className="inline-feedback inline-feedback--notice"
                data-testid="new-cabinet-conflict"
                role="status"
              >
                <span>
                  家人刚修改过这个柜子，当前草稿没有保存。重新加载后可再次确认结构迁移。
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  testId="new-cabinet-conflict-reload"
                  onClick={reloadLatest}
                >
                  重新加载最新版本
                </Button>
              </div>
            )}

            {feedback && (
              <div
                className={`inline-feedback inline-feedback--${feedback.tone}`}
                data-testid="new-cabinet-feedback"
                data-tone={feedback.tone}
                role="status"
              >
                <span>{feedback.text}</span>
              </div>
            )}

            {!canEditRole && (
              <p className="permission-notice" data-testid="new-cabinet-permission">
                <Icon name="lock" size={13} strokeWidth={2} />
                你是只读成员，不能新建或修改柜子。可以让家庭管理员在「家庭 → 成员」里调整权限。
              </p>
            )}
          </div>

      </div>

      <Sheet
        open={leaveConfirm}
        onClose={() => setLeaveConfirm(false)}
        title="放弃未保存的修改？"
      >
        <Stack gap="group" data-testid="new-cabinet-leave-confirm">
          <p className="t-body-2">
            你对名称、尺寸或结构做了修改，尚未保存。离开后这些修改会丢失。
          </p>
          <Stack direction="horizontal" gap="field">
            <Button
              variant="ghost"
              testId="new-cabinet-keep-editing"
              onClick={() => setLeaveConfirm(false)}
            >
              继续编辑
            </Button>
            <Button
              variant="primary"
              testId="new-cabinet-discard"
              onClick={() => {
                setLeaveConfirm(false);
                goBack();
              }}
            >
              放弃并返回
            </Button>
          </Stack>
        </Stack>
      </Sheet>

      <Sheet
        open={migrationSheet !== null}
        onClose={() => leaveMigrationSheet("cabinet")}
        title="结构变更说明"
        subtitle={editing?.name}
      >
        {migrationSheet && (
          <CabinetMigrationSummary
            migration={migrationSheet.migration}
            onGoInbox={() => leaveMigrationSheet("inbox")}
            onOpenCabinet={() => leaveMigrationSheet("cabinet")}
          />
        )}
      </Sheet>
    </ScreenScaffold>
  );
}
