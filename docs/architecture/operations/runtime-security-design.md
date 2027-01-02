# 运行时安全设计

本文回答“公网运行面暴露什么、容器与 Renderer 如何被限制、管理员与 secrets 如何被保护、日志如何避免泄漏”；它位于运维平台的运行面安全层，向上承接[运维平台总体设计](./devops-platform.md)的容器与网络基线，向下约束部署、备份与恢复中的凭据使用。相邻文档：控制面权限见[control-plane-design.md](./control-plane-design.md)，问题记录见[recovery-observability-design.md](./recovery-observability-design.md)，认证与会话的应用侧设计见[认证与安全](../backend/auth-and-security.md)。

## 1. 边界与不变式

1. **唯一公网入口**：公网只开放服务器 ops 的宿主 Caddy 80/443；api 只发布宿主回环 `127.0.0.1:3000`，worker、renderer、PostgreSQL 与控制面不监听公网。
2. **root 运维边界**：宿主操作以 root SSH 执行 `ops` 为已接受边界；应用容器与 GitHub Actions 不获得宿主 root、Docker socket 或 systemd 访问。
3. **最小凭据**：每个服务只获得完成自身职责所需的 secrets 键，凭据不进镜像、发布产物、日志、问题记录与 Git。
4. **已知控制项全部生效**：登录限流、会话绝对过期、Origin/CSRF 防护、CSP/HSTS、容器加固等安全控制项按清单全部生效，不允许以“未启用”状态进入运行面。
5. **默认拒绝**：管理端点逐请求校验角色；代理与队列拒绝未知操作、未知字段和任意命令；不确定时失败关闭，不回退到宽松路径。
6. **可观测不泄密**：日志、审计、问题记录与部署证据只保留脱敏摘要、稳定错误码与内部标识。
7. **公开能力 URL 边界**：展示类图片与模型资产按不可猜测能力 URL 分发；UUID/sha256 即读取权限，不提供签名或过期；私有路由、导出归档与写路径不因该分发方式放宽鉴权。

威胁与控制映射：

| 威胁 | 主要控制 |
|---|---|
| 匿名扫描与凭据攻击 | 唯一公网入口、登录限流、失败审计、无默认账号 |
| 会话盗用与越权 | Secure/HttpOnly Cookie、绝对过期、逐端点角色校验、审计 |
| 恶意上传与 SSRF | 输入 schema、尺寸/类型限制、用户可控 URL 不被直接抓取、凭据分服务注入 |
| Renderer 逃逸或资源耗尽 | 独立容器、无外网与宿主目录、资源上限、超时销毁上下文 |
| 容器被利用后横向移动 | 私有网络、无 Docker socket、非 root、只读根文件系统、最小 secrets |
| 发布产物替换或供应链篡改 | tag 不可变、SHA256 校验、Action 与基础镜像固定版本、公开仓库审计 |
| 日志与问题记录泄漏 | 脱敏字段白名单、审计分离、敏感值不落盘 |
| 公开能力 URL 扩散 | 不可猜测标识、禁止目录列举、不写日志、删除并解除全部引用后源站 404 与 `ops cdn refresh` |
| 主机或数据库资源耗尽 | 容器资源上限、磁盘水位、部署预检与问题记录 |

明确不提供（非当前设计）：WAF/IDS、外部漏洞扫描服务、集中日志平台、远程告警、多管理员审批流。公网环境是生产级测试环境，但上述安全边界不因“数据可重建”而放宽。

## 2. 组成与职责

### 2.1 入口所有权与 TLS

公网入口由**服务器 ops 的宿主 Caddy** 承载：80/443 监听、TLS 终止、HTTP→HTTPS、路径路由、CSP/HSTS 与安全响应头、ACME challenge、静态站点与文档站读取、`/api` 与 SSE 反代，以及宿主侧请求体/超时/代理身份头处理。该宿主 Caddy 还承载其它宿主站点；其配置、证书、ACME 账户与站点定义不在本仓库交付面，也不由 guiwei `ops` 管理、校验或备份。

