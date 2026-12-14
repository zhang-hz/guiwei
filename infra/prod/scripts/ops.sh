#!/usr/bin/env bash
# 归位 GUIWEI 宿主 ops 单一入口。
#
# 职责：解析全局环境选择与固定命令表，按白名单校验参数，把公开命令分派到内部实现；
# `release`/`rollback-site` 只作为内部原语由 deploy/rollback 调用，不再单独公开。
#
# 边界：不做具体运维流程、不构建、不直接操作 Docker/数据库；不解析业务参数之外的
# 任意 shell 字符串；不接受任意路径、Compose 文件或环境变量覆盖目标环境。
#
# 依赖方向：`_env.sh`（环境身份）→ 本文件（分派）→ `_lib.sh` 与具体命令脚本；
# 本文件只在 test 分发时解析 Node，不导入仓库业务源码。
#
# 关键不变量：
# - 公开命令固定为 11 个核心命令 + 补充子命令（`cdn`/`maintenance`/`account`/`labels-backfill`/`db-repair`/`library`（`model-library` 别名）/`release fetch`）；`ci` 是构建兜底，`agent` 仅 systemd 内部；
# - 未知命令、未知参数、缺必填参数一律退出 2，并输出对应帮助；
# - `--help`/`help <命令>` 无副作用，不解析环境、不要求 root；
# - 环境选择必须在命令之前显式给出，或由 `OPS_ENV`/本机标识提供；无法确定即拒绝；
# - 写命令在解析后、写前要求生产宿主身份（`runtime_env_write` → `ops_env_require_production_identity`）：
#   production 缺少宿主 values 身份时退出 3；只读命令保留占位默认，只用于本地/测试；
# - 退出码：0 成功、1 运行失败、2 参数/用法、3 环境/权限/锁拒绝、4 能力未就绪/依赖缺失。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_env.sh
source "$SCRIPT_DIR/_env.sh"

OPS_VERSION="2.0.0"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

usage() {
  cat <<'EOF'
用法：ops [--env dev|production] <命令> [参数]

环境（全局参数，必须位于命令之前）：
  --env dev|production   显式选择目标环境。未给出时依次读取 OPS_ENV 与
                         /etc/example/ops-env（由 bootstrap 安装）；无法确定即拒绝执行，
                         不根据主机名、目录或 Compose 项目猜测。

公开运维命令（11）：
  bootstrap [--check] [--pre-deploy]
                                      初始化/校验宿主目录、环境标识、入口、单元与队列（幂等）；
                                      --pre-deploy 只做初始化，不要求运行面就绪
  doctor [--json]                     宿主自检；有失败项退出 1
  status [--json]                     聚合状态并原子写 ops/status.json
  backup [--label L] [--no-prune]     全量备份：OSS 启用环境写 OSS；dev 写隔离本地归档
  backup lifecycle --status|--apply   OSS 备份生命周期（30 天保留）只读核对/幂等应用
  verify [--backup-id ID]             校验最近或指定备份（OSS 远端 / dev 本地归档）
  drill --latest|--backup-id ID --yes [--keep] [--timeout N]
                                      恢复演练：OSS 解冻下载或 dev 一次性隔离实例（CLI-only）
  restore --from-oss|--from-local [--date latest|ID] --target isolated|production --yes [--allow-production] [--release-tag TAG]
                                      恢复；dev 仅 --from-local 隔离预演，生产覆盖需 --allow-production
  deploy --release TAG [--dry-run] [--initial] [--fresh-db --backup-id ID --confirm-fresh-db]
         [--fetch [--mirror URL]]
                                      部署入口：校验产物→备份→迁移→单槽替换→健康检查；
                                      --initial 用于空白主机首次基线（无回滚点，失败不回滚）；
                                      --fetch 在本地暂存缺失时经 `release fetch` 下载并校验
                                      （不静默联网）；--mirror 指定镜像基址（仅与 --fetch 组合）
  rollback --release TAG [--site-version V] [--with-control-plane] [--dry-run]
           | --site-only [--site-version V] | --list
                                      回退镜像与站点版本（默认保留当前控制面）；不回退数据库
  gc [--dry-run] [--bundles] [--images] [--keep N] [--days D]
                                      按保留策略清理站点版本、发布产物（bundle/镜像）、
                                      历史与过程目录
  test --profile <fast|ci|preview|db|render|e2e|docs|release> [--scope 路径] [--json]
       | --list | --explain --profile <name>
                                      唯一测试入口；参数原样透传测试编排器

公开能力（补充子命令，与核心命令共用入口/白名单/审计）：
  maintenance pause|resume|status    受控维护态：停/启 api/worker（保留 postgres/renderer）
  release fetch <tag> [--mirror URL][--source-order github,mirror|mirror,github][--json]
                                      从 GitHub Release 或镜像下载六资产与校验文件，复算摘要、
                                      校验元数据后原子暂存到 releases/<tag>/；不部署
  cdn status|verify|cert-status|set-origin|set-cache|cert-issue|cert-deploy|cert-renew
  cdn refresh <url...>                CDN 状态、源站、缓存、证书检查与资源刷新；不改 DNS
  labels-backfill [--dry-run] | --apply --yes [--source deploy_backfill|rollback_backfill]
                  [--json] [--batch-limit N]
                                      部署/回滚切换窗口补码：dry-run 只读报告候选数/合法待补码数；
                                      apply 要求维护态 paused，按批（≤5000/批，每批单事务）补码并写审计（幂等）
  db-repair [--dry-run] | --apply --yes [--target all|file-refs,lifecycle] [--json]
                                      既有数据漂移受控修复：dry-run 只读报告 pending；
                                      apply 要求维护态 paused 且存在 72h 内已校验备份，幂等+审计
  account grant --login-id ID --reason TEXT --yes [--ttl-minutes N]
  account rename --login-id OLD --new-login-id NEW --reason TEXT --yes
                                      账号 break-glass：签发一次性恢复令牌（仅 root 终端）；
                                      或运维修正用户名；均写审计
  library export [--out DIR]          导出当前系统集发行物（release.json + assets/<sha256>.bin）
  library import stage|preview --artifact <ref>
                                      暂存发行物资产 / 只读 dry-run（目录、.tar.gz 或 oss://）
  library import apply --artifact <ref> --plan-digest <d> --yes
                                      按计划摘要全量替换目标系统集（破坏性；no-op 不写数据）
  library status                      只读发行链状态（RuntimeProfile、目录版本、当前发行摘要）
  library profile preflight --target-profile <p>
                                      只读 RuntimeProfile 升级计划（映射/缺口/planDigest）
  library profile cutover --target-profile <p> --plan-digest <d> --yes
                                      原子切换 RuntimeProfile、当前指针与物品绑定
  model-library ...                   library 的等价别名
  ci [--release-id ID] [--allow-dirty] [--asset-base-url URL]
                                      本地 release bundle 构建兜底（GitHub 不可用时使用）；
                                      不推送 registry、不部署；不是测试入口
  preview build|deploy|seed|status    开发环境预览 CI/部署（仅 dev）：同源站点 bundle 构建、
                                      站点级切换（不碰镜像/DB/生产控制面）与固定测试账号/演示数据播种

站点版本安装/切换已内部化：由 deploy/rollback 调用，不单独公开，也不出现在本帮助。

退出码：0 成功；1 运行失败；2 参数/用法错误；3 环境/权限/锁拒绝；4 能力未就绪/依赖缺失。

示例：
  ops --env dev status --json
  ops doctor --json
  ops test --profile fast
  ops deploy --release v1.0.0
  ops rollback --release v1.0.0 --site-version <site-version>
  ops cdn status
EOF
}

help_bootstrap() {
  cat <<'EOF'
用法：ops bootstrap [--check] [--pre-deploy]

安装或校验宿主目录、环境标识、权限、ops 入口、systemd 单元与操作队列目录；幂等。
  --check        只检查，不修改；存在失败项时退出 1
  --pre-deploy   只做初始化，不要求运行面就绪：production 缺少 deploy.env 与必需 secrets
                 文件降为 WARN；跳过末尾 doctor（summary 的 doctorResult=skipped）
  --check 与 --pre-deploy 互斥。
退出码：0 成功；1 失败项；2 用法；3 环境/权限拒绝
EOF
}

help_doctor() {
  cat <<'EOF'
用法：ops doctor [--json]

只读自检：目录与权限、入口链接、secrets 权限、容器、单元、磁盘、OSS 与状态新鲜度；
CDN 证书摘要由 `ops status` 汇总，doctor 不检查源站/入口证书。
  --json    输出机器可读结果
退出码：0 全通过（可含告警）；1 存在失败项；2 用法；3 环境/权限拒绝
EOF
}

help_status() {
  cat <<'EOF'
用法：ops status [--json]

聚合运行、备份、发布、容量、CDN 证书与队列摘要，原子写 ops/status.json（管理台只读数据源）。
  --json    输出快照 JSON
退出码：0 成功；1 生成失败；2 用法；3 环境/权限拒绝
EOF
}

