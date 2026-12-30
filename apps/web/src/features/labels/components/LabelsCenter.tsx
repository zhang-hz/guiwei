/**
 * LabelsCenter：标签中心两页签（模板 / 打印记录）+ 摘要句 + 批量入口。
 *
 * 职责：
 * - 模板页签：系统模板只读（viewer 打开只读 Sheet）、家庭模板编辑/复制/设为默认/删除；
 *   新建唯一路径 = 从模板复制；
 * - 记录页签：时间范围筛选、服务端 total、重打（canReprint 门禁）与「查看当时内容」只读快照；
 * - 顶部摘要句来自 `GET /codes/summary`（实体口径），「查看未打印」跳批量页。
 *
 * 边界：不打印（LabelsSheet 负责）；不删除记录（只追加）；viewer 无写入口。
 */
import { useEffect, useMemo, useState } from "react";
import type { LabelEntityType, LabelPrintView, LabelTemplateView } from "@guiwei/shared";

import { useOnlineStatus } from "../../../data/query/use-online-status";
import { useToast } from "../../../app/providers/ToastProvider";
import { usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { Segmented } from "../../../components/layout/Segmented";
import { Sheet } from "../../../components/layout/Sheet";
import { Icon } from "../../../lib/icons";
import { useCodesSummaryQuery } from "../../codes/queries";
import { describeLabelError, PRINT_ACTION_TEXT } from "../../codes/model";
import { useLabelPreview, useLabelPrintsQuery, useLabelTemplatesQuery } from "../queries";
import {
  LABEL_RECORD_RANGE_OPTIONS,
  copyTemplateName,
  createLabelRecordFilterState,
  printRecordActor,
  printRecordSummary,
  printRecordTime,
  reprintDisabledReason,
  sizeText,
  summarySentence,
  templateSummary,
  type LabelRecordFilterState,
} from "../model";
import {
  useCreateLabelTemplateMutation,
  useDeleteLabelTemplateMutation,
  useSetDefaultLabelTemplateMutation,
} from "../mutations";
import { LabelPaperPreview } from "./LabelPaperPreview";
import { LabelsSheet } from "./LabelsSheet";
import styles from "./labels-center.module.css";
import feedbackStyles from "./labels-feedback.module.css";
import rowStyles from "./labels-rows.module.css";
import sheetStyles from "./labels-sheets.module.css";
import { Button, ChipButton, LinkButton, RowButton } from "../../../components/ui";

/** 标签中心页签。 */
export type LabelsTab = "templates" | "records";

export interface LabelsCenterProps {
  canWrite: boolean;
  timeZone?: string;
  initialTab?: LabelsTab;
  onTabChange?: (tab: LabelsTab) => void;
}

/** 记录实体类型筛选（记录页签按实体/动作筛选）。 */
const RECORD_TYPE_OPTIONS: ReadonlyArray<{ value: LabelEntityType | "all"; label: string }> = [
  { value: "all", label: "全部" },
  { value: "item", label: "物品" },
  { value: "container", label: "收纳盒" },
];

/** 记录动作筛选（列表接口只接受 exported/shared；贴好状态在实体行呈现）。 */
const RECORD_ACTION_OPTIONS: ReadonlyArray<{
  value: "all" | "exported" | "shared";
  label: string;
}> = [
  { value: "all", label: "全部动作" },
  { value: "exported", label: "导出" },
  { value: "shared", label: "分享" },
];

/** 模板只读 Sheet（viewer / 系统模板查看）。 */
function TemplateReadOnlySheet({
  template,
  open,
  onClose,
  canCopy,
  canWrite,
  onCopy,
  online,
}: {
  template: LabelTemplateView | null;
  open: boolean;
  onClose: () => void;
  canCopy: boolean;
  canWrite: boolean;
  onCopy?: () => void;
  online: boolean;
}) {
  // 只读模板展示真实纸面（用 spec 生成示例预览，0 写）；离线不请求。
  // `POST /label-templates/preview` 是 editor 权限：viewer 不能请求，否则只读 Sheet
  // 会显示权限错误 + 无效重试。viewer 显示参数摘要与只读说明即可。
  const canPreview = canWrite;
  const preview = useLabelPreview(
    template && open && canPreview ? { spec: template.spec, kind: template.kind } : null,
    Boolean(template) && open && online && canPreview,
  );
  const previewError =
    preview.state.status === "error" ? describeLabelError(preview.state.error).title : null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={template?.name ?? "标签模板"}
      subtitle={template ? templateSummary(template) : undefined}
      detent="large"
      testId="label-template-readonly-sheet"
    >
      {template && (
        <div className={styles.readOnlyBody}>
          <LabelPaperPreview
            preview={preview.state.data}
            loading={preview.state.status === "loading" || preview.state.status === "debouncing"}
            errorText={previewError}
            onRetry={preview.retry}
            sizeDots={template.spec.size}
            compact={false}
            placeholderText={
              canPreview
                ? "离线时不生成纸面预览，联网后可查看。"
                : "只读成员不生成纸面预览，可查看下方模板参数。"
            }
            testId="template-readonly-preview"
          />
          <ul className={styles.specSummary}>
            <li>版式：{template.spec.layout === "minimal" ? "极简" : "标准"}</li>
            <li>尺寸：{sizeText(template.spec)}</li>
            <li>
              名称：{template.spec.fields.name.sizePt} 号字 · {template.spec.fields.name.maxLines} 行
            </li>
            <li>位置：{template.spec.fields.location.enabled ? "显示" : "隐藏"}</li>
            <li>底部文字：{template.spec.fields.footer.enabled ? template.spec.fields.footer.text || "（空）" : "隐藏"}</li>
            <li>
              介质：宽 {template.spec.media.print.widthMm}、高 {template.spec.media.print.heightMm} 毫米
            </li>
          </ul>
          {canCopy && onCopy && (
            <Button variant="tint" block onClick={onCopy}>
              复制并编辑
            </Button>
          )}
          {template.system && <p className={feedbackStyles.inlineNote}>系统模板只读；复制一份后可以修改。</p>}
        </div>
      )}
    </Sheet>
  );
}

