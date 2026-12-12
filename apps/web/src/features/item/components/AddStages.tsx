/**
 * 添加物品的拍摄/识别/成功三个整页阶段。
 *
 * 职责：阶段渲染与成功页的直接绑定模型 Sheet；物品创建/保存流程仍由
 * `screens/AddItem` 编排，成功阶段只消费已创建的 item DTO 并用
 * `useBindModelToItemMutation` 完成显式绑定/解绑。
 *
 * 识别阶段同时承载上传进度与失败恢复：上传与 AI 识别是两个先后步骤，
 * 但视觉上属于同一「正在处理照片」阶段；失败时保留照片并给出重试/手动入口。
 *
 * 边界：不做物品创建、不做保存编排、不自动绑定；绑定只发生在成功页 Sheet 内的显式选择。
 *
 * 视觉归属：取景壳层在 `components/screens/AddCameraStage.module.css`，
 * 识别/成功阶段在 `components/screens/AddStages.module.css`，跨阶段共享的
 * 页头/提示/动作列在 `components/screens/AddFlow*`；本组件不写页面级样式。
 */
import { useEffect, useRef, useState } from "react";
import type { ItemDTO } from "@guiwei/shared";

import type { Item } from "../../../data/model";
import { isAppError } from "../../../data/http/app-error";
import { Icon } from "../../../lib/icons";
import { ItemPreview } from "../../../components/ItemPreview";
import { Sheet } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { AddNote } from "../../../components/screens/AddFlowPanels";
import { useBindModelToItemMutation } from "../mutations";
import { ModelBindingPanel } from "./ModelBindingSheet";
import flowStyles from "../../../components/screens/AddFlow.module.css";
import cameraStyles from "../../../components/screens/AddCameraStage.module.css";
import styles from "../../../components/screens/AddStages.module.css";

/** 拍照取景阶段；`hint` 用于在取景框内提示系统相机行为。 */
export function CaptureStage({
  draftItem,
  hint,
  onClose,
  onManual,
  onShutter,
  onAlbum,
  onFlash,
}: {
  draftItem: Item;
  hint?: string;
  onClose: () => void;
  onManual: () => void;
  onShutter: () => void;
  onAlbum: () => void;
  onFlash: () => void;
}) {
  return (
    <div className={cameraStyles.stage} data-testid="add-camera-stage">
      <div className={cameraStyles.stageBg} />
      <header className={cameraStyles.top}>
        <button className={cameraStyles.camBtn} onClick={onClose} aria-label="关闭相机">
          <Icon name="close" size={19} strokeWidth={2.2} />
        </button>
        <span className={cameraStyles.topTitle}>扫描物品</span>
        <button className={cameraStyles.camBtn} onClick={onFlash} aria-label="闪光灯">
          <Icon name="sparkles" size={18} strokeWidth={1.8} />
        </button>
      </header>

      <div className={cameraStyles.frame}>
        <span className={`${cameraStyles.corner} ${cameraStyles.cornerTl}`} />
        <span className={`${cameraStyles.corner} ${cameraStyles.cornerTr}`} />
        <span className={`${cameraStyles.corner} ${cameraStyles.cornerBl}`} />
        <span className={`${cameraStyles.corner} ${cameraStyles.cornerBr}`} />
        <div className={cameraStyles.target}>
          <ItemPreview item={draftItem} size={196} still />
        </div>
        <span className={cameraStyles.frameHint}>
          {hint ?? "把物品放进框内，AI 会自动识别"}
        </span>
      </div>

      <div className={cameraStyles.controls}>
        <button className={cameraStyles.side} onClick={onManual} data-testid="add-camera-manual">
          <Icon name="pencil" size={20} strokeWidth={1.8} />
          <span>手动填写</span>
        </button>
        <button className={cameraStyles.shutter} onClick={onShutter} aria-label="拍照" data-testid="add-shutter">
          <span className={cameraStyles.shutterInner} />
        </button>
        <button className={cameraStyles.side} onClick={onAlbum} data-testid="add-camera-album">
          <Icon name="image" size={20} strokeWidth={1.8} />
          <span>相册</span>
        </button>
      </div>
    </div>
  );
}

