# GitHub Actions 与发布证明能力（外部能力研究）

本文回答 GitHub 托管 Runner、GitHub Release、GHCR、Artifact Attestations 与 Sigstore 等发布能力“存在什么、边界在哪、代价是什么”；它位于外部平台能力研究层，不定义本项目的发布方案。

> **当前发布信任模型**：GitHub Release + `SHA256SUMS` + `build-info.json`。发布产物由 GitHub Actions 在语义化 tag 上构建并上传 Release；公网 `ops deploy --release <tag>` 校验摘要、`build-info` 的 commit/tag 绑定与回滚点后单槽替换、失败自动回滚。**当前不采用** Artifact Attestations、Sigstore 签名、SBOM、自定义 predicate、GHCR 镜像仓库或任何签名链；下文的证明能力只作为外部选项与背景保留。当前契约见[发布与信任](../architecture/operations/release-and-trust.md)与[CI 与发布构建](../architecture/operations/ci-release-design.md)。

## 1. 适用范围与事实边界

- 本文记录的是 GitHub 平台能力，不是本项目的发布设计。平台配额、计划限制、价格与策略可能调整，正式实施前应重新核对官方文档与账号账单设置；发布信任契约不应依赖某个固定的免费额度。
- “当前是否采用”的判断以[发布与信任](../architecture/operations/release-and-trust.md)为准；本文不复制该文档的完整契约，只说明外部能力与当前方案的交界。

## 2. 托管 Runner 成本边界

- GitHub 标准托管 Runner 对公开仓库免费且不限分钟数；自托管 Runner 也不按 Actions 分钟收费，但仍有主机维护、隔离、升级和安全成本。
- 更大规格 Runner 与标准 Runner 的计费不同，公开仓库使用也可能产生费用；当前发布只依赖标准 Linux Runner。
- 私有仓库使用托管 Runner 时按账号计划的免费分钟/存储额度计量，超过额度可能收费或停止运行。
- 公开项目因此可使用干净的标准托管 Runner，不需要把构建主机放入开发机或生产 VPS。
- Actions 短期 artifact 与 Release 资产是不同的存储/生命周期概念：前者适合工作流内部报告与中间文件，后者才是可长期下载的发布载体。当前发布不使用短期 Actions artifact 作为部署输入。

## 3. Artifact Attestations（外部能力）

- GitHub Artifact Attestations 可为文件和容器镜像记录构建来源；工作流用 `actions/attest` 获取 OIDC 身份并生成证明。
- 公开仓库所有当前 GitHub 计划均可使用 Artifact Attestations；私有或内部仓库需要 GitHub Enterprise Cloud。
- 证明 job 至少需要 `id-token: write`、`attestations: write` 和 `artifact-metadata: write`；读取源或发布资产时按职责增加 `contents: read/write`，推送 GHCR 镜像时增加 `packages: write`。
- 文件 subject 使用构建文件路径；容器 subject 使用镜像全名和 OCI digest，不能用可变 tag 替代 digest。
- GitHub CLI `gh attestation verify` 可验证文件和 OCI 镜像；验证策略还必须核对 repository、workflow、ref、commit 和 digest。
- `workflow_dispatch` 的 `GITHUB_SHA` 指向所选 `GITHUB_REF` 分支或 tag 的当前 commit；手动输入另一个 SHA 时，系统运行上下文不能自动证明输入 SHA 是构建源码。
- `actions/attest` 支持通过 `predicate-type` 和 `predicate-path` 创建自定义 predicate。验证方必须校验 predicate 内容，并同时验证标准 provenance 中的可信 workflow 身份。
- 公开仓库的 Artifact Attestations 使用 Sigstore 公共服务；离线验证需要另行下载 bundle 并维护可信根。

Attestation 证明构建来源和构建身份，不代表工件没有漏洞，也不替代依赖扫描、测试、迁移审查、镜像运行时加固或 VPS 策略验证。

## 4. GHCR、SBOM 与公开工件（外部能力）

- GHCR 使用 OCI/Docker 镜像格式并允许公开镜像匿名拉取。
- GitHub Packages 对公开包免费；GitHub 文档说明 Container Registry 镜像存储和带宽不收费，并承诺政策变化前至少一个月通知。该政策可变化，正式预算和容量设计不得把免费当作持久 SLA。
- GitHub Release 可公开分发站点、迁移包、SBOM 和清单。发布资产与 Actions 短期 artifact 是不同的存储/生命周期概念，生产 release 不应依赖短期 Actions artifact 保留。
- SBOM 是可由 Release 分发的软件物料清单，但它的生成、格式、完整性与消费方式需要单独的工程约定；发布资产里“能放 SBOM”不等于发布流程“包含 SBOM 校验”。
- 仓库 Release 与 GHCR 的公开可见性适合公开源码和公开工件策略；所有内容必须经过 secret、用户数据和备份内容扫描。

