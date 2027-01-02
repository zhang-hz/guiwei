# 自托管升级指南

本文回答“从升级前的稳定版本升级到包含标签 60×40、打印历史重置、40×30 系统模板恢复与 zxing-wasm 扫码回退的版本时，如何备份、执行迁移、准备宿主入口与 CDN，并完成上线验收”。它是操作指南，不重复发布链、部署、备份、站点版本与运行安全的保证模型；这些约束分别见[部署设计](./deployment-design.md)、[备份与恢复](./backup-restore.md)、[站点版本管理](./static-asset-versioning.md)、[运行时安全设计](./runtime-security-design.md)与[运维平台](./devops-platform.md)。发布、回滚、备份、校验与恢复的命令以[公网环境运维手册](./production-runbook.md)为准；扫码资源与宿主入口的升级前置见该手册 §7.1。

**适用范围**：使用本仓库 `ops` 控制面管理的自托管部署。升级目标包含迁移 `0047`/`0048`/`0050` 与 zxing-wasm 站点资源；实际版本号、发布包与 Release 入口由发布记录给出。开发环境与生产使用同一迁移与验证口径，但开发环境的备份是隔离本地归档，不能作为生产恢复点。

## 1. 不可逆边界与停写窗口

- `0047` 把全部既有 `label_templates`（系统与家庭）升级到 60×40，`0048` 一次性清空全部既有 `label_prints`，`0050` 新增两套 40×30 系统模板（保留既有 60×40 模板与打印记录）。三条迁移都没有向下迁移，也没有登记为前向兼容迁移（`OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS` 不含 `0047`/`0048`/`0050`）。
- 升级前应用无法解析 `0047` 之后的 60×40 模板与 `0050` 新增的 40×30 系统模板；`0048` 删除的打印记录不会由应用回滚恢复，`0050` 也不提供移除 40×30 行的回滚。升级到该版本后，用 `ops rollback` 回到升级前 release 会因迁移版本不一致被拒绝；回到升级前状态只能按[生产运维手册](./production-runbook.md) §6，用升级前备份恢复数据库与媒体。
- 应用或站点回滚不会回退数据库，也不会恢复打印历史；生产恢复会覆盖升级后的写入数据。升级完成后不要手工删除表、修改模板或把升级前镜像连到新 schema。
- 部署前必须按第 2 节保留有效备份与回滚点。普通 `ops deploy` 不会进入维护态，也不会在迁移前停止 api/worker；迁移在 api/worker 单槽替换前执行，旧 API/Worker 仍可能继续服务与写入。升级必须在单独的停写窗口内进行：窗口开始前由部署方关闭所有家庭成员及客户端的浏览器、PWA 与已打开页面，确认没有其他写入者与自动化任务；窗口内不发起标签打印、导出、分享、模板编辑等任何写入，并避免访问应用。单人部署由本人停用全部客户端。
- `ops maintenance pause` 只用于 fresh 重建、恢复等显式受控路径（见[部署设计](./deployment-design.md) §2.3 与[生产运维手册](./production-runbook.md) §6），不能作为普通升级的停写手段；在维护态下普通 `ops deploy` 会在预检阶段拒绝继续。当前部署链没有普通升级的自动停写入口；自动停写属于控制面行为变更，不在本升级步骤内。

## 2. 升级前准备

```text
ops status --json
ops doctor --json
ops backup
ops verify
```

- **目标环境与发布包**：确认目标环境标识、主机、域名、Compose 项目、数据路径与 secrets 指向正确；按[生产运维手册](./production-runbook.md)的发布流程准备目标 release，bundle、`SHA256SUMS` 与 `build-info.json` 已通过校验，不用测试运行目录中的产物部署。
- **回滚点**：确认上一 release 的控制面、镜像与 `previous` 站点版本仍在保留集合内；升级前不要执行会清理这些对象的 `ops gc`。站点通过不可变版本目录与 `current`/`previous` 指针保留上一版，不手工复制站点文件（见[站点版本管理](./static-asset-versioning.md)）。
- **备份**：`ops backup` 生成一致性数据库快照与媒体归档，`ops verify` 校验最近备份；记录备份输出中的 backup-id，校验失败时不得继续。生产环境只接受 OSS 权威备份。`ops deploy` 会再次生成并校验部署前备份；因为 `0047`/`0048`/`0050` 不可回退，升级前显式执行并校验的这份备份是回退依据。
- **宿主入口、CDN 与许可**：第 5 节的前置在部署前完成，尤其不能在站点已升级后才发现 CSP 或 CDN 响应头不满足要求。

