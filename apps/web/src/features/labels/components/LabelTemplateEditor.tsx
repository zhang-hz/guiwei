/**
 * LabelTemplateEditor：标签模板编辑器（槽位式，无自由画布）。
 *
 * 布局（容器查询，200% 缩放同一规则）：≥1100 三栏（模板列表｜纸面预览｜表单）；
 * 720–1099 两栏（预览｜表单，模板列表收进页头「选择模板」Sheet）；<720 单列（预览 → 表单）。
 *
 * 职责：草稿编辑（名称/版式/尺寸/介质与校准/槽位）、预览调度、保存、设为默认、复制、删除；
 * 系统模板只读 + 复制并编辑；离开未保存确认。
 *
 * 边界：不在端内复制校验规则（服务端 422 聚合为准；本地只做按钮禁用与就地提示）；
 * 不做版本/草稿/分配/导入导出/自由画布。
 * 单位位置：可编辑数值框的单位在框内（校准修正用千分比后缀、自定义尺寸用毫米后缀），
 * 标签不带单位；只读打印宽高、预览尺寸与打印指南保留单位文本。
 */
import { useEffect, useMemo, useState } from "react";
import type { LabelTemplateSpec } from "@guiwei/shared";

import { useOnlineStatus } from "../../../data/query/use-online-status";
import { useToast } from "../../../app/providers/ToastProvider";
import { usePlatformBack, usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import { ScreenScaffold } from "../../../components/layout/ScreenScaffold";
import { ActionBar } from "../../../components/layout/ActionBar";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { Sheet } from "../../../components/layout/Sheet";
import { describeLabelError, labelErrorText } from "../../codes/model";
import { useLabelPreview, useLabelTemplatesQuery } from "../queries";
import {
  useCreateLabelTemplateMutation,
  useDeleteLabelTemplateMutation,
  usePatchLabelTemplateMutation,
  useSetDefaultLabelTemplateMutation,
} from "../mutations";
import {
  applyCustomSize,
  applyLayout,
  applyMediaPreset,
  applySizePreset,
  copyTemplateName,
  dotsToMm,
  formatMm,
  LAYOUT_TEXT,
  localSpecIssues,
  mediaPresetMismatchText,
  mediaPresetText,
  mediaPresetsForSize,
  mmToDots,
  presetSizeText,
  printGuideSize,
  setFieldAlign,
  setFieldEnabled,
  setFieldMaxLines,
  setFieldSize,
  setFooterText,
  setSeparator,
  sizeText,
  TEMPLATE_KIND_TEXT,
  templateSummary,
  updateMedia,
  updatePrintCalibration,
} from "../model";
import { LabelPaperPreview } from "./LabelPaperPreview";
import { PrintCheckList } from "./PrintCheckList";
import styles from "./labels.module.css";
import { Button, ChipButton, RowButton } from "../../../components/ui";

/** 尺寸预设选项（编辑器）。 */
const SIZE_OPTIONS = [
  { value: "size-40x30", label: "40 × 30 毫米（默认）" },
  { value: "size-45x30", label: "45 × 30 毫米" },
  { value: "size-48x30", label: "48 × 30 毫米" },
  { value: "size-48x40", label: "48 × 40 毫米" },
  { value: "size-30x40", label: "30 × 40 毫米（极简）" },
] as const;

export interface LabelTemplateEditorProps {
  templateId: string;
}

/** 模板编辑器根组件。 */
export function LabelTemplateEditor({ templateId }: LabelTemplateEditorProps) {
  const navigate = usePlatformNavigate();
  const goBack = usePlatformBack("/labels?tab=templates");
  const online = useOnlineStatus();
  const toast = useToast();
  const templatesQuery = useLabelTemplatesQuery();
  const patch = usePatchLabelTemplateMutation(templateId);
  const createTemplate = useCreateLabelTemplateMutation();
  const removeTemplate = useDeleteLabelTemplateMutation();
  const setDefault = useSetDefaultLabelTemplateMutation();

  const templates = templatesQuery.data?.items ?? [];
  const template = templates.find((item) => item.id === templateId) ?? null;
  const system = template?.system ?? false;

  const [name, setName] = useState("");
  const [spec, setSpec] = useState<LabelTemplateSpec | null>(null);
  const [baseKey, setBaseKey] = useState("");
  /** 离开目标：返回上一级或切到另一个模板（切换模板也要确认，不能静默丢修改）。 */
  const [leaveTarget, setLeaveTarget] = useState<{ kind: "back" } | { kind: "path"; to: string } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  /** 保存失败的内联错误（422 逐项聚合），不只闪一下就消失的 Toast。 */
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customSizeOpen, setCustomSizeOpen] = useState(false);
  const [widthMmDraft, setWidthMmDraft] = useState("40");
  const [heightMmDraft, setHeightMmDraft] = useState("30");

  // 服务端数据到达/切换模板时重置草稿基准。
  useEffect(() => {
    if (!template) return;
    const key = `${template.id}:${template.updatedAt}`;
    if (key === baseKey) return;
    setBaseKey(key);
    setName(template.name);
    setSpec(template.spec);
    setWidthMmDraft(String(dotsToMm(template.spec.size.widthDots)));
    setHeightMmDraft(String(dotsToMm(template.spec.size.heightDots)));
  }, [template, baseKey]);

  const dirty = useMemo(() => {
    if (!template || !spec) return false;
    return name !== template.name || JSON.stringify(spec) !== JSON.stringify(template.spec);
  }, [template, name, spec]);

  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  const previewEnabled = Boolean(spec) && online && !system;
  const preview = useLabelPreview(
    spec && !system ? { spec, kind: spec.kind } : null,
    previewEnabled,
  );
  const previewData = preview.state.data;
  const previewError = preview.state.status === "error" ? describeLabelError(preview.state.error).title : null;
  const localIssues = spec ? localSpecIssues(spec) : [];
  /** 打印指引宽高：由尺寸 + 校准 permille 派生，与服务端/渲染校验同一口径。 */
  const guideSize = spec ? printGuideSize(spec) : { widthMm: 40, heightMm: 30 };
  /** 介质下拉只列与当前尺寸一致的预设（服务端要求二者一致，避免保存/预览 422）。 */
  const matchingMediaPresets = spec ? mediaPresetsForSize(spec.size) : [];
  const mediaMismatch = spec ? mediaPresetMismatchText(spec) : null;
  const issues = useMemo(
    () => (preview.state.error?.fieldErrors ?? []).map((issue) => ({ code: "LABEL_TEMPLATE_INVALID" as const, message: issue.message, field: issue.path })),
    [preview.state.error],
  );

  const requestLeave = () => {
    if (dirty) {
      setLeaveTarget({ kind: "back" });
      return;
    }
    goBack();
  };

  /** 切换模板/离开到指定路由：dirty 时先确认，确认后跳转；不静默丢弃修改。 */
  const requestLeaveTo = (to: string) => {
    if (dirty) {
      setLeaveTarget({ kind: "path", to });
      return;
    }
    navigate(to);
  };

  const confirmLeave = () => {
    const target = leaveTarget;
    setLeaveTarget(null);
    if (!target) return;
    if (target.kind === "back") goBack();
    else navigate(target.to);
  };

  const save = () => {
    if (!spec || system) return;
    setSaveError(null);
    patch.mutate(
      { name: name.trim(), spec },
      {
        onSuccess: (updated) => {
          setBaseKey(`${updated.id}:${updated.updatedAt}`);
          toast.show("模板已保存", { tone: "success" });
        },
        onError: (error) => {
          // 保存失败要留下可读原因：422 的逐项 message 聚合进内联错误，不只是一闪而过的 Toast。
          setSaveError(labelErrorText(error));
          toast.show(describeLabelError(error).title, { tone: "error" });
        },
      },
    );
  };

  const copy = () => {
    if (!template) return;
    createTemplate.mutate(
      {
        kind: template.kind,
        name: copyTemplateName(template.name, templates.map((item) => item.name)),
        copyFromId: template.id,
      },
      {
        onSuccess: (created) => {
          toast.show("已复制模板", { tone: "success" });
          requestLeaveTo(`/labels/templates/${created.id}`);
        },
        onError: (error) => toast.show(describeLabelError(error).title, { tone: "error" }),
      },
    );
  };

  const update = (next: LabelTemplateSpec | ((current: LabelTemplateSpec) => LabelTemplateSpec)) => {
    setSaveError(null);
    setSpec((current) => {
      if (!current) return current;
      return typeof next === "function" ? next(current) : next;
    });
  };

  const applyCustom = () => {
    const width = Number(widthMmDraft);
    const height = Number(heightMmDraft);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    update((current) => applyCustomSize(current, { widthDots: mmToDots(width), heightDots: mmToDots(height) }));
    setCustomSizeOpen(false);
  };

  const form = spec && template && (
    <div className={styles.editorFormCol} data-testid="template-editor-form">
      <section className={styles.formGroup}>
        <h2 className={styles.formGroupTitle}>模板</h2>
        <label className="form-row">
          <span className="form-label">名称</span>
          <input
            className="form-input"
            value={name}
            maxLength={60}
            disabled={system}
            onChange={(event) => setName(event.target.value)}
            data-testid="template-name-input"
          />
        </label>
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>类型</span>
          <span className={styles.fieldRowControls}>
            {TEMPLATE_KIND_TEXT[template.kind]}（创建后不可改）
          </span>
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>版式</span>
          <span className={styles.fieldRowControls}>
            <ChipButton
              tone="choice"
              pressed={spec.layout === "standard"}
              onClick={() => update((current) => applyLayout(current, "standard"))}
            >
              {LAYOUT_TEXT.standard}
            </ChipButton>
            <ChipButton
              tone="choice"
              pressed={spec.layout === "minimal"}
              onClick={() => update((current) => applyLayout(current, "minimal"))}
            >
              {LAYOUT_TEXT.minimal}
            </ChipButton>
          </span>
        </div>
        {spec.layout === "minimal" && (
          <p className={styles.formHint}>极简版式只印二维码、名称和短码；位置/件数/底部文字已关闭。</p>
        )}
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>尺寸</span>
          <span className={styles.fieldRowControls}>
            <select
              className={styles.inlineSelect}
              value={sizeOptionFor(spec)}
              onChange={(event) => update((current) => applySizePreset(current, event.target.value))}
              data-testid="template-size-select"
            >
              {SIZE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
              <option value="custom">自定义…</option>
            </select>
            <ChipButton tone="choice" onClick={() => setCustomSizeOpen(true)}>
              自定义
            </ChipButton>
          </span>
        </div>
        <p className={styles.formHint}>
          当前纸面：{sizeText(spec)}（像素 {spec.size.widthDots} × {spec.size.heightDots}）
          {spec.size.widthDots === 240 && spec.size.heightDots === 320 ? "；30 × 40 使用极简版式" : ""}
        </p>
      </section>

      <section className={styles.formGroup}>
        <h2 className={styles.formGroupTitle}>介质与校准</h2>
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>介质预设</span>
          <select
            className={styles.inlineSelect}
            value={spec.media.presetId}
            data-testid="template-media-preset"
            onChange={(event) =>
              update((current) => applyMediaPreset(current, event.target.value))
            }
          >
            {matchingMediaPresets.map((preset) => (
              <option key={preset.presetId} value={preset.presetId}>
                {mediaPresetText(preset)}
              </option>
            ))}
            {spec.media.presetId !== "custom" &&
              !matchingMediaPresets.some((preset) => preset.presetId === spec.media.presetId) && (
                <option value={spec.media.presetId}>当前介质（与尺寸不一致）</option>
              )}
            <option value="custom">自定义</option>
          </select>
        </div>
        {mediaMismatch ? (
          <p className={styles.inlineNoteError} role="alert" data-testid="template-media-mismatch">
            {mediaMismatch}保存或预览会被服务端拒绝（422）。
          </p>
        ) : (
          <p className={styles.formHint}>
            介质预设只列与当前尺寸一致的纸张；换尺寸或自定义尺寸时会自动同步或改为「自定义」。
          </p>
        )}
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>纸张</span>
          <span className={styles.fieldRowControls}>
            <select
              className={styles.inlineSelect}
              value={spec.media.paper}
              onChange={(event) =>
                update((current) =>
                  updateMedia(current, { paper: event.target.value === "continuous" ? "continuous" : "gap" }),
                )
              }
            >
              <option value="gap">缝标纸</option>
              <option value="continuous">连续纸</option>
            </select>
            <select
              className={styles.inlineSelect}
              value={spec.media.material}
              onChange={(event) =>
                update((current) =>
                  updateMedia(current, {
                    material: event.target.value === "synthetic" ? "synthetic" : "thermal",
                  }),
                )
              }
            >
              <option value="thermal">热敏纸</option>
              <option value="synthetic">合成纸</option>
            </select>
          </span>
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>打印宽/高（毫米）</span>
          <span className={styles.fieldRowControls} data-testid="template-print-size">
            <span>宽 {formatMm(guideSize.widthMm)}、高 {formatMm(guideSize.heightMm)}（自动）</span>
          </span>
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>宽修正</span>
          <span className={`field-affix ${styles.inlineAffix}`}>
            <input
              className="field-affix__input"
              type="number"
              min={-100}
              max={100}
              value={spec.media.print.widthCorrectionPermille}
              onChange={(event) =>
                update((current) =>
                  updatePrintCalibration(current, {
                    widthCorrectionPermille: Number(event.target.value),
                  }),
                )
              }
              aria-label="宽度修正千分比"
            />
            <span className="field-affix__suffix" aria-hidden="true">
              ‰
            </span>
          </span>
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>高修正</span>
          <span className={`field-affix ${styles.inlineAffix}`}>
            <input
              className="field-affix__input"
              type="number"
              min={-100}
              max={100}
              value={spec.media.print.heightCorrectionPermille}
              onChange={(event) =>
                update((current) =>
                  updatePrintCalibration(current, {
                    heightCorrectionPermille: Number(event.target.value),
                  }),
                )
              }
              aria-label="高度修正千分比"
            />
            <span className="field-affix__suffix" aria-hidden="true">
              ‰
            </span>
          </span>
        </div>
        <p className={styles.formHint}>
          在汉码 App 里输入宽 {formatMm(guideSize.widthMm)}、高 {formatMm(guideSize.heightMm)}
          （毫米）。打印宽/高由尺寸与修正自动算出；校准不改变纸面像素，只影响打印指引。
        </p>
      </section>

      <section className={styles.formGroup}>
        <h2 className={styles.formGroupTitle}>字段</h2>
        <FieldRow
          label="名称"
          enabled
          sizePt={spec.fields.name.sizePt}
          maxLines={spec.fields.name.maxLines}
          minSize={6}
          maxSize={9}
          minLines={1}
          maxLinesLimit={3}
          onSize={(value) => update((current) => setFieldSize(current, "name", value))}
          onLines={(value) => update((current) => setFieldMaxLines(current, "name", value))}
          onAlign={(align) => update((current) => setFieldAlign(current, "name", align))}
          align={spec.fields.name.align}
        />
        <FieldRow
          label="位置"
          enabled={spec.fields.location.enabled}
          sizePt={spec.fields.location.sizePt}
          maxLines={spec.fields.location.maxLines}
          minSize={5}
          maxSize={8}
          minLines={1}
          maxLinesLimit={2}
          disabled={spec.layout === "minimal"}
          onToggle={(value) => update((current) => setFieldEnabled(current, "location", value))}
          onSize={(value) => update((current) => setFieldSize(current, "location", value))}
          onLines={(value) => update((current) => setFieldMaxLines(current, "location", value))}
          onAlign={(align) => update((current) => setFieldAlign(current, "location", align))}
          align={spec.fields.location.align}
        />
        <FieldRow
          label={template.kind === "container" ? "件数" : "家庭名"}
          enabled={spec.fields.meta.enabled}
          sizePt={spec.fields.meta.sizePt}
          minSize={5}
          maxSize={6}
          disabled={spec.layout === "minimal"}
          onToggle={(value) => update((current) => setFieldEnabled(current, "meta", value))}
          onSize={(value) => update((current) => setFieldSize(current, "meta", value))}
        />
        <FieldRow
          label="底部文字"
          enabled={spec.fields.footer.enabled}
          sizePt={spec.fields.footer.sizePt}
          minSize={5}
          maxSize={6}
          disabled={spec.layout === "minimal"}
          onToggle={(value) => update((current) => setFieldEnabled(current, "footer", value))}
          onSize={(value) => update((current) => setFieldSize(current, "footer", value))}
        />
        {spec.fields.footer.enabled && (
          <label className="form-row">
            <span className="form-label">底部文字内容</span>
            <input
              className="form-input"
              value={spec.fields.footer.text}
              maxLength={24}
              onChange={(event) => update((current) => setFooterText(current, event.target.value))}
              data-testid="template-footer-input"
            />
          </label>
        )}
        <div className={styles.fieldRow}>
          <span className={styles.fieldRowLabel}>分隔线</span>
          <input
            type="checkbox"
            checked={spec.fields.separator}
            disabled={spec.layout === "minimal"}
            onChange={(event) => update((current) => setSeparator(current, event.target.checked))}
            aria-label="显示分隔线"
          />
        </div>
        {spec.kind === "item" && (
          <p className={styles.formHint}>家庭名印在标签上会暴露隐私，默认关闭。</p>
        )}
      </section>

      <PrintCheckList errors={issues} warnings={previewData?.warnings ?? []} extraWarnings={localIssues} />
      {saveError && (
        <div className={styles.inlineErrorBox} role="alert" data-testid="template-save-error">
          <p>{saveError}</p>
        </div>
      )}
      {!system && (
        <Button variant="ghost" size="sm" onClick={() => setDeleteOpen(true)}>
          删除这个模板
        </Button>
      )}
    </div>
  );

  const showState = () => {
    if (templatesQuery.isPending) return <p className={styles.sectionNote}>正在读取模板…</p>;
    if (templatesQuery.isError) {
      return (
        <div className={styles.inlineErrorBox} role="alert" data-testid="template-editor-error">
          <p>模板没有加载出来：{describeLabelError(templatesQuery.error).title}</p>
          <p className={styles.sectionNote}>
            这不影响已有标签；可以重试读取，或先回标签中心查看其它模板。
          </p>
          <Button variant="ghost" size="sm" onClick={() => void templatesQuery.refetch()}>
            重试
          </Button>
          <Button variant="ghost" size="sm" onClick={goBack}>
            回到标签
          </Button>
        </div>
      );
    }
    if (!template) {
      return (
        <div className={styles.sheetSection}>
          <p className={styles.sectionNote}>没有找到这个模板，可能已被删除。</p>
          <Button variant="ghost" size="sm" onClick={goBack}>
            回到标签
          </Button>
        </div>
      );
    }
    return null;
  };

  const blocked = system || !online || localIssues.length > 0 || issues.length > 0 || !dirty;

  return (
    <>
      <ScreenScaffold
        kind="pushed"
        title="标签模板"
        subtitle={template ? templateSummary(template) : undefined}
        onBack={requestLeave}
        measure="page"
        testId="label-template-editor"
        actionBar={
          template && !system ? (
            <ActionBar
              variant="pinned"
              primary={{
                label: patch.isPending ? "保存中…" : "保存模板",
                onClick: save,
                busy: patch.isPending,
                disabled: blocked,
                testId: "template-save",
              }}
              secondary={{
                label: template.isDefault ? "已是默认模板" : "设为默认",
                onClick: () =>
                  setDefault.mutate(template.id, {
                    onSuccess: () => toast.show("已设为默认模板", { tone: "success" }),
                    onError: (error) => toast.show(describeLabelError(error).title, { tone: "error" }),
                  }),
                disabled: template.isDefault,
                testId: "template-set-default",
              }}
              notice={
                !online
                  ? "离线：可以查看，但不能保存或预览。"
                  : saveError
                    ? saveError
                    : localIssues.length > 0
                      ? localIssues[0]
                      : undefined
              }
            />
          ) : undefined
        }
      >
        {showState()}
        {template && (
          <div className={styles.editorLayout}>
            <div className={styles.editorListCol}>
              <p className={styles.sectionNote}>模板</p>
              {templates.map((item) => (
                <RowButton
                  key={item.id}
                  layout="list"
                  pressed={item.id === template.id}
                  onClick={() => requestLeaveTo(`/labels/templates/${item.id}`)}
                >
                  <span className={styles.templateRowBody}>
                    <span className={styles.templateRowTitle}>
                      {item.name}
                      {item.isDefault && <span className={styles.badge}>默认</span>}
                    </span>
                    <span className={styles.templateRowCaption}>
                      {item.system ? "系统模板 · 只读" : TEMPLATE_KIND_TEXT[item.kind]}
                    </span>
                  </span>
                </RowButton>
              ))}
              <Button variant="ghost" size="sm" onClick={() => setPickerOpen(true)}
                data-testid="template-picker-open"
              >
                选择模板
              </Button>
            </div>

            <div className={styles.editorPreviewCol}>
              {system ? (
                <div className={styles.sheetSection}>
                  <p className={styles.inlineNote}>系统模板只读；复制一份后可以修改。</p>
                  <Button variant="tint" block testId="template-copy" onClick={copy}>
                    复制并编辑
                  </Button>
                </div>
              ) : (
                <>
                  <LabelPaperPreview
                    preview={previewData}
                    loading={preview.state.status === "loading" || preview.state.status === "debouncing"}
                    errorText={previewError}
                    onRetry={preview.retry}
                    sizeDots={spec?.size ?? null}
                    testId="template-preview"
                  />
                  <Button variant="ghost" size="sm" onClick={() => setPickerOpen(true)}>
                    选择模板
                  </Button>
                </>
              )}
            </div>

            {form}
          </div>
        )}
      </ScreenScaffold>

      <ConfirmDialog
        open={leaveTarget !== null}
        title="模板还没保存。"
        description="离开会丢掉这次修改。"
        confirmLabel="放弃修改"
        cancelLabel="继续编辑"
        tone="danger"
        onConfirm={confirmLeave}
        onCancel={() => setLeaveTarget(null)}
        testId="template-leave"
      />
      <ConfirmDialog
        open={deleteOpen}
        title="删除这个模板？"
        description="删除后不能恢复；默认模板会回退到系统模板；历史打印记录仍保留。"
        confirmLabel="删除模板"
        tone="danger"
        pending={removeTemplate.isPending}
        onConfirm={() => {
          if (!template) return;
          removeTemplate.mutate(template.id, {
            onSuccess: () => {
              setDeleteOpen(false);
              toast.show("模板已删除", { tone: "success" });
              navigate("/labels?tab=templates");
            },
            onError: (error) => toast.show(describeLabelError(error).title, { tone: "error" }),
          });
        }}
        onCancel={() => setDeleteOpen(false)}
        testId="template-delete"
      />
      <Sheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="选择模板"
        testId="template-picker"
      >
        <div className={styles.moreList}>
          {templates.map((item) => (
            <RowButton
              key={item.id}
              layout="row"
              onClick={() => {
                setPickerOpen(false);
                requestLeaveTo(`/labels/templates/${item.id}`);
              }}
            >
              <span>{item.name}</span>
              <span className={styles.moreRowCaption}>{item.system ? "系统" : "我的"}</span>
            </RowButton>
          ))}
        </div>
      </Sheet>
      <ConfirmDialog
        open={customSizeOpen}
        title="自定义尺寸"
        description={
          <div className={styles.sheetSection}>
            <label className="form-row">
              <span className="form-label">宽</span>
              <span className="field-affix">
                <input
                  className="field-affix__input"
                  type="number"
                  step="0.1"
                  value={widthMmDraft}
                  onChange={(event) => setWidthMmDraft(event.target.value)}
                  aria-label="宽度（毫米）"
                />
                <span className="field-affix__suffix" aria-hidden="true">
                  毫米
                </span>
              </span>
            </label>
            <label className="form-row">
              <span className="form-label">高</span>
              <span className="field-affix">
                <input
                  className="field-affix__input"
                  type="number"
                  step="0.1"
                  value={heightMmDraft}
                  onChange={(event) => setHeightMmDraft(event.target.value)}
                  aria-label="高度（毫米）"
                />
                <span className="field-affix__suffix" aria-hidden="true">
                  毫米
                </span>
              </span>
            </label>
            <p className={styles.formHint}>宽 26.5–48 毫米、高 30–100 毫米；超出会被服务端拒绝。</p>
          </div>
        }
        confirmLabel="使用这个尺寸"
        onConfirm={applyCustom}
        onCancel={() => setCustomSizeOpen(false)}
        testId="template-custom-size"
      />
    </>
  );
}

/** 当前 spec 对应尺寸预设 id（用于 select 回显）。 */
function sizeOptionFor(spec: LabelTemplateSpec): string {
  const found = SIZE_OPTIONS.find((option) => presetSizeText(option.value) === sizeText(spec));
  return found?.value ?? "custom";
}

/** 单个槽位编辑行（开关/字号/行数/对齐）。 */
function FieldRow({
  label,
  enabled,
  sizePt,
  maxLines,
  minSize,
  maxSize,
  minLines,
  maxLinesLimit,
  align,
  disabled = false,
  onToggle,
  onSize,
  onLines,
  onAlign,
}: {
  label: string;
  enabled: boolean;
  sizePt: number;
  maxLines?: number;
  minSize: number;
  maxSize: number;
  minLines?: number;
  maxLinesLimit?: number;
  align?: "left" | "center";
  disabled?: boolean;
  onToggle?: (enabled: boolean) => void;
  onSize: (sizePt: number) => void;
  onLines?: (lines: number) => void;
  onAlign?: (align: "left" | "center") => void;
}) {
  const sizeOptions: number[] = [];
  for (let size = minSize; size <= maxSize; size += 0.5) sizeOptions.push(size);
  return (
    <div className={styles.fieldRow} data-testid={`field-row-${label}`}>
      <span className={styles.fieldRowLabel}>
        {onToggle ? (
          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={enabled}
              disabled={disabled}
              onChange={(event) => onToggle(event.target.checked)}
              aria-label={`显示${label}`}
            />
            {label}
          </label>
        ) : (
          label
        )}
      </span>
      <span className={styles.fieldRowControls}>
        <select
          className={styles.inlineSelect}
          value={sizePt}
          onChange={(event) => onSize(Number(event.target.value))}
          aria-label={`${label}字号`}
        >
          {sizeOptions.map((size) => (
            <option key={size} value={size}>
              {size} 号字
            </option>
          ))}
        </select>
        {maxLines !== undefined && onLines && minLines !== undefined && maxLinesLimit !== undefined && (
          <select
            className={styles.inlineSelect}
            value={maxLines}
            onChange={(event) => onLines(Number(event.target.value))}
            aria-label={`${label}行数`}
          >
            {Array.from({ length: maxLinesLimit - minLines + 1 }, (_, index) => minLines + index).map(
              (line) => (
                <option key={line} value={line}>
                  {line} 行
                </option>
              ),
            )}
          </select>
        )}
        {align && onAlign && (
          <select
            className={styles.inlineSelect}
            value={align}
            onChange={(event) => onAlign(event.target.value === "center" ? "center" : "left")}
            aria-label={`${label}对齐`}
          >
            <option value="left">左对齐</option>
            <option value="center">居中</option>
          </select>
        )}
      </span>
    </div>
  );
}
