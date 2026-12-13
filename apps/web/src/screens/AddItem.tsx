/**
 * 添加/编辑物品页 `/add`、`/add?edit=`（真实数据版）。
 *
 * 数据流：拍照/相册 → `features/media/upload-flow` → `features/ai/recognize`（失败给出
 * 明确原因，由用户重试或手动填写）→ 表单 → `features/item/mutations` 幂等创建/编辑 PATCH
 * → 成功页或物品详情。条码交接消费扫码页的 `{barcode, product, lookup}`，通过
 * `POST /catalog/barcode/prepare` 下载商品图（固定照片末位），有图才做视觉 AI，再与目录
 * 字段静默合并；直接深链 `/add?barcode=` 复用同一「条码商品」对话框查询一次。
 * 页面不直接 fetch，也不读取原型 store。
 *
 * 约束：位置三选一且容量只展示不裁决；编辑态的取消/返回与导航返回共用离开守卫；
 * 保存失败/校验失败只走字段 inline 错误与底部操作区 notice，不使用阻塞弹窗；
 * 用户编辑过的字段在重新识别时不被覆盖。
 *
 * 布局：根结构是 ScreenScaffold（pushed、navSize=roomy），导航固定、内容只在
 * `[data-scroll-root]` 内滚动；唯一主操作由 actionDock（ActionDock 的 form 变体）承担，
 * 底边距安全区 --dock-gap，页面不写吸顶导航/底部安全区。相机/识别/成功阶段仍整屏。
 */
import {
  useMemo,
  useRef,
  useState,
  useEffect,
} from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import type { ItemDTO } from "@guiwei/shared";

import { Chip } from "../components/Bits";
import { PageState } from "../app/states/PageState";
import { ActionTile, ScreenScaffold } from "../components/layout";
import { Button } from "../components/ui";
import { AddHero, AddNote } from "../components/screens/AddFlowPanels";
import {
  AddCaptureCard,
  AddQuickRow,
  AddRecentStrip,
} from "../components/screens/AddEntryPanels";
import { useDataSource } from "../data/datasource/context";
import type { UploadTask } from "../data/index";
import { normalizeLocationTreeLabels } from "../features/catalog/location-label";
import { BarcodeProductSheet } from "../features/catalog/components/BarcodeProductSheet";
import {
  manualRecognitionOutcome,
  recognizeBadge,
  useRecognizeDraftMutation,
  type RecognizeOutcome,
} from "../features/ai/recognize";
import { RecognitionNotice } from "../features/ai/RecognitionNotice";
import {
  createAddItemDraft,
  createdItemPaths,
  draftFromItem,
  draftPhotoFileIds,
  isAddItemDraftDirty,
  locationLabel,
  previewItemFromDraft,
  syncLotsQuantity,
  toPatchItemRequest,
  validateAddItemDraft,
  type AddItemDraft,
  type AddItemFieldErrors,
  type AddItemLocation,
  type AddItemMergeField,
  type AddItemPreselectedModel,
} from "../features/item/add-model";
import { editedFieldsAfterPatch } from "../features/item/barcode-draft";
import {
  initialAddItemDraft,
  initialAddItemStage,
  type AddItemRouteState,
  type AddItemStage,
} from "../features/item/add-route-state";
import { useAddItemBarcodeHandoff } from "../features/item/use-add-item-barcode-handoff";
import { useAddItemDeepLinkHandoff } from "../features/item/use-add-item-deep-link-handoff";
import { useAddItemModelSuggestion } from "../features/item/use-add-item-model-suggestion";
import { useAddItemLeaveGuard } from "../features/item/use-add-item-leave-guard";
import { useAddItemPhotoFlow } from "../features/item/use-add-item-photo-flow";
import { useAddItemSave } from "../features/item/use-add-item-save";
import { itemEditorFieldLabel } from "../features/item/editor-fields";
import { photoCountLabel } from "../features/item/detail-model";
import { itemStatusLabel } from "../features/item/status";
import {
  AddCameraStage,
  AddRecognitionFailureStage,
  AddRecognizingStage,
  AddSuccessStage,
} from "../features/item/components/AddStageViews";
import { AddItemForm, type AddItemFormFeedback } from "../features/item/components/AddItemForm";
import { AddItemActionDock } from "../features/item/components/AddItemActionDock";
import { ConfirmDialog } from "../components/layout/ConfirmDialog";
import { LabelsSheet } from "../features/labels/components/LabelsSheet";
import { AddLocationPicker } from "../features/item/components/AddLocationPicker";
import { DraftPhotoManager } from "../features/item/components/DraftPhotoManager";
import { ItemPhotoManager } from "../features/item/components/ItemPhotoGallery";
import { ItemConflictBar } from "../features/item/components/ItemEditSheet";
import { useCreateItemMutation } from "../features/item/mutations";
import { useItemEditSave } from "../features/item/use-item-edit-save";
import { can } from "../features/session/model";
import { useSession } from "../app/providers/SessionProvider";
import { useOnlineStatus } from "../data/query/use-online-status";
import { useItemQuery, useLocationTreeQuery, useRecentItemsQuery } from "../features/item/queries";
import { createPhotoUploader } from "../features/media/upload-flow";
import { Icon } from "../lib/icons";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import "../features/item/add-page.css";