停写窗口、客户端停用与窗口内要求见第 1 节；发布和部署命令按[生产运维手册](./production-runbook.md) §3 在完成停写准备后执行。

## 3. 迁移与数据变化

部署按版本顺序前向执行迁移：`0028_codes_labels.sql` 建立码、绑定、模板与打印历史表及初始系统模板，`0047_label_60x40.sql` 升级全部既有模板，`0048_label_print_history_reset.sql` 清空打印历史，`0050_label_40x30.sql` 新增 40×30 系统模板。执行顺序由迁移运行器保证；不要手工执行、跳过、拆分或单独回滚其中任一迁移。

### 3.1 0047：所有既有模板升级到 60×40

- 作用范围为全部既有 `label_templates` 行（系统模板、家庭模板，以及其中的自定义尺寸/自定义介质模板）。升级前版本的模板编辑器支持 5 套尺寸预设（40×30、45×30、48×30、48×40、30×40 毫米）及自定义尺寸（宽 212–384 dots、高 240–800 dots），介质预设可为 5 套旧介质或 `custom`；`0047` 对这些既有行一律归一为 60×40 与 `media-60x40-gap`，不按是否存在自定义模板筛选。本迁移不修改 `label_prints`，全部既有打印记录由随后的 `0048` 清空。
- 所有行统一为 60×40 毫米（480×320 dots），介质预设写为 `media-60x40-gap`，`media.paper` 统一写为 `gap`；历史值 `continuous` 会被归一化为 `gap`。
- 保留 `fields`、`media.material`、`media.offsetDots`、`media.calibratedAt`、`media.note`、`kind`、`layout`、`family_id`、`is_default`、`created_by`、`created_at` 等字段与关系，不重建、不删除模板。
- 两套系统模板按固定 id 改名为 `item-standard-60x40` 与 `container-standard-60x40`；家庭模板名称不变。
- `media.print.widthMm`/`heightMm` 按原 `widthCorrectionPermille`/`heightCorrectionPermille` 从 60×40 重新派生，现有校准继续生效。
- `0047` 自身只保留 60×40 画布与 `media-60x40-gap` 介质预设；旧尺寸、旧介质预设与旧版模板快照不再作为可读取的兼容路径。`0050` 随后新增的 40×30 系统模板是新行，不回改 `0047` 升级后的既有行；最终当前契约支持 40×30 与 60×40 两种尺寸及其成对介质预设。

### 3.2 0048：清空打印历史

- `0048` 只执行 `DELETE FROM label_prints`，一次性清空所有家庭的既有打印记录；不删除或修改 `codes`、`code_bindings`、`label_templates`、`code_namespaces` 或其它数据。
- 打印记录功能、表结构、API 与界面保留；升级后的新记录按当前 40×30 与 60×40 `LabelTemplateSpec` 与当前字段快照格式写入和读取（`0050` 完成后默认解析为 40×30，已有 60×40 模板继续可用）。
- 当前记录视图不再解析旧尺寸、旧介质或旧版模板/字段快照；升级前的打印历史与由其派生的「内容有更新」「已贴好」等状态从空集开始。码、绑定关系和已导出的文件不受该迁移影响。
- 本迁移不可逆；恢复旧记录只能恢复升级前备份。

### 3.3 0050：新增 40×30 系统模板

