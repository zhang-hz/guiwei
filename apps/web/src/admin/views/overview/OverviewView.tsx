/**
 * 总览视图：家庭 KPI、房间/分类分布、低库存/临期、最近入库与模型/存储摘要。
 *
 * 数据：`GET /admin/stats`（与首页提醒同口径）+ `GET /admin/items?sort=createdAt`（最近入库）。
 * 约束：
 * - 所有计数与分布来自服务端，客户端只做展示换算（相对最大值条形宽度、占比文案）；
 * - 点击分布条/列表带筛选参数进入物品或低库存视图，跨视图上下文不丢失；
 * - loading/empty/error 三态完整；空家庭给出新建房间/柜子/物品的跨端引导。
 */
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";

import { EmptyState } from "../../../components/Bits";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminOverview.module.css";
import { Icon } from "../../../lib/icons";
import { useAdminItemsQuery, useAdminStatsQuery } from "../../../features/admin/queries";
import { describeAdminError } from "../../../features/admin/model";
import {
  RECENT_ITEMS_QUERY,
  buildCategoryDistribution,
  buildModelSummary,
  buildOverviewKpis,
  buildRoomDistribution,
  buildStorageSummary,
  categoryTarget,
  expiringRows,
  generatedAtText,
  isOverviewEmpty,
  itemsHref,
  lowStockHref,
  lowStockQuantityText,
  lowStockRows,
  roomTarget,
} from "./overview-model";
import "../../styles/views/overview.css";

/** KPI 卡图标色调：布局类之外只追加 Module 色调类（accent 由基类提供）。 */
const KPI_TONE_CLASS: Readonly<Record<string, string>> = {
  ok: styles.kpiIconOk,
  info: styles.kpiIconInfo,
  warn: styles.kpiIconWarn,
  danger: styles.kpiIconDanger,
  muted: styles.kpiIconMuted,
};

/** KPI 卡图标类名（视图布局类 + Module 基类与色调）。 */
function kpiIconClass(tone: string): string {
  return `adm-kpi__icon ${styles.kpiIcon} ${KPI_TONE_CLASS[tone] ?? ""}`;
}

/** 分布条列表：点击行进入带筛选的物品视图。 */
function DistributionList({
  rows,
  onPick,
  testId,
}: {
  rows: readonly { id: string; label: string; count: number; percent: number; shareText: string }[];
  onPick?: (id: string) => void;
  testId: string;
}) {
  if (rows.length === 0) return <p className="adm-hint">暂无数据。</p>;
  return (
    <div className="adm-bars" data-testid={testId}>
      {rows.map((row) => (
        <button
          type="button"
          className={`adm-bars__row ${styles.barsRow} tap-target`}
          key={row.id}
          disabled={!onPick}
          onClick={() => onPick?.(row.id)}
          data-testid={`${testId}-${row.id}`}
          title={onPick ? `查看「${row.label}」物品` : row.label}
        >
          <span className={`adm-bars__label ${styles.barsLabel}`}>
            <i className={`adm-bars__dot ${styles.barsDot}`} aria-hidden="true" />
            <span className="u-clamp-1" title={row.label}>
              {row.label}
            </span>
          </span>
          <span className={`adm-bars__track ${styles.barsTrack}`} aria-hidden="true">
            <span className={`adm-bars__fill ${styles.barsFill}`} style={{ width: `${row.percent}%` }} />
          </span>
          <span className={`adm-bars__value ${styles.barsValue}`}>
            <b>{row.count}</b>
            <em>{row.shareText}</em>
          </span>
        </button>
      ))}
    </div>
  );
}

