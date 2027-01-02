# 认证与安全架构（Auth & Security）

> 归位 GUIWEI 后端知识文档。定位：**谁是谁、能做什么、怎么证明、越界如何被发现**。
> 关联：[总览](./overview.md) · [领域模型](./domain-model.md) · [持久化](./persistence.md) · [接口契约](./api.md) · [模型库](./model-library.md) · [媒体与模型](./media-and-models.md) · [任务与事件](./jobs-and-events.md) · [边界与失败](./edge-cases-and-failures.md) · [可观测与运维](./observability-and-ops.md) · [测试与质量](./testing-and-quality.md)
>
> 实现契约：端点/DTO/错误码以[数据与接口契约](../implementation/data-and-api.md) §7–§8 为准；表结构以迁移文件与[生成字典](./schema.generated.md)为准，会话/授权细节见该文 §3–§4 与 §7。

需求追溯：FR-101–FR-106、NFR-301–NFR-306、NFR-201/NFR-204、C-01/C-04、A-09、OQ-06/OQ-07（编号见 [需求分析](../requirements-analysis.md)）。

## 1. 目的与范围
本文定义服务端的身份认证、会话、邀请与家庭加入、授权（角色 + 对象级）、安全控制（上传校验、秘密、浏览器安全头、审计、限流）与威胁模型。

不覆盖：字段级表结构（见 [persistence](./persistence.md)）、HTTP 端点逐条契约（见 [api](./api.md)）、文件与模型解析细节（见 [media-and-models](./media-and-models.md)）、部署加固命令（见 [observability-and-ops](./observability-and-ops.md)）。

## 2. 术语
| 术语 | 含义 | 约定 |
|------|------|------|
| Passkey | 基于 WebAuthn 的不可导出凭证，由平台认证器（Face ID / Touch ID / Windows Hello / 安全密钥）持有 | 首选登录方式；界面文案中的「Face ID」泛指平台认证器 |
| RP ID | WebAuthn 依赖方标识，等于站点可注册域 | 由 `PUBLIC_ORIGIN` 派生，唯一 |
| 挑战（challenge） | 每次注册/登录由服务端生成的随机值 | 由挑战 UUID 的 16 字节派生为 22 字符 base64url，一次一用，TTL 5 分钟 |
| 会话 | 服务端记录的不透明会话，客户端只持 Cookie 中的随机令牌 | 可吊销、可列举、可审计；无签名密钥 |
| 家庭成员 | 用户与家庭的多对多关系，携带角色与称呼 | 授权的载体；当前产品只允许一个家庭 |
| 有效家庭 | 会话当前选中的家庭 | 所有数据访问的强制作用域 |
| 恢复码 | 一次性备用凭证 | 26 位 Base32、约 130 bit，Argon2id 哈希存储（历史 SHA-256 码兼容但按迁移过期）；无邮件/短信时的账户恢复通道 |
| 对象级授权 | 对具体资源实例校验归属与角色，而非只看端点 | 与路由级角色检查叠加 |

## 3. 设计前提（约束驱动）
| 约束 | 事实 | 派生要求 |
|------|------|----------|
| 单家庭自托管 | 无第三方身份提供商，无邮件、无短信、无 App Store 分发 | 恢复不能依赖邮件；恢复码是唯一自助通道 |
| 客户端是 PWA | iOS 主屏 Web App 与浏览器标签页**存储隔离**；Cookie 不共享 | 会话必须可重建，401 必须走一键重登 |
| 只暴露一个 Web 业务源 | 服务器 ops 的宿主 Caddy 同源提供静态站与 `/api`；展示类图片与模型资产另经 CDN 公开能力 URL 跨源读取 | Cookie 可用 `__Host-` 前缀；业务 API 不需要 CORS；公开能力 URL 只允许无凭据 GET |
| 家庭多成员共用同一数据库 | 一个家庭内多人多设备并发 | 授权必须到对象级；失效角色变更要能打断 |
| 服务端独占秘密 | 浏览器不可信；AI/目录/推送密钥只在服务端 | 任何第三方密钥不下发前端 |
| 已有 VPS 单机 | 无专用 WAF，无集中日志平台 | 限流、审计、告警在应用内实现 |
| 家庭角色 | owner/admin/editor/viewer；`child` 仅历史数据兼容（按 viewer），guest 不设 | 角色矩阵是一等设计，不靠前端隐藏 |
| 三端同一认证契约 | iPhone / iPad / PC 共用同一会话与授权 API；平台差异（导航、布局、输入）只在客户端壳层 | 禁止为某端增加旁路认证；会话按各自存储上下文建立（见 5.6） |

**使用与安全边界**：单家庭自托管、家人共用同一实例；不提供公开注册、多租户/组织、访客分享、跨实例联邦与第三方身份提供商。管理台提供只读运维面与固定低风险队列，应用发布、回滚、恢复与演练只经 `ops` CLI；模型库工作台是管理台内治理模型内容的 Web 入口，与应用发布是两条链（见[模型库](./model-library.md)）。安全目标为防外部冒用、防跨家庭越权与可追溯；不承诺抵御已控制服务端主机、已解锁设备上的本地行为、家庭内部社交工程与国家级流量分析。

## 4. 威胁模型
### 4.1 资产与影响
| 资产 | 泄露影响 | 篡改影响 | 可用性影响 |
|------|----------|----------|------------|
| 家庭位置与物品清单 | 家庭隐私（在家/不在家、贵重物品） | 找物失败、信任崩塌 | 核心功能不可用 |
| 物品照片与模型源文件 | 隐私（含人脸/居所细节） | 展示错误 | 上传/预览失败 |
| 凭证（Passkey 公钥、密码哈希、恢复码哈希） | 无法直接冒用，但可辅助撞库 | 账户被接管 | 无法登录 |
| 会话令牌和审计日志 | 直接冒用会话；行为画像 | 越权操作；追责失真 | 全员被踢；无法定位事故 |
| AI/商品目录密钥 | 费用被盗用、数据出境 | 供应商侧副作用 | AI 能力中断 |

### 4.2 信任边界
```
[设备/浏览器]──TLS──[服务器 ops 宿主 Caddy]──[127.0.0.1:3000 api 进程]──[PostgreSQL]
     │ 不可信                │  可信                 │ 可信
     │                       ├─[Worker]──[AI/目录 Provider]（外部，出信任边界）
     │                       ├─[Renderer 容器]（不可信输入，独立隔离，仅内网）
     │                       └─[数据卷/主机目录]（可信磁盘，文件不可信）
```
- 浏览器输入一律不可信：Cookie、表单、上传字节、WebAuthn 响应、深链参数。
- 外部 Provider 响应不可信：结构必须校验；内容只作建议，不能直接写库。
- 磁盘文件不可信：解析必须在隔离进程/容器内完成（见 [media-and-models](./media-and-models.md)）。
- 数据库与服务端进程可信：安全边界在进程内通过「路由 → 服务 → 数据」三层校验实现。

### 4.3 STRIDE 摘要
| 类别 | 典型场景 | 影响 | 处置 |
|------|----------|------|------|
| 冒用 | 撞库密码、窃取会话 Cookie、重放 WebAuthn 响应 | 账户接管 | Argon2id + 限流 + 挑战一次一用 + Cookie 前缀属性 + Origin 校验 |
| 篡改 | 越权改他人家庭数据、并发覆盖、请求体伪造 familyId | 数据完整性 | 服务端解析家庭作用域，忽略客户端传入的 familyId；乐观锁 `version` |
| 否认 | 成员否认删除/导出操作 | 追责困难 | 审计事件 + 操作者/会话/IP 摘要 |
| 泄露 | 跨家庭 IDOR、导出包泄露、日志打印令牌、公开能力 URL 被转发 | 隐私 | 跨家庭一律 404；导出只走私有鉴权路由；公开能力 URL 不可猜测且不写日志；日志脱敏白名单 |
| 拒绝服务 | 登录爆破、超大上传、AI 配额耗尽、结构校验刷 | 家庭不可用 | 分端点限流、上传/渲染产物体积上限、AI 配额 |
| 提权 | viewer 调用写端点、移除最后一个 owner、成员被移除后旧会话仍有效 | 权限失控 | 服务层角色校验 + 对象归属校验 + 角色变更即吊销/重解析 |