export function AddItemScreen() {
  const [params] = useSearchParams();
  const location = useLocation();
  const routeState = (location.state as AddItemRouteState | null) ?? null;
  const navigate = usePlatformNavigate();
  const goBack = usePlatformBack("/");
  const dataSource = useDataSource();
  const { session } = useSession();
  const online = useOnlineStatus();
  const canWrite = can(session, "editor");
  const editId = params.get("edit") ?? "";
  const isEdit = editId.length > 0;
  const editQuery = useItemQuery(isEdit ? editId : undefined);
  const editItem = editQuery.data?.item ?? null;
  const editLoadedRef = useRef<string | null>(null);
  const treeQuery = useLocationTreeQuery();
  const recentQuery = useRecentItemsQuery(3);
  const createItem = useCreateItemMutation();
  const editSave = useItemEditSave(editId, {
    onSaved: (saved) => {
      navigate(`/items/${saved.id}`, { state: { flash: "已保存修改" } });
    },
    onConflict: () => {
      setFeedback({
        tone: "notice",
        text: "家人刚修改过这件物品，可以重新加载或保留我的修改",
      });
    },
  });
  const recognize = useRecognizeDraftMutation();
  const uploader = useMemo(
    () => createPhotoUploader(dataSource.media, dataSource.media.devContentWriter),
    [dataSource],
  );

  const [stage, setStage] = useState<AddItemStage>(() => initialAddItemStage(params));
  const [draft, setDraft] = useState<AddItemDraft>(() =>
    // 缓存里已有编辑目标时直接回填（深链/返回时首屏就有内容）；未命中时由下方 effect 补。
    initialAddItemDraft(params, editItem, routeState),
  );
  /** 当前草稿的同步镜像：异步交接/识别返回后合并，不依赖 React 状态更新时序。 */
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  /** 用户编辑过的字段：重新识别/条码合并时不覆盖。 */
  const editedFieldsRef = useRef<Set<AddItemMergeField>>(new Set());
  /** 用户手动选择/清除模型后，AI 建议不再覆盖。 */
  const modelPreselectTouchedRef = useRef(false);
  const [recognition, setRecognition] = useState<RecognizeOutcome | null>(null);
  const [upload, setUpload] = useState<UploadTask | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [createdItem, setCreatedItem] = useState<ItemDTO | null>(null);
  const [modelPreselect, setModelPreselect] = useState<AddItemPreselectedModel | null>(null);
  const [feedback, setFeedback] = useState<AddItemFormFeedback | null>(null);
  const [fieldErrors, setFieldErrors] = useState<AddItemFieldErrors>({});
  /** 是否已点过一次保存：首次进入不显示全量红色错误，但仍以操作区原因说明为什么不能保存。 */
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** E8：创建成功页的「打印这张标签」Sheet（只在本次创建成功后的一次性上下文中出现）。 */
  const [labelSheetOpen, setLabelSheetOpen] = useState(false);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  // 编辑模式：服务端物品到达后一次性回填表单；之后页面内编辑不再被重取覆盖。
  useEffect(() => {
    if (!isEdit || !editItem || editLoadedRef.current === editItem.id) return;
    editLoadedRef.current = editItem.id;
    setDraft(draftFromItem(editItem));
    setStage("form");
    setFeedback(null);
    setFieldErrors({});
    setSaveAttempted(false);
  }, [isEdit, editItem]);

  useEffect(() => {
    if (!editSave.error) return;
    setFeedback({ tone: "error", text: editSave.error });
  }, [editSave.error]);

  // 编辑目标读取失败：保留可读错误态，不回退到「新建」空白表单。
  const editLoadFailed = isEdit && editQuery.isError;

  const barcodeParam = (params.get("barcode") ?? "").trim();
  const photoParam = params.get("photo") ?? "";
  /** 条码深链（没有扫码对话框结果）在进入页打开一次共享「条码商品」对话框。 */
  const deepLink = useAddItemDeepLinkHandoff({
    barcode: barcodeParam,
    routeLookup: routeState?.lookup,
    routeProduct: routeState?.product ?? null,
    isEdit,
    online,
    draftRef,
    setDraft,
    onNotice: setCatalogNotice,
  });

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const albumInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadLocalIdRef = useRef("");

  const badge = recognizeBadge(recognition);
  // 位置树历史投影可能把 cellKey 当 label；添加页的参数化预览、位置文案与选择器共用归一树。
  const normalizedTree = useMemo(
    () => normalizeLocationTreeLabels(treeQuery.data),
    [treeQuery.data],
  );
  const previewItem = useMemo(
    () => previewItemFromDraft(draft, normalizedTree, createdItem?.id),
    [draft, normalizedTree, createdItem?.id],
  );
  const locationText = useMemo(
    () => locationLabel(draft.location, normalizedTree),
    [draft.location, normalizedTree],
  );
  const paths = createdItem ? createdItemPaths(createdItem) : null;
  const cabinetPath = paths?.cabinet ?? null;
  const recentItems = recentQuery.data?.items ?? [];
  // AI 文案只消费会话已合成的三层可用性；视觉模型是否配置由识别响应决定。
  const aiEnabled = session === null || session.features.aiEnabled !== false;
  const aiMemberAvailable = session === null || session.features.aiAvailable !== false;
  const aiStatusText = !aiEnabled
    ? "AI 未开启：拍照后仍可手动填写；可在「家庭 → AI 与隐私」开启"
    : !aiMemberAvailable
      ? "当前成员未获 AI 权限：拍照后手动填写；家庭管理员可在「家庭 → AI 与隐私」授予"
      : "AI 已开启：拍照后会尝试识别名称与分类；识别失败时会显示原因，由你选择重试或手动填写；额度见「家庭 → AI 与隐私」";

  const aiUsable = aiEnabled && aiMemberAvailable;

  const markEditedFields = (patch: Partial<AddItemDraft>) => {
    editedFieldsRef.current = editedFieldsAfterPatch(
      editedFieldsRef.current,
      patch,
      draftRef.current,
    );
  };

  const updateDraft = (patch: Partial<AddItemDraft>) => {
    markEditedFields(patch);
    setDraft((current) => {
      // 物品数量变化时让唯一的空白默认批次行跟随；用户已填批次信息后不再自动改数量。
      const next =
        patch.quantity === undefined || patch.quantity === current.quantity || patch.lots
          ? { ...current, ...patch }
          : {
              ...current,
              ...patch,
              lots: syncLotsQuantity(current.lots, patch.quantity),
            };
      // 同步镜像让异步 AI 合并读到用户刚刚的编辑，避免被旧草稿覆盖。
      draftRef.current = next;
      return next;
    });
    setFeedback(null);
    setFieldErrors({});
  };

  const photoFlow = useAddItemPhotoFlow({
    online,
    isEdit,
    photoParam,
    recognize,
    uploader,
    draft,
    editedFieldsRef,
    selectedFile,
    upload,
    uploadAbortRef,
    uploadLocalIdRef,
    setStage,
    setRecognition,
    setDraft,
    setSelectedFile,
    setUpload,
    setUploadError,
  });

  // 条码交接：只读缓存下载商品图，有图才做视觉 AI；结果按静默合并写入当前草稿。
  useAddItemBarcodeHandoff({
    barcode: deepLink.handoffBarcode,
    product: isEdit ? null : deepLink.handoffProduct,
    online,
    isEdit,
    aiUsable,
    draftRef,
    editedFieldsRef,
    recognize,
    setDraft,
    setRecognition,
    setCatalogNotice,
  });

  // AI 新建路径在识别合并后请求模型建议；有建议才预选，失败/无建议保持未选择。
  useAddItemModelSuggestion({
    recognition,
    draft,
    isEdit,
    online,
    aiUsable,
    preselectTouchedRef: modelPreselectTouchedRef,
    setModelPreselect,
  });

  const handlePreselectModel = (value: AddItemPreselectedModel | null) => {
    modelPreselectTouchedRef.current = true;
    setModelPreselect(value);
  };

  const { save, resetForNew } = useAddItemSave({
    draft,
    online,
    canWrite,
    isEdit,
    editItem,
    normalizedTree,
    editSave,
    createItem,
    uploadAbortRef,
    setFieldErrors,
    setFeedback,
    setCreatedItem,
    setStage,
    setDraft,
    setSelectedFile,
    setUpload,
    setUploadError,
    setRecognition,
    setCatalogNotice,
  });

  /** 基准草稿：新建为默认草稿，编辑为服务端回填草稿；用于判断未保存内容。 */
  const baseDraft = useMemo(
    () => (editItem ? draftFromItem(editItem) : createAddItemDraft()),
    [editItem],
  );

  /**
   * 实时校验（与保存同源纯函数）：只用于底部操作区的禁用原因与错误计数，
   * 不替代保存时的字段错误——首次进入不会把未填写字段全部标红。
   */
  const liveValidation = useMemo(() => validateAddItemDraft(draft), [draft]);

  /** 是否有未保存修改：编辑与新建共用同一基准比较。 */
  const dirty = useMemo(() => isAddItemDraftDirty(draft, baseDraft), [draft, baseDraft]);

  /** 禁用原因里的可读字段名（去重，保持校验顺序）。 */
  const invalidFieldLabels = useMemo(() => {
    const labels = Object.keys(liveValidation).map((key) => itemEditorFieldLabel(key));
    return [...new Set(labels)];
  }, [liveValidation]);

  // 离开表单阶段（回到入口/相机等）后重置「已尝试保存」，避免下一次进入带旧审查态。
  useEffect(() => {
    if (stage !== "form") setSaveAttempted(false);
  }, [stage]);

  /** 真正离开页面：编辑回物品详情，新建回来源/首页。 */
  const leavePage = () => {
    if (isEdit && editId) {
      navigate(`/items/${editId}`);
      return;
    }
    goBack();
  };

  // 页面级返回：有未保存内容先确认；刷新/关闭由 hook 内的 beforeunload 兜底。
  const leaveGuard = useAddItemLeaveGuard({
    draft,
    baseDraft,
    stage,
    isEdit,
    editId,
    leavePage,
  });

  const chooseLocation = (location: AddItemLocation) => {
    updateDraft({ location });
  };

  // 编辑模式在服务端物品返回前展示回填骨架，避免先渲染空表单再跳变。
  if (isEdit && editQuery.isPending) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        navSize="roomy"
        className="add-screen"
        testId="add-screen"
        title="编辑物品"
        onBack={() => navigate(`/items/${editId}`)}
        state={<PageState state="loading" silent />}
      >
        {null}
      </ScreenScaffold>
    );
  }

  // 相机/识别/成功三个阶段是整屏取景与结果页：不渲染脚手架导航行，避免遮挡取景与结果。
  const showNav = stage !== "camera" && stage !== "recognizing" && stage !== "success";
  // 相机与识别阶段共用深色取景壳层；surface 是页面声明动态表面（随阶段变化）的唯一入口，
  // 固定深色路由（/scan）由壳层路由表面登记表声明，页面不重复登记。
  const cameraSurface = stage === "camera" || stage === "recognizing";

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      navSize={showNav ? "roomy" : "regular"}
      surface={cameraSurface ? "camera" : "paper"}
      className={`add-screen ${stage === "camera" ? "add-screen--camera" : ""}`}
      testId="add-screen"
      title={showNav ? (isEdit ? "编辑物品" : "添加物品") : undefined}
      subtitle={showNav && stage === "recognize-error" ? "AI 识别没有完成" : undefined}
      onBack={showNav ? leaveGuard.requestLeave : undefined}
      actionDock={
        stage === "form" && !editLoadFailed ? (
          <div data-testid="add-save-dock">
            <AddItemActionDock
              isEdit={isEdit}
              busy={createItem.isPending || editSave.busy}
              feedback={feedback}
              online={online}
              canWrite={canWrite}
              dirty={dirty}
              invalidLabels={invalidFieldLabels}
              saveAttempted={saveAttempted}
              onSave={() => {
                setSaveAttempted(true);
                save();
              }}
              onBack={() => {
                if (isEdit && editId) {
                  // 编辑态的取消与导航返回走同一离开守卫：dirty 时先确认再放弃。
                  leaveGuard.requestLeave();
                  return;
                }
                setFeedback(null);
                setStage("entry");
              }}
            />
          </div>
        ) : undefined
      }
    >
      <div className="add-page" data-stage={stage} data-edit={isEdit ? "1" : "0"}>
        {editLoadFailed && (
        <div className="add-body" data-testid="add-edit-load-error">
          <div className="inline-feedback inline-feedback--error" role="alert">
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>没能读取这件物品，无法进入编辑模式。</span>
          </div>
          <Button variant="primary" block onClick={() => void editQuery.refetch()}>
            重试
          </Button>
          <Button variant="ghost" block onClick={() => navigate(`/items/${editId}`)}>
            返回物品详情
          </Button>
        </div>
      )}

      {stage === "entry" && (
        <div className="add-body">
          <AddHero
            eyebrow="新物品"
            title="记录一件东西"
            caption="拍照识别、从相册选，或者手动填写。保存后它会出现在对应的柜子里。"
          />

          <AddCaptureCard
            caption={
              aiEnabled && aiMemberAvailable
                ? "AI 尝试识别名称与分类；失败时可重试或手动填写"
                : "拍下物品；AI 未开启或未授权时可手动填写"
            }
            onClick={() => setStage("camera")}
          />

          <AddQuickRow>
            <ActionTile
              tone="sage"
              icon={<Icon name="image" size={19} strokeWidth={1.9} />}
              onClick={() => albumInputRef.current?.click()}
              data-testid="add-album-entry"
            >
              从相册选择
            </ActionTile>
            <ActionTile
              tone="slate"
              icon={<Icon name="scan" size={19} strokeWidth={1.9} />}
              onClick={() => navigate("/scan")}
              data-testid="add-scan-entry"
            >
              扫商品条码
            </ActionTile>
            <ActionTile
              tone="ochre"
              icon={<Icon name="pencil" size={19} strokeWidth={1.9} />}
              onClick={() => {
                setRecognition(null);
                setStage("form");
              }}
              data-testid="add-manual-entry"
            >
              手动填写
            </ActionTile>
          </AddQuickRow>

          <AddNote
            icon="shield"
            testId="add-ai-status"
            data={{ "data-ready": aiEnabled && aiMemberAvailable ? "1" : "0" }}
          >
            {aiStatusText}
          </AddNote>

          {recentItems.length > 0 && (
            <AddRecentStrip>
              {recentItems.map((item) => (
                <Chip
                  key={item.id}
                  icon="clock"
                  onClick={() => navigate(`/items/${item.id}`)}
                >
                  {item.name}
                </Chip>
              ))}
            </AddRecentStrip>
          )}
        </div>
      )}

      {stage === "camera" && (
        <AddCameraStage
          hint={
            aiEnabled && aiMemberAvailable
              ? "把物品放进框内，拍摄后自动识别；失败会显示原因"
              : "把物品放进框内；AI 未开启或未授权时可手动填写"
          }
          onCapture={photoFlow.handleFile}
          onClose={() => setStage("entry")}
          onManual={() => {
            setRecognition(manualRecognitionOutcome());
            setStage("form");
          }}
          onAlbum={() => albumInputRef.current?.click()}
          onNativeCamera={() => cameraInputRef.current?.click()}
        />
      )}

      {stage === "recognizing" && (
        <AddRecognizingStage
          draftItem={previewItem}
          progress={upload?.progress ?? 0}
          phase={
            uploadError
              ? "failed"
              : upload !== null && upload.status !== "done"
                ? "uploading"
                : "recognizing"
          }
          error={uploadError}
          onRetry={photoFlow.retryFromRecognizing}
          onManual={photoFlow.manualFromUpload}
          onBack={photoFlow.backToCamera}
        />
      )}

      {stage === "recognize-error" && recognition?.status === "failed" && (
        <AddRecognitionFailureStage
          outcome={recognition}
          retryBusy={recognize.isPending}
          onRetry={photoFlow.retryRecognitionFailure}
          onManual={photoFlow.manualFromRecognition}
          onScan={() => navigate("/scan")}
        />
      )}

      {stage === "form" && !editLoadFailed && (
        <AddItemForm
          draft={draft}
          preview={previewItem}
          badgeText={isEdit ? "编辑模式" : badge.text}
          badgeTone={isEdit ? "manual" : badge.tone}
          metaText={
            isEdit
              ? `${editItem?.categoryPath ?? "未分类"} · ${editItem ? itemStatusLabel(editItem.status) : ""}`
              : `${draft.quantity} ${draft.unit}`
          }
          photoSummary={
            <span data-testid="add-photo-count">
              {photoCountLabel(
                isEdit ? (editItem?.photos.length ?? 0) : draftPhotoFileIds(draft).length,
              )}
            </span>
          }
          identityHint={
            isEdit
              ? "点击名称可直接修改"
              : badge.tone === "ai"
                ? "信息已填入，可以修改"
                : recognition?.status === "manual"
                  ? "已退出 AI 能力，使用手动填写"
                  : "手动填写，保存后归位"
          }
          unitLockedReason={
            isEdit && editItem?.inventory != null ? "库存型物品的单位由库存维护" : null
          }
          expiresLockedReason={
            isEdit && editItem?.inventory != null
              ? "库存型物品的到期日按批次维护；批次在详情页库存卡调整"
              : null
          }
          aiNotice={
            isEdit
              ? null
              : ([recognition?.draft ? recognition.notice : null, catalogNotice]
                  .filter(Boolean)
                  .join("；") || null)
          }
          locationText={locationText}
          fieldErrors={fieldErrors}
          isEdit={isEdit}
          locationLocked={isEdit}
          quantityLocked={isEdit && editItem?.inventory !== null && editItem?.inventory !== undefined}
          canWrite={canWrite}
          online={online}
          editLots={editItem?.lots ?? []}
          unit={editItem?.unit ?? "件"}
          photoSection={
            isEdit ? (
              editItem ? (
                <ItemPhotoManager item={editItem} canWrite={canWrite} online={online} showHeading={false} />
              ) : (
                <p className="container-tip" data-testid="add-photo-loading">
                  正在读取照片…
                </p>
              )
            ) : (
              <DraftPhotoManager
                fileIds={draft.photoFileIds}
                catalogFileId={draft.catalogPhotoFileId}
                canWrite={canWrite}
                online={online}
                showHeading={false}
                onChange={({ fileIds, catalogPhotoFileId }) =>
                  updateDraft({ photoFileIds: fileIds, catalogPhotoFileId })
                }
                onFeedback={setFeedback}
              />
            )
          }
          modelPreselect={isEdit ? null : modelPreselect}
          onPreselectModel={isEdit ? undefined : handlePreselectModel}
          conflictBar={
            isEdit ? (
              editSave.conflict ? (
                <ItemConflictBar
                  conflict={editSave.conflict.view}
                  busy={editSave.busy}
                  onReload={() => {
                    const server = editSave.takeServerVersion();
                    if (!server) return;
                    setDraft(draftFromItem(server));
                    setFieldErrors({});
                    setFeedback({ tone: "notice", text: "已载入家人刚保存的最新内容" });
                  }}
                  onReplay={() =>
                    void editSave.replay((base) =>
                      toPatchItemRequest(draft, base.attributes, {
                        includeQuantity: editItem?.inventory === null || editItem?.inventory === undefined,
                      }),
                    )
                  }
                  onDismiss={() => editSave.dismissConflict()}
                />
              ) : null
            ) : (
              <RecognitionNotice
                outcome={recognition}
                hasPhoto={draftPhotoFileIds(draft).length > 0}
                retryBusy={recognize.isPending}
                onRetry={() => void photoFlow.runRecognize(draftPhotoFileIds(draft)[0] ?? "")}
                onScan={() => navigate("/scan")}
              />
            )
          }
          onChange={updateDraft}
          onOpenLocation={() => setPickerOpen(true)}
        />
      )}

      {stage === "success" && createdItem && (
        <AddSuccessStage
          draftItem={previewItem}
          locationText={locationText}
          onViewItem={() => navigate(paths?.item ?? `/items/${createdItem.id}`)}
          onOpenCabinet={cabinetPath ? () => navigate(cabinetPath) : undefined}
          onContinue={() => {
            setModelPreselect(null);
            modelPreselectTouchedRef.current = false;
            editedFieldsRef.current = new Set();
            deepLink.reset();
            resetForNew();
          }}
          onHome={() => navigate("/")}
          onPrintLabel={canWrite ? () => setLabelSheetOpen(true) : undefined}
          bindModelItem={!isEdit && canWrite && online ? createdItem : undefined}
          onModelBound={(next) => setCreatedItem(next)}
          preselectedModel={modelPreselect}
        />
      )}

      {createdItem && stage === "success" && canWrite && (
        <LabelsSheet
          open={labelSheetOpen}
          context={{
            entityType: "item",
            entityId: createdItem.id,
            entityName: previewItem.name,
            locationShort: locationText,
          }}
          canWrite={canWrite}
          onClose={() => setLabelSheetOpen(false)}
        />
      )}

      {deepLink.dialog && (
        <BarcodeProductSheet
          open
          barcode={deepLink.dialog.barcode}
          format={deepLink.dialog.format}
          state={deepLink.dialog.state}
          onClose={deepLink.close}
          onConfirm={deepLink.confirm}
          onManual={deepLink.manual}
        />
      )}

      <AddLocationPicker
        open={pickerOpen}
        current={draft.location}
        tree={normalizedTree}
        loading={treeQuery.isPending}
        error={treeQuery.isError}
        onClose={() => setPickerOpen(false)}
        onSelect={chooseLocation}
      />

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={photoFlow.onFileInput}
      />
      <input ref={albumInputRef} type="file" accept="image/*" hidden onChange={photoFlow.onFileInput} />
      </div>

      <ConfirmDialog
        open={leaveGuard.leaveConfirmOpen}
        title={isEdit ? "放弃未保存的修改？" : "放弃正在填写的内容？"}
        confirmLabel={isEdit ? "放弃并返回" : "放弃并离开"}
        cancelLabel="继续填写"
        tone="danger"
        portalTarget=".app"
        testId="add-leave-confirm"
        description={
          <p className="inline-hint">
            表单里还没保存的内容会丢失；已上传的照片仍保留在草稿里，重新进入后可继续。
          </p>
        }
        onConfirm={leaveGuard.confirmLeave}
        onCancel={leaveGuard.cancelLeave}
      />
    </ScreenScaffold>
  );
}