- `0050` 只向 `label_templates` 插入两行系统模板：`item-standard-40x30` 与 `container-standard-40x30`（固定 id、`family_id=NULL`、`is_default=false`、kind 分别为 item/container），尺寸 40×30（320×240 dots）、介质 `media-40x30-gap`、打印指引 40/30mm；字段沿用系统可读口径（名称 8pt/最多 4 行、位置 6.5pt/最多 2 行，收纳盒 meta 开启、物品 meta 关闭）。
- 不修改/删除既有 60×40 系统模板、全部家庭模板（含 60×40 家庭默认与校准）、`label_prints`、码、绑定或其它表；不新增/修改表、列、索引或约束。既有打印历史与 60×40 快照全部保留。
- 升级后默认解析规则：家庭该 kind 的默认模板继续优先（已有 60×40 家庭默认不变）；无家庭默认时取 40×30 系统模板；主程序与模板编辑器新建/默认尺寸为 40×30，复制模板保留源尺寸。60×40 系统模板仍在模板列表中可选。
- 当前应用读取 40×30 与 60×40 两种模板/记录快照；旧应用（v0.14.1 及更早）只识别 60×40 与 60×40 系统模板名，无法正确解析 40×30 系统模板，因此本迁移不登记前向兼容，`ops rollback` 回退到旧 release 会被拒绝；只能前滚修复或按升级前备份恢复数据库。

## 4. 标签二维码与短码

- 二维码载荷形态不变，仍为 `https://{PUBLIC_ORIGIN}/s/{CODE}`；域名、短码格式与短码表不因升级改变。升级前已打印标签上的 URL 继续指向同一码，升级不重建码、绑定或已生成的文件。
- 新生成标签的二维码固定为 v5-Q、37×37 模块、每边 2 模块静区、载荷上限 60 字节；40×30 与 60×40 共用该 profile，仅模块点径按画布适配：40×30 为 3 dots/模块（QR 盒 123 dots），60×40 为 5 dots/模块（QR 盒 205 dots）；升级前的标签保持各自原有二维码图样。两种尺寸的二维码都按 v5-Q 生成并按同一样本解码链路验收。
- URL 载荷上限为 60 字节；当前生产 URL 为 49 字节（origin 29 字节、`/s/` 3 字节、标签短码 17 字节）。`PUBLIC_ORIGIN + '/s/' + CODE` 超过 60 字节时，二维码生成与标签渲染会失败并提示缩短域名；当前部署预检与应用配置校验 `PUBLIC_ORIGIN` 的存在、形态与部署 origin 一致性，不自动校验该字节长度。
- 部署方选择域名或配置 `PUBLIC_ORIGIN` 时按字节核对：origin（含 scheme）不得超过 40 字节，或在发布检查中增加该长度的核对。超出上限不能靠修改短码或缩短 `/s/` 路径绕过。

## 5. 部署前置：扫码资源、宿主 CSP、CDN 与许可

这些前置必须在 `ops deploy` 之前完成。宿主入口由服务器 ops（自托管时由部署方）维护，配置不在 guiwei 交付面，guiwei `ops` 不安装、不校验宿主入口。

### 5.1 zxing-wasm 站点资源

- 站点扫码回退使用 `zxing-wasm/reader` 的 JS 胶水与 `assets/wasm/zxing_reader-<hash>.wasm`。配置了 `VITE_ASSET_BASE_URL` 时从 `<CDN 基址>/assets/wasm/...` 加载，否则从同源 `/assets/wasm/...` 加载；构建同时生成同名 `.wasm.br`。
- reader WASM 仅在首次打开扫码或相册解码时请求，不进入首屏 preload；首次加载成功后由 Service Worker 缓存并复用，离线再次进入扫码不重新请求。JS 胶水位于入口构建的 `zxing-vendor`；站点扫码不请求第三方 CDN。
- 构建通过本地 URL 显式提供 wasm 二进制，覆盖 zxing-wasm 默认的 jsDelivr `locateFile`；站点扫码不请求 jsDelivr 或其它第三方 CDN。
- 随站点分发的许可正文见 5.4；完整上游声明见仓库根 `THIRD_PARTY_NOTICES.md` §4。