### 4.4 明确不防御
已控制服务端主机者、设备已解锁后的本地行为、家庭内部成员的社交工程、国家级流量分析。产品以审计与角色约束降低影响，不宣称防护。持有公开能力 URL 的第三方读取对应图片或模型资产属于公开分发边界：URL 即读取权限，系统不提供签名、过期或按用户撤销；通过不可枚举、不写日志与删除并解除全部引用后源站 404 限制扩散，不宣称媒体在所有路径上均只对家庭成员可见。

## 5. 身份与凭证
### 5.1 账户标识
| 项 | 设计 | 原因 |
|----|------|------|
| 用户 ID | 服务端生成的不可猜测 ID（UUID/ULID） | 不暴露注册顺序，可作外键 |
| 登录标识 | `login_id`（实例内唯一，稳定、可修改；密码兜底登录与邀请加入用它）；`display_name` 仅用于家庭内展示；`users.email` 可空且默认不采集 | 密码兜底与邀请加入需要可输入标识；不依赖邮箱找回 |
| 发现式登录 | 默认用 Passkey 发现式凭证（无需输入用户名） | PWA 主路径只需一次生物识别 |
| 账户创建 | 默认只能经由有效邀请创建；部署尚无家庭时允许首个 owner 的 bootstrap 注册 | 自托管实例不对公网开放注册 |
| 隐私 | 默认不要求邮箱与手机号；`email` 仅为未来可选通道，不用于登录 | 无邮件通道；减少个人数据 |

### 5.2 Passkey（WebAuthn）
| 阶段 | 客户端 | 服务端 | 约束 |
|------|--------|--------|------|
| 邀请落地 | 打开邀请链接 | `GET /auth/invite/:token` 返回家庭名/角色/有效期（脱敏） | 不返回成员清单；30 次/分钟/IP |
| 注册开始 | 提交显示名（受邀或 bootstrap） | `POST /auth/register/begin`：生成挑战（用途 register，TTL 5 分钟；**挑战行存 `auth_challenges`**，成功时标记 `consumed_at`（过期行保留，无清理任务））；受邀路径校验邀请，部署无家庭时进入 bootstrap（无需邀请） | `residentKey=required`、`userVerification=required`、`attestation: none`（WebAuthn 注册选项，不采集认证器证明；首次注册无可排除凭据） |
| 注册完成 | `navigator.credentials.create` | 校验 origin/rpIdHash/challenge/flags；bootstrap 走 `POST /auth/register/finish` 建用户/凭证/会话（family=null，随后建家庭）；受邀走 `POST /auth/invite/:token/accept` 建用户/凭证/成员/会话；恢复码重注册复用同一注册选项生成器 | 挑战一次一用，失败事务回滚不标记消费 |
| 登录开始 | 点击「使用 Face ID」 | `POST /auth/passkey/begin`：发现式登录（无 allowCredentials）或按登录标识生成挑战（TTL 5 分钟） | 有 Passkey 的账户即可开始（可无家庭，会话 `family=null`） |
| 登录完成 | `navigator.credentials.get` | `POST /auth/passkey/finish`：校验签名/UP/UV/挑战/origin/rpID 与凭证归属；`requireUserVerification=true`，UV=0 的断言拒绝 | 成功后创建新会话令牌（防会话固定）；登录选项 `userVerification=required` |

| 凭证规则 | 设计 | 原因 |
|----------|------|------|
| 存储字段 | `credential_id`（唯一）、COSE 公钥、`counter`、`aaguid`、`transports`、`device_name`、最后使用；BE/BS 备份标志作为可选扩展字段 | 足以做多设备管理与克隆检测 |
| counter | 非备份（BE=0）凭证：count 不增长则通过；（≤已存值且 >0）拒绝并审计；BE=1 凭证不因 count 不变拒绝 | iCloud 钥匙串同步的 Passkey 计数器可能恒为 0，误拒会锁死用户 |
| 备份检测 | `backup_state` 变化写审计，管理页显示「已同步到 iCloud」 | 用户理解凭证可在多台设备使用 |
| 吊销 | 撤销凭证同时吊销该用户其它设备会话（当前会话保留）；删除后既无 Passkey 也无密码时要求恢复码二次验证 | 丢失设备立即止损并保留至少一个认证因子 |

#### 5.2.1 挑战编码与失败分类

| 约束 | 设计 | 原因 |
|------|------|------|
| 挑战表示 | 服务层持有 base64url 字符串；派生规则为挑战 UUID 去连字符后的 16 字节再做 base64url（22 字符，无填充） | 无需回存明文；可由挑战 id 重建期望值 |
| 编码边界 | 传给 `@simplewebauthn/server` 生成选项前先解码为字节；返回前断言 `options.challenge === challengeFromId(id)`，不一致按内部错误 fail-closed | 库对字符串挑战按 UTF-8 再编码一次，会导致浏览器值与 finish 期望值永不相等 |
| finish 比较 | `expectedChallenge` 使用同一 base64url 字符串，并拒绝非规范编码（解码再编码不等于原值） | 与浏览器回传的 clientDataJSON.challenge 逐字符一致 |
| 失败分类 | 对外错误码保持 `AUTH_CHALLENGE_INVALID`，Problem 附 `challengeState`：`not_found`/`expired`/`consumed`/`purpose_mismatch` 可换新挑战重试；`verify_failed`/`credential_duplicate` 为确定性失败 | 前端不能把参数/签名/凭证重复误报成「过期」，避免无界自动重试 |
| 诊断日志 | 服务端结构化日志记录 requestId、路由、`challengeState` 与内部原因（挑战/类型/origin/rpID/UV/UP/counter/签名/格式），不记录挑战、凭据或公钥原文 | 现场可在不泄露秘密的前提下定位失败步骤 |

#### 5.2.2 WebAuthn 参数

| 参数 | 当前实现 | 效果 |
|------|----------|------|
| `residentKey` | `required` | 注册必须创建可发现凭据，发现式登录可以找到 |
| `userVerification`（生成选项） | `required` | 认证器必须执行用户验证 |
| `requireUserVerification`（服务端校验） | `true` | UV=0 的断言被拒绝；step-up 路径 fail-closed |
| `attestationType` | `none` | 不采集认证器证明 |
| `allowCredentials` | 仅在登录请求带 `loginId` 时下发 | Web 登录页默认省略 `loginId`，走发现式 |
| `userHandle` | 首次注册生成 16 字节并持久化到 `users.webauthn_user_handle` | 同一账号新增 Passkey 复用同一 userHandle，系统凭据选择器可归组 |
| `excludeCredentials` | 恢复码新增 Passkey 时填入该账号已有凭据 | 首次注册/受邀注册尚无账号行，列表为空 |
| 备份标志 | `credentialDeviceType==='multiDevice'` 推导 backup eligible，`credentialBackedUp` 作为当前状态 | BE 与 BS 不混用 |

不支持 UV 的旧认证器会在注册或登录时明确失败；这类设备改用密码、恢复码或手机扫码登录，不静默降级为单因素。恢复码换新 Passkey 的 `newPasskey` 路径同样使用上述严格选项。

### 5.3 密码兜底（Argon2id）
| 项 | 设计 | 原因 |
|----|------|------|
| 哈希 | Argon2id，`m=19MiB, t=2, p=1`，每用户随机 salt | 抵抗 GPU 爆破；单机可承受登录频率 |
| 参数升级 | `password_credentials.params_version` 记录参数版本；当前登录路径不自动重算旧哈希 | 保留未来调参的版本位，不在登录时隐式改写 |
| 策略 | 新密码 12–128 字符，允许任意字符，不做复杂度规则；当前未接入常见弱口令表 | 长度优于复杂度 |
| 比对 | 恒定时间比较；用户不存在时也执行一次虚构哈希 | 防时序侧信道与登录标识枚举 |
| 错误 | 统一「凭证不正确」，失败计数按账号与 IP 双维度 | 不泄露账号是否存在 |
| 账号默认状态 | bootstrap 注册 finish 不写密码；受邀注册仅在 Passkey 分支同时提交密码时写入。账号可以长期没有密码 | 密码是可选兜底，不是开户前提 |
| 设置与重置 | 本人经 `POST /auth/password/change`（当前密码或一组未使用恢复码二选一验证）或公开的 `POST /auth/recovery/change`（登录标识 + 恢复码 + 新密码）设置/重置；管理员无法查看或重置成员密码 | 自托管无邮件；避免管理员接管 |
| 失败锁定 | 账号、账号+IP、来源 IP 三个维度共享固定时间窗；账号达到失败阈值且来源 IP 达到下限才锁定；账号+IP/IP 独立短期锁定；成功认证清零 | 抵抗爆破、多实例一致，并避免单一 IP 造成账号锁定 DoS |

