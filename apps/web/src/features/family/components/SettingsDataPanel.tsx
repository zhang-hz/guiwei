/**
 * 家庭设置 · 数据与恢复：导出家庭数据、回收站、安装到主屏。
 *
 * 职责：低频数据操作的唯一入口；导出任务行内展示状态与下载，回收站与安装走路由。
 * 边界：不做删除（回收站页面负责）、不复制安装引导内容；导出/回收站仅管理员可用，
 * 非管理员保留行并说明原因（不隐藏能力）。
 * 依赖方向：family export mutation/query + 共享 list-row 组件。
 */
import { useState } from "react";

import { Link } from "react-router-dom";

import { Icon } from "../../../lib/icons";
import { Button } from "../../../components/ui";
import { isAppError } from "../../../data/http/app-error";
import { EXPORT_STATUS_LABELS, PERMISSION_COPY } from "../model";
import { useExportJobQuery } from "../queries";
import { useCreateFamilyExportMutation } from "../mutations";

/** 数据与恢复栏目。 */
export function SettingsDataPanel({
  canManage,
  onNavigate,
}: {
  canManage: boolean;
  /** 离开栏目去回收站/安装页前询问未保存修改；返回 true 表示已拦截。 */
  onNavigate: (to: string) => boolean;
}) {
  const [exportJobId, setExportJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const createExport = useCreateFamilyExportMutation();
  const exportQuery = useExportJobQuery(exportJobId);
  const current = exportQuery.data ?? null;
  const status = current?.status ?? (exportJobId ? "queued" : null);
  const busy = status === "queued" || status === "processing";

  const startExport = () => {
    setError(null);
    createExport.mutate(
      { format: "json_zip", includePhotos: true },
      {
        onSuccess: (job) => setExportJobId(job.exportJobId),
        onError: (failure) =>
          setError(isAppError(failure) ? failure.title : "导出创建失败，请重试"),
      },
    );
  };

  return (
    <div className="settings-panel" data-testid="settings-panel-data">
      <div className="list-group">
        {canManage ? (
          <div className="list-row" data-testid="settings-export-row">
            <span className="list-row__icon">
              <Icon name="download" size={17} strokeWidth={1.9} />
            </span>
            <span className="list-row__body">
              <span className="list-row__title">导出家庭数据</span>
              <span className="list-row__caption u-wrap">
                数据包 + 照片 + 模型清单；下载链接 7 天内有效
              </span>
              {status && (
                <span className="list-row__caption u-wrap" data-testid="settings-export-status">
                  {EXPORT_STATUS_LABELS[status] ?? status}
                  {typeof current?.progress === "number" ? ` · ${current.progress}%` : ""}
                </span>
              )}
              {error && (
                <span className="list-row__caption u-wrap form-field__error" role="alert">
                  {error}
                </span>
              )}
            </span>
            {current?.downloadUrl ? (
              <a
                className="btn btn--sm btn--tint"
                href={current.downloadUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="settings-export-download"
              >
                下载
              </a>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={createExport.isPending || busy}
                testId="settings-export-start"
                onClick={startExport}
              >
                {busy ? "导出中…" : "开始导出"}
              </Button>
            )}
          </div>
        ) : (
          <div className="list-row" data-testid="settings-export-denied">
            <span className="list-row__icon">
              <Icon name="download" size={17} strokeWidth={1.9} />
            </span>
            <span className="list-row__body">
              <span className="list-row__title">导出家庭数据</span>
              <span className="list-row__caption u-wrap">{PERMISSION_COPY.manageOnly}</span>
            </span>
          </div>
        )}

        {canManage ? (
          <Link
            className="list-row list-row--tap"
            to="/trash"
            data-testid="settings-trash"
            onClick={(event) => {
              if (onNavigate("/trash")) event.preventDefault();
            }}
          >
            <span className="list-row__icon">
              <Icon name="trash" size={17} strokeWidth={1.9} />
            </span>
            <span className="list-row__body">
              <span className="list-row__title">回收站</span>
              <span className="list-row__caption u-wrap">删除的物品与空间保留 30 天</span>
            </span>
            <span className="list-row__chevron">
              <Icon name="chevronRight" size={16} strokeWidth={2} />
            </span>
          </Link>
        ) : (
          <div className="list-row" data-testid="settings-trash-denied">
            <span className="list-row__icon">
              <Icon name="trash" size={17} strokeWidth={1.9} />
            </span>
            <span className="list-row__body">
              <span className="list-row__title">回收站</span>
              <span className="list-row__caption u-wrap">{PERMISSION_COPY.manageOnly}</span>
            </span>
          </div>
        )}

        <Link
          className="list-row list-row--tap"
          to="/install"
          data-testid="settings-install"
          onClick={(event) => {
            if (onNavigate("/install")) event.preventDefault();
          }}
        >
          <span className="list-row__icon">
            <Icon name="share" size={17} strokeWidth={1.9} />
          </span>
          <span className="list-row__body">
            <span className="list-row__title">安装到主屏</span>
            <span className="list-row__caption u-wrap">像原生应用一样全屏打开</span>
          </span>
          <span className="list-row__chevron">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        </Link>

        <Link
          className="list-row list-row--tap"
          to="/labels?tab=templates"
          data-testid="settings-labels"
          onClick={(event) => {
            if (onNavigate("/labels?tab=templates")) event.preventDefault();
          }}
        >
          <span className="list-row__icon">
            <Icon name="qr" size={17} strokeWidth={1.9} />
          </span>
          <span className="list-row__body">
            <span className="list-row__title">标签与打印</span>
            <span className="list-row__caption u-wrap">标签模板、批量打印与打印记录</span>
          </span>
          <span className="list-row__chevron">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        </Link>
      </div>
    </div>
  );
}