入口契约固定为：生产静态站点根 `/srv/example-prod/site/current`、文档站根 `/srv/example-prod/docs`；开发对应 `/srv/example/site/current` 与 `/srv/example/docs`。两套环境的 `/api/*`、`/healthz`、`/readyz` 都由宿主 Caddy 反代 `127.0.0.1:3000`；api 容器只发布宿主回环端口，站点切换只改变 `current` 指针，入口配置不需要随发布同步。

本仓库负责入口的**应用契约**，不负责入口配置本身：

- `PUBLIC_ORIGIN` 是 WebAuthn RP、Cookie 域、二维码载荷与来源校验的唯一权威；API/Worker 启动时校验必填、https、无 path/query/fragment/尾斜杠/凭据，`ops deploy` 预检校验 secrets 中的值等于目标站点 origin。
- 写请求在 API 传输层校验 `Origin`（缺失回退 `Referer`）与 `PUBLIC_ORIGIN` 精确匹配，存在 `Sec-Fetch-Site` 时只接受 `same-origin`/`none`，并限制 JSON/octet-stream 内容类型；拒绝事件写审计。
- 入口代理的请求体上限与读写超时覆盖应用上传契约：模型发行物整包上限 2 GiB，单文件与 CSV 导入上限 100 MiB；入口不以更小的请求体上限提前拒绝，也不以固定总时长截断仍在传输的上传。该配置由服务器 ops 落实与验证，应用、`ops` 与 `.51`/生产主机侧的入口配置不进入本仓库。
- CSP 违规报告端点为 `/api/v1/security/csp-report`，应用脱敏后写入审计与日志；CSP 策略本身（含报告模式）由服务器 ops 的入口配置落实，本仓库不生成、不分发、不校验该配置。
- HSTS、COOP/CORP、XFO、nosniff、Referrer-Policy 与 Permissions-Policy 由服务器 ops 的入口配置落实；应用只依赖入口不剥离这些头，并在测试中验证自己的来源与 Cookie 语义。

CSP 策略的最低要求：不使用 `unsafe-eval`；脚本只放行同源与静态 CDN 源，`script-src` 必须包含 `'wasm-unsafe-eval'` 以允许站点自托管的扫码 WASM 编译；样式允许 `unsafe-inline` 以支持 React 内联样式与首屏关键 CSS；图片/字体额外放行 CDN；连接允许同源与 CDN 基址（扫码 WASM 与模型资产 `fetch`）；报告发往上述端点。入口 Caddy 不在仓库，`img-src` 与 `connect-src` 加入 CDN 基址、`script-src` 加入 `'wasm-unsafe-eval'` 是该入口的固定要求，由服务器 ops 配置并验证。生产 HSTS 为一年并覆盖子域；开发宿主 Caddy 在设备信任内部 CA 根证书后再启用。`Referrer-Policy` 保持 `strict-origin-when-cross-origin`：跨源请求只发送来源，能力 URL 不进入跨源 Referer。

扫码回退 WASM 从同源 `/assets/wasm/**` 或站点 CDN 的同一路径加载：`script-src` 保留站点 CDN 源与既有 nonce/hash 并追加 `'wasm-unsafe-eval'`（不使用 `'unsafe-eval'`），`connect-src` 保留站点 CDN 源；解码在页面主线程执行，不使用 Worker，`worker-src` 不因该能力变化。站点 CDN 对 `/assets/wasm/*.wasm` 必须返回 `Content-Type: application/wasm`、允许站点 Origin 的 `Access-Control-Allow-Origin`（无凭据）、优先提供 `.br` 或 gzip/Zstd 压缩并回传 `Vary: Accept-Encoding`，缓存为 `public, max-age=31536000, immutable`。

CDN 证书是另一条链：certbot 使用由服务器 ops 宿主 Caddy 响应的 ACME webroot 签发 CDN 域名证书，`ops cdn` 上传、启用与续期；它不是源站入口证书，也不由备份/恢复管理。