### 5.4 恢复码
| 项 | 设计 | 原因 |
|----|------|------|
| 生成 | 注册完成、受邀接受、轮换时生成 10 组，每组 26 位 Base32（字符表为 `A–Z` 去掉 `I`/`O` 再加 `2–9`，约 130 bit 熵），展示时按 4 位分组；明文只在响应中返回一次 | 无邮件找回，需要离线备份通道；高熵降低离线暴力风险 |
| 存储 | 规范化（去连字符与空白、转大写）后用 Argon2id 文本哈希存储；历史 8 位 SHA-256 码保留兼容校验，迁移时未使用旧码按创建时间加 90 天过期 | 新码抗离线爆破；旧码有明确退出窗口 |
| 使用 | 校验未使用且未过期 → 事务内加锁并消费该组 → 设置新密码（可同时登记新 Passkey）→ 吊销该用户全部旧会话并签发新会话 | 一次性；恢复过程本身是高风险操作 |
| 轮换 | 唯一入口 `POST /auth/recovery-codes/rotate` 需当前密码或一组未使用恢复码二选一验证；旧码全部作废并返回新 10 组明文；WebAuthn 断言不作为该二次验证 | 防止仅凭会话就废掉用户已保存的恢复码；无二次验证的旧端点已删除 |
| 刷新与丢失 | 明文只在生成响应中出现一次，刷新或关闭页面后无法再次查看；服务端只保留哈希，账号摘要返回可用组数、格式（新/旧/混合）与最早到期时间 | 避免把长期备用凭证留在浏览器；恢复码是否可用必须按「未使用且未过期」判定 |
| 无密码账号 | 仅有 Passkey、没有密码的账号，设置密码或轮换恢复码只能用一组未使用恢复码完成二次验证；恢复码全部丢失后无法自助设置密码或轮换 | 不把仅有的会话当作账号接管凭据 |
| 恢复新 Passkey | 公开的 `POST /auth/recovery/passkey/begin` 校验恢复码后签发 `purpose=recovery` 挑战，`POST /auth/recovery/change` 的 `newPasskey` 在消费同一组恢复码时登记新 Passkey；当前 Web 界面不发送 `newPasskey` | 后端保留了换设备重建凭证的能力 |
| 耗尽 | 账号页按「可用/旧格式/到期」展示恢复码状态；旧格式是可用总数的子集，不对用户并排呈现两个可相加的数字。全部丢失且无可用凭证：由 owner 在「账号与安全」中通过管理员恢复路径或由运维 CLI 恢复，避免用户被引导到无法完成的表单 | 自托管无法验证身份，安全优于便利；计数语义必须与同屏事实一致 |
| 审计 | 注册/受邀接受/轮换的审计覆盖生成；使用写 `auth.recovery.used` | 恢复是接管账户的最短路径 |

### 5.5 设备与多凭证
设备是用户体验概念，不承担安全边界：凭证侧用 `passkeys.label`/`device_name` 记录名称（未命名时回退为认证器类型描述），会话侧在签发时把 User-Agent 归一为「浏览器 · 系统」摘要（扫码登录写入 PC 的配对标签，均不写原始 UA 作为设备标签）。历史会话的 `device_label` 可能是原始 UA 前缀，读取时由展示层再归一，任何界面都不直出原始 UA。账号页按「设备 → 会话」分组：当前设备置顶，同设备多会话用登录方式、会话创建时间与最近活跃区分；凭证卡片含类型、同步语义（可跨设备/仅本设备）、最近使用与移除确认，会话卡片含友好设备名、登录方式、最近活跃、到期时间与单独登出确认。

### 5.6 iOS PWA 存储隔离下的会话重建
| 场景 | 现象 | 处理 |
|------|------|------|
| 从 Safari 标签页切到主屏 Web App | 新存储上下文，无 Cookie | 首次请求 401 → 登录页 → Passkey 一键完成 |
| 主屏 PWA 被系统清理存储 / 应用内重新安装 | 本地缓存与 Cookie 丢失 | 同上；文案「登录一次即可，无需重新邀请」 |
| Passkey 不在当前设备 | `NotAllowedError` / 无凭证 | 提示「此设备没有凭据」，提供密码登录与恢复码 |
| 多标签页/多窗口 | 会话独立但共享 Cookie | 无需处理；服务端会话可并发使用 |

约束：**不在 `localStorage` 保存任何令牌**；前端只依赖 HttpOnly Cookie；离线缓存带家庭作用域，登录为他人时必须失效（避免同一设备换人后看到旧缓存）。

### 5.7 PC 无桌面认证器时的登录
当前实现可用的路径：

| 路径 | 条件与边界 |
|------|------------|
| Passkey | PC 有 Windows Hello（PIN/指纹/面部）、Touch ID 或 USB 安全密钥，或浏览器在 `navigator.credentials.get` 弹窗中提供手机跨设备认证；服务端不设置 `authenticatorAttachment`，不排除平台、跨平台与 hybrid 认证器；要求 UV 与可发现凭据 |
| 密码 | 账号已设置密码；bootstrap 注册默认不创建密码，受邀注册仅在 Passkey 分支同时提交密码时写入 |
| 恢复码 | `POST /auth/recovery/change` 公开；输入登录标识 + 一组未使用恢复码 + 新密码，消费该组并吊销全部旧会话。无密码账号或密码遗忘时可用 |
| 手机扫码登录 | PC 显示二维码与用户码 → 手机已登录会话核对用户码与 PC 上下文 → Passkey UV step-up 批准 → PC 轮询兑换新会话；PC 全程不调用 WebAuthn，不依赖 Windows Hello。默认可用 |
| 登录后添加 Passkey | `POST /auth/passkeys/begin|finish` 在新鲜 step-up（Passkey UV）或当前密码重验后登记新凭据；`PATCH /auth/passkeys/:id` 重命名用户标签；账号页提供唯一「添加 Passkey」入口与命名回退链 |

#### 5.7.1 手机扫码登录

状态：已实现，默认可用（无需额外开关）。

| 端点 | 权限/限流 | 作用 |
|------|-----------|------|
| `POST /auth/pair/start` | 公开，10 次/分钟/IP；同一 IP 同时最多 3 个 pending 票据 | 生成 32 字节设备码、32 字节二维码 secret、8 位 Base32 用户码（40 bit，仅用于两端比对）与 5 分钟票据；返回服务端生成的二维码 PNG data URL 与只在响应中出现一次的轮询凭证 |
| `GET /auth/pair/status/:pairId` | 公开，60 次/分钟/IP；需 `X-Pair-Poll-Token` | `pending` 返回 202；批准后在**同一事务**内消费票据并签发全新会话（设置 `__Host-` 会话 Cookie）；拒绝 403、过期 410、已消费 409、凭证错误 404 |
| `POST /auth/pair/inspect` | 成员，20 次/分钟/IP+会话 | 手机校验二维码 secret + 用户码，返回脱敏 PC 上下文（浏览器/系统摘要、脱敏 IP、发起时间）与 60 秒 `device_approve` step-up 挑战；账号无 Passkey 返回 422 `PAIR_STEPUP_REQUIRED` |
| `POST /auth/pair/approve` | 成员，10 次/分钟/IP+会话 | 绑定 `pairId + qrSecret + userCode + challengeId + session.userId + purpose=device_approve`，要求 UV=true 的断言；成功置 `approved`，等待 PC 消费 |
| `POST /auth/pair/deny` | 成员，10 次/分钟/IP+会话 | 显式拒绝；PC 轮询得到 403 `PAIR_DENIED` |