### 5.2 宿主入口 CSP

- 在现有 CSP 的 `script-src` 追加 `'wasm-unsafe-eval'`；不得改用或追加 `'unsafe-eval'`。保留既有 nonce/hash 与站点 CDN 源。
- `connect-src` 保留同源，并加入站点 CDN 源（启用 CDN 时）。
- 扫码解码当前在页面主线程执行，不使用 Worker；`worker-src` 不为该能力改动。若实现改为 Worker，则按实际来源单独放行。
- 上述修改位于宿主入口配置；本仓库不包含 Caddy 配置，入口配置的变更与回读由服务器 ops 或自托管部署方负责。

### 5.3 CDN 行为

- CDN 与宿主入口必须让 `/assets/wasm/*.wasm` 返回 `Content-Type: application/wasm`；允许站点 Origin 的 CORS（`Access-Control-Allow-Origin`，无凭据）；支持 Brotli/gzip 并回传 `Vary: Accept-Encoding`；缓存为 `public, max-age=31536000, immutable`。
- 宿主 Caddy 的 `precompressed br gzip` 需覆盖 `.wasm.br`。CDN 缓存规则、版本目录与刷新范围继续覆盖 `/assets/**` 与 `assets/wasm/`。
- CDN 的域名、源站、缓存规则与证书仍只经 `ops cdn` 管理，不改 DNS、不手工切换站点文件。`ops cdn verify` 核对入口引用、`/assets/**` 缓存规则与回源摘要，但不会对 WASM 的 MIME、CORS、编码和响应缓存头做单独校验；上线后按第 7 节用响应头抽查。

### 5.4 站点许可

站点随 `/licenses/` 分发 Web 扫码运行时的许可正文与版权声明：

- `/licenses/zxing-wasm-MIT.txt`
- `/licenses/zxing-cpp-Apache-2.0.txt`
- `/licenses/zxing-cpp-NOTICE.txt`
- `/licenses/zueci-BSD-3-Clause.txt`
- `/licenses/hoehrmann-UTF8-MIT.txt`
- `/licenses/stb-MIT.txt`
- `/licenses/zint-BSD-3-Clause.txt`

`zint` 为 zxing-wasm 上游清单中的写入组件，当前站点 reader 构建未编译它；其余文件覆盖实际 reader 编译输入的许可与版权。上游版本、版权声明与 NOTICE 核对记录见仓库根 `THIRD_PARTY_NOTICES.md` §4。升级后确认这些路径可访问。

## 6. 执行升级

```text
ops deploy --release <release-id> --dry-run
ops deploy --release <release-id>
```

- 在按第 1 节完成停写的升级窗口内执行 `ops deploy`；普通部署不会自动进入维护态，也不会在迁移前停下 api/worker，迁移在 api/worker 单槽替换前执行，旧 API/Worker 仍可能继续服务与写入。部署链按既有顺序完成部署前备份、控制面安装、站点安装、迁移执行、单槽替换、健康门禁、站点切换与终检。不要手工执行 `0047`/`0048`/`0050`、不要手工切站点，也不要手工重启数据库容器或删除卷。
- 已启用 CDN 且目标为 CDN 构建时，确认构建的 `VITE_ASSET_BASE_URL` 与 CDN 基址一致；站点清单的 CDN 基址随版本记录，部署后执行 `ops cdn verify`。
- 部署失败时按部署日志与[生产运维手册](./production-runbook.md) §3 的自动回滚与失败语义处置，不手工修改运行面。迁移已应用后的回退边界见第 1 节与第 8 节。

## 7. 上线后验收