help_backup() {
  cat <<'EOF'
用法：ops backup [--label L] [--no-prune]
      ops backup lifecycle --status [--json]
      ops backup lifecycle --apply [--dry-run]

OSS 全量备份（数据库 + 媒体）：生成独占 backup-id、上传、远端逐对象对账、清理本地过程目录。
未启用 OSS 的 dev 改为写 `$ROOT/backups-local/<UTC>-<label>/` 隔离归档并自校验；manifest
标注 `authority=local-archive-deviation`，不构成生产 OSS 权威备份。
  --label L    备份标签（字母/数字/._-），默认 manual
  --no-prune   本次不清理超过保留期的备份（OSS 或本地归档）

lifecycle 子命令管理 OSS bucket 的备份保留规则（30 天；只做过期，不删除现有对象）：
  --status     查询并核对受管规则；缺失/漂移/冲突退出 4
  --apply      幂等写入受管规则并回读核对；--dry-run 只输出计划
退出码：0 成功；1 备份/校验失败；2 用法；3 环境/权限/锁拒绝；4 OSS/依赖/规则不可用
EOF
}

help_verify() {
  cat <<'EOF'
用法：ops verify [--backup-id ID]

校验最近一次备份的对象、大小与摘要；不解冻、不下载大文件。
  --backup-id ID  指定备份目录名；省略时校验最近备份（dev 为隔离本地归档）
退出码：0 通过；1 校验失败；2 用法；3 环境/权限拒绝；4 指定/最近备份不存在或能力未就绪
EOF
}

help_drill() {
  cat <<'EOF'
用法：ops drill --latest|--backup-id ID --yes [--keep] [--timeout N]

从 OSS 解冻下载最近或指定备份，执行隔离库恢复、计数与媒体对账，记录 RTO/RPO。
dev 未启用 OSS 时对隔离本地归档启动一次性 PostgreSQL 实例，恢复后立即清理，不改动 live 库。
  --latest           使用最近一次备份
  --backup-id ID     指定备份目录名
  --yes              显式确认（必需）
  --keep             保留下载目录/隔离实例供检查
  --timeout N        等待上限秒数，默认 900
退出码：0 成功；1 失败；2 用法；3 环境/权限/锁拒绝；4 备份/依赖不可用
EOF
}

help_restore() {
  cat <<'EOF'
用法：ops restore --from-oss|--from-local [--date latest|ID] --target isolated|production --yes [--allow-production] [--release-tag TAG]

OSS 环境解冻、下载、复算 SHA256SUMS 后恢复；dev 只允许 `--from-local --target isolated`
在一次性实例中做隔离预演，拒绝覆盖 live 数据库。生产覆盖需额外确认。
  --from-oss          从 OSS 恢复（生产唯一来源）
  --from-local        从隔离本地归档恢复（仅 dev，且仅 isolated）
  --date latest|ID    备份目录名，默认 latest
  --target T          isolated 或 production（必需）
  --release-tag TAG   生产恢复后启动的应用 release；省略时取备份 metadata.env 的
                      image_tag（要求其迁移最新版本与备份 schema 一致）
  --yes               显式确认（必需）
  --allow-production  生产覆盖的额外确认（production 必需）
生产恢复前先 pause 维护态并生成安全点备份；成功后 resolved，失败保持 paused 并记录 lastError。
退出码：0 成功；1 失败（维护态保持）；2 用法；3 环境/权限拒绝；4 OSS/备份/依赖不可用
EOF
}

help_deploy() {
  cat <<'EOF'
用法：ops deploy --release TAG [--dry-run]
       ops deploy --release TAG --initial [--dry-run]
       ops deploy --release TAG --fresh-db --backup-id ID --confirm-fresh-db [--dry-run]
       ops deploy --release TAG --fetch [--mirror URL]

部署入口：校验 release bundle → 部署前备份（initial 跳过）→ 控制面安装/校验 → 站点版本安装 →
数据库迁移 → 单槽替换 → 健康检查 → 站点 current 切换 → 写部署历史；失败恢复旧控制面并自动
回滚镜像与站点（schema 不回滚）。initial 用于空白主机首次基线，没有回滚点，失败不自动回滚。
  --release TAG        发布 tag 或本地 bundle 标识（来源：<根目录>/releases/<TAG>）
  --dry-run            只做预检：校验 bundle、目标环境、运行状态、迁移版本与 fresh/initial 计划；
                       不写状态、不加载镜像、不重启容器
  --initial            空白主机首次基线：要求 bundle 含 control-plane 与 seed；启动 postgres →
                       重建空 schema → bundle 迁移 + minimal seed → 控制面/站点/镜像/健康/切站点；
                       与 --fresh-db、--backup-id、--confirm-fresh-db 互斥。只读预检拒绝已有运行面
                       （site/current、site/releases、本项目容器、postgres 数据目录、api 端口）；
                       失败不自动回滚（无回滚点），保留已安装控制面/容器/数据卷并输出
                       OPS_DEPLOY_INITIAL_FAILED=1；成功后生成一次基线备份（dev 隔离本地归档 /
                       production OSS），失败只 WARN
  --fresh-db           受控重建：停 api/worker → 仅重建 guiwei 库 public schema → 按 bundle
                       迁移 → minimal seed → 恢复/替换应用 → 健康与站点切换；不删卷/容器
  --backup-id ID       fresh 必需：最近一次全量备份 ID（须已 verify 且在 RPO 内）
  --confirm-fresh-db   fresh 必需：显式确认将重建目标数据库 schema
  --fetch              显式允许在暂存缺失时下载 Release 资产；不给出时绝不联网
  --mirror URL         与 --fetch 组合的镜像资产基址（环境变量 GUIWEI_RELEASE_MIRROR 亦可）
退出码：0 成功；1 运行/健康门禁失败（普通/fresh 已自动回滚；initial 保留现场，不自动回滚）；
        2 用法；3 环境/权限/锁拒绝或 --initial 发现已有运行面；4 产物/依赖/备份/回滚点不可用
        （不伪造成功）
EOF
}

help_release() {
  cat <<'EOF'
用法：ops release fetch <tag> [--mirror URL] [--source-order ORDER] [--github-base URL] [--json]
       ops release fetch --tag <tag> ...

从 GitHub Release 或镜像下载六资产、SHA256SUMS、build-info.json 与 release.json，复算
SHA-256、校验资产齐全/commit/tag/dirty=false/资产清单/控制面与 seed 清单，全部通过后原子
暂存到 `<根目录>/releases/<tag>/` 并写 fetch.json；失败零残留，不部署、不构建。
  <tag>                发布 tag（如 v0.8.0）
  --mirror URL         镜像资产基址（`<base>/<tag>/<asset>`，支持 {tag}/{asset} 占位；可重复）
  --source-order ORDER 来源顺序：github,mirror（默认）或 mirror,github；仅镜像可写 mirror
  --github-base URL    覆盖 GitHub Release 资产基址（默认公共仓库）
  --json               输出机器可读摘要
来源优先级：显式 --mirror > GUIWEI_RELEASE_MIRROR > RELEASE_MIRROR > 默认 GitHub；
来源顺序：显式 --source-order > GUIWEI_RELEASE_SOURCE_ORDER > 默认（有镜像时 GitHub 优先）。
私有镜像只读令牌只从 GUIWEI_RELEASE_MIRROR_TOKEN 读取，不进入参数、日志或 fetch.json。
已存在且预检通过的暂存目录直接复用，不覆盖；冲突时退出 4。
退出码：0 成功；1 运行失败；2 用法；3 环境/权限；4 来源/资产/校验不可用
EOF
}

help_maintenance() {
  cat <<'EOF'
用法：ops maintenance pause [--reason R]
       ops maintenance resume
       ops maintenance status [--json]

受控维护态入口：暂停/恢复应用写入，保留 postgres/renderer；用于受控数据库重建与
故障处置。pause 与 resume 共享变更锁并写审计；幂等，重复执行不重复停/启。
  pause    停止 api/worker，写 ops/maintenance.json（state=paused）
  resume   按 deploy.env 当前镜像启动 api/worker；schema 重建后镜像迁移版本必须与数据库
           版本一致，否则拒绝启动并提示重跑 fresh deploy 或 ops restore
  status   只读输出维护态与容器状态
  --reason R    pause 的原因标签（字母/数字/._-，默认 manual）
  --json        status 的机器可读输出
退出码：0 成功；1 运行/健康失败（保持安全维护态）；2 用法；3 环境/权限/锁拒绝；
        4 依赖/镜像/schema 不兼容（不启动）
EOF
}

help_labels_backfill() {
  cat <<'GUIDE_EOF'
用法：ops labels-backfill [--dry-run] [--json] [--batch-limit N]
      ops labels-backfill --apply --yes [--source deploy_backfill|rollback_backfill] [--json] [--batch-limit N]

部署/回滚切换窗口补码入口：为无绑定历史的物品/收纳盒补发标签码（安装态
`app/infra/prod/sql/repair/backfill_label_codes.sql`，dev 缺安装态时回退仓库）。
  --dry-run     默认；只读统计候选数与合法待用户补码数（输出 BACKFILL_SUMMARY）
  --apply       写数据库：必须同时给 --yes，且维护态为 paused；按批补码，每批单事务，
                失败批整批回滚（已提交批次可安全重跑，幂等）
  --source      deploy_backfill（默认）或 rollback_backfill，写入审计 summary.source
  --batch-limit 单批候选上限（1..5000，默认 5000；调小用于演练/容量验证）
  --json        机器可读输出
候选口径：只有「无任何绑定历史」的实体需要补码；有绑定历史但当前无开放绑定的实体
（retired/转移后的原实体）是合法状态，不自动补码，只以 needs_code_skipped 计数提示。
要求：先迁移到 0028（无 public.codes 时拒绝执行）；apply 期间持有 labels-backfill 变更锁。
退出码：0 成功；1 运行失败；2 用法；3 环境/权限/锁/维护态拒绝；4 依赖（SQL/schema）未就绪。
GUIDE_EOF
}