- 状态机为 `pending → approved → consumed`，另有 `denied` 与 `expired`；票据 TTL 5 分钟，只允许一次消费，`approved → consumed` 与会话签发同事务，并发轮询只有一个成功。
- 设备码与二维码 secret 分离且只存 SHA-256；二维码 secret 只放在 `/pair#s=...&c=...` 的 URL fragment，H5 读取后立即 `history.replaceState` 清除，不进入查询串或日志。
- PC 页面展示服务端 PNG、用户码、倒计时与重新生成；每 5 秒轮询，退避由 `intervalSeconds` 与 429 表达。手机页展示用户码、PC 标签/浏览器/脱敏 IP/发起时间，「批准」是视觉主操作、「拒绝」是次操作，两者都需要用户先核对同屏用户码；批准仍需 Passkey UV。
- 审计动作：`auth.pair.started`、`auth.pair.approved`、`auth.pair.denied`、`auth.pair.consumed`、`auth.pair.stepup_failed`、`auth.pair.cleanup`；不记录二维码、secret、用户码或凭证内容。
- `ops.cleanup` 的 `auth-pair` 目标在票据终结/过期 24 小时后分批删除并写审计。
- 残余风险：QRLJacking 与跨设备钓鱼不能靠协议根除，只能依赖用户码 + PC 上下文核对 + 默认拒绝 + 短 TTL + 单次消费 + 限流与审计降低成功率；手机页内摄像头扫码未实现（需用系统相机）；用户码为 40 bit，不作为 bearer token；真机链路未纳入自动化验证。相机被拒时手机可输入 PC 展示的用户码走 §5.8 的领取路径，这条兜底路径已实现；密码与恢复码仍是跨设备登录的替代路径。

### 5.8 扫码用户码兜底（相机被拒）

扫码登录的二维码 secret 仍只在 URL fragment 中传递；当手机无法使用相机时，用户可输入 PC 展示的 8 位用户码（Base32，展示形 `ABCD-EFGH`）定位待批准票据：

- 用户码只在 pending 票据内唯一、随票据 5 分钟过期，不是 bearer token；服务端按会话 + IP 限流并对失败领取写审计（不记录用户码原文）；
- 领取只返回 PC 上下文与一次性 step-up 挑战（`device_approve`，绑定 `pairId + 用户 id`）；批准仍必须通过 Passkey UV 断言，且票据保持一次性、单次消费；
- 扫码路径（qrSecret + 用户码）与用户码路径共用同一批准/拒绝状态机，任一单独泄露都不足以换取会话。

## 6. 会话## 6. 会话
### 6.1 会话模型
| 字段 | 语义 | 备注 |
|------|------|------|
| `id` | 内部 ID（UUID） | 用于 API 引用与吊销 |
| `token_hash` | 随机令牌的 SHA-256 | 令牌本体只出现在 Cookie，DB 泄露不可直接使用 |
| `user_id` / `active_family_id` | 归属与当前家庭 | 每次请求校验成员关系；设备维度由 UA/设备标签派生，必要时加 `device_id` 扩展列 |
| `created_at` / `last_seen_at` | 生命周期 | 闲置窗口从 `last_seen_at` 起算；每次请求续期，无需额外列 |
| `expires_at` | 滑动上限 | `min(now + SESSION_TTL_DAYS, created_at + SESSION_ABSOLUTE_DAYS)`，续期不能突破绝对上限 |
| `revoked_at` | 吊销 | 吊销原因写审计，不占业务列 |
| `ip` / `user_agent` | 风险信号 | 可空；日志与审计只保留摘要 |

Cookie：HTTPS 部署名 `__Host-guiwei_sid`（前缀强制 Secure、Path=/、无 Domain）；`HttpOnly`；`Secure`；`SameSite=Lax`；`Path=/`。`SESSION_COOKIE_SECURE=false` 只用于本机 HTTP 开发：改用无前缀 `guiwei_sid` 并去掉 Secure（前缀与 Secure 无法在 HTTP 下同时成立），仍保留 HttpOnly/SameSite/Path；HTTPS 环境必须保持默认值。服务端只解析当前安全模式对应的 Cookie 名，避免子域注入的裸 Cookie 在 HTTPS 下被接受。

### 6.2 生命周期与吊销
| 事件 | 行为 |
|------|------|
| 登录/恢复/扫码兑换成功 | 创建新会话（防固定），旧匿名会话丢弃；扫码票据同事务标记 `consumed` |
| 滑动续期 | 每次成功解析写 `last_seen_at` 与 `expires_at`，后者以 `created_at + SESSION_ABSOLUTE_DAYS` 封顶 |
| 主动登出 | 吊销当前会话并清 Cookie |
| 登出全部设备 | 吊销该用户全部会话 |
| 改密码 | 吊销**除当前会话外**的全部会话，当前会话轮换令牌 |
| 恢复码使用 | 吊销该用户**全部旧会话**（含调用前会话），随后签发新会话 |
| 撤销 Passkey | 吊销该用户其它设备会话（当前会话保留）；删除后既无 Passkey 也无密码时要求恢复码二次验证 |
| 角色变更 | 角色实际变化时，同事务吊销目标成员在该家庭作用域（含未绑定活动家庭）的会话；角色仍每次请求从成员关系解析，降权立即生效 |
| 所有权转移 | 不吊销会话：双方角色在同事务内交换，下一次请求按新成员关系解析 |
| 成员被移除 | 同事务吊销该成员在该家庭作用域（含未绑定活动家庭）的会话 |
| 主动退出家庭 | 删除成员关系并清空该用户所有会话的 `active_family_id`；其它设备下一次请求解析为无家庭会话（`family=null`），由 `FamilyGate` 进入「创建或加入家庭」，不是 401 |
| 家庭成员关系被清空 | 会话解析发现 `active_family_id` 已无对应成员关系时按会话失效处理（401），前端清快照并回登录/家庭入口 |

### 6.3 CSRF 与 Origin 校验
写请求来源校验在 API 传输层统一执行，位置早于业务鉴权与请求体解析：被拒绝的跨站请求不会进入任何 handler，也不会触发业务副作用。

| 层 | 规则 |
|----|------|
| Cookie | 会话 Cookie `SameSite=Lax` 阻断跨站写请求自动携带 Cookie；Cookie 前缀与 Secure 属性见 §6.1 |
| Origin | 所有非 GET/HEAD 请求要求 `Origin` 与 `PUBLIC_ORIGIN` 的规范化 origin **完全相等**；缺失 `Origin` 时回退 `Referer` 的 origin；两者都缺失即拒绝 |
| 重复/畸形头 | 重复 `Origin`/`Referer`/`Content-Type`/`Sec-Fetch-Site`、`Origin: null`、带 userinfo/路径/查询、scheme 或端口不一致一律拒绝 |
| Fetch 元数据 | 存在 `Sec-Fetch-Site` 时只接受 `same-origin` 或 `none`；`cross-site`、`same-site` 与畸形值拒绝 |
| 内容类型 | JSON 写端点只接受 `application/json`（可选 `charset=utf-8`）；拒绝 `text/plain`、表单编码与 multipart；字节流写端点只接受 `application/octet-stream`，且必须命中精确白名单（方法 + 路径 + 体积上限）：`PUT /media/uploads/:id/content` 与 `POST /render-jobs/:id/complete`；白名单外路径的 octet-stream 一律 415，`Content-Length` 超端点上限提前 413 |
| 无体写请求 | 未声明请求体（无 `Content-Length`/`Transfer-Encoding`）时允许缺少 `Content-Type`；声明有体但缺内容类型拒绝 |
| CSP 报告 | `/api/v1/security/csp-report` 只接受 `application/csp-report` 与 `application/reports+json`；它是无状态诊断通道，按来源 IP 限流并脱敏后写审计 |
| 拒绝响应 | 来源问题 403 `FORBIDDEN`，内容类型问题 415 `UNSUPPORTED_FORMAT`；审计动作 `security.csrf.rejected` 记录原因码、方法与路径，不记录来源原文、Cookie 或请求体 |
| GET 无副作用 | 所有变更必须用非 GET 方法，禁止「链接触发操作」；GET/HEAD 不校验来源 |
| SSE | `EventSource` 同源携带 Cookie；端点只读、先鉴权再订阅、校验资源归属 |
| 不采用双提交 Token | 业务 API 单源同站（无跨域写、无第三方嵌入）+ `SameSite=Lax` + Origin 精确匹配 + Fetch Metadata + 严格内容类型已覆盖浏览器 CSRF 面；公开能力 URL 的 CORS `*` 只用于无凭据 GET，不改变写请求边界，且不需要前端保存第二份令牌；开放跨域写 API 或引入第三方嵌入时再加 Token |
| 非浏览器客户端 | 没有浏览器自动附加的来源信息，必须显式发送与 `PUBLIC_ORIGIN` 一致的 `Origin`（或同源 `Referer`）；API 当前不提供 Bearer Token 旁路 |