1. **部署状态与迁移版本**：`ops status --json` 与 `ops doctor --json` 显示新 release 生效、容器健康、站点 `current` 为新版本且 `previous` 仍保留；从部署输出或部署记录核对数据库迁移最高版本为 `0050`，`0047`、`0048`、`0050` 均已应用（同版本发布若包含其它迁移，按发布记录核对）。`ops cdn verify` 通过。
2. **模板与打印历史**：标签中心列出 4 套系统模板（每 kind 的 40×30 与 60×40），`ops doctor` 对账无差异；无家庭默认时默认解析为 40×30 系统模板，已有 60×40 家庭默认与其模板保持原尺寸。`0050` 不再次清空记录：从升级前更早版本升级时打印记录由 `0048` 清空为空，从已含 `0048` 的版本升级时既有记录保留；执行一次新的 40×30 与 60×40 标签导出或分享后，两种尺寸记录都能在列表中读取并展示快照。
3. **二维码兼容**：升级前已打印的旧 URL 标签（含旧尺寸）与升级后的 40×30/60×40 二维码，都能被 App 与旧 QR 解码库识别；指向同一码。40×30 使用 3 dots/模块（盒 123 dots）、60×40 使用 5 dots/模块（盒 205 dots），均为 v5-Q/37 模块；检查 `PUBLIC_ORIGIN` 与二维码载荷长度满足 60 字节上限。
4. **扫码回退与 CSP**：在没有 `BarcodeDetector` 的 iPhone Safari/WebKit（或屏蔽其可用性）打开扫码，识别已知标签码与商品条码各一；控制台无 CSP 违规；网络请求只落在站点与站点 CDN，无 jsDelivr 或其它第三方 CDN；reader WASM 在首次扫码或相册解码时才请求，首次成功后由 Service Worker 缓存，离线再次进入扫码仍可识别。同源与 CDN 两种部署各自验证对应路径。
5. **CDN 响应头与摘要**：抽查 `.wasm` 的内容类型、CORS、编码、`Vary` 与缓存头；下载内容复算的 SHA-256 与发布构建记录中的 reader WASM 摘要一致，文件名内容 hash 与发布产物一致。示例：

   ```text
   curl -sSI -H 'Origin: https://<站点 origin>' -H 'Accept-Encoding: br' \
     'https://<站点或 CDN origin>/assets/wasm/zxing_reader-<hash>.wasm'
   curl -fsSL --compressed \
     'https://<站点或 CDN origin>/assets/wasm/zxing_reader-<hash>.wasm' | sha256sum
   ```

   检查响应包含 `content-type: application/wasm`、`access-control-allow-origin`、`content-encoding`、`vary: Accept-Encoding` 与 `cache-control` 的一年 immutable；宿主入口能从 `.wasm.br` 直出 Brotli，gzip 回退可用。`ops cdn verify` 不替代这一抽查。
6. **站点许可**：`/licenses/zxing-wasm-MIT.txt`、`/licenses/zxing-cpp-Apache-2.0.txt`、`/licenses/zxing-cpp-NOTICE.txt`、`/licenses/zueci-BSD-3-Clause.txt`、`/licenses/hoehrmann-UTF8-MIT.txt`、`/licenses/stb-MIT.txt`、`/licenses/zint-BSD-3-Clause.txt` 可访问，内容与仓库根 `THIRD_PARTY_NOTICES.md` §4 的许可清单一致。

## 8. 失败与回退

- 部署在迁移前失败时，按[生产运维手册](./production-runbook.md) §3 处理自动回滚与失败记录；旧版本与数据保持不变。
- 迁移已应用后，`0047`/`0048`/`0050` 不会回退。不要执行数据库向下迁移、手工删除 `schema_migrations`、删除 40×30 系统模板行、修改模板或重新写入旧打印记录来伪装回滚。
- 需要回到升级前状态时，先停止写入并确认目标 backup-id 属于升级前且已校验；按[生产运维手册](./production-runbook.md) §6 与[备份与恢复](./backup-restore.md)先执行隔离恢复验证，再按生产恢复流程恢复数据库与媒体。恢复会覆盖升级后的数据，必须由授权人明确确认并保留恢复证据。
- 回退恢复后，使用与备份时点兼容的 release 与镜像启动，并重新执行 `ops doctor`、`ops status --json` 与关键只读检查；不要用升级前应用连接已升级的 schema。