静态资源回退是入口契约的一部分：`/assets/<path>` 缺失必须返回 404，不能回退入口文档，避免缺失的哈希资源以 HTML 被 CDN/浏览器长期缓存；SPA 回退只覆盖无扩展名的页面路径。入口文档、Service Worker、manifest 与启动脚本使用 `no-cache`。

### 2.2 网络

| 网络/通道 | 成员 | 允许连接 |
|---|---|---|
| 宿主回环 | 服务器 ops 宿主 Caddy → api | 仅 `127.0.0.1:3000`；入口不属于容器网络 |
| `data` | api、worker、postgres | api/worker → postgres；worker → AI/目录/OSS 出站 |
| `render`（`internal: true`） | worker、renderer（可选 override） | worker → renderer:3210；renderer 无默认网关，不能访问 DB、OSS、宿主服务或公网 |

- 公网 80/443 由服务器 ops 的宿主 Caddy 监听；api 容器内监听 `0.0.0.0:3000`，宿主只发布 `127.0.0.1:3000`，不把 3000 端口发布到公网地址。
- PostgreSQL 不发布宿主端口，只接受 `data` 网络内连接；renderer 不连接数据库，也不在 `data` 网络。
- renderer 所在 `render` 网络为 Docker `internal` 网络，没有默认网关；worker 同时接入 `data` 与 `render`，因此只有 worker 能调用 renderer，renderer 自身不能主动出站。
- api 与 worker 允许出站是单机成本与实现复杂度的明确取舍；补偿控制包括：外部请求限制协议、重定向、响应体大小与超时，AI/目录/OSS 凭据分服务注入，用户可控 URL 不被直接抓取。出站白名单是后续按服务收紧的扩展点，不宣称 api/worker 已隔离。
- 应用容器不挂载 Docker socket、宿主 `/srv/example-prod` 控制目录、`secrets/` 总目录或其他容器私有凭据。

监听面：

| 监听 | 位置 | 暴露范围 |
|---|---|---|
| 80/443 | 服务器 ops 的宿主 Caddy | 公网；入口配置归服务器 ops |
| 3000 | api 容器宿主发布 | 仅 `127.0.0.1:3000`，供宿主 Caddy 与部署/自检探针访问 |
| PostgreSQL 5432 | postgres | 仅 `data` 网络 |
| Renderer 内部端口 3210 | renderer（可选 override） | 仅 `render` 内部网络，worker 可访问 |
| 本机控制代理 | 宿主 systemd | 仅 Unix socket `/run/guiwei-ops/control.sock`（`0660`，按 API 容器运行组）；不监听 TCP |

容器基线：

| 项 | 要求 |
|---|---|
| 用户与权限 | api/worker/renderer 固定 `uid:gid=1000:1000`；禁止 privileged；`no-new-privileges`；`cap_drop: ALL`；postgres 仅保留初始化所需的 CHOWN/DAC_OVERRIDE/FOWNER/SETGID/SETUID |
| 文件系统 | api/worker/renderer 根文件系统只读；可写目录最小化：`/tmp` 以 tmpfs 提供，renderer 另设共享内存；配置与镜像内容只读 |
| 凭据 | 只注入自身键文件；renderer 只接收 `renderer.env`，不接收数据库、AI、OSS 或部署凭据；不挂载 secrets 总目录 |
| 资源 | CPU、内存、进程数（`deploy.resources.limits.pids`）、文件描述符（nofile）与日志 `max-size`/`max-file` 上限 |
| 生命周期 | 健康检查、`init` 僵尸回收、SIGTERM 优雅退出、停止宽限时间 |
| 运行时 | 不挂载 Docker socket、宿主控制目录或其他容器私有凭据；不使用 host 网络或 host PID 命名空间 |

### 2.3 容器加固