### 6.4 账号停用与成员治理（owner）

账号 `status` 是登录裁决的一部分：`suspended` 账号即使密码或 Passkey 断言正确也不得签发会话（避免“登录成功但下一请求被判定无会话”的假成功），停用动作在同一事务内吊销该账号全部会话并通知本人；恢复只把状态置回 `active`，不恢复旧会话。

家庭 owner 可对当前家庭有效成员执行：修改显示名、停用/恢复、查看安全总览（活跃会话/Passkey/恢复码的治理事实，不含凭据明文或恢复码原文）、定向吊销单个或全部会话、吊销 Passkey、吊销未使用恢复码。所有动作写审计；目标必须是本家庭有效成员，跨家庭统一按不存在处理。显示名自助修改只允许本人修改自己的显示名，登录名变更仍走受控路径。

## 7. 邀请与家庭角色## 7. 邀请与家庭角色
### 7.1 邀请
| 项 | 设计 | 原因 |
|----|------|------|
| 令牌 | 32 字节 CSPRNG，Base64URL（43 字符） | 可分享、不可猜测，可放在 URL 路径 |
| 存储 | 只存 SHA-256 哈希 + 前 6 位展示前缀 | 数据库泄露不能使用邀请 |
| 有效期 / 次数 | 默认 7 天（1–30 天）；默认 1 次（1–20 次），支持 `maxUses` | 分享链接扩散窗口有限 |
| 角色 | 创建时只能指定 editor / viewer | 不能通过邀请提升到 admin/owner |
| 撤销 | 创建者或 admin 以上可撤销，撤销后立即失效 | 误分享可止损 |
| 预校验 | `GET /auth/invite/:token` 返回家庭名、邀请人称呼、角色、是否有效、失效原因与有效期 | 落地页可用；不返回成员清单、剩余次数或 token |
| 限流 / 审计 | 预校验 30 次/分钟/IP；创建 10 次/分钟（IP+会话维度）；接受 10 次/分钟（进程内，按会话成员或来源 IP 分桶）；创建/撤销/接受写审计 | 限制枚举与批量刷邀请；家庭管理员可查操作记录 |

加入流程：新成员「预校验 → 显示名（+可选密码）→ 注册 Passkey → `POST /auth/invite/:token/accept` 事务内建用户/凭证/成员关系、标记邀请已用、建会话并返回恢复码明文」；已有账户「登录 → 同一接受端点」，已登录但无家庭的账户（含注册 finish 后未建家庭的半注册用户）只带会话与空 body 接受，服务端以会话身份加入、不要求密码；匿名已有账户仍校验登录标识+密码。已在本家庭的重复接受返回 410 `INVITE_INVALID`（detail 说明已是成员），跨家庭邀请返回 404；受邀注册提交的 `loginId` 已被占用时返回 409 `CONFLICT`（不是 500）；客户端以幂等键重试首次请求时由幂等记录重放，不重复建成员。邀请失效返回可读原因（过期/用尽/撤销）。
初始化流程（部署尚无家庭）：`POST /auth/register/begin`（无邀请）→ `POST /auth/register/finish` 建用户/Passkey/会话（`family=null`）→ `POST /family` 创建家庭并成为 owner。finish 成功即建立会话，家庭创建失败不重放注册，可按同一 `Idempotency-Key` 重试 `POST /family` 或改用邀请加入，恢复码在 finish 后即展示；`POST /family` 的幂等键按会话 `userId` 作用域，同键重试重放首次响应，客户端把 409 `FAMILY_EXISTS` 视为首次请求已提交并刷新会话；首个家庭建立后，无邀请注册返回 403 `BOOTSTRAP_CLOSED`。

### 7.2 角色矩阵
> 角色为 owner/admin/editor/viewer（ADR-139）；`child` 仅历史数据兼容，按 viewer 处理且不出现在成员管理 UI；当前不做访客角色/分享（ADR-141）。

| 能力 | owner | admin | editor | viewer |
|------|:-----:|:-----:|:------:|:------:|
| 查看场景/物品/位置/搜索 | ✅ | ✅ | ✅ | ✅ |
| 增删改物品/移动/拆分/借还 | ✅ | ✅ | ✅ | ❌ |
| 收纳盒、柜子、房间结构 | ✅ | ✅ | ✅ | ❌ |
| 库存取用/补货/盘点 | ✅ | ✅ | ✅ | ❌ |
| 模型库：本家庭模型的生成/预览确认/发布/删除与绑定 | ✅ | ✅ | ✅ | ❌ |
| 模型库：全局系统库管理（系统模型创建/审核/发布/提升/删除/发行） | ✅ | ✅ | ❌ | ❌ |
| 邀请成员 / 修改角色 / 移除成员 | ✅ | ✅ | ❌ | ❌ |
| 家庭设置/AI 可用性/容量默认值 | ✅ | ✅ | ❌ | ❌ |
| 数据导出/回收站恢复与彻底删除 | ✅ | ✅ | ❌ | ❌ |
| 家庭注销/所有权转移 | ✅ | ❌ | ❌ | ❌ |

- 模型库只由两个谓词判定权限：**管理员**（owner/admin）管理全局系统库与本家庭的家庭模型；**普通成员**（具备家庭写权限的成员，editor）在所属家庭内管理家庭模型并绑定物品。只读成员（viewer）无家庭写权限，在模型库只读。系统模型的创建、审核、发布、提升、删除与导入导出仅管理员执行，在模型库工作台完成；发布即设置模型当前 revision，不依赖 Web 之外的离线审批流程。不存在跨家庭管理：任何角色访问其他家庭模型一律 404。领域语义见[模型库](./model-library.md)。
- 模型库消费的身份谓词：`is_admin`（角色为 owner/admin）与家庭写权限（角色为 owner/admin/editor）；viewer 不具备家庭写权限。
- 只读成员（viewer）在 UI 看到控件禁用 + 一句原因，不隐藏入口；写接口返回 403 `FORBIDDEN`。

### 7.3 多家庭预留
数据模型允许用户与家庭多对多；当前产品只允许一个家庭：`POST /family` 对已有成员关系返回 409 `FAMILY_EXISTS`，接受其它家庭的邀请返回 404，不提供切换端点与 UI。会话携带 `active_family_id`，无值时回退到首个成员关系；所有查询与写入都以有效家庭为作用域；**服务端不接受客户端传入的 familyId 作为授权依据**。当前不做访客只读分享（ADR-141）。

## 8. 授权
### 8.1 三层校验
| 层 | 职责 | 失败行为 |
|----|------|----------|
| 路由层 | 是否已登录、是否属于有效家庭、是否具备角色要求的动作 | 401 / 403 |
| 服务层 | 具体资源是否属于有效家庭、状态是否允许、不变量 | 404（跨家庭不泄露存在性）/ 409 / 422 |
| 数据层 | 查询条件强制带 `family_id`（必要时叠加 RLS） | 返回空集，由服务层转 404 |

实现约定：每个需要家庭作用域的仓库方法签名必须显式接收 `familyScope`，禁止从全局变量或请求对象隐式取；代码评审把「漏传作用域」视为阻断项。

### 8.2 对象级校验规则
| 资源 | 校验方式 |
|------|----------|
| 物品、容器 | 通过自身或父级（格位→柜子→房间）解析家庭；更新/删除要求角色 ≥ editor |
| 柜子结构 | 需 `version` 乐观锁 + 角色 ≥ editor + 结构不变量（迁移不丢物品） |
| 模型绑定 | 只允许绑定可见且已发布的模型（系统模型或所属家庭的已发布家庭模型）；跨家庭引用 404；系统模型对所有成员只读，家庭模型管理限所属家庭成员 |
| 上传会话 | 只能由创建者会话继续分片；完成后绑定家庭 |
| 任务进度 SSE | 任务必须属于有效家庭；订阅者需有该资源的读权限 |
| 导出包/邀请链接 | 导出包只走私有 `/api/v1/media/:fileId/content`（会话鉴权；导出过期后不再返回下载地址，物理文件由媒体 GC 回收），不进入公开 CDN 能力 URL；邀请链接为家庭成员邀请；**访客只读分享为 P1 边界，当前不提供**（ADR-141） |
| 审计日志 | 家庭管理员可查本家庭（P1 视图）；部署级排障经数据库/SSH，不设 Web ops 账号 |