help_db_repair() {
  cat <<'GUIDE_EOF'
用法：ops db-repair [--dry-run] [--target all|file-refs,lifecycle] [--json]
      ops db-repair --apply --yes [--target ...] [--json]

既有数据漂移的受控修复入口（安装态 `app/infra/prod/sql/repair/repair_*.sql`，dev 缺安装态
时回退仓库）。目标：
  file-refs  删除归属行已不存在的 file_refs 悬空引用（文件本体由媒体 GC 回收）
  lifecycle  删除超过保留期的有界数据与历史记录（与 reconcile 04_lifecycle.sql 同口径）
  --dry-run   默认；只读报告各 check pending 数量（输出 REPAIR_SUMMARY）
  --apply     写数据库：必须同时给 --yes，且维护态 paused、存在 72h 内已校验备份；
              每批单事务、循环到 deleted=0，结束后复跑只读预检要求 pending=0
  --target    目标集合（默认 all）
  --json      机器可读输出
审计：SQL 写 audit_logs(action='ops.data_repair')；宿主写 ops audit。
退出码：0 成功；1 运行失败；2 用法；3 环境/权限/锁/维护态/备份拒绝；4 依赖（SQL/schema）未就绪。
GUIDE_EOF
}

help_rollback() {
  cat <<'EOF'
用法：ops rollback --release TAG [--site-version V] [--with-control-plane] [--dry-run]
       ops rollback --site-only [--site-version V] [--dry-run]
       ops rollback --list

回退应用镜像与站点版本，不回退数据库。默认**保留当前控制面**，避免把控制面降级到旧
实现而阻断后续 `ops deploy`；只有显式 `--with-control-plane` 才安装目标 release 的控制面。
  --release TAG       回退目标 release（镜像 tag；缺失时从保留 bundle 加载）
  --site-version V    站点版本；省略时取站点清单的 previous
  --site-only         只回退站点版本（不重启容器、不触碰控制面/镜像与数据库）
  --with-control-plane 显式整包回退控制面；目标 revision 低于已安装版本或缺少能力时拒绝（退出 4）
  --dry-run           只校验目标、可回滚性与 schema 兼容性，不改变运行面；打印控制面动作
  --list              列出可回滚镜像、bundle 与站点版本（只读）

schema 前向门禁：目标镜像的迁移最新版本必须等于数据库当前版本；旧应用不支持当前
schema 时拒绝回滚（退出 4）并保持当前版本运行，不执行“试试看”的切换。
退出码：0 成功；1 回滚/健康检查失败（已前向恢复）；2 用法；3 环境/权限/锁拒绝；
        4 回滚点/镜像/控制面版本不可用或不兼容
EOF
}

help_gc() {
  cat <<'EOF'
用法：ops gc [--dry-run] [--bundles] [--images] [--keep N] [--days D]
             [--previous-grace-hours H]

按保留策略清理站点版本、失效链接、中断 staging、运维历史与过程目录；显式开启时同时
清理保留窗口外的 release bundle 与 release 镜像 tag。清理期间持 `.gc.lock`；其它变更
（部署/回滚/恢复/备份/演练/维护）进行中时跳过清理并以 0 退出。

  --dry-run               只输出计划，不删除、不写状态/审计
  --bundles               清理 releases/ 下保留窗口外的 release bundle
  --images                清理保留窗口外的 guiwei/{api,worker,renderer} release 镜像 tag
  --keep N                额外保留最近 N 个 release（默认 1，即只保留 current）
  --days D                未成功部署的失败/实验产物保留天数（默认 7；先到者删）
  --previous-grace-hours H
                           current 发布后 previous 的保留宽限小时数（默认 24）

保护集合（fail-closed）：current、keep 指定的最近 release、宽限期内的 previous、
宽限期内新产生的产物、未成功部署且未满 days 天的产物、运行中/Created 容器引用的镜像、
无法证明归属的镜像 tag；清单缺失或无 current 时拒绝清理。不删除站点 current/previous
目录、acme-webroot、数据库、媒体、证书、secrets、OSS 备份与基础镜像。
退出码：0 成功或跳过；1 部分删除失败；2 用法；3 环境/权限/锁拒绝；4 依赖缺失
EOF
}

help_test() {
  cat <<'EOF'
用法：
  ops test --profile <fast|ci|preview|db|render|e2e|docs|release> [--scope <path>] [--json]
  ops test --list
  ops test --explain --profile <name>
  ops test --help

唯一测试入口；命令、锁、超时、报告与 profile 契约由 scripts/ci/ops-test.mjs 实现，
本入口只做 Node 运行时解析与参数透传。
退出码：0 通过；1 失败；2 参数/profile 非法；3 本机已有运行；4 profile 含未就绪适配器
EOF
}