- 基础镜像按 digest 固定（api/worker/renderer 的 `node` 基础镜像与 `pgvector`）；构建阶段与运行阶段分离。入口 Caddy 由服务器 ops 维护，不进入本栈镜像清单。
- api/worker/renderer 以镜像内 `node` 用户运行；compose 显式固定 `user: "1000:1000"`，宿主媒体目录、控制代理 socket 与队列目录按同一 uid/gid 协作。
- 三个应用容器 `cap_drop: ALL`、`no-new-privileges`、`read_only`，可写点仅为 tmpfs `/tmp` 与已挂载的媒体目录（renderer 无媒体挂载）；`init: true` 负责回收子进程。
- postgres 也移除全部 capability，再按职责只加回最小集合；有状态服务不启用只读根，写点限制在数据库卷。
- postgres 的 cap_drop/cap_add/pids 等创建期加固只在容器创建时生效；部署在控制面安装后比较运行容器与 compose 目标，漂移时在维护窗口重建一次并等待 `pg_isready` 健康，数据卷保留；配置一致时不重启数据库。
- 每个服务只挂载自身键文件；不挂载 secrets 目录、Docker socket、宿主控制目录或其它服务卷。
- CPU、内存、进程与文件描述符上限在 compose 中显式声明；容器日志使用 `json-file`，单文件 50 MiB、保留 3 个（renderer 同口径）。
- 健康检查覆盖 api 的 `/healthz`+`/readyz`、renderer 的 `/readyz`、postgres `pg_isready` 与 worker 的 PID 1 存活；停止宽限期满足 API 30s、worker 60s 排空。
- 网络分段按 §2.2：renderer 只在 `internal` 的 `render` 网络，worker 同时接入 `data` 与 `render`；api 只经宿主回环暴露，postgres 只在 `data` 内可达。

### 2.4 Renderer 隔离

Renderer 按不可信输入服务设计：只接受内部渲染请求与 Bearer 内部认证，生产环境缺少 `RENDERER_TOKEN` 时启动失败；不暴露公网端口。容器只接收 `renderer.env`，无数据库/OSS/AI/宿主凭据与媒体目录，根文件系统只读，`cap_drop: ALL`，只在 `render` 内部网络可达。

请求进入 Playwright 前：请求体上限 512 KiB；JSON 节点数、嵌套深度、字符串长度、数组长度、视角数与 deadline 均有上界，deadline 被服务配置收紧；IR 经 schema 校验。页面运行时只允许 `data:`、`blob:`、`about:` 本地资源，`page.route` 在请求发出前中止 http(s)/file/ws 等外部或本地文件访问；页面请求监听作为第二道断言。输出帧校验图片名、固定尺寸、WebP 容器、单图与总字节上限、哈希与区间；Worker 客户端再次校验 WebP 容器、单图/总字节上限、哈希与回看视角集合。5xx 对外只返回稳定错误码与通用信息，超时/队列满保留可重试语义；任务超时或浏览器崩溃销毁页面上下文。健康检查只使用固定合成样本，不读取用户媒体。

### 2.5 管理员认证、授权与审计

- 登录、Passkey 挑战、密码尝试与恢复码操作按账号、来源 IP 与时间窗限流；失败计数与锁定状态落数据库，`ops.cleanup` 每日按批删除窗口已过期的 `auth_login_attempts` 行（单批上限、幂等、锁定中的行保留），有删除时写 `auth.throttle.cleanup` 审计，审计只含删除行数与批次数。注册 begin/finish 与 Passkey 鉴权 begin/finish 另有进程内 10 次/分钟路由限流；登录 finish 的挑战失败计入数据库失败计数，注册 finish 不计入。
- Cookie 使用 `Secure`、`HttpOnly` 与合适的 `SameSite`；CSRF 防护覆盖所有状态变更。
- 会话同时有闲置过期与绝对过期；成员移除或角色降级立即吊销相关会话。
- 每个管理端点逐请求校验 owner/admin 角色，隐藏 UI 不构成授权。
- 登录、登出、失败认证、角色变化、导出、删除、运维队列请求与高风险配置写审计。
- 高风险操作需要近期重新认证或二次确认；二次确认不得只靠前端弹窗。
- 请求 ID 与操作者 ID 贯穿 API 日志、审计、问题记录与队列结果。

管理台只提供只读状态/任务/存储页与四种固定低风险操作队列（备份、校验、清理、CDN 证书续期）及失败重放（仅同动作、新请求、独立审计）；问题中心只保留设计契约，当前运行面不新增独立问题页；发布、回滚、恢复、演练、站点切换与任意 shell 没有 HTTP 入口。