## 5. 当前发布设计采用与不采用的能力

| 外部能力 | 平台事实 | 当前是否采用 | 说明 |
|---|---|---|---|
| GitHub 标准托管 Linux Runner | 公开仓库免费、环境干净 | 是 | 构建在 GitHub，部署在 VPS |
| GitHub Release 资产 | 可公开下载、与 tag 绑定 | 是 | app/renderer 镜像 tar、站点 tar、迁移包、`SHA256SUMS`、`build-info.json` |
| 不可变 tag 与 Release | tag/资产不覆盖、不移动 | 是 | 修复使用新 tag |
| `SHA256SUMS` + `build-info.json` | 摘要与 commit/tag/工具链元数据 | 是 | 部署前逐文件校验 |
| GHCR 镜像仓库 | OCI 镜像、可匿名拉取 | 否 | 镜像以 tar 资产随 Release 分发，不引入独立镜像仓库 |
| Artifact Attestations / OIDC 身份 | 可记录构建来源与 workflow 身份 | 否 | 不生成、不验证证明 |
| Sigstore keyless 签名 | 公共透明日志、无长期私钥 | 否 | 不引入签名链与离线可信根 |
| SBOM | 可生成并随 Release 分发 | 否 | 当前发布产物清单不包含 SBOM |
| 自定义 release predicate | 可绑定源码 SHA、CI run 与工件摘要 | 否 | 不使用自定义证明绑定 |
| Actions 缓存与短期 artifact | 加速构建、工作流内部传递 | 仅缓存 | 缓存只影响时长；短期 artifact 不是部署输入 |

当前信任链由四类事实组成，并在公网部署时逐项核对：

```text
公开仓库（源码可审计、Actions 配置公开）
  + GitHub Actions 运行记录（构建在托管 Runner 上执行）
  + 不可变 GitHub Release（tag 与资产不可覆盖）
  + SHA256 校验清单 + build-info（commit/tag/工具链绑定）
  → 公网 ops deploy 校验后才落盘与替换
```

当前方案不保存或分发长期签名私钥，也不假设 GitHub 账号失陷后的密码学可验证性；来源可信的前提是 GitHub 仓库权限、Actions 环境保护与 tag 推送权限。需要更强来源保证时，签名或证明链属于扩展议题，必须另行定义密钥托管、离线验证与回退策略，且不改变发布单元与校验清单的语义。

## 6. 结论

- GitHub Actions 的托管 Runner、Release 资产与缓存能力足以支撑当前“构建在 GitHub、部署在 VPS”的分离模型。
- 当前发布信任模型是 **GitHub Release + `SHA256SUMS` + `build-info.json`**；它依靠公开仓库、Actions 运行记录、不可变 Release 与摘要绑定建立可追溯性。
- **当前不采用** attestation、Sigstore、SBOM、自定义 predicate、GHCR 镜像仓库或签名链；这些能力只作为外部资料保留，不构成当前发布流程的步骤、产物或验收条件。
- 平台免费额度与策略不是可用性保证；构建或下载失败时按发布契约终止，不用本地未校验产物顶替标准路径。

## 7. 官方资料

- [GitHub Actions 计费与免费使用](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- [GitHub Actions 标准托管 Runner 选择与公开仓库免费规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job)
- [GitHub Actions workflow 权限](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [GitHub Actions 事件与 `workflow_dispatch` SHA/ref 语义](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- [Artifact Attestations 构建来源生成与验证](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)
- [`actions/attest` 支持的证明模式、输入和权限](https://github.com/actions/attest)
- [Artifact Attestations 概念与 Sigstore 信任模型](https://docs.github.com/en/actions/concepts/security/artifact-attestations)
- [Artifact Attestations 离线验证](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/verify-attestations-offline)
- [GitHub Packages 与 Container Registry 计费](https://docs.github.com/en/billing/concepts/product-billing/github-packages)
- [GHCR 公开包匿名拉取与权限](https://docs.github.com/en/packages/learn-github-packages/about-permissions-for-github-packages)
- [Sigstore keyless 签名验证](https://docs.sigstore.dev/cosign/verifying/verify/)

## 8. 边界与相关文档

本文只描述 GitHub 平台能力与当前采用/不采用的分界，不改变当前发布单元、摘要校验与单槽部署语义。当前契约见[发布与信任](../architecture/operations/release-and-trust.md)与[CI 与发布构建](../architecture/operations/ci-release-design.md)；测试入口见[CI 测试体系](../architecture/operations/ci-test-strategy.md)。