help_cdn() {
  cat <<'EOF'
用法：ops cdn <动作> [参数]

  status                     查询 CDN 域名、源站与域名状态；dev 输出本地配置/能力摘要
  verify                     比对 CDN 与源站的站点资源摘要、CORS 与缓存头；dev 做本地模拟校验
  cert-status                只读检查证书有效期与自动续期状态（不强制续期）
  set-origin                 回源改为 HTTPS:443，回源 Host/SNI 成组更新
  set-cache                  按路径设置缓存 TTL（/assets/* 与 /api/v1/cdn/* 一年 immutable）
  cert-issue                 申请并安装 CDN 证书
  cert-deploy                上传并启用证书
  cert-renew                 续期并重新部署证书（生产；dev 返回前置条件）
  refresh <url...>           刷新 CDN 域名下 /assets/ 或 /api/v1/cdn/ 的资源（完整 URL）

约束：不改 DNS、不删除域名；凭据只从 root-only secrets 读取，不打印。
refresh 只接受 https://<CDN 域名>/assets/ 与 /api/v1/cdn/ 下的资源 URL；其它路径、空白、
上跳片段、query/fragment 按用法错误拒绝。
dev 未启用 CDN/无凭据时，只读动作返回本地模拟摘要并以 exit 0 标明未验证生产；配置变更
返回 exit 4 前置条件，不伪造生产成功。生产 CDN 状态/凭据在 Step 3 验证。
退出码：0 成功；1 失败；2 用法；3 环境/权限拒绝；4 CDN 未配置/凭据或依赖不可用
EOF
}

help_account() {
  cat <<'EOF'
用法：ops account grant --login-id ID --reason TEXT --yes [--ttl-minutes N]
       ops account rename --login-id OLD --new-login-id NEW --reason TEXT --yes

仅宿主 root / 受控终端：签发一次性恢复令牌（grant）或运维修正用户名（rename）。
  --login-id ID       用户名（实例内唯一；不是显示名）
  --reason TEXT       离线核实身份的依据（≥8 字符，写入审计）
  --yes               显式确认（未提供时拒绝签发）
  --ttl-minutes N     有效期 1–60 分钟，默认 15（仅 grant）
  --new-login-id NEW  新用户名（仅 rename；用户自助不可修改）

令牌只在当前终端显示一次，数据库只保存 SHA-256 摘要；兑换入口为站点的
`POST /auth/recovery/ops/consume`（用户输入令牌 + 新密码 + 可选新 Passkey）。
兑换成功后该账号全部旧会话被吊销。需 0.8.2+ 镜像与迁移 0025；不提供 Web 管理台。
退出码：0 成功；1 运行失败；2 用法；3 环境/权限拒绝
EOF
}

help_model_library() {
  cat <<'HELPDOC'
用法：ops [--env dev|production] library|model-library <子命令> [参数]

模型库发行链与 RuntimeProfile 宿主入口：以目标环境 secrets 组装 DATABASE_URL/MEDIA_ROOT/
OPS_OPERATOR_ID/OPS_LIBRARY_ARTIFACT_DIR 后调用宿主 CLI（apps/cli model-library），不写 SQL。
发行物是「当前系统集」的全量替换文档，没有发行记录、历史、合并或回滚。

  export [--out DIR]
        导出当前环境全部已发布系统模型当前集为发行物目录（release.json + assets/<sha256>.bin）；
        --out 覆盖输出目录（默认 $ROOT/ops/library-artifacts）。输出 manifestDigest。

  import stage --artifact <dir|tar.gz|oss://...>
        逐字节校验并把发行物资产暂存到目标媒体存储（不写模型库表；幂等）。
  import preview --artifact <dir|tar.gz|oss://...>
        只读 dry-run：输出新增/更新/移除/冲突清单与 import planDigest；有冲突退出 1。
  import apply --artifact <ref> --plan-digest <d> --yes
        先暂存资产，再按 preview 返回的计划摘要整包应用（全量替换、单事务、no-op 不写数据）。
        目标独有系统模型（含本地草稿）会被硬删除；仍有物品绑定或活跃 target/run 时整包失败。
        apply 是破坏性操作，执行前必须完成备份与 Lead 确认。

  status
        只读发行链状态：当前 RuntimeProfile、catalog_version、current_release_digest 与模型计数。

  profile preflight --target-profile <p>
        只读输出 revision 映射、缺口、待迁移绑定数与 profile planDigest；有缺口退出 1。
  profile cutover --target-profile <p> --plan-digest <d> --yes
        重新 preflight 校验摘要一致后，单事务切换 RuntimeProfile、当前指针与物品绑定；
        失败整体回滚；目标值等于当前值时 no-op。无回退入口。

约束：要求 root 与已解析目标环境；宿主 CLI 必须存在于 $APP/apps/cli/dist/main.js；
不打印 secrets 值；不执行备份/恢复，不做数据库迁移；oss:// 需 ossutil 与 OSS 凭据。
退出码：0 成功；1 运行失败/对账不通过/有缺口或冲突；2 用法；3 环境/权限拒绝；
        4 能力未就绪（CLI/ossutil/配置缺失或目标环境未启动）
HELPDOC
}

help_preview() {
  cat <<'EOF'
用法：ops preview <build|deploy|seed|status> [参数]

开发环境（dev/.51）专属的预览 CI 与站点部署入口；production 一律拒绝。

  build  [--release-id ID] [--allow-dirty]
         在开发/构建机执行预览门禁（ops test --profile preview）并把同源站点打包为
         .artifacts/preview/<release-id>/（site tar.gz、build-info、SHA256SUMS、门禁报告）
  deploy --release <preview-id> [--bundle <dir>] [--dry-run]
         在 dev 宿主安装并切换预览站点：校验 bundle/同源/入口摘要 → 不切 current 安装 →
         官方站点原语原子切换 → 入口/健康终检；失败自动切回旧站点。不加载镜像、不迁移、
         不改控制面与宿主 Caddy；bundle 目录保留为 current 回滚点
  seed   [--dry-run]
         幂等播种固定预览账号与房间/柜子/收纳盒/物品；账号密码只写 root-only secrets
  status
         只读汇总 current/previous、入口 HTTP 与预览账号/数据计数

约束：release-id 必须为 preview-*（不得带 -cdn）；站点构建不设置 VITE_ASSET_BASE_URL；
与 deploy/rollback 共用 deploy 变更锁，不触碰生产环境。
退出码：0 成功；1 失败；2 用法；3 环境/权限拒绝；4 前置缺失
EOF
}

help_ci() {
  cat <<'EOF'
用法：ops ci [--release-id ID] [--allow-dirty] [--asset-base-url URL] [--source SOURCE]

GitHub 不可用时的构建兜底：在开发/构建机从当前 HEAD 构建本地 release bundle，
输出到 .artifacts/releases/<release-id>/（镜像/站点/迁移包/控制面 tar.gz、SHA256SUMS、
build-info.json、release.json 与 logs/），供 ops deploy --release <id> 消费。
  --release-id ID       自定义标识；默认 local-<HEAD 短提交>，脏树追加 -dirty
  --allow-dirty         显式允许脏工作树构建（元数据记录 dirty=true）
  --asset-base-url URL  站点构建的 VITE_ASSET_BASE_URL（http(s) URL 或 / 开头路径）
  --source SOURCE       构建来源：github-release（仅 Actions + vX.Y.Z + 干净树）或
                        local-fallback（默认）；镜像来源不写入 build-info
约束：默认要求干净工作树；不在 .51/生产构建；不推送 registry、不传输、不部署。
退出码：0 成功；1 构建/校验失败；2 用法；3 工作树/宿主/并发锁拒绝；4 前置缺失
EOF
}

help_agent() {
  cat <<'EOF'
用法：ops agent run

内部命令：消费 ops/queue/requests 下的 opreq_<uuid> 请求，只执行固定 operation：
  backup.start / backup.verify / ops.gc / certificate.renew
仅由 systemd path 触发；校验 schema/时间/白名单，过期或非法请求不执行，结果、历史与审计落盘。
退出码：0 处理完成；1 运行失败；2 用法；3 环境/权限/锁拒绝
EOF
}

help_env_check() {
  cat <<'EOF'
用法：ops [--env dev|production] _env-check [--json]
       [--expect-host H] [--expect-domain D] [--expect-project P]
       [--expect-root R] [--expect-secrets S] [--expect-site S]
       [--expect-app A] [--expect-base-url U]

内部只读命令：加载所选环境配置，校验固定表一致性与本机标识，输出非敏感摘要；
带 --expect-* 时逐项断言，任一不匹配退出 3。不读取 secrets 内容、不修改主机。
EOF
}

# 输出命令帮助；未知命令返回 1（由调用方决定退出码）。
cmd_help() {
  case "${1:-}" in
    bootstrap) help_bootstrap ;;
    doctor) help_doctor ;;
    status) help_status ;;
    backup) help_backup ;;
    verify) help_verify ;;
    drill) help_drill ;;
    restore) help_restore ;;
    deploy) help_deploy ;;
    release) help_release ;;
    maintenance) help_maintenance ;;
    labels-backfill) help_labels_backfill ;;
    db-repair) help_db_repair ;;
    rollback) help_rollback ;;
    gc) help_gc ;;
    test) help_test ;;
    cdn) help_cdn ;;
    ci) help_ci ;;
    preview) help_preview ;;
    account) help_account ;;
    library|model-library) help_model_library ;;
    agent) help_agent ;;
    _env-check) help_env_check ;;
    *) return 1 ;;
  esac
}

# 统一用法错误：错误信息 + 对应帮助（无命令时输出总帮助）到 stderr，退出 2。
usage_error() {
  local message="$1" command="${2:-}"
  printf 'ERROR: %s\n\n' "$message" >&2
  if [ -n "$command" ] && cmd_help "$command" >&2; then
    :
  else
    usage >&2
  fi
  exit "$OPS_EXIT_USAGE"
}

# 校验 flag 白名单：未知参数、位置参数、缺少值、布尔参数带值都按用法错误退出。
# 用法：validate_flags <命令> <允许的参数串> <需要值的参数串> [参数...]
validate_flags() {
  local command="$1" allowed="$2" valued="$3" arg name value has_value
  shift 3
  while [ "$#" -gt 0 ]; do
    arg="$1"
    has_value=0
    case "$arg" in
      --*=*)
        name="${arg%%=*}"
        value="${arg#*=}"
        has_value=1
        ;;
      --*)
        name="$arg"
        ;;
      *)
        usage_error "$command 不接受位置参数：$arg" "$command"
        ;;
    esac
    case " $allowed " in
      *" $name "*) : ;;
      *) usage_error "$command 未知参数：$name" "$command" ;;
    esac
    case " $valued " in
      *" $name "*)
        if [ "$has_value" -eq 1 ]; then
          [ -n "$value" ] || usage_error "$command $name 需要一个值" "$command"
          shift
        else
          [ "$#" -ge 2 ] || usage_error "$command $name 需要一个值" "$command"
          shift 2
        fi
        ;;
      *)
        [ "$has_value" -eq 1 ] && usage_error "$command 参数 $name 不接受值" "$command"
        shift
        ;;
    esac
  done
}

# 读取 flag 的值（支持 --flag V 与 --flag=V）；未出现返回 1。
flag_value() {
  local target="$1" arg
  shift
  while [ "$#" -gt 0 ]; do
    arg="$1"
    case "$arg" in
      "$target"=*) printf '%s' "${arg#*=}"; return 0 ;;
      "$target")
        printf '%s' "${2:-}"
        return 0
        ;;
    esac
    shift
  done
  return 1
}

has_flag() {
  local target="$1" arg
  shift
  for arg in "$@"; do
    [ "$arg" = "$target" ] && return 0
  done
  return 1
}

# `ops cdn refresh` 的 URL 白名单：只接受 CDN 域名下已配置长缓存的资源。
# 站点静态资源与公开媒体/模型资产同属 CDN 分发面，但其它源站路径（含私有媒体路由）
# 不得进入云厂商刷新调用；query/fragment、反斜杠与重复斜杠会改变 CDN 对象身份，
# 空白与 `..` 属于非法输入，全部拒绝。
cdn_refresh_url_allowed() {
  local url="$1" path
  case "$url" in
    "https://$OPS_ENV_CDN_DOMAIN"/*) path="${url#"https://$OPS_ENV_CDN_DOMAIN"}" ;;
    *) return 1 ;;
  esac
  case "$path" in
    /assets/*|/api/v1/cdn/*) : ;;
    *) return 1 ;;
  esac
  case "$path" in
    *[[:space:]]*|*..*|*\\*|*[?]*|*[#]*|*//*|*%2[Ee]*|*%2[Ff]*|*%5[Cc]*) return 1 ;;
  esac
  return 0
}

require_tag() {
  local value="$1" label="$2" command="$3"
  case "$value" in
    ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*)
      usage_error "$label 只允许字母/数字/._-，且以字母或数字开头：$value" "$command"
      ;;
  esac
  [ "${#value}" -le 64 ] || usage_error "$label 过长（最多 64 字符）" "$command"
}

require_backup_id() {
  local value="$1" command="$2"
  printf '%s' "$value" | grep -Eq '^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$' \
    || usage_error "备份目录名不合法（期望 <UTC时间戳>Z[-标签]）：$value" "$command"
}

require_site_version() {
  local value="$1"
  case "$value" in
    ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) usage_error "站点版本只允许字母/数字/._-，且以字母或数字开头：$value" rollback ;;
  esac
  [ "${#value}" -le 128 ] || usage_error "站点版本过长（最多 128 字符）" rollback
}

# 加载 `_lib.sh`（解析环境）并校验 root；只读帮助与 `_env-check` 不走这里。
runtime_env() {
  # shellcheck source=_lib.sh
  source "$SCRIPT_DIR/_lib.sh"
  needs_root
}

# 写命令入口：解析环境后、任何写操作前要求生产宿主身份。
# `runtime_env` 保持只读语义（只解析环境与校验 root），供 doctor/status 等只读命令复用。
runtime_env_write() {
  runtime_env
  ops_env_require_production_identity
}

test_repo_root() { cd "$SCRIPT_DIR/../../.." && pwd; }

# 解析测试入口的 Node：优先 .nvmrc 对应的 nvm 安装，其次 PATH；
# 不读取或修改 nvm 默认版本，避免影响其他 ops 命令。
resolve_test_node() {
  local repo_root="$1" version candidate
  version=$(tr -d '[:space:]' < "$repo_root/.nvmrc" 2>/dev/null || true)
  if [ -n "$version" ]; then
    candidate="${NVM_DIR:-$HOME/.nvm}/versions/node/v$version/bin/node"
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  fi
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  return 1
}

# 全局参数：--env 必须位于命令之前；help/version 不解析环境。
CMD=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env)
      [ "$#" -ge 2 ] && [ -n "$2" ] || usage_error "--env 需要 dev|production"
      if [ -n "${OPS_ENV_SELECTED:-}" ] && [ "$OPS_ENV_SELECTED" != "$2" ]; then
        usage_error "--env 重复且冲突：$OPS_ENV_SELECTED / $2"
      fi
      OPS_ENV_SELECTED="$2"
      export OPS_ENV_SELECTED
      shift 2
      ;;
    --env=*)
      [ -n "${1#*=}" ] || usage_error "--env 需要 dev|production"
      if [ -n "${OPS_ENV_SELECTED:-}" ] && [ "$OPS_ENV_SELECTED" != "${1#*=}" ]; then
        usage_error "--env 重复且冲突：$OPS_ENV_SELECTED / ${1#*=}"
      fi
      OPS_ENV_SELECTED="${1#*=}"
      export OPS_ENV_SELECTED
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    --version|-v)
      echo "guiwei ops $OPS_VERSION"
      exit 0
      ;;
    help)
      shift
      if [ "$#" -eq 0 ]; then
        usage
        exit 0
      fi
      if [ "$1" = "rollback-site" ]; then
        printf 'ERROR: %s 已内部化：由 deploy/rollback 调用，不再作为公开子命令。\n' "$1" >&2
        exit "$OPS_EXIT_USAGE"
      fi
      if cmd_help "$1"; then
        exit 0
      fi
      usage_error "未知命令：$1"
      ;;
    --)
      shift
      [ "$#" -gt 0 ] || usage_error "缺少命令"
      CMD="$1"
      shift
      break
      ;;
    -*)
      usage_error "未知全局参数：$1"
      ;;
    *)
      CMD="$1"
      shift
      break
      ;;
  esac
done
[ -n "$CMD" ] || { usage >&2; exit "$OPS_EXIT_USAGE"; }

# 公开命令的帮助拦截：`ops <命令> --help` 只输出契约，不解析环境、不要求 root。
# `test` 的 profile/参数帮助由测试编排器负责，保持原样透传。
if [ "$CMD" != "test" ]; then
  for arg in "$@"; do
    case "$arg" in
      --help|-h)
        if [ "$CMD" = "rollback-site" ]; then
          printf 'ERROR: %s 已内部化：由 deploy/rollback 调用，不再作为公开子命令。\n' "$CMD" >&2
          exit "$OPS_EXIT_USAGE"
        fi
        if cmd_help "$CMD"; then
          exit 0
        fi
        usage_error "未知命令：$CMD"
        ;;
    esac
  done
fi

case "$CMD" in
  bootstrap)
    validate_flags bootstrap "--check --pre-deploy" "" "$@"
    # 只读检查不要求宿主身份；apply（含 --pre-deploy）在 bootstrap 写任何文件前守卫。
    if has_flag --check "$@"; then
      runtime_env
    else
      runtime_env_write
    fi
    exec bash "$SCRIPT_DIR/ops-bootstrap.sh" "$@"
    ;;
  doctor)
    validate_flags doctor "--json" "" "$@"
    runtime_env
    exec bash "$SCRIPT_DIR/ops-doctor.sh" "$@"
    ;;
  status)
    validate_flags status "--json" "" "$@"
    runtime_env
    mkdir -p "$OPS_DIR"
    bash "$SCRIPT_DIR/ops-cert-status.sh" >/dev/null 2>&1 || true
    if has_flag --json "$@"; then
      python3 "$SCRIPT_DIR/ops-status.py" write --dir "$OPS_DIR" --site "$SITE" --unit-prefix "$UNIT_PREFIX" --env "$OPS_ENV_NAME" --json
    else
      python3 "$SCRIPT_DIR/ops-status.py" write --dir "$OPS_DIR" --site "$SITE" --unit-prefix "$UNIT_PREFIX" --env "$OPS_ENV_NAME"
    fi
    ;;
  backup)
    # 备份生命周期的子命令与全量备份共用入口/环境解析，但参数与实现独立。
    if [ "${1:-}" = "lifecycle" ]; then
      shift
      LC_ACTION="${1:-}"
      [ -n "$LC_ACTION" ] || usage_error "backup lifecycle 需要 --status 或 --apply" backup
      shift || true
      case "$LC_ACTION" in
        --status|status) LC_ACTION=status ;;
        --apply|apply) LC_ACTION=apply ;;
        *) usage_error "backup lifecycle 只支持 --status|--apply" backup ;;
      esac
      validate_flags "backup lifecycle" "--dry-run --json" "" "$@"
      LC_ARGS=("$LC_ACTION")
      if [ "$LC_ACTION" = "status" ]; then
        has_flag --dry-run "$@" && usage_error "--dry-run 只能与 --apply 一起使用" backup
        has_flag --json "$@" && LC_ARGS+=(--json)
      else
        has_flag --json "$@" && usage_error "--json 只能与 --status 一起使用" backup
        has_flag --dry-run "$@" && LC_ARGS+=(--dry-run)
      fi
      # --status 与 --apply --dry-run 都是只读；只有真正写 bucket lifecycle 才要求身份。
      if [ "$LC_ACTION" = "status" ] || has_flag --dry-run "$@"; then
        runtime_env
      else
        runtime_env_write
      fi
      exec bash "$SCRIPT_DIR/ops-backup-lifecycle.sh" "${LC_ARGS[@]}"
    fi
    validate_flags backup "--label --no-prune" "--label" "$@"
    LABEL=$(flag_value --label "$@" || true)
    LABEL="${LABEL:-manual}"
    case "$LABEL" in
      ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) usage_error "--label 只允许字母/数字/._-，且以字母或数字开头" backup ;;
    esac
    runtime_env_write
    exec bash "$SCRIPT_DIR/ops-backup.sh" "$@"
    ;;
  verify)
    validate_flags verify "--backup-id" "--backup-id" "$@"
    BACKUP_ID=$(flag_value --backup-id "$@" || true)
    if [ -n "$BACKUP_ID" ]; then
      require_backup_id "$BACKUP_ID" verify
      runtime_env
      exec bash "$SCRIPT_DIR/ops-verify.sh" --backup-id "$BACKUP_ID"
    fi
    runtime_env
    exec bash "$SCRIPT_DIR/ops-verify.sh"
    ;;
  drill)
    validate_flags drill "--latest --backup-id --yes --keep --timeout" "--backup-id --timeout" "$@"
    BACKUP_ID=$(flag_value --backup-id "$@" || true)
    TIMEOUT=$(flag_value --timeout "$@" || true)
    [ -n "$BACKUP_ID" ] && require_backup_id "$BACKUP_ID" drill
    has_flag --yes "$@" || usage_error "drill 需要显式 --yes" drill
    if has_flag --latest "$@" && [ -n "$BACKUP_ID" ]; then
      usage_error "drill 的 --latest 与 --backup-id 不能同时使用" drill
    fi
    if [ -n "$TIMEOUT" ]; then
      case "$TIMEOUT" in
        ''|*[!0-9]*) usage_error "--timeout 必须是非负整数" drill ;;
      esac
    fi
    DRILL_ARGS=(--yes)
    if [ -n "$BACKUP_ID" ]; then
      DRILL_ARGS+=(--version "$BACKUP_ID")
    else
      DRILL_ARGS+=(--latest)
    fi
    has_flag --keep "$@" && DRILL_ARGS+=(--keep)
    [ -n "$TIMEOUT" ] && DRILL_ARGS+=(--timeout "$TIMEOUT")
    runtime_env_write
    exec bash "$SCRIPT_DIR/ops-drill.sh" "${DRILL_ARGS[@]}"
    ;;
  restore)
    validate_flags restore "--from-oss --from-local --date --target --yes --allow-production --release-tag" "--date --target --release-tag" "$@"
    TARGET=$(flag_value --target "$@" || true)
    DATE=$(flag_value --date "$@" || true)
    RELEASE_TAG=$(flag_value --release-tag "$@" || true)
    FROM_OSS=0
    FROM_LOCAL=0
    has_flag --from-oss "$@" && FROM_OSS=1
    has_flag --from-local "$@" && FROM_LOCAL=1
    [ "$FROM_OSS" -eq 1 ] || [ "$FROM_LOCAL" -eq 1 ] || usage_error "restore 需要 --from-oss 或 --from-local" restore
    [ "$FROM_OSS" -eq 0 ] || [ "$FROM_LOCAL" -eq 0 ] || usage_error "restore 的 --from-oss 与 --from-local 不能同时使用" restore
    has_flag --yes "$@" || usage_error "restore 需要显式 --yes" restore
    case "$TARGET" in
      isolated|production) : ;;
      *) usage_error "--target 必须是 isolated 或 production" restore ;;
    esac
    if [ -n "$RELEASE_TAG" ]; then
      [ "$TARGET" = "production" ] || usage_error "--release-tag 仅用于 --target production" restore
      require_tag "$RELEASE_TAG" "--release-tag" restore
    fi
    if [ -n "$DATE" ] && [ "$DATE" != "latest" ]; then
      case "$DATE" in
        *[!A-Za-z0-9._-]*) usage_error "备份目录名只允许字母/数字/._-" restore ;;
      esac
    fi
    if [ "$TARGET" = "production" ] && ! has_flag --allow-production "$@"; then
      usage_error "生产恢复需要 --allow-production" restore
    fi
    RESTORE_ARGS=(--target "$TARGET" --yes)
    [ "$FROM_OSS" -eq 1 ] && RESTORE_ARGS+=(--from-oss)
    [ "$FROM_LOCAL" -eq 1 ] && RESTORE_ARGS+=(--from-local)
    [ -n "$DATE" ] && RESTORE_ARGS+=(--date "$DATE")
    [ -n "$RELEASE_TAG" ] && RESTORE_ARGS+=(--release-tag "$RELEASE_TAG")
    has_flag --allow-production "$@" && RESTORE_ARGS+=(--allow-production)
    runtime_env_write
    exec bash "$SCRIPT_DIR/ops-restore.sh" "${RESTORE_ARGS[@]}"
    ;;
  release)
    # 发布资产下载/暂存：只接受 `fetch` 子命令；参数白名单与退出码由 release-fetch.py 复核。
    RELEASE_ACTION="${1:-}"
    [ "$RELEASE_ACTION" = "fetch" ] || usage_error "release 只支持 fetch 子命令" release
    shift
    RELEASE_TAG=""
    RELEASE_FETCH_ARGS=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --tag)
          [ "$#" -ge 2 ] && [ -n "$2" ] || usage_error "release fetch 的 --tag 需要一个值" release
          RELEASE_TAG="$2"
          shift 2
          ;;
        --tag=*)
          [ -n "${1#*=}" ] || usage_error "release fetch 的 --tag 需要一个值" release
          RELEASE_TAG="${1#*=}"
          shift
          ;;
        --mirror|--source-order|--github-base|--timeout|--retries)
          [ "$#" -ge 2 ] && [ -n "$2" ] || usage_error "release fetch 的 $1 需要一个值" release
          RELEASE_FETCH_ARGS+=("$1" "$2")
          shift 2
          ;;
        --mirror=*|--source-order=*|--github-base=*|--timeout=*|--retries=*)
          RELEASE_FETCH_ARGS+=("$1")
          shift
          ;;
        --json)
          RELEASE_FETCH_ARGS+=(--json)
          shift
          ;;
        --*)
          usage_error "release fetch 未知参数：$1" release
          ;;
        *)
          [ -z "$RELEASE_TAG" ] || usage_error "release fetch 只接受一个 tag" release
          RELEASE_TAG="$1"
          shift
          ;;
      esac
    done
    [ -n "$RELEASE_TAG" ] || usage_error "release fetch 缺少 tag" release
    require_tag "$RELEASE_TAG" "release tag" release
    runtime_env_write
    if python3 "$SCRIPT_DIR/release-fetch.py" --tag "$RELEASE_TAG" --root "$ROOT" "${RELEASE_FETCH_ARGS[@]}"; then
      RELEASE_FETCH_RC=0
      RELEASE_FETCH_RESULT=success
    else
      RELEASE_FETCH_RC=$?
      RELEASE_FETCH_RESULT=failed
    fi
    ops_audit_append release-fetch "$RELEASE_FETCH_RESULT" "tag=$RELEASE_TAG" "$RELEASE_TAG" || true
    exit "$RELEASE_FETCH_RC"
    ;;
  deploy)
    # --simulate-health-failure 是 dev-only 内部测试缝：不出现在帮助，由 deploy.sh 再做环境校验。
    validate_flags deploy \
      "--release --dry-run --fresh-db --initial --backup-id --confirm-fresh-db --simulate-health-failure --fetch --mirror" \
      "--release --backup-id --mirror" "$@"
    RELEASE=$(flag_value --release "$@" || true)
    [ -n "$RELEASE" ] || usage_error "deploy 缺少 --release <tag>" deploy
    require_tag "$RELEASE" "--release" deploy
    FRESH_DB=0
    has_flag --fresh-db "$@" && FRESH_DB=1
    INITIAL=0
    has_flag --initial "$@" && INITIAL=1
    BACKUP_ID=$(flag_value --backup-id "$@" || true)
    if [ "$INITIAL" -eq 1 ]; then
      [ "$FRESH_DB" -eq 0 ] || usage_error "deploy 的 --initial 不能与 --fresh-db 组合" deploy
      [ -z "$BACKUP_ID" ] || usage_error "deploy 的 --initial 不能与 --backup-id 组合" deploy
      has_flag --confirm-fresh-db "$@" \
        && usage_error "deploy 的 --initial 不能与 --confirm-fresh-db 组合" deploy
    fi
    [ -n "$BACKUP_ID" ] && require_backup_id "$BACKUP_ID" deploy
    if [ "$FRESH_DB" -eq 1 ]; then
      [ -n "$BACKUP_ID" ] || usage_error "deploy --fresh-db 需要 --backup-id <id>" deploy
      has_flag --confirm-fresh-db "$@" || usage_error "deploy --fresh-db 需要 --confirm-fresh-db 显式确认" deploy
    else
      [ -z "$BACKUP_ID" ] || usage_error "deploy 的 --backup-id 只能与 --fresh-db 一起使用" deploy
      has_flag --confirm-fresh-db "$@" && usage_error "deploy 的 --confirm-fresh-db 只能与 --fresh-db 一起使用" deploy
    fi
    DEPLOY_ARGS=(--release "$RELEASE")
    has_flag --dry-run "$@" && DEPLOY_ARGS+=(--dry-run)
    [ "$INITIAL" -eq 1 ] && DEPLOY_ARGS+=(--initial)
    [ "$FRESH_DB" -eq 1 ] && DEPLOY_ARGS+=(--fresh-db --backup-id "$BACKUP_ID" --confirm-fresh-db)
    if has_flag --fetch "$@"; then
      DEPLOY_ARGS+=(--fetch)
      DEPLOY_MIRROR=$(flag_value --mirror "$@" || true)
      [ -n "$DEPLOY_MIRROR" ] && DEPLOY_ARGS+=(--mirror "$DEPLOY_MIRROR")
    else
      has_flag --mirror "$@" && usage_error "deploy 的 --mirror 只能与 --fetch 一起使用" deploy
    fi
    has_flag --simulate-health-failure "$@" && DEPLOY_ARGS+=(--simulate-health-failure)
    # --dry-run 是只读预检；真实部署在写任何运行面之前要求生产宿主身份。
    if has_flag --dry-run "$@"; then
      runtime_env
    else
      runtime_env_write
    fi
    exec bash "$SCRIPT_DIR/deploy.sh" "${DEPLOY_ARGS[@]}"
    ;;
  account)
    runtime_env_write
    exec bash "$SCRIPT_DIR/ops-account.sh" "$@"
    ;;
  library|model-library)
    ML_ACTION="${1:-}"
    [ -n "$ML_ACTION" ] || usage_error "library 缺少子命令：export|import|status|profile" library
    shift
    ML_ARGS=("$ML_ACTION")
    # 写路径标记：export/stage/apply/profile cutover 落盘或写库；status/preview/preflight 只读。
    ML_WRITE=0
    case "$ML_ACTION" in
      export)
        validate_flags library "--out" "--out" "$@"
        ML_OUT=$(flag_value --out "$@" || true)
        [ -z "$ML_OUT" ] || ML_ARGS+=(--out "$ML_OUT")
        ML_WRITE=1
        ;;
      status)
        validate_flags library "" "" "$@"
        ;;
      import)
        ML_SUB="${1:-}"
        [ -n "$ML_SUB" ] || usage_error "library import 缺少动作：stage|preview|apply" library
        shift
        case "$ML_SUB" in
          stage|preview)
            validate_flags library "--artifact" "--artifact" "$@"
            ML_ARTIFACT=$(flag_value --artifact "$@" || true)
            [ -n "$ML_ARTIFACT" ] || usage_error "library import $ML_SUB 缺少 --artifact" library
            ML_ARGS+=("$ML_SUB" --artifact "$ML_ARTIFACT")
            if [ "$ML_SUB" = "stage" ]; then
              ML_WRITE=1
            fi
            ;;
          apply)
            validate_flags library "--artifact --plan-digest --yes" "--artifact --plan-digest" "$@"
            ML_ARTIFACT=$(flag_value --artifact "$@" || true)
            ML_PLAN_DIGEST=$(flag_value --plan-digest "$@" || true)
            [ -n "$ML_ARTIFACT" ] || usage_error "library import apply 缺少 --artifact" library
            [ -n "$ML_PLAN_DIGEST" ] || usage_error "library import apply 缺少 --plan-digest（先运行 import preview）" library
            has_flag --yes "$@" || usage_error "library import apply 是破坏性操作，需要 --yes 确认" library
            ML_ARGS+=(apply --artifact "$ML_ARTIFACT" --plan-digest "$ML_PLAN_DIGEST" --yes)
            ML_WRITE=1
            ;;
          *)
            usage_error "library import 只支持 stage|preview|apply，收到「$ML_SUB」" library
            ;;
        esac
        ;;
      profile)
        ML_SUB="${1:-}"
        [ -n "$ML_SUB" ] || usage_error "library profile 缺少动作：preflight|cutover" library
        shift
        case "$ML_SUB" in
          preflight)
            validate_flags library "--target-profile" "--target-profile" "$@"
            ML_TARGET_PROFILE=$(flag_value --target-profile "$@" || true)
            [ -n "$ML_TARGET_PROFILE" ] || usage_error "library profile preflight 缺少 --target-profile" library
            ML_ARGS+=(preflight --target-profile "$ML_TARGET_PROFILE")
            ;;
          cutover)
            validate_flags library "--target-profile --plan-digest --yes" "--target-profile --plan-digest" "$@"
            ML_TARGET_PROFILE=$(flag_value --target-profile "$@" || true)
            ML_PLAN_DIGEST=$(flag_value --plan-digest "$@" || true)
            [ -n "$ML_TARGET_PROFILE" ] || usage_error "library profile cutover 缺少 --target-profile" library
            [ -n "$ML_PLAN_DIGEST" ] || usage_error "library profile cutover 缺少 --plan-digest（先运行 profile preflight）" library
            has_flag --yes "$@" || usage_error "library profile cutover 是原子破坏性操作，需要 --yes 确认" library
            ML_ARGS+=(cutover --target-profile "$ML_TARGET_PROFILE" --plan-digest "$ML_PLAN_DIGEST" --yes)
            ML_WRITE=1
            ;;
          *)
            usage_error "library profile 只支持 preflight|cutover，收到「$ML_SUB」" library
            ;;
        esac
        ;;
      *)
        usage_error "library 只支持 export|import|status|profile，收到「$ML_ACTION」" library
        ;;
    esac
    if [ "$ML_WRITE" -eq 1 ]; then
      runtime_env_write
    else
      runtime_env
    fi
    exec bash "$SCRIPT_DIR/ops-library.sh" "${ML_ARGS[@]}"
    ;;
  labels-backfill)
    LB_ARGS=()
    validate_flags labels-backfill \
      "--dry-run --apply --yes --json --source --batch-limit" \
      "--source --batch-limit" "$@"
    has_flag --dry-run "$@" && LB_ARGS+=(--dry-run)
    has_flag --apply "$@" && LB_ARGS+=(--apply)
    has_flag --yes "$@" && LB_ARGS+=(--yes)
    has_flag --json "$@" && LB_ARGS+=(--json)
    LB_SOURCE=$(flag_value --source "$@" || true)
    if [ -n "$LB_SOURCE" ]; then
      case "$LB_SOURCE" in
        deploy_backfill|rollback_backfill) LB_ARGS+=(--source "$LB_SOURCE") ;;
        *) usage_error "--source 只允许 deploy_backfill 或 rollback_backfill" labels-backfill ;;
      esac
    fi
    LB_BATCH_LIMIT=$(flag_value --batch-limit "$@" || true)
    if [ -n "$LB_BATCH_LIMIT" ]; then
      case "$LB_BATCH_LIMIT" in
        ''|*[!0-9]*) usage_error "--batch-limit 必须是 1..5000 的正整数" labels-backfill ;;
      esac
      if [ "$LB_BATCH_LIMIT" -lt 1 ] || [ "$LB_BATCH_LIMIT" -gt 5000 ]; then
        usage_error "--batch-limit 必须是 1..5000 的正整数" labels-backfill
      fi
      LB_ARGS+=(--batch-limit "$LB_BATCH_LIMIT")
    fi
    # 补码只在 --apply 时写数据库；dry-run 保持只读占位身份语义。
    if has_flag --apply "$@"; then
      runtime_env_write
    else
      runtime_env
    fi
    exec bash "$SCRIPT_DIR/ops-labels-backfill.sh" "${LB_ARGS[@]}"
    ;;
  db-repair)
    DR_ARGS=()
    validate_flags db-repair "--dry-run --apply --yes --json --target" "--target" "$@"
    has_flag --dry-run "$@" && DR_ARGS+=(--dry-run)
    has_flag --apply "$@" && DR_ARGS+=(--apply)
    has_flag --yes "$@" && DR_ARGS+=(--yes)
    has_flag --json "$@" && DR_ARGS+=(--json)
    DR_TARGET=$(flag_value --target "$@" || true)
    if [ -n "$DR_TARGET" ]; then
      # 目标名逐项白名单校验：与 ops-db-repair.sh 的 TARGET_SQL 一致（all 或 file-refs,lifecycle 的
      # 逗号组合，允许顺序变化与重复项；未知/空目标在进入运行时环境前按用法错误拒绝，去重由下层执行）。
      case "$DR_TARGET" in
        *[!a-z,-]*) usage_error "--target 只允许 all 或 file-refs,lifecycle 的组合" db-repair ;;
      esac
      if [ "$DR_TARGET" != "all" ]; then
        DR_TARGET_COUNT=0
        IFS=',' read -r -a DR_TARGET_NAMES <<< "$DR_TARGET"
        for DR_NAME in "${DR_TARGET_NAMES[@]}"; do
          [ -n "$DR_NAME" ] || continue
          case "$DR_NAME" in
            file-refs|lifecycle) DR_TARGET_COUNT=$((DR_TARGET_COUNT + 1)) ;;
            *) usage_error "--target 只允许 all 或 file-refs,lifecycle 的组合（非法：$DR_NAME）" db-repair ;;
          esac
        done
        [ "$DR_TARGET_COUNT" -gt 0 ] || usage_error "--target 不能为空" db-repair
      fi
      DR_ARGS+=(--target "$DR_TARGET")
    fi
    # 修复只在 --apply 时写数据库；dry-run 保持只读占位身份语义。
    if has_flag --apply "$@"; then
      runtime_env_write
    else
      runtime_env
    fi
    exec bash "$SCRIPT_DIR/ops-db-repair.sh" "${DR_ARGS[@]}"
    ;;
  maintenance)
    MAINTENANCE_ACTION="${1:-}"
    [ -n "$MAINTENANCE_ACTION" ] || usage_error "maintenance 缺少动作：pause|resume|status" maintenance
    shift
    MAIN_ARGS=()
    case "$MAINTENANCE_ACTION" in
      pause)
        validate_flags maintenance "--reason" "--reason" "$@"
        MAIN_REASON=$(flag_value --reason "$@" || true)
        if [ -n "$MAIN_REASON" ]; then
          case "$MAIN_REASON" in
            ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) usage_error "--reason 只允许字母/数字/._-，且以字母或数字开头" maintenance ;;
          esac
          [ "${#MAIN_REASON}" -le 64 ] || usage_error "--reason 太长（最多 64 字符）" maintenance
          MAIN_ARGS+=(--reason "$MAIN_REASON")
        fi
        ;;
      resume)
        validate_flags maintenance "" "" "$@"
        ;;
      status)
        validate_flags maintenance "--json" "" "$@"
        has_flag --json "$@" && MAIN_ARGS+=(--json)
        ;;
      *)
        usage_error "未知 maintenance 动作：$MAINTENANCE_ACTION（允许 pause|resume|status）" maintenance
        ;;
    esac
    if [ "$MAINTENANCE_ACTION" = "status" ]; then
      runtime_env
    else
      runtime_env_write
    fi
    exec bash "$SCRIPT_DIR/maintenance.sh" "$MAINTENANCE_ACTION" "${MAIN_ARGS[@]}"
    ;;
  rollback)
    validate_flags rollback "--release --site-version --site-only --with-control-plane --dry-run --list" "--release --site-version" "$@"
    RELEASE=$(flag_value --release "$@" || true)
    SITE_VERSION=$(flag_value --site-version "$@" || true)
    SITE_ONLY=0
    has_flag --site-only "$@" && SITE_ONLY=1
    WITH_CONTROL_PLANE=0
    has_flag --with-control-plane "$@" && WITH_CONTROL_PLANE=1
    LIST=0
    has_flag --list "$@" && LIST=1
    [ -n "$RELEASE" ] && require_tag "$RELEASE" "--release" rollback
    [ -n "$SITE_VERSION" ] && require_site_version "$SITE_VERSION"
    if [ "$LIST" -eq 1 ]; then
      [ -z "$RELEASE" ] && [ "$SITE_ONLY" -eq 0 ] && [ "$WITH_CONTROL_PLANE" -eq 0 ] \
        && [ -z "$SITE_VERSION" ] && [ "$#" -eq 1 ] \
        || usage_error "--list 不能与其他参数组合" rollback
      runtime_env
      exec bash "$SCRIPT_DIR/rollback.sh" --list
    fi
    if [ "$SITE_ONLY" -eq 1 ]; then
      [ -z "$RELEASE" ] || usage_error "--site-only 不能与 --release 组合" rollback
      [ "$WITH_CONTROL_PLANE" -eq 0 ] || usage_error "--site-only 不能与 --with-control-plane 组合" rollback
    else
      [ -n "$RELEASE" ] || usage_error "rollback 需要 --release <tag>、--site-only 或 --list" rollback
    fi
    # --dry-run 只读预演；真实回滚在切换任何运行面之前要求生产宿主身份。
    if has_flag --dry-run "$@"; then
      runtime_env
    else
      runtime_env_write
    fi
    ROLLBACK_ARGS=()
    [ -n "$RELEASE" ] && ROLLBACK_ARGS+=(--release "$RELEASE")
    [ -n "$SITE_VERSION" ] && ROLLBACK_ARGS+=(--site-version "$SITE_VERSION")
    [ "$SITE_ONLY" -eq 1 ] && ROLLBACK_ARGS+=(--site-only)
    [ "$WITH_CONTROL_PLANE" -eq 1 ] && ROLLBACK_ARGS+=(--with-control-plane)
    has_flag --dry-run "$@" && ROLLBACK_ARGS+=(--dry-run)
    exec bash "$SCRIPT_DIR/rollback.sh" "${ROLLBACK_ARGS[@]}"
    ;;
  gc)
    validate_flags gc "--dry-run --bundles --images --keep --days --previous-grace-hours" \
      "--keep --days --previous-grace-hours" "$@"
    if has_flag --dry-run "$@"; then
      runtime_env
    else
      runtime_env_write
    fi
    exec bash "$SCRIPT_DIR/ops-gc.sh" "$@"
    ;;
  cdn)
    CDN_ACTION="${1:-}"
    [ -n "$CDN_ACTION" ] || usage_error "cdn 缺少动作" cdn
    shift
    case "$CDN_ACTION" in
      status|verify|cert-status|set-origin|set-cache|cert-issue|cert-deploy|cert-renew)
        [ "$#" -eq 0 ] || usage_error "cdn $CDN_ACTION 不接受额外参数" cdn
        ;;
      refresh)
        [ "$#" -ge 1 ] || usage_error "cdn refresh 需要至少一个资源 URL" cdn
        ;;
      *)
        usage_error "未知 CDN 动作：$CDN_ACTION" cdn
        ;;
    esac
    case "$CDN_ACTION" in
      status|verify|cert-status) runtime_env ;;
      *) runtime_env_write ;;
    esac
    # dev 无 CDN 凭据与域名：只读动作由 cdn.sh 输出本地模拟摘要，变更动作返回前置条件；
    # 不在此处按环境拒绝，否则无法在 dev 验证命令面与参数校验。
    if [ "$CDN_ACTION" = "refresh" ] && [ "$OPS_ENV_CDN_ENABLED" = "1" ]; then
      for url in "$@"; do
        cdn_refresh_url_allowed "$url" \
          || usage_error "cdn refresh 只接受 https://$OPS_ENV_CDN_DOMAIN/assets/ 或 /api/v1/cdn/ 下的资源 URL" cdn
      done
    fi
    exec bash "$SCRIPT_DIR/cdn.sh" "$CDN_ACTION" "$@"
    ;;
  ci)
    validate_flags ci "--release-id --allow-dirty --asset-base-url --source" "--release-id --asset-base-url --source" "$@"
    CI_SOURCE=$(flag_value --source "$@" || true)
    if [ -n "$CI_SOURCE" ] && [ "$CI_SOURCE" != "github-release" ] && [ "$CI_SOURCE" != "local-fallback" ]; then
      usage_error "--source 只支持 github-release|local-fallback" ci
    fi
    CI_RELEASE_ID=$(flag_value --release-id "$@" || true)
    [ -n "$CI_RELEASE_ID" ] && require_tag "$CI_RELEASE_ID" "--release-id" ci
    CI_REPO_ROOT=$(test_repo_root)
    if [ ! -f "$CI_REPO_ROOT/scripts/ci/release-build.mjs" ]; then
      log "ERROR: 未找到构建入口：$CI_REPO_ROOT/scripts/ci/release-build.mjs" >&2
      exit "$OPS_EXIT_PREREQ"
    fi
    CI_NODE=$(resolve_test_node "$CI_REPO_ROOT") || {
      log "ERROR: 未找到可用 Node（需要 .nvmrc 版本或 PATH 中的 node）" >&2
      exit "$OPS_EXIT_PREREQ"
    }
    PATH="$(dirname "$CI_NODE"):$PATH"
    export PATH
    exec "$CI_NODE" "$CI_REPO_ROOT/scripts/ci/release-build.mjs" "$@"
    ;;
  preview)
    PREVIEW_ACTION="${1:-}"
    [ -n "$PREVIEW_ACTION" ] || usage_error "preview 缺少动作：build|deploy|seed|status" preview
    shift
    case "$PREVIEW_ACTION" in
      build)
        validate_flags "preview build" "--release-id --allow-dirty" "--release-id" "$@"
        PREVIEW_REPO_ROOT=$(test_repo_root)
        if [ ! -f "$PREVIEW_REPO_ROOT/scripts/ci/preview-build.mjs" ]; then
          log "ERROR: 未找到预览构建入口：$PREVIEW_REPO_ROOT/scripts/ci/preview-build.mjs" >&2
          exit "$OPS_EXIT_PREREQ"
        fi
        PREVIEW_NODE=$(resolve_test_node "$PREVIEW_REPO_ROOT") || {
          log "ERROR: 未找到可用 Node（需要 .nvmrc 版本或 PATH 中的 node）" >&2
          exit "$OPS_EXIT_PREREQ"
        }
        PATH="$(dirname "$PREVIEW_NODE"):$PATH"
        export PATH
        exec "$PREVIEW_NODE" "$PREVIEW_REPO_ROOT/scripts/ci/preview-build.mjs" "$@"
        ;;
      deploy|seed|status)
        runtime_env
        exec bash "$SCRIPT_DIR/ops-preview.sh" "$PREVIEW_ACTION" "$@"
        ;;
      *)
        usage_error "preview 未知动作：$PREVIEW_ACTION（支持 build|deploy|seed|status）" preview
        ;;
    esac
    ;;
  test)
    TEST_REPO_ROOT=$(test_repo_root)
    if [ ! -f "$TEST_REPO_ROOT/scripts/ci/ops-test.mjs" ]; then
      log "ERROR: 未找到测试入口：$TEST_REPO_ROOT/scripts/ci/ops-test.mjs" >&2
      exit "$OPS_EXIT_FAIL"
    fi
    TEST_NODE=$(resolve_test_node "$TEST_REPO_ROOT") || {
      log "ERROR: 未找到可用 Node（需要 .nvmrc 版本或 PATH 中的 node）" >&2
      exit "$OPS_EXIT_PREREQ"
    }
    PATH="$(dirname "$TEST_NODE"):$PATH"
    export PATH
    exec "$TEST_NODE" "$TEST_REPO_ROOT/scripts/ci/ops-test.mjs" "$@"
    ;;
  agent)
    [ "${1:-}" = "run" ] && [ "$#" -eq 1 ] || usage_error "agent 只支持 run（systemd 内部）" agent
    runtime_env_write
    exec bash "$SCRIPT_DIR/ops-agent.sh" "$@"
    ;;
  _env-check)
    validate_flags _env-check \
      "--json --expect-host --expect-domain --expect-project --expect-root --expect-secrets --expect-site --expect-app --expect-base-url" \
      "--expect-host --expect-domain --expect-project --expect-root --expect-secrets --expect-site --expect-app --expect-base-url" "$@"
    ops_env_resolve
    for pair in \
      "host:--expect-host" "domain:--expect-domain" "project:--expect-project" \
      "root:--expect-root" "secrets:--expect-secrets" "site:--expect-site" \
      "app:--expect-app" "base-url:--expect-base-url"; do
      field="${pair%%:*}"
      flag="${pair#*:}"
      value=$(flag_value "$flag" "$@" || true)
      [ -n "$value" ] && ops_env_assert "$field" "$value"
    done
    if has_flag --json "$@"; then
      ops_env_summary_json
    else
      ops_env_summary
    fi
    ;;
  rollback-site)
    printf 'ERROR: %s 已内部化：站点版本安装/切换由 deploy/rollback 调用，不再作为公开子命令。\n' "$CMD" >&2
    exit "$OPS_EXIT_USAGE"
    ;;
  version)
    echo "guiwei ops $OPS_VERSION"
    ;;
  *)
    usage_error "未知命令：$CMD"
    ;;
esac