### 8.3 RLS 结论
安全侧要求：**应用层对象级校验是权威边界**；PostgreSQL RLS 作为可选纵深防御，不替代服务层校验。是否启用、成本与迁移约束以 [persistence](./persistence.md) 的结论为准。若启用，必须满足：连接池内每次事务 `SET LOCAL app.family_id`；新表默认带策略（迁移模板强制）；运维脚本与迁移使用绕过策略的专用角色；测试覆盖「漏设上下文必须失败」。默认形态（单家庭自托管）下不启用 RLS 的理由：作用域错误可被服务层测试覆盖，而 RLS 引入连接池上下文泄漏与调试成本，收益主要在多家庭 / 多租户 SaaS 阶段才显著。

### 8.4 高危操作限制
| 操作 | 要求 |
|------|------|
| 家庭数据导出 | 近期重新认证（5 分钟窗口）+ 限流（3 次/小时）+ 异步打包 + 私有鉴权下载（过期后不再返回地址）+ 审计 |
| 家庭注销 | 仅 owner + 重新认证 + 输入家庭名确认 + 30 天冷静期 + 站内通知其他成员 |
| 所有权转移 | 仅 owner + 目标必须是本家庭其它非 owner 成员 + 二次确认 + 幂等键 + 审计；step-up 重新认证未接入 |
| 移除成员 | admin 以上 + 二次确认 + 立即吊销其会话 + 审计（含被移除者可见记录） |
| 回收站彻底删除 | admin 以上 + 二次确认 + 审计 + 不可恢复提示 |
| 管理台批量操作 | 管理角色（owner/admin）+ 允许清单 + 审计 |
| 模型发行物导入 | 仅管理员 + dry-run 冲突清单 + 导入前备份 + 单事务全量替换系统模型当前集 |
| 密钥/配置变更 | 仅部署凭据（环境变量/容器密钥），不提供 Web 入口 |

上表是安全要求；家庭注销冷静期到期执行器已接入每日 `ops.cleanup` 的 `family-deletion` 目标（到期物理删除家庭数据与媒体前缀），step-up 重新认证仍不在当前运行面；验收按当前实现的能力边界判定，不按「均已要求重新认证」表述。

## 9. 安全控制
### 9.1 上传校验链（摘要）
| 阶段 | 检查 | 失败处置 |
|------|------|----------|
| 会话 | 登录 + 家庭作用域 + 角色 + 配额 | 401/403/429 |
| 声明 | 文件名只作展示并清洗（拒绝路径分隔符、`.`/`..`、NUL 与控制字符、超长）；MIME 白名单、大小上限、kind 与 referenceContext 匹配 | 422/415/413 |
| 字节 | 魔数与声明一致（JPEG/PNG/WebP/AVIF；HEIC/HEIF 当前不支持，见 ADR-158） | 415 |
| 内容 | 图片解码并重编码去 EXIF/GPS；模型参考只接收照片（`reference_source`），当前不接收 GLB/OBJ/USDZ/PLY 与 ZIP | 422 / 415 |
| 隔离 | 解析在无网络、只读挂载、CPU/内存/时间限额的子进程或容器内 | 超时/崩溃隔离，不入库 |
| 归档 | 内容寻址落盘、引用登记、审计 | 回滚过程文件 |

### 9.2 秘密管理
| 秘密 | 存放 | 轮换 | 边界 |
|------|------|------|------|
| 数据库口令 | 容器密钥/环境文件（权限 600） | 按需 | 仅 API/Worker |
| AI/目录 Provider Key | 同上，按 Provider 分开 | 支持双 Key 灰度替换 | 仅 Worker；绝不下发前端 |
| 推送密钥（P1 边界） | 当前不做 Web Push，不配置 | 不适用 | 仅 Worker（启用时） |
| 会话 | **无签名密钥**（不透明随机令牌） | 不适用 | 减少一个高价值秘密 |
| 密码胡椒（可选） | 环境变量 | 支持双胡椒过渡 | 泄露数据库仍需主机权限 |

### 9.3 传输与浏览器安全头
入口（服务器 ops 的宿主 Caddy）在站点级统一设置安全头；本仓库只定义策略要求与 CSP 报告契约，不生成、不分发、不校验入口配置。开发与生产使用同一形状的策略，差异只在证书、HSTS 启用状态与 CDN 来源。