/** 识别阶段的上传/识别进度状态。 */
export type RecognizePhase = "uploading" | "recognizing" | "failed";

/** 阶段步骤在识别过程中的视觉状态。 */
type StepState = "done" | "active" | "idle";

/** 识别步骤的展示顺序；不同阶段只切换 `data-state`，不增删节点。 */
function recognizeStepStates(phase: RecognizePhase): Array<{ label: string; state: StepState }> {
  if (phase === "uploading") {
    return [
      { label: "上传照片", state: "active" },
      { label: "识别主体", state: "idle" },
      { label: "匹配分类", state: "idle" },
      { label: "生成 3D 模型", state: "idle" },
    ];
  }
  if (phase === "recognizing") {
    return [
      { label: "上传照片", state: "done" },
      { label: "识别主体", state: "active" },
      { label: "匹配分类", state: "idle" },
      { label: "生成 3D 模型", state: "idle" },
    ];
  }
  return [
    { label: "上传照片", state: "done" },
    { label: "识别主体", state: "idle" },
    { label: "匹配分类", state: "idle" },
    { label: "生成 3D 模型", state: "idle" },
  ];
}

/**
 * 识别中阶段：上传进度、AI 识别与失败恢复共用同一视觉容器。
 *
 * @param props 进度（0–1）与阶段决定文案/进度条；失败时追加重试、手动与返回动作。
 * @returns 深色整屏取景壳层内的识别卡。
 */