### 2.6 SSH 与宿主访问

维护者通过 SSH 以 root 执行 `ops`。主机启用密钥登录、关闭密码认证、限制来源（可行时）、限制失败尝试、启用安全更新并记录登录 journal。生产操作必须进入 `ops` 命令并产生审计；不直接运行 Docker、SQL、迁移脚本或仓库内部脚本。后续若引入专用发布用户或 sudo allowlist，其权限只能映射到固定 `ops` 调用，不能通过参数、环境变量、符号链接或可写脚本升级为任意 root。

### 2.7 secrets 生命周期

secrets 在 VPS 本地生成或一次性安全上传，目录为 `0700 root:root`，文件为 `0600 root:root`，按服务分文件、按键集最小化；`deploy.env` 虽为非密钥运行参数，也统一 `0600 root:root`：

| 键集 | 使用者 | 内容类别 |
|---|---|---|
| 数据库 | postgres、app | 数据库账号与连接参数 |
| 应用会话 | app | 无会话签名密钥；会话为不透明随机令牌 + SHA-256 摘要；应用外部服务配置 |
| AI provider | app | AI 服务凭据 |
| 内部渲染 | api/worker、renderer | 内部调用认证 |
| 公开分发 | app | CDN 基址（非密钥运行配置；空值保持同源私有路径） |
| OSS | `ops backup`/`ops restore`/`ops verify` | 备份存储访问凭据 |

`ops bootstrap` 创建/修复 secrets 目录与文件、`deploy.env` 的属主与模式（开发与生产一致：目录 `0700`、文件 `0600` root:root），`ops doctor` 只检查存在性、属主与模式而不读取值；读取前校验 owner、mode、环境标识、必需键、值类型与最小长度。开发主机与生产的控制面脚本归 root，避免开发者账户或应用 release 改写安全配置；两套环境的入口配置都属于服务器 ops，本仓库不包含开发或生产的入口配置文件。禁止 shell `source`、`cat`/`printenv` 敏感键、打印、写入发布产物、备份清单或 shell trace；密钥只经各服务自己的 env_file 注入。轮换先写新版本、验证健康，再切换引用；会话是不透明随机令牌（只存摘要），不依赖签名密钥，密钥轮换不会批量使旧会话失效。数据库备份不包含 secrets，恢复不会从数据库备份恢复 secrets。

### 2.8 日志、审计与隐私

结构化 JSON 日志包含 UTC 时间、级别、request ID、模块、动作、状态、耗时、错误码、job ID 与 release tag；成功请求可采样，错误、慢请求、发布、备份、恢复与安全事件全量记录。日志、管理/安全审计、问题记录、发布/恢复证据分开保存与授权。

日志字段与禁止字段：

| 类别 | 内容 |
|---|---|
| 允许字段 | UTC 时间、级别、request ID、模块、动作、状态、耗时、错误码、job ID、release tag、服务名、主机别名 |
| 禁止字段 | 密码、Cookie、token、Passkey 响应、恢复码、AI key、请求/响应正文、提示词全文、媒体内容、OSS 凭据、连接串、私钥、完整用户数据、公开能力 URL（fileId/sha256 或完整 URL） |
| 审计字段 | 操作者、动作、目标、结果、时间、request ID 或 run ID；与应用运行日志分开保存 |

禁止记录：密码、Cookie、token、Passkey 响应、恢复码、AI key、完整 HTTP 请求/响应正文、提示词全文、完整媒体内容、OSS 凭据、数据库连接串与私钥、公开能力 URL 与内容标识。问题详情只展示稳定错误码、数值、内部标识与脱敏摘要；堆栈只进受限运行日志。

脱敏在三个位置执行：pino 字段 `redact` 清单覆盖 Authorization/Cookie/密码/token/恢复码/API key/OSS key/连接串；日志消息与错误 `name/message/stack` 再过文本脱敏（连接串 userinfo、Bearer、Cookie、私钥块、JWT、供应商 key、`key=value`）；审计摘要在 `insertAuditLog` 写库前按敏感键递归脱敏，宿主 `ops_audit_append` 写 JSONL 前经 `redact.py`。5xx Problem 响应不返回堆栈、SQL 或供应商原文；renderer 5xx 只返回稳定错误码与通用信息。