/** 记录快照只读 Sheet（当时印了什么）。 */
function PrintSnapshotSheet({
  record,
  open,
  onClose,
}: {
  record: LabelPrintView | null;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="当时印了什么"
      subtitle={record ? printRecordTime(record.createdAt) : undefined}
      testId="label-print-snapshot-sheet"
    >
      {record && (
        <div className={styles.snapshotBody}>
          <LabelPaperPreview
            preview={null}
            sizeDots={{ widthDots: record.widthDots, heightDots: record.heightDots }}
            compact
            placeholderText="历史快照只保存字段，不保存纸面图片。"
          />
          <dl className={styles.snapshotList}>
            <dt>实体</dt>
            <dd>{record.entityNameSnapshot}</dd>
            <dt>模板</dt>
            <dd>{record.templateNameSnapshot}</dd>
            <dt>动作</dt>
            <dd>{PRINT_ACTION_TEXT[record.action]}</dd>
            <dt>名称</dt>
            <dd>{record.fieldsSnapshot.name}</dd>
            <dt>位置</dt>
            <dd>{record.fieldsSnapshot.location ?? "无"}</dd>
            <dt>短码</dt>
            <dd>{record.fieldsSnapshot.shortCode}</dd>
            <dt>代码</dt>
            <dd>{record.code}</dd>
          </dl>
          <p className={feedbackStyles.sheetStatus}>
            快照来自当时的模板与字段，之后改名或改模板都不会改变这条记录。
          </p>
        </div>
      )}
    </Sheet>
  );
}