/** 总览视图（路由默认导出）。 */
export function OverviewView() {
  const navigate = useNavigate();
  const stats = useAdminStatsQuery();
  const recent = useAdminItemsQuery({ ...RECENT_ITEMS_QUERY });

  const data = stats.data;
  const kpis = useMemo(() => (data ? buildOverviewKpis(data) : []), [data]);
  const rooms = useMemo(() => (data ? buildRoomDistribution(data) : []), [data]);
  const categories = useMemo(() => (data ? buildCategoryDistribution(data) : { rows: [], otherCount: 0, totalCategories: 0 }), [data]);
  const model = useMemo(() => (data ? buildModelSummary(data) : null), [data]);
  const storage = useMemo(() => (data ? buildStorageSummary(data) : null), [data]);
  const lowStock = data ? lowStockRows(data) : [];
  const expiring = data ? expiringRows(data) : [];
  const recentItems = recent.data?.pages[0]?.items ?? [];

  if (stats.isPending) {
    return (
      <div className="adm-view adm-overview" data-testid="admin-view-overview" aria-busy="true">
        <div className="adm-kpis" data-testid="admin-skeleton">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className={`adm-panel adm-kpi ${styles.kpi}`} key={`kpi-skeleton-${index}`}>
              <span className="adm-skeleton adm-skeleton--line" />
              <span className="adm-skeleton adm-skeleton--value" />
            </div>
          ))}
        </div>
        <div className="adm-overview__row">
          <div className="adm-panel"><span className="adm-skeleton adm-skeleton--block" /></div>
          <div className="adm-panel"><span className="adm-skeleton adm-skeleton--block" /></div>
        </div>
      </div>
    );
  }

  if (stats.isError || !data) {
    return (
      <div className="adm-view adm-overview" data-testid="admin-view-overview">
        <div className="adm-error" role="alert" data-testid="admin-error">
          <strong>加载失败</strong>
          <p className="adm-hint">{describeAdminError(stats.error)}</p>
          <Button variant="ghost" size="sm" onClick={() => void stats.refetch()}>
            重试
          </Button>
        </div>
      </div>
    );
  }

  if (isOverviewEmpty(data)) {
    return (
      <div className="adm-view adm-overview" data-testid="admin-view-overview">
        <div className="adm-panel adm-overview__empty" data-testid="admin-overview-empty">
          <EmptyState
            icon="box"
            title="家里还没有收纳空间"
            caption="先建立房间与柜子，再录入物品；管理台负责管理与检视，录入在客户端完成。"
          />
          <ol className={`adm-overview__steps ${styles.steps}`}>
            <li>
              <b>1 · 建立房间与柜子</b>
              <Button variant="ghost" size="sm" onClick={() => navigate("/admin/cabinets")}>
                去柜子视图
              </Button>
            </li>
            <li>
              <b>2 · 在客户端添加物品</b>
              <span className="adm-hint">手机端「添加物品」支持扫码与拍照录入。</span>
            </li>
            <li>
              <b>3 · 回到总览查看分布</b>
              <span className="adm-hint">物品入库后，KPI 与分布会自动更新。</span>
            </li>
          </ol>
        </div>
      </div>
    );
  }

  return (
    <div className="adm-view adm-overview" data-testid="admin-view-overview">
      <section className="adm-kpis" aria-label="家庭指标">
        {kpis.map((kpi) => (
          <button
            type="button"
            className={`adm-panel adm-kpi ${styles.kpi}`}
            key={kpi.id}
            onClick={() => navigate(kpi.target)}
            data-testid={`admin-overview-kpi-${kpi.id}`}
            title={`查看${kpi.label}`}
          >
            <span className="adm-kpi__top">
              <span className={styles.kpiLabel}>{kpi.label}</span>
              <span className={kpiIconClass(kpi.tone)} aria-hidden="true">
                <Icon name={kpi.icon} size={15} strokeWidth={1.9} />
              </span>
            </span>
            <span className={`adm-kpi__value ${styles.kpiValue}`}>
              {kpi.value}
              <em>{kpi.unit}</em>
            </span>
            <span className={`${styles.kpiHint} u-clamp-2`} title={kpi.hint}>{kpi.hint}</span>
          </button>
        ))}
      </section>

      <div className="adm-overview__row">
        <section className="adm-panel" data-testid="admin-overview-rooms">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">按房间分布</h2>
            <span className="adm-hint">{rooms.length} 个房间</span>
          </header>
          <DistributionList
            rows={rooms}
            testId="admin-overview-room"
            onPick={(roomId) => navigate(roomTarget(roomId))}
          />
          <p className={`adm-panel__foot ${styles.panelFoot}`}>按物品所在柜体的房间归属统计，点击进入筛选后的物品表。</p>
        </section>

        <section className="adm-panel" data-testid="admin-overview-categories">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">按分类分布</h2>
            <span className="adm-hint">{categories.totalCategories} 个分类</span>
          </header>
          <DistributionList
            rows={categories.rows}
            testId="admin-overview-category"
            onPick={(category) => {
              if (category === "__other__") return;
              navigate(categoryTarget(category));
            }}
          />
          <p className={`adm-panel__foot ${styles.panelFoot}`}>点击任意分类可直接筛选物品表；「其他」不做跳转。</p>
        </section>
      </div>

      <div className="adm-overview__row">
        <section className="adm-panel" data-testid="admin-overview-low-stock">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">低库存与补货</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate("/admin/low-stock")}>
              全部低库存
              <Icon name="chevronRight" size={12} strokeWidth={2.2} />
            </Button>
          </header>
          {lowStock.length === 0 ? (
            <p className="adm-hint" data-testid="admin-overview-low-stock-empty">
              <Icon name="check" size={14} strokeWidth={2.4} /> 所有消耗品都在补货线以上
            </p>
          ) : (
            <div className="adm-minirows">
              {lowStock.map((item) => (
                <button
                  type="button"
                  className={`adm-minirow ${styles.minirow}`}
                  key={item.id}
                  onClick={() => navigate(lowStockHref({ item: item.id }))}
                  data-testid={`admin-overview-low-stock-${item.id}`}
                >
                  <span className="adm-minirow__main">
                    <span className={`adm-minirow__title ${styles.minirowTitle}`}>
                      <i className={`adm-dot ${styles.dot} ${styles.dotWarn}`} aria-hidden="true" />
                      <span className="u-clamp-1" title={item.name}>
                        {item.name}
                      </span>
                    </span>
                    <span className={`${styles.minirowSub} u-clamp-1`} title={item.categoryPath ?? "未分类"}>
                      {item.categoryPath ?? "未分类"}
                    </span>
                  </span>
                  <span className={`adm-minirow__meta ${styles.minirowMeta}`}>{lowStockQuantityText(item)}</span>
                  <span className="badge badge--danger">补货</span>
                </button>
              ))}
            </div>
          )}
          <p className={`adm-panel__foot ${styles.panelFoot}`}>低库存口径与首页提醒、提醒中心一致。</p>
        </section>

        <section className="adm-panel" data-testid="admin-overview-expiring">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">临期</h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate(itemsHref({ filter: "expiring" }))}
            >
              查看临期物品
              <Icon name="chevronRight" size={12} strokeWidth={2.2} />
            </Button>
          </header>
          {expiring.length === 0 ? (
            <p className="adm-hint" data-testid="admin-overview-expiring-empty">
              暂无临期物品。
            </p>
          ) : (
            <div className="adm-minirows">
              {expiring.map((item) => (
                <button
                  type="button"
                  className={`adm-minirow ${styles.minirow}`}
                  key={item.id}
                  onClick={() => navigate(itemsHref({ filter: "expiring", item: item.id }))}
                  data-testid={`admin-overview-expiring-${item.id}`}
                >
                  <span className="adm-minirow__main">
                    <span className={`adm-minirow__title ${styles.minirowTitle}`}>
                      <i className={`adm-dot ${styles.dot} ${styles.dotDanger}`} aria-hidden="true" />
                      {item.name}
                    </span>
                    <span className={styles.minirowSub}>{item.categoryPath ?? "未分类"}</span>
                  </span>
                  <span className={`adm-minirow__meta ${styles.minirowMeta}`}>{lowStockQuantityText(item)}</span>
                </button>
              ))}
            </div>
          )}
          <p className={`adm-panel__foot ${styles.panelFoot}`}>临期按家庭时区自然日计算，详情在物品 Inspector。</p>
        </section>
      </div>

      <div className="adm-overview__row">
        <section className="adm-panel" data-testid="admin-overview-recent">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">最近入库</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate("/admin/items")}>
              全部物品
              <Icon name="chevronRight" size={12} strokeWidth={2.2} />
            </Button>
          </header>
          {recent.isPending && <p className="adm-hint">正在加载最近入库…</p>}
          {recent.isError && (
            <div className="adm-inline-error" role="alert">
              <span>{describeAdminError(recent.error)}</span>
              <Button variant="ghost" size="sm" onClick={() => void recent.refetch()}>
                重试
              </Button>
            </div>
          )}
          {!recent.isPending && !recent.isError && recentItems.length === 0 && (
            <p className="adm-hint">还没有入库记录。</p>
          )}
          <div className="adm-minirows">
            {recentItems.map((item) => (
              <button
                type="button"
                className={`adm-minirow ${styles.minirow}`}
                key={item.id}
                onClick={() => navigate(itemsHref({ item: item.id }))}
                data-testid={`admin-overview-recent-${item.id}`}
              >
                <span className="adm-minirow__main">
                  <span className={`adm-minirow__title ${styles.minirowTitle} u-clamp-1`} title={item.name}>
                    {item.name}
                  </span>
                  <span className={`${styles.minirowSub} u-clamp-1`} title={item.categoryPath ?? "未分类"}>
                    {item.categoryPath ?? "未分类"}
                  </span>
                </span>
                <span className={`adm-minirow__meta ${styles.minirowMeta}`}>{item.quantity} {item.unit}</span>
              </button>
            ))}
          </div>
          <p className={`adm-panel__foot ${styles.panelFoot}`}>按创建时间倒序，最多 5 件。</p>
        </section>

        <section className="adm-panel" data-testid="admin-overview-model">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">模型覆盖</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate("/admin/models")}>
              模型工作室
              <Icon name="chevronRight" size={12} strokeWidth={2.2} />
            </Button>
          </header>
          {model && (
            <dl className={`adm-defs ${styles.defs}`}>
              <div>
                <dt>模型条目</dt>
                <dd>{model.entries}</dd>
              </div>
              <div>
                <dt>已发布</dt>
                <dd>{model.publishedCount}</dd>
              </div>
              <div>
                <dt>占位比例</dt>
                <dd>{model.placeholderRateText}</dd>
              </div>
              <div>
                <dt>覆盖率</dt>
                <dd>{model.coverageText}</dd>
              </div>
            </dl>
          )}
          <p className={`adm-panel__foot ${styles.panelFoot}`}>覆盖率为服务端派生指标；审查与回滚在模型工作室完成。</p>
        </section>

        <section className="adm-panel" data-testid="admin-overview-storage">
          <header className="adm-panel__head">
            <h2 className="adm-panel__title">存储</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate("/admin/ops/storage")}>
              详情
              <Icon name="chevronRight" size={12} strokeWidth={2.2} />
            </Button>
          </header>
          {storage && (
            <dl className={`adm-defs ${styles.defs}`}>
              <div>
                <dt>媒体占用</dt>
                <dd>{storage.mediaBytesText}</dd>
              </div>
              <div>
                <dt>文件数</dt>
                <dd>{storage.fileCount}</dd>
              </div>
              <div>
                <dt>磁盘水位</dt>
                <dd>{storage.diskUsedText}</dd>
              </div>
            </dl>
          )}
          <p className={`adm-panel__foot ${styles.panelFoot}`}>存储为只读指标，不提供清理入口。</p>
        </section>
      </div>

      <p className="adm-footnote" data-testid="admin-overview-generated-at">
        <Icon name="clock" size={13} strokeWidth={2} />
        统计生成时间：{generatedAtText(data.updatedAt)}
      </p>
    </div>
  );
}

export default OverviewView;