## 3. 关键流程

请求路径：客户端 → 服务器 ops 的宿主 Caddy（TLS、安全头、路由、身份头清理）→ `127.0.0.1:3000` 的 api 或宿主静态站点/文档；站点 `/assets/**` 与公开媒体/模型资产能力 URL 由阿里云 CDN 边缘返回，回源仍经主站入口；渲染请求由 app 转发 renderer，renderer 不访问数据库与公网，输出经 app 校验后进入媒体存储。

管理员操作路径：管理台会话与角色校验 → 本机控制代理（Unix socket） → 受控队列 → `ops agent` → 固定低风险操作；发布、回滚、恢复、演练只走受控终端。

密钥轮换：写新版本 secrets → 校验权限与必需键 → 验证服务健康 → 切换引用 → 写审计；会话不依赖签名密钥，密钥轮换不会批量使旧会话失效。

安全事件：认证失败、可疑出站、发布校验失败、CDN 证书异常、容器权限异常按问题中心契约聚合，见[恢复与可观测设计](./recovery-observability-design.md)。

## 4. 契约与失败语义

| 事件 | 自动控制 | 保留证据 |
|---|---|---|
| 多次认证失败 | 限流或短期冻结，仍保留合法恢复流程 | 计数、来源摘要、时间窗 |
| 会话盗用或权限撤销 | 绝对过期、会话吊销、重新认证要求 | 操作者、会话标识摘要、request ID |
| 发布产物摘要不符 | 部署在解包前终止 | 错误分类、摘要、release tag |
| Renderer 超时或崩溃 | 销毁上下文、限制重试 | job ID、版本、资源指标 |
| 容器 OOM 或反复重启 | 标记问题，不无限重启 | 容器状态、release tag、时间 |
| 磁盘超过危险阈值 | 阻断部署与受保护对象清理 | 挂载点、用量、inode |
| 问题记录写入失败 | 业务请求不阻塞，写受限运行日志 | 错误码、request ID |
| 控制面或 Docker socket 暴露 | 阻断部署，生成高严重度问题 | doctor 结果、监听与挂载摘要 |
| CDN 证书即将过期 | `ops cdn cert-status` 告警；`cert-renew` 续期并重新部署 | CDN 域名、到期时间、续期结果 |
| 公开能力 URL 被转发 | URL 即读取权限；不可猜测标识、禁止目录列举、不写日志；删除并解除全部引用后源站 404 | 缓存 TTL、刷新记录与脱敏请求上下文 |
| 删除内容后 CDN 边缘仍命中 | TTL 到期或 `ops cdn refresh` 失效；源站已 404 | 刷新记录、TTL 与响应头摘要 |
| CDN 基址未进入 CSP | 图片/模型资产加载被浏览器阻断；入口配置按前述要求补齐 | 入口 CSP 策略摘要与违规报告 |
| 入口 TLS 证书即将过期 | 由服务器 ops 的宿主 Caddy 自动续期；不在 guiwei 状态与问题中心 | 服务器 ops 的入口证书检查 |
| 出站请求异常或疑似 SSRF | 限制协议、重定向与响应大小，生成安全问题 | 目标地址、request ID、响应摘要 |
| 容器逃逸或权限异常 | 阻断发布，隔离容器并保留现场 | 挂载、capabilities、监听摘要 |

单人管理员主动查看问题意味着发现可能延迟，该风险由当前维护方式接受；若引入值班或远程通知需求，按[恢复与可观测设计](./recovery-observability-design.md)的扩展边界重新评估。

## 5. 边界与扩展