/** 渲染标签中心。 */
export function LabelsCenter({ canWrite, timeZone, initialTab = "templates", onTabChange }: LabelsCenterProps) {
  const navigate = usePlatformNavigate();
  const online = useOnlineStatus();
  const toast = useToast();
  const [tab, setTab] = useState<LabelsTab>(initialTab);
  // 浏览器前进/后退或外部改 `?tab=` 时同步页签（URL 是唯一来源）。
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [recordFilters, setRecordFilters] = useState<LabelRecordFilterState>(
    createLabelRecordFilterState,
  );
  const { range, entityType: recordType, action: recordAction } = recordFilters;
  const setRange = (next: LabelRecordFilterState["range"]) =>
    setRecordFilters((current) => ({ ...current, range: next }));
  const setRecordType = (next: LabelEntityType | "all") =>
    setRecordFilters((current) => ({ ...current, entityType: next }));
  const setRecordAction = (next: LabelRecordFilterState["action"]) =>
    setRecordFilters((current) => ({ ...current, action: next }));
  const [readOnlyTemplate, setReadOnlyTemplate] = useState<LabelTemplateView | null>(null);
  const [snapshot, setSnapshot] = useState<LabelPrintView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LabelTemplateView | null>(null);
  const [sheetContext, setSheetContext] = useState<{
    entityType: LabelEntityType;
    entityId: string;
    entityName: string;
  } | null>(null);

  const summary = useCodesSummaryQuery();
  const templatesQuery = useLabelTemplatesQuery();
  const recordsQuery = useLabelPrintsQuery({
    range,
    limit: 20,
    ...(recordType === "all" ? {} : { entityType: recordType }),
    ...(recordAction === "all" ? {} : { action: recordAction }),
  });
  const createTemplate = useCreateLabelTemplateMutation();
  const setDefault = useSetDefaultLabelTemplateMutation();
  const removeTemplate = useDeleteLabelTemplateMutation();

  const templates = useMemo(() => templatesQuery.data?.items ?? [], [templatesQuery.data]);
  const systemTemplates = useMemo(() => templates.filter((item) => item.system), [templates]);
  const familyTemplates = useMemo(() => templates.filter((item) => !item.system), [templates]);
  const records = useMemo(
    () => recordsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [recordsQuery.data],
  );
  const recordsTotal = recordsQuery.data?.pages[0]?.total ?? records.length;

  const changeTab = (next: LabelsTab) => {
    setTab(next);
    onTabChange?.(next);
  };

  const copyTemplate = (template: LabelTemplateView) => {
    if (!canWrite || !online) return;
    createTemplate.mutate(
      {
        kind: template.kind,
        name: copyTemplateName(template.name, templates.map((item) => item.name)),
        copyFromId: template.id,
      },
      {
        onSuccess: (created) => {
          toast.show("已复制模板，可以开始调整", { tone: "success" });
          navigate(`/labels/templates/${created.id}`);
        },
        onError: (error) => toast.show(describeLabelError(error).title, { tone: "error" }),
      },
    );
  };

  const openTemplate = (template: LabelTemplateView) => {
    if (canWrite && !template.system) {
      navigate(`/labels/templates/${template.id}`);
      return;
    }
    setReadOnlyTemplate(template);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    removeTemplate.mutate(deleteTarget.id, {
      onSuccess: () => {
        toast.show("模板已删除", { tone: "success" });
        setDeleteTarget(null);
      },
      onError: (error) => toast.show(describeLabelError(error).title, { tone: "error" }),
    });
  };

  const openReprint = (record: LabelPrintView) => {
    if (reprintDisabledReason(record) !== null) return;
    setSheetContext({
      entityType: record.entityType,
      entityId: record.entityId,
      entityName: record.entityNameSnapshot,
    });
  };

  const renderTemplateRow = (template: LabelTemplateView) => (
    <div key={template.id} className={styles.templateRow} data-testid={`label-template-row-${template.id}`}>
      <RowButton layout="stack" onClick={() => openTemplate(template)}>
        <span className={styles.templateRowTitle}>
          {template.name}
          {template.isDefault && <span className={styles.badge}>默认</span>}
        </span>
        <span className={styles.templateRowCaption}>{templateSummary(template)}</span>
      </RowButton>
      <div className={styles.rowActions}>
        {canWrite && (
          <LinkButton testId={`label-template-copy-${template.id}`} onClick={() => copyTemplate(template)}>
            复制
          </LinkButton>
        )}
        {canWrite && !template.system && (
          <>
            <LinkButton onClick={() => navigate(`/labels/templates/${template.id}`)}>编辑</LinkButton>
            {!template.isDefault && (
              <LinkButton
                onClick={() =>
                  setDefault.mutate(template.id, {
                    onSuccess: () => toast.show("已设为默认模板", { tone: "success" }),
                    onError: (error) => toast.show(describeLabelError(error).title, { tone: "error" }),
                  })
                }
              >
                设为默认
              </LinkButton>
            )}
            <LinkButton tone="danger" onClick={() => setDeleteTarget(template)}>
              删除
            </LinkButton>
          </>
        )}
      </div>
    </div>
  );

  const summaryText = summarySentence(summary.data);

  return (
    <div className={styles.centerBody} data-testid="labels-center">
      {!online && (
        <p className={feedbackStyles.offlineStrip} role="status" data-testid="labels-offline-bar">
          离线 · 显示已加载的模板与记录；批量打印和编辑需要联网。
        </p>
      )}
      {canWrite && (
        <Button
          variant="primary"
          block
          testId="labels-batch-entry"
          disabled={!online}
          onClick={() => navigate("/labels/batch")}
        >
          批量打印
        </Button>
      )}

      <div className={styles.centerSummary}>
        <p className={styles.centerSummaryText} data-testid="labels-summary">
          {summary.isError ? "暂时读不到标签情况，稍后重试。" : summaryText}
        </p>
        {canWrite && (
          <LinkButton testId="labels-unprinted-link" onClick={() => navigate("/labels/batch")}>
            查看未打印
          </LinkButton>
        )}
      </div>

      <Segmented
        options={[
          { value: "templates", label: "模板", icon: "ruler" },
          { value: "records", label: "打印记录", icon: "history" },
        ]}
        value={tab}
        onChange={changeTab}
        ariaLabel="标签中心页签"
        testIdPrefix="labels-tab"
      />

      {tab === "templates" ? (
        <div data-testid="labels-template-tab">
          {templatesQuery.isPending ? (
            <section className={sheetStyles.sheetSection} aria-busy="true">
              <p className={styles.sectionNote}>正在读取模板…</p>
            </section>
          ) : templatesQuery.isError ? (
            <div className={feedbackStyles.inlineErrorBox} role="alert" data-testid="labels-templates-error">
              <p>模板没有加载出来：{describeLabelError(templatesQuery.error).title}</p>
              <Button variant="ghost" size="sm" onClick={() => void templatesQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : (
            <>
              <section className={sheetStyles.sheetSection}>
                <header className={styles.sectionHead}>
                  <h2 className={styles.sectionTitle}>系统模板</h2>
                </header>
                {systemTemplates.map(renderTemplateRow)}
              </section>
              <section className={sheetStyles.sheetSection}>
                <header className={styles.sectionHead}>
                  <h2 className={styles.sectionTitle}>我的模板</h2>
                  <span className={styles.sectionNote}>从模板复制后进行修改</span>
                </header>
                {familyTemplates.length === 0 ? (
                  <p className={styles.sectionNote}>还没有自定义模板。复制一个系统模板开始调整。</p>
                ) : (
                  familyTemplates.map(renderTemplateRow)
                )}
              </section>
              <p className={styles.sectionNote}>
                柜子和房间不需要标签，它们会作为位置印在物品标签上。
              </p>
            </>
          )}
        </div>
      ) : (
        <div data-testid="labels-records-tab">
          <div className={styles.filterRow} role="group" aria-label="打印记录时间范围">
            {LABEL_RECORD_RANGE_OPTIONS.map((option) => (
              <ChipButton
                key={option.value}
                tone="filter"
                pressed={range === option.value}
                testId={`labels-range-${option.value}`}
                onClick={() => setRange(option.value)}
              >
                {option.label}
                {option.value === range ? ` · ${recordsTotal}` : ""}
              </ChipButton>
            ))}
          </div>
          <div className={styles.filterRow} role="group" aria-label="打印记录实体类型">
            {RECORD_TYPE_OPTIONS.map((option) => (
              <ChipButton
                key={option.value}
                tone="filter"
                pressed={recordType === option.value}
                testId={`labels-record-type-${option.value}`}
                onClick={() => setRecordType(option.value)}
              >
                {option.label}
              </ChipButton>
            ))}
          </div>
          <div className={styles.filterRow} role="group" aria-label="打印记录动作">
            {RECORD_ACTION_OPTIONS.map((option) => (
              <ChipButton
                key={option.value}
                tone="filter"
                pressed={recordAction === option.value}
                testId={`labels-record-action-${option.value}`}
                onClick={() => setRecordAction(option.value)}
              >
                {option.label}
              </ChipButton>
            ))}
          </div>
          {recordsQuery.isPending ? (
            <p className={styles.sectionNote}>正在读取打印记录…</p>
          ) : recordsQuery.isError ? (
            <div className={sheetStyles.sheetSection} role="alert">
              <p className={styles.sectionNote}>打印记录暂时读不到。</p>
              <Button variant="ghost" size="sm" onClick={() => void recordsQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : records.length === 0 ? (
            <p className={styles.sectionNote}>
              还没有打印记录。导出或分享标签后，会记在这里。
            </p>
          ) : (
            <>
              {records.map((record) => {
                const disabledReason = reprintDisabledReason(record);
                return (
                  <div key={record.id} className={styles.recordRow} data-testid={`label-record-${record.id}`}>
                    <span className={rowStyles.labelRowIcon} aria-hidden="true">
                      <Icon name="printer" size={18} strokeWidth={1.8} />
                    </span>
                    <span className={styles.recordBody}>
                      <span className={styles.recordTitle}>{record.entityNameSnapshot}</span>
                      <span className={styles.recordCaption}>
                        {printRecordSummary(record)} · {printRecordActor(record)} ·{" "}
                        {printRecordTime(record.createdAt, timeZone)}
                      </span>
                      {disabledReason && <span className={styles.recordCaption}>{disabledReason}</span>}
                    </span>
                    <span className={styles.recordActions}>
                      {canWrite && (
                        <LinkButton
                          disabled={disabledReason !== null}
                          testId={`label-record-reprint-${record.id}`}
                          onClick={() => openReprint(record)}
                        >
                          重打
                        </LinkButton>
                      )}
                      <LinkButton testId={`label-record-snapshot-${record.id}`} onClick={() => setSnapshot(record)}>
                        查看当时内容
                      </LinkButton>
                    </span>
                  </div>
                );
              })}
              {recordsQuery.hasNextPage && (
                <Button variant="ghost" block size="sm" disabled ={recordsQuery.isFetchingNextPage} onClick={() => void recordsQuery.fetchNextPage()}
                >
                  {recordsQuery.isFetchingNextPage ? "加载中…" : "加载更早记录"}
                </Button>
              )}
            </>
          )}
        </div>
      )}

      <TemplateReadOnlySheet
        template={readOnlyTemplate}
        open={readOnlyTemplate !== null}
        onClose={() => setReadOnlyTemplate(null)}
        canCopy={canWrite}
        canWrite={canWrite}
        online={online}
        onCopy={() => {
          if (readOnlyTemplate) {
            const target = readOnlyTemplate;
            setReadOnlyTemplate(null);
            copyTemplate(target);
          }
        }}
      />

      <PrintSnapshotSheet
        record={snapshot}
        open={snapshot !== null}
        onClose={() => setSnapshot(null)}
      />

      {canWrite && (
        <LabelsSheet
          open={sheetContext !== null}
          context={sheetContext}
          canWrite={canWrite}
          onClose={() => setSheetContext(null)}
          onChanged={() => {
            void summary.refetch();
            void recordsQuery.refetch();
          }}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`删除模板「${deleteTarget?.name ?? ""}」？`}
        description="删除后不能恢复；如果它是默认模板，会回退到系统模板。历史打印记录里的内容仍保留。"
        confirmLabel="删除模板"
        tone="danger"
        pending={removeTemplate.isPending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
        testId="label-template-delete"
      />
    </div>
  );
}