export function RecognizingStage({
  draftItem,
  progress = 0,
  phase = "recognizing",
  error = null,
  onRetry,
  onManual,
  onBack,
}: {
  draftItem: Item;
  /** 上传进度（0–1）；识别阶段不推进。 */
  progress?: number;
  phase?: RecognizePhase;
  error?: string | null;
  onRetry?: () => void;
  onManual?: () => void;
  onBack?: () => void;
}) {
  const percent =
    phase === "failed" ? 100 : phase === "uploading" ? Math.max(4, Math.round(progress * 100)) : 62;
  const title =
    phase === "failed" ? "照片没有传上去" : phase === "uploading" ? "正在上传照片…" : "正在识别…";
  const steps = recognizeStepStates(phase);
  return (
    <div
      className={`${cameraStyles.stage} ${styles.recognizing}`}
      data-testid="add-recognize-stage"
      data-phase={phase}
    >
      <div className={cameraStyles.stageBg} />
      <div className={styles.recognizeCard}>
        <div className={styles.recognizePreview}>
          <div className={styles.scanBeam} />
          <ItemPreview item={draftItem} size={168} still />
        </div>
        <div className={styles.recognizeTitle}>{title}</div>
        <div className={styles.recognizeSteps}>
          {steps.map((step) => (
            <span
              key={step.label}
              className={styles.step}
              data-state={step.state === "idle" ? undefined : step.state}
            >
              {step.label}
            </span>
          ))}
        </div>
        <div
          className={styles.recognizeBar}
          data-testid="add-upload-progress"
          data-progress={percent}
          aria-valuenow={percent}
          role="progressbar"
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        {phase === "failed" && (
          <>
            <AddNote icon="shield" danger center role="alert" testId="add-upload-error">
              {error ?? "上传失败，请重试"}
            </AddNote>
            <div className={flowStyles.actions}>
              <Button variant="primary" block onClick={onRetry} testId="add-upload-retry">
                <Icon name="upload" size={16} strokeWidth={2} />
                重试上传
              </Button>
              <Button variant="ghost" block onClick={onManual} testId="add-upload-manual">
                先手动填写（不带照片）
              </Button>
              {onBack && (
                <Button variant="ghost" block onClick={onBack} testId="add-upload-back">
                  返回重拍
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 保存成功阶段；待归位物品没有柜体可打开，因此柜体动作可选。 */
/** 绑定失败的可读文案：服务端 code-only title 不直接展示，冲突给明确恢复动作。 */
function bindFailureMessage(failure: unknown): string {
  if (isAppError(failure)) {
    if (failure.status === 409) {
      return "模型信息已更新，请重试或手动选择模型。";
    }
    if (/^[A-Z][A-Z0-9_]+$/u.test(failure.title)) {
      return "请重试或手动选择模型。";
    }
    if (failure.title.length > 0) return failure.title;
  }
  return "请重试或手动选择模型。";
}

/** 成功页内部绑定 Sheet：只有展开时才挂载，避免未使用绑定时创建 mutation/目录查询。 */
function SuccessBindModelSheet({
  item,
  onClose,
  onBound,
}: {
  item: ItemDTO;
  onClose: () => void;
  onBound: (next: ItemDTO) => void;
}) {
  const mutation = useBindModelToItemMutation();
  const [error, setError] = useState<string | null>(null);

  const submit = (modelId: string | null, revisionDigest: string | null) => {
    setError(null);
    mutation.mutate(
      {
        itemId: item.id,
        itemVersion: item.version,
        patch: { modelId, revisionDigest, overrides: item.model?.overrides },
      },
      {
        onSuccess: (response) => onBound(response.item),
        onError: (failure) => setError(bindFailureMessage(failure)),
      },
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="绑定模型"
      subtitle={item.name}
      detent="large"
      testId="add-bind-model-sheet"
    >
      <ModelBindingPanel
        currentModelId={item.model?.modelId ?? null}
        currentRevisionDigest={item.model?.revisionDigest ?? null}
        busy={mutation.isPending}
        online
        error={error}
        onClose={onClose}
        onBind={(modelId, revisionDigest) => submit(modelId, revisionDigest)}
        onUnbind={() => submit(null, null)}
      />
    </Sheet>
  );
}

/** 成功页自动绑定预选模型：仅在客户端挂载后执行一次；失败回传可读原因供页面重试/手动绑定。 */
function AutoBindPresetModel({
  item,
  preset,
  onBound,
  onError,
}: {
  item: ItemDTO;
  preset: {
    modelId: string;
    revisionDigest: string;
    modelName: string;
  };
  onBound: (next: ItemDTO) => void;
  onError: (message: string) => void;
}) {
  const mutation = useBindModelToItemMutation();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutation.mutate(
      {
        itemId: item.id,
        itemVersion: item.version,
        patch: { modelId: preset.modelId, revisionDigest: preset.revisionDigest },
      },
      {
        onSuccess: (response) => onBound(response.item),
        onError: (failure) => onError(bindFailureMessage(failure)),
      },
    );
    // 只在挂载时尝试一次；重试由父级 key 重建本组件。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

export function SuccessStage({
  draftItem,
  isEdit,
  locationText,
  onViewItem,
  onOpenCabinet,
  onContinue,
  onHome,
  onPrintLabel,
  bindModelItem,
  onModelBound,
  preselectedModel,
}: {
  draftItem: Item;
  isEdit: boolean;
  locationText: string;
  onViewItem: () => void;
  onOpenCabinet?: () => void;
  onContinue: () => void;
  onHome: () => void;
  /** 创建成功后的 E8 一次性动作：打开本次实体的标签 Sheet（编辑保存不出现）。 */
  onPrintLabel?: () => void;
  /** 可写/在线时传入刚创建的 item DTO，成功阶段提供直接绑定入口。 */
  bindModelItem?: ItemDTO;
  /** 绑定/解绑成功后回传最新 item DTO。 */
  onModelBound?: (next: ItemDTO) => void;
  /** 添加页预选模型；成功阶段自动绑定一次。 */
  preselectedModel?: {
    modelId: string;
    revisionDigest: string;
    modelName: string;
    scope: "system" | "family";
  } | null;
}) {
  const inbox = locationText === "待归位";
  const [bindOpen, setBindOpen] = useState(false);
  const [autoBindReady, setAutoBindReady] = useState(false);
  const [autoBindError, setAutoBindError] = useState<string | null>(null);
  const [autoBindAttempt, setAutoBindAttempt] = useState(0);
  const boundModelName = bindModelItem?.model?.modelName ?? null;
  const canBind = bindModelItem !== undefined && onModelBound !== undefined;
  const hasPreset =
    canBind && bindModelItem !== undefined && preselectedModel != null && boundModelName === null;

  // 静态渲染/首帧不执行写操作：挂载后才启用自动绑定子组件。
  useEffect(() => {
    if (hasPreset) setAutoBindReady(true);
  }, [hasPreset]);

  const handleBound = (next: ItemDTO) => {
    setAutoBindError(null);
    onModelBound?.(next);
  };
  return (
    <div
      className={styles.successStage}
      data-testid="add-success"
      data-edit={isEdit ? "1" : "0"}
      data-location={inbox ? "inbox" : "placed"}
    >
      <div className={styles.successGlow} />
      <div className={styles.successBadge}>
        <Icon name="check" size={34} strokeWidth={2.6} />
      </div>
      <h2 className={styles.successTitle}>
        {isEdit ? "已保存修改" : inbox ? "已放入待归位" : "已归位"}
      </h2>
      <p className={styles.successCaption}>
        {isEdit
          ? "物品信息与位置已经更新。"
          : inbox
            ? "先放进待归位；之后可以在待归位页统一安排位置。"
            : "这件东西已经有自己的位置了。"}
      </p>
      <div className={styles.successPreview}>
        <ItemPreview item={draftItem} size={150} />
      </div>
      <div className={styles.successLocation}>
        <Icon name="pin" size={15} strokeWidth={2} />
        {locationText}
      </div>
      {boundModelName && (
        <p className={styles.successCaption} data-testid="add-success-bound-model">
          已把「{boundModelName}」关联到这件物品。
        </p>
      )}
      {autoBindError && !boundModelName && (
        <div
          className="inline-feedback inline-feedback--error"
          role="alert"
          data-testid="add-auto-bind-error"
        >
          <div>
            <p>物品已保存，但模型没有关联上。可以重试，或稍后在物品详情里选择。</p>
            {autoBindError && <p className="t-caption">原因：{autoBindError}</p>}
            <Button
              variant="tint"
              size="sm"
              onClick={() => {
                setAutoBindError(null);
                setAutoBindAttempt((attempt) => attempt + 1);
              }}
              testId="add-auto-bind-retry"
            >
              重试
            </Button>
          </div>
        </div>
      )}
      {onPrintLabel && (
        <p className={styles.successCaption}>标签码已生成。打一张贴上去，以后扫一下就能找到。</p>
      )}
      <div className={flowStyles.actions}>
        <Button variant="primary" block onClick={onViewItem} testId="add-success-view">
          查看物品
        </Button>
        {canBind && (
          <Button
            variant="tint"
            block
            onClick={() => setBindOpen(true)}
            testId="add-success-bind-model"
          >
            <Icon name="cube" size={16} strokeWidth={1.9} />
            {boundModelName ? "更换模型" : autoBindError ? "手动选择模型" : "选择模型"}
          </Button>
        )}
        {onPrintLabel && (
          <Button variant="tint" block onClick={onPrintLabel} testId="add-success-print-label">
            <Icon name="printer" size={16} strokeWidth={1.9} />
            打印这张标签
          </Button>
        )}
        {onOpenCabinet && (
          // 共享 Button 暂无 tint 变体（跨页材质，改动共享 API 会改变其他页面），
          // 这里沿用 `.btn--tint` 材质并只组合宽度类，不写按钮几何覆盖。
          <button className="btn btn--tint btn--block" onClick={onOpenCabinet} data-testid="add-success-cabinet">
            在 3D 柜子里看看
          </button>
        )}
        {!isEdit && (
          <Button variant="ghost" block onClick={onContinue} testId="add-success-continue">
            继续添加
          </Button>
        )}
        <Button variant="ghost" block onClick={onHome} testId="add-success-home">
          回到首页
        </Button>
      </div>
      {autoBindReady && hasPreset && bindModelItem && preselectedModel && (
        <AutoBindPresetModel
          key={`${bindModelItem.id}:${autoBindAttempt}`}
          item={bindModelItem}
          preset={preselectedModel}
          onBound={handleBound}
          onError={setAutoBindError}
        />
      )}
      {bindOpen && canBind && bindModelItem && (
        <SuccessBindModelSheet
          item={bindModelItem}
          onClose={() => setBindOpen(false)}
          onBound={(next) => {
            handleBound(next);
            setBindOpen(false);
          }}
        />
      )}
    </div>
  );
}
