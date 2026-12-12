/**
 * CLI 输出与用法错误。
 *
 * 职责：统一 CLI 标准输出/错误输出的最小接口、用法错误类型与帮助文本；
 * 输出格式为中文短句 + `键=值` 结构化片段，便于人工阅读与运维日志检索。
 *
 * 约束：输出不得包含数据库连接串、密钥或用户隐私字段（错误信息由各模块保证脱敏）；
 * 帮助文本与真实行为必须一致（例如 operator 是否必填），避免部署脚本按错误假设调用。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
 */

/** 命令行用法错误：与运行期失败区分，退出码为 2。 */
export class CliUsageError extends Error {
  /**
   * @param message 用法错误说明。
   */
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

/**
 * 输出一行标准信息。
 *
 * @param message 信息文本（不得包含敏感数据）。
 */
export function writeLine(message: string): void {
  process.stdout.write(`${message}\n`);
}

/**
 * 输出一行错误信息。
 *
 * @param message 错误文本（不得包含敏感数据）。
 */
export function writeError(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** 命令帮助文本。 */
export const CLI_USAGE = `归位 GUIWEI 离线运维 CLI

用法：
  guiwei <command> [options]

命令：
  migrate [--embedding on|off]   串行执行数据库迁移（advisory lock），输出执行/跳过结果
  seed [level]                   写入系统种子数据；level ∈ empty|minimal|demo|edge|stress，默认 minimal
  runs list [--limit <n>]        列出等待人工闸门的 Run（只读）
  model-library export [--out <file.zip>]
                                 导出当前系统集发行物 ZIP（release.json + assets/<sha256>.bin + SHA256SUMS）
  model-library import stage --artifact <zip|dir|tar.gz|oss://...>
                                 校验并暂存发行物资产（不写模型库表）
  model-library import preview --artifact <zip|dir|tar.gz|ref>
                                 只读 dry-run：新增/更新/移除/冲突与 import planDigest
  model-library import apply --artifact <zip|dir|tar.gz|ref> --plan-digest <d> --yes
                                 全量替换当前系统集（破坏性；no-op 不写数据）
  model-library status           只读发行链状态（profile/目录版本/当前发行摘要）
  model-library profile preflight --target-profile <p>
                                 只读 RuntimeProfile 升级计划（映射/缺口/planDigest）
  model-library profile cutover --target-profile <p> --plan-digest <d> --yes
                                 原子切换 RuntimeProfile、当前指针与物品绑定
  library                        模型库命令组别名（旧 library 子命令已退役）
  jobs list --family <id> [--status <s>] [--type <t>] [--prefix <p>] [--limit <n>]
                                 家庭任务看板（只读；retry 仅 dead→queued）
  jobs retry --family <id> --job <id>
                                 重试 dead 任务（写审计；契约未注册 Web 端点）
  jobs cancel --family <id> --job <id>
                                 取消任务（queued 立即 / running 登记取消请求）
  ops status [--family <id>]     数据库/迁移/存储只读状态（开发环境不启用备份）
  audit tail --family <id> [--limit <n>] [--action <a>]
                                 审计日志尾部（只读单页）
  account grant --login-id <id> --reason <text> --yes [--ttl-minutes 15]
                                 签发一次性账号恢复令牌（break-glass；仅离线/root 终端）
                                 令牌只显示一次，15 分钟有效；兑换后吊销全部旧会话
  account rename --login-id <旧> --new-login-id <新> --reason <text> --yes
                                 运维修正用户名（用户自助不可修改）；写审计
  status                         只读检查数据库健康与迁移状态（只读不写审计，但仍需 operator 身份）
  help                           显示本帮助

通用选项：
  --operator <id>     离线操作者身份（所有命令必填）；缺省取 OPS_OPERATOR_ID。
                      写命令（migrate/seed）用其写审计摘要；status 只读不写库，但统一要求身份以便部署脚本采用同一调用约定。
                      model-library 命令为环境级操作，operation 身份进入命令审计摘要。
  --embedding <值>    覆盖 EMBEDDING_ENABLED（on/off），用于受控验证条件迁移
  --directory <path>  指定迁移目录（测试/预检用；缺省为 packages/backend/migrations）
  -h, --help          显示帮助

退出码：
  0 成功；1 运行失败（配置/迁移/种子/数据库）；2 用法错误
`;
