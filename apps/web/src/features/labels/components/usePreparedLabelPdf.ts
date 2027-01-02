/**
 * usePreparedLabelPdf：标签 Sheet 的后台 PDF 预生成与缓存。
 *
 * 职责：在 Sheet 打开且可写/在线/有活动码/模板可解析时，按当前模板与位置打印模式
 * 请求单件 PDF（只读，不写记录），缓存可分享的字节与生成快照；输入变化时立即作废旧字节
 * 并按新输入重新准备，忽略过期响应。
 *
 * 边界：不分享、不下载、不写打印记录（这些由标签 Sheet 在真实动作成功后完成）；
 * 不做预览调度（预览由 `useLabelPreview` 负责）；不判断权限/在线，调用方通过 `enabled` 表达。
 *
 * 依赖方向：features/labels → DataSource（`labelRenders.pdf`）与 features/codes 的错误文案；
 * 不依赖页面、共享 UI 组件或平台壳层。
 *
 * 关键不变量：
 * - 返回的 `prepared` 只在码、模板与位置模式都与当前输入一致时非空，旧字节在输入变化后的
 *   首帧即不可用；
 * - 任何在途请求都有代次守卫：输入变化、重试或作废后，过期响应不得写回 prepared/error；
 * - `invalidate` 只清空缓存并作废在途请求，不自动重试；`retry` 清空后按当前输入重新请求。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { LabelLocationPrint } from "@guiwei/shared";

import { useDataSource } from "../../../data/datasource/context";
import type { LabelRenderDownload } from "../../../data/datasource/types";
import { labelErrorText } from "../../codes/model";

/** 已准备的标签 PDF 与其生成时快照。 */
export interface PreparedLabelPdf {
  /** 渲染下载结果（字节、文件名、renderKey 等）。 */
  readonly download: LabelRenderDownload;
  /** 生成字节时对应的码 id。 */
  readonly codeId: string;
  /** 生成字节时显式选择的模板 id；缺省走默认解析链。 */
  readonly templateId?: string;
  /** 生成字节时的位置打印模式。 */
  readonly locationPrint: LabelLocationPrint;
}

/** 预生成 hook 的输入。 */
export interface UsePreparedLabelPdfInput {
  /** 当前活动码 id；null 表示没有可打印的码。 */
  readonly codeId: string | null;
  /** 当前模板 id；undefined 表示按服务端默认模板生成。 */
  readonly templateId?: string;
  /** 当前位置打印模式。 */
  readonly locationPrint: LabelLocationPrint;
  /** 是否满足后台准备条件（Sheet 已打开、可写、在线、模板列表已结束加载）。 */
  readonly enabled: boolean;
}

/** 预生成状态与恢复出口。 */
export interface PreparedLabelPdfHandle {
  /** 与当前输入一致且可分享的 PDF；构建中、失败或输入已变化时为 null。 */
  readonly prepared: PreparedLabelPdf | null;
  /** 当前是否正在请求 PDF（用于主按钮加载态）。 */
  readonly preparing: boolean;
  /** 最近一次准备失败的可见错误；成功或重试后清空。 */
  readonly errorText: string | null;
  /** 按当前输入重新请求（准备失败或渲染键失效后的恢复出口）。 */
  readonly retry: () => void;
  /** 立即作废旧字节并丢弃在途响应（切换模板/位置模式、关闭 Sheet 时调用）。 */
  readonly invalidate: () => void;
}

/** 预生成初始状态。 */
const INITIAL_STATE = {
  prepared: null,
  preparing: false,
  errorText: null,
} as const satisfies {
  prepared: PreparedLabelPdf | null;
  preparing: boolean;
  errorText: string | null;
};

/**
 * 后台预生成/缓存当前标签的 PDF。
 *
 * @param input 活动码、模板、位置模式与启用条件。
 * @returns 缓存结果、准备状态与重试/作废动作。
 */
export function usePreparedLabelPdf(input: UsePreparedLabelPdfInput): PreparedLabelPdfHandle {
  const { codeId, templateId, locationPrint, enabled } = input;
  const dataSource = useDataSource();
  const [state, setState] = useState<{
    prepared: PreparedLabelPdf | null;
    preparing: boolean;
    errorText: string | null;
  }>(INITIAL_STATE);
  const [reloadToken, setReloadToken] = useState(0);
  const generationRef = useRef(0);

  useEffect(() => {
    const generation = ++generationRef.current;
    const requestedCodeId = codeId;
    if (!enabled || requestedCodeId === null) {
      setState(INITIAL_STATE);
      return () => {
        if (generationRef.current === generation) generationRef.current += 1;
      };
    }
    setState({ prepared: null, preparing: true, errorText: null });
    let active = true;
    void (async () => {
      try {
        const download = await dataSource.labelRenders.pdf(requestedCodeId, {
          ...(templateId ? { templateId } : {}),
          locationPrint,
        });
        if (!active || generation !== generationRef.current) return;
        setState({
          prepared: {
            download,
            codeId: requestedCodeId,
            ...(templateId ? { templateId } : {}),
            locationPrint,
          },
          preparing: false,
          errorText: null,
        });
      } catch (error) {
        if (!active || generation !== generationRef.current) return;
        setState({ prepared: null, preparing: false, errorText: labelErrorText(error) });
      }
    })();
    return () => {
      active = false;
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [dataSource, codeId, templateId, locationPrint, enabled, reloadToken]);

  const retry = useCallback(() => {
    generationRef.current += 1;
    setReloadToken((token) => token + 1);
  }, []);

  const invalidate = useCallback(() => {
    generationRef.current += 1;
    setState(INITIAL_STATE);
  }, []);

  const preparedMatches =
    enabled &&
    codeId !== null &&
    state.prepared !== null &&
    state.prepared.codeId === codeId &&
    state.prepared.templateId === templateId &&
    state.prepared.locationPrint === locationPrint;
  const prepared = preparedMatches ? state.prepared : null;

  return {
    prepared,
    preparing: enabled && state.preparing,
    errorText: enabled ? state.errorText : null,
    retry,
    invalidate,
  };
}