- 公开能力 URL 的读取权限由 URL 本身承载，泄露即内容可读；系统不以签名或过期时间收紧该边界，而以不可猜测标识、禁止目录列举、不写日志与删除后源站 404 限制扩散。该取舍不改变私有路由的会话鉴权、导出归档私有性与写路径授权。
- 安全控制以“公网单入口 + 单机容器”为边界，不引入外部 WAF、IDS 或集中安全平台；扩展时先定义数据流向与凭据边界，再引入组件。
- 出站访问当前不设服务级白名单；需要收紧时按服务定义域名、端口与超时，并保持凭据分服务注入。
- SSH 收紧、专用发布用户、外部扫描或远程告警属于独立扩展，不改变 `ops` 单一入口与审计要求。

## 6. 相关文档

[devops-platform.md](./devops-platform.md)、[control-plane-design.md](./control-plane-design.md)、[deployment-design.md](./deployment-design.md)、[recovery-observability-design.md](./recovery-observability-design.md)、[backup-restore.md](./backup-restore.md)、[production-runbook.md](./production-runbook.md)；应用侧认证与会话见[认证与安全](../backend/auth-and-security.md)，管理台页面边界见[管理台实现](../implementation/admin-console.md)。

## 附录：威胁—控制—验证矩阵

安全目标由“威胁 → 控制 → 验证”闭环保证。入口侧控制由服务器 ops 的宿主 Caddy 落实，应用侧控制落在容器配置、应用服务与 `ops` 脚本内；本仓库不生成或校验入口配置。

| 威胁 | 主要控制 | 验证方式 |
|---|---|---|
| 公网扫描与暴力认证 | 公网只暴露宿主 Caddy 80/443；登录限流与冷却；Passkey/密码策略；失败审计 | 外部端口扫描；匿名端点负向测试；限流阈值测试 |
| 会话盗用 | Secure/HttpOnly/SameSite Cookie；闲置与绝对过期；撤权立即吊销 | 过期、撤销、角色变更后的会话测试 |
| CSRF 与来源伪造 | Origin/Fetch 元数据校验；CSRF 防护；可信代理头清理 | 缺失/伪造/跨站来源负向测试 |
| 上传滥用 | 类型、尺寸、内容与配额校验；隔离存储；无执行权限 | 畸形文件、超限、伪造 MIME 测试 |
| Renderer 逃逸与 SSRF | 独立 `internal` 网络；无数据库/OSS/宿主凭据；根只读；页面路由只允许本地协议；输入预算与输出校验 | 外网/内网 URL 拒绝、文件协议拒绝、超时与超限注入、输出类型/体积异常拒绝 |
| 应用容器提权 | 非 root；只读根文件系统；capability 移除；no-new-privileges；资源上限；无 socket | 运行态用户/挂载/能力/端口核对；compose 静态断言 |
| secrets 泄漏 | 目录 0700、文件 0600 root；禁止 `source`/打印；日志、审计、错误与工件脱敏 | 权限/owner 检查；日志样例与发布产物扫描 |
| 供应链篡改 | lockfile；基础镜像 digest；`pnpm audit --prod` 与镜像扫描能力探测 | 锁文件与摘要校验；release 扫描报告与缺口登记 |
| 发布产物替换 | `SHA256SUMS` 与 `build-info`；公开 Release；commit/tag 绑定 | 摘要篡改、缺文件、错 tag 的拒绝测试 |
| 管理台越权 | 服务端角色校验；固定低风险操作队列；无 shell/发布入口 | 角色矩阵、IDOR、CSRF 负向测试 |
| 日志与问题泄漏 | 字段白名单；脱敏；禁止用户内容与凭据 | 日志、问题记录、发布证据的内容扫描 |
| 资源耗尽 | 容器与进程上限；连接/超时限制；磁盘水位；问题聚合 | 压力、超时、磁盘满与 OOM 注入 |
| 主机失陷 | 最小暴露；审计；OSS 备份与恢复；root SSH 过渡边界 | 边界评审与恢复演练 |

补充约束：

- 每条控制必须有可执行验证或运行态证据，不能只以“配置文件存在”证明。
- 新增公网入口、外部凭据或容器挂载前，先补对应威胁行与验证方式。
- 例外必须记录触发条件、范围、补偿控制与到期复查条件。