| 头 | 值 | 目的 |
|----|----|------|
| `Strict-Transport-Security` | 生产 `max-age=31536000; includeSubDomains`；开发在设备完成内部 CA 根证书信任后才启用 | 强制 HTTPS；避免未信任根证书的设备被锁死 |
| `Content-Security-Policy` | `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'wasm-unsafe-eval' [CDN]; style-src 'self' 'unsafe-inline' [CDN]; img-src 'self' data: blob: [CDN]; font-src 'self' data: [CDN]; connect-src 'self' [CDN]; worker-src 'self' blob:; manifest-src 'self'; media-src 'self' blob: data:; report-uri /api/v1/security/csp-report; upgrade-insecure-requests` | 阻断注入与未授权外联；不使用 `unsafe-eval`，页面入口不含内联脚本；`'wasm-unsafe-eval'` 只允许本站扫码 WASM 编译 |
| `Content-Security-Policy-Report-Only` | 与强制策略同一策略串，由服务器 ops 的入口配置选择报告模式 | 先收集违规再切强制；报告发往 API 脱敏后写审计；应用不读取入口模式开关 |
| `X-Content-Type-Options` | `nosniff` | 阻止类型嗅探 |
| `X-Frame-Options` | `DENY` | 禁止被嵌入框架（与 `frame-ancestors 'none'` 叠加） |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | 跨源请求只发送来源、不泄露路径；能力 URL 不进入跨源 Referer |
| `Cross-Origin-Opener-Policy` | `same-origin` | 隔离窗口引用 |
| `Cross-Origin-Resource-Policy` | 页面与非资源 `same-origin`；`/assets/*` 与公开能力 URL 为 `cross-origin`（CDN 跨域加载脚本、图片与模型资产） | 控制跨源读取 |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=()` | 只开放产品实际需要的能力（拍照不使用麦克风与定位） |
| `Cache-Control` | 入口/`sw.js`/`manifest`/启动脚本 `no-cache`；`/assets/*` 与 `/api/v1/cdn/*` 一年 immutable | 更新可见且带 hash/内容标识的资源长缓存 |

`[CDN]` 是站点资源基址与 API `CDN_BASE_URL` 指向的 CDN 源：`img-src`/`connect-src` 覆盖图片与模型资产加载，`script-src`/`style-src`/`font-src` 覆盖站点资源。入口 Caddy 不在本仓库，加入该来源是服务器 ops 入口配置的固定要求；本仓库不生成或校验该配置。

`style-src` 允许 `'unsafe-inline'` 是因为 React 内联样式与首屏关键 CSS 依赖 style 属性；样式注入不能执行脚本，脚本侧仍保持无内联、无 `unsafe-eval`；`'wasm-unsafe-eval'` 仅用于本站扫码回退的 WebAssembly 编译，不放行字符串求值，也不引入第三方来源。CSP 只放行应用实际使用的来源。

扫码回退使用站点自托管或站点 CDN 的 zxing-wasm reader WASM，不使用 Worker。宿主入口配置升级时在现有 `script-src` 中追加 `'wasm-unsafe-eval'`，保留 CDN 源与既有 nonce/hash，不改成 `'unsafe-eval'`；`connect-src` 保留同源与站点 CDN 源以 fetch WASM；该能力不改变 `worker-src`。CDN 对 `/assets/wasm/*.wasm` 返回 `Content-Type: application/wasm`、精确允许站点 Origin 的 CORS（无凭据）、优先提供 `.br` 或 gzip/Zstd 并回传 `Vary: Accept-Encoding`，缓存为 `public, max-age=31536000, immutable`。

### 9.3.1 静态资源回退边界
- `/assets/<path>` 只由文件服务器直出，缺失返回 404；**不回退入口文档**，避免缺失的哈希资源被错误缓存为 HTML。
- SPA 回退只对无扩展名的页面路径生效（`/`、`/admin`、`/cabinets/<id>` 等）；带扩展名的静态路径缺失返回 404。
- 入口文档、Service Worker、manifest 与启动脚本使用 `no-cache`，版本切换后更新可见。

### 9.3.2 公开能力 URL 边界
- 展示类图片与模型资产通过 `GET /api/v1/cdn/media/:fileId/content`、`GET /api/v1/cdn/model-assets/:sha256` 公开分发，不要求会话，也不按家庭过滤；UUID / `sha256` 即读取权限，不提供签名或过期，不目录列举。
- 公开媒体路由只服务展示类图片，`reference_source`、`import_csv`、`export_archive` 等私有用途返回 404；公开模型资产路由按 `sha256` 读取已提交内容寻址资产，拒绝 `export_archive`、`import_csv` 与 `reference_source`，不按家庭或模型可见性过滤。私有路由 `/api/v1/media/...`、`/api/v1/model-assets/...` 保留会话与家庭/可见性校验，导出归档只走私有 URL。
- 响应带 `Cache-Control: public, max-age=31536000, immutable`、内容摘要弱 ETag、`Access-Control-Allow-Origin: *`（无凭据）、`Cross-Origin-Resource-Policy: cross-origin` 与 `nosniff`；支持 `If-None-Match` 304。
- URL 泄露即内容可读，这是公开分发的明确取舍，不宣称媒体在所有路径上均只对家庭成员可见。删除并解除全部引用后源站 404，CDN 边缘可能保留至 TTL；`ops cdn refresh` 提交按 URL 失效，传播完成前旧副本仍可能命中。
- 应用日志与审计不记录能力 URL；入口访问日志的路径处理由服务器 ops 的入口配置负责。

### 9.4 AI 数据最小化
AI 默认开启：部署级 `AI_ENABLED`（kill switch）与管理员配置的家庭/成员可用性同时为真才可调用；成员无需逐人同意，但界面披露数据流向与关闭方式。发送前重编码图片（去 EXIF/GPS/设备信息），只发送当前请求所需字段；不发送其他家庭数据与全量物品清单。Provider 侧选择关闭训练与最小留存；跨境 Provider 需在启用前评估并在界面披露。用户输入按「数据」分隔不作为指令，模型无写工具，输出必须过 Zod 结构化校验；缓存以内容哈希为键，命中不重复发送。

### 9.5 审计事件清单
| 类别 | 事件 |
|------|------|
| 认证 | `auth.register`、`auth.login.passkey` / `auth.login.password` / `auth.login.failed` / `auth.login.locked`、`auth.password.set`、`auth.recovery.used` / `auth.recovery_codes.rotated`、`auth.passkey.revoke`、`auth.pair.started` / `auth.pair.approved` / `auth.pair.denied` / `auth.pair.consumed` / `auth.pair.stepup_failed`、`auth.throttle.cleanup` / `auth.pair.cleanup`（`ops.cleanup` 删除过期行，只含行数/批次数） |
| 会话 | `auth.session.revoked`、`auth.sessions.revoke_all`、`auth.logout` |
| 家庭 | `family.create` / `family.update`、`family.invitation.create` / `family.invitation.revoke` / `family.invitation.accept`、`family.member.role_changed` / `family.member.ai_access_changed` / `family.member.nickname_changed` / `family.member.remove` / `family.member.leave`、`family.owner_transfer`、`family.deletion_request` / `family.deletion_cancelled`、`family.preferences.update` |
| 数据高危 | `export.create` / `export.download`、`trash.purge`、`backup.download`、`ops.batch` |
| 媒体 | `upload.rejected`（创建/写入/完成阶段的格式、大小、哈希、文件名拒绝；摘要含阶段与失败码，不含文件名原文） |
| 传输层安全 | `security.csrf.rejected`（写请求来源/内容类型拒绝）、`security.csp.violation`（CSP 违规报告，保留路径与指令并脱敏） |
| AI | `family.member.ai_access_changed`、`ai.quota_exceeded`、`ai.provider_error` |

审计字段：时间（UTC）、家庭、操作者、会话、动作、目标类型与 ID、结果、失败原因码、请求 ID、IP 摘要；不记录密码、恢复码、令牌、照片内容、AI 原始响应全文。

### 9.6 限流与暴力破解防护
| 端点组 | 限额（默认） | 键 | 超限行为 |
|--------|--------------|----|----------|
| 密码登录 | 路由 10 次/分钟（来源 IP）；固定窗 `AUTH_THROTTLE_WINDOW_SECONDS`（900s）；账号失败 `AUTH_ACCOUNT_FAILURE_LIMIT`=10 且不同来源 IP ≥ `AUTH_ACCOUNT_DISTINCT_IP_MIN`=2；账号+IP 失败 `AUTH_PAIR_FAILURE_LIMIT`=10；来源 IP 失败 `AUTH_IP_FAILURE_LIMIT`=30 | 来源 IP；账号、账号+IP、来源 IP | 429 `RATE_LIMITED` + `retryAfter`；账号锁定按 2 的幂退避（基础 30s、封顶 900s）；成功清零 |
| Passkey 认证 | begin/finish 各 10 次/分钟（来源 IP）；与密码登录共享数据库窗口/阈值；已知账号时同时检查账号与账号+IP，发现式挑战先按 IP、解析出凭证归属后补查账号；登录 finish 的 `AUTH_CHALLENGE_INVALID`（含 `verify_failed`、凭据格式非法/未注册）计入失败，注册 finish 不计入 | 来源 IP；账号+IP、账号 | 429 `RATE_LIMITED` + `retryAfter` |
| 恢复码/重置 | `POST /auth/recovery/change` 与 `POST /auth/recovery/passkey/begin` 各 5 次/小时（来源 IP 或会话成员）；不因密码账号锁定而阻断（保留自助恢复）；仍受账号+IP/IP 计数 | 来源 IP；账号+IP | 429 `RATE_LIMITED` + `retryAfter`；恢复成功清账号计数 |
| 账号安全写 | 改密、恢复码轮换、登出全部、撤销 Passkey 均 5–10 次/分钟（会话成员或来源 IP）；恢复码轮换另受数据库账号/IP 失败计数 | 会话成员；账号、IP | 429 `RATE_LIMITED` + `retryAfter` |
| PC 扫码登录 | `start` 10 次/分钟/IP 且同 IP 同时 pending ≤3；`status` 60 次/分钟/IP；`inspect` 20 次/分钟/IP+会话；`approve`/`deny` 各 10 次/分钟/IP+会话 | 来源 IP；IP+会话 | 429 `RATE_LIMITED` + `retryAfter`；待批准票据过多按同一码拒绝 |
| 邀请预校验 / 创建 / 接受 | 预校验 30 次/分钟（来源 IP）；创建 10 次/分钟（IP+会话）；接受 10 次/分钟（会话成员或来源 IP） | 来源 IP；IP+会话；会话成员 | 429 `RATE_LIMITED` + `retryAfter` |
| 上传会话 | 创建 30 次/分钟/主体、并发 3/家庭 | 会话成员或来源 IP；家庭 | 429/423 |
| AI 调用 | 识别/找物 300 次/月、10 次/分钟；模型生成独立配额；成员可用性由管理员配置 | 家庭 | 429 + 前端降级 |
| 结构校验 / 应用 | 30 次/分钟；10 次/分钟 | 用户；家庭 | 429 |
| 导出 | 3 次/小时 | 家庭 | 429 |

认证域只对路由显式声明 `rateLimit` 的端点做进程内固定窗限流；扫码配对的 pending 上限由服务层按来源 IP 摘要另行收紧。账号读取端点没有端点级限额，也没有全局写接口限额层。

响应统一带 `RateLimit-Limit/Remaining/Reset` 与 `Retry-After`。路由级固定窗限流仍是进程内第一道闸；登录/Passkey/恢复码的失败计数、短期锁定与退避写数据库表 `auth_login_attempts`（键摘要不存明文），进程重启与多实例共享同一状态。账号锁定要求失败阈值与不同来源 IP 数下限同时满足：单一 IP 只能触发账号+IP 锁定，不能无限造成账号锁定。客户端 IP 由服务器 ops 的宿主 Caddy 覆盖 `X-Forwarded-For`/`X-Real-IP` 后，经宿主回环 `127.0.0.1:3000` 传入；API 端口不发布公网。锁定到期自动恢复；成功认证清账号与账号+IP 计数，不清来源 IP 的全局计数（避免用自有账号重置攻击来源）。

## 10. 不变量与失败策略
| 不变量 | 检测方式 | 违反时行为 |
|--------|----------|------------|
| 每个家庭至少一个 owner | 成员变更事务内计数 | 409 拒绝操作 |
| 所有业务查询带家庭作用域 | 仓库签名强制 + 跨家庭集成测试 | 返回空 → 404 |
| WebAuthn 挑战一次一用且未过期 | 事务内 `SELECT … FOR UPDATE` + `consumed_at` 标记 + `expires_at` 判定 | 拒绝并审计；失败事务回滚不标记消费 |
| 会话令牌仅以哈希入库 | 迁移/测试断言 | 阻断发布 |
| 恢复码只能使用一次 | 事务内 `FOR UPDATE` 锁定未使用行 + `used_at` | 拒绝 |
| 角色变更立即生效 | 每请求解析成员角色；角色实际变化时同事务吊销目标成员会话 | 失败则回退为无权限 |
| 敏感操作留审计 | 事件与业务同事务写审计 | 写失败则操作失败 |
| 上传先校验后持久化 | 校验失败不写正式路径 | 删除过程文件 |
| 公开能力 URL 只返回路由允许的内容 | 路由白名单/拒绝清单 + 私有用途负向测试 | 返回 404，不回落目录列举或私有数据 |

失败策略：认证失败一律不区分「用户不存在/凭证错误」；越权返回 404（仅同家庭内角色不足返回 403）；429 与 503 带可读原因码，前端按码降级（见 [api](./api.md)）。

## 11. 验收清单
| # | 项目 | 标准 |
|---|------|------|
| 1 | Passkey 注册/登录 | 正向、取消、超时、凭证已存在、篡改 challenge 均按预期拒绝；UV 缺失（UV=0）被拒绝，注册要求可发现凭据；不支持 UV 的认证器明确失败 |
| 2 | 凭证与恢复码 | 撤销后无法登录且相关会话立即失效；恢复码一次性、使用后吊销旧会话、可登记新 Passkey；剩余数量只由会话响应提供，界面未渲染提示 |
| 3 | 会话 | 过期、滑动续期、绝对上限、登出、全设备登出、改密吊销行为一致 |
| 4 | PWA 隔离 | 主屏与浏览器各自登录互不影响；401 后能一键重登且不再要求邀请 |
| 5 | CSRF/Origin | 跨站 Origin、缺失 Origin、`text/plain` 表单写请求全部拒绝 |
| 6 | 邀请 | 过期/用尽/撤销/重复接受/跨家庭加入的行为与文案正确 |
| 7 | 角色矩阵 | 5 角色 × 关键端点自动化矩阵测试全通过（跨家庭用例返回 404） |
| 8 | 高危操作 | 导出/注销/转移/移除/彻底删除均要求二次确认并留审计；家庭注销冷静期到期执行器已接入每日清理，step-up 重新认证仍不在当前运行面，验收按该边界判定 |
| 9 | 安全头与限流 | CSP/HSTS/Cookie 属性/COOP 扫描通过；登录爆破、上传刷、AI 超配、邀请预校验/创建、扫码配对均被限并带正确响应头 |
| 10 | 上传与审计 | 伪造 MIME、超限、畸形图片/参考照片被拒且无过程文件残留；当前不接收 GLB/OBJ/USDZ/PLY，应返回 415；关键事件可查、无敏感明文、失败操作同样留痕 |
| 11 | 多家庭预留 | 切换家庭后不可读取其他家庭资源；邀请不泄露其他家庭信息 |

## 12. 备选与取舍
| 决策 | 候选 | 选择 | 理由 | 重访条件 |
|------|------|------|------|----------|
| 登录主路径 | Passkey-only / Passkey 优先 + 可选密码 + 恢复码 / 仅密码 | **Passkey 优先 + 可选密码 + 恢复码**（ADR-107） | 家庭多设备与旧设备并存；无邮件找回；Passkey-only 会在设备丢失时锁死家庭；密码是可选兜底，开户不强制设置 | 全部成员均为新设备且恢复流程验证稳定后，可把密码降为「默认隐藏」 |
| PC 无桌面认证器 | 依赖桌面 WebAuthn / 二维码跨设备会话转移 / 一次性高强度令牌 | **二维码转移已实现，默认可用；一次性令牌未实现** | PC 不依赖 Windows Hello/WebAuthn；手机已登录会话 UV step-up 批准并转移；手机不可扫码时用密码或恢复码 | 需要无手机兜底且真机验证通过后，再评估一次性令牌 |
| 无密码找回 | 邮件魔法链接 / 安全提问 / 恢复码 | **恢复码** | 自托管无邮件通道；安全提问不可靠 | 部署提供邮件服务时可加魔法链接作为辅助 |
| 会话 | 不透明令牌 + 服务端表 / JWT / Redis 会话 | **服务端会话表**（ADR-106） | 可吊销、可列举设备、可审计、无额外组件；JWT 撤销需要黑名单反而更复杂 | 多实例无共享库时改 Redis 或加短 JWT + 版本号 |
| WebAuthn 实现 | 成熟服务端库 / 自研校验 | **成熟库（`@simplewebauthn/server` 一类）** | 签名与 CBOR 校验细节多，自研风险高；库只做编解码，业务校验仍在服务层 | 库停止维护或需 FIDO2 高级特性时评估替代 |
| CSRF | 双提交 Token / SameSite + Origin + JSON | **SameSite + Origin + JSON** | 单源同站，攻击面被浏览器策略覆盖；少一处状态少一处错 | 开放跨域 API 或引入第三方嵌入时加 Token |
| 授权纵深 | 仅应用层 / 应用层 + RLS | **应用层为权威，RLS 可选**（引用 [persistence](./persistence.md)） | 单家庭阶段 RLS 的运维与连接池成本高于收益；多家庭 SaaS 再启用 | 开放多家庭共享实例或对外 SaaS 时 |
| TOTP 第二因素 | 引入 / 不引入 | **不引入** | 恢复码已覆盖「凭证丢失」；TOTP 增加用户负担与支持成本 | 出现明确的高价值共享家庭场景 |
| 密码哈希 | bcrypt / scrypt / Argon2id | **Argon2id** | 内存硬，抗 GPU/ASIC；参数可升级 | 硬件基准变化时调参 |

## 13. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。
1. 多家庭切换与家人分享（P1 边界）：切换入口、只读分享令牌与过期策略均需产品定论；当前不实现访客分享（ADR-141）。
2. 多设备同名冲突时的命名策略（自动后缀 vs 用户命名），以及 Safari 隐私模式下设备识别的稳定性。
3. 家庭注销冷静期内是否允许成员导出各自创建的数据，避免 owner 注销导致成员数据一并消失。
4. 会话异常检测的信号与阈值（IP/UA 变化、地理跳变）在家庭 NAT 环境下易误报，需先确定可接受误报率；当前没有异常检测。
5. 挑战过期行清理：`auth_challenges` 当前只标记 `consumed_at`、过期行保留，没有清理任务；扫码配对票据已有 `ops.cleanup` 的 `auth-pair` 目标，挑战行是否也纳入需运维定论。

## 14. 交叉引用
- 数据表与索引：[persistence](./persistence.md)；实体与状态机：[domain-model](./domain-model.md)；端点与错误码：[api](./api.md)
- 上传校验与文件生命周期：[media-and-models](./media-and-models.md)；异步副作用（审计落库、通知、导出）：[jobs-and-events](./jobs-and-events.md)
- 失败与运维：[edge-cases-and-failures](./edge-cases-and-failures.md)、[observability-and-ops](./observability-and-ops.md)、[testing-and-quality](./testing-and-quality.md)；需求编号：[需求分析](../requirements-analysis.md)；职责边界：[B/S 架构](../browser-server-architecture.md)；取舍：[备选与取舍](../alternatives-and-tradeoffs.md)
