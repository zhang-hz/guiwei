# 系统模型库发行物

- 文件：`system-model-library-b78fe78e.zip`（约 54 MiB）
- zip SHA-256：`4ed21b11b79553080a724d14e85c0a0d0703b199edec5be6429d8091e750166b`
- `manifestDigest`：`sha256:b78fe78e4829cb6494b52d7cc5de7480f925f9d1e574bf73d31151906b6c4ad2`
- 模型：498 个（全部已发布系统模型当前 revision）
- 资产：2988 个（IR + 预览图，随包携带字节）
- `runtimeProfile`：`clay-runtime/4`
- 导出时间：2026-12-13T06:02:46Z

## 包结构

```
release.json        # 发行物清单（含 manifestDigest）
assets/<sha256>.bin # 全部资产原始字节
SHA256SUMS          # <64hex>  <path>，覆盖 release.json 与全部资产
```

包内格式、摘要、校验与导入事务的权威定义见 `docs/architecture/implementation/model-library.md` §7；本包由共享契约 `release-package` 生成，并已用 `readReleasePackage` 校验通过。

## 导入到新部署

目标环境需已具备 `clay-runtime/4` 运行时 Profile、可用的媒体存储与数据库。发行物是**全量替换**：会删除目标环境独有的系统模型，不触碰家庭作用域模型。

```bash
# 0. 校验下载文件
sha256sum -c release/SHA256SUMS

# 1. 查看目标环境当前发行链状态
guiwei model-library status

# 2. 暂存资产（幂等）
guiwei model-library import stage --artifact release/system-model-library-b78fe78e.zip

# 3. 只读预演：输出新增 / 更新 / 移除 / 冲突与计划摘要
guiwei model-library import preview --artifact release/system-model-library-b78fe78e.zip

# 4. 按预演摘要应用（全量替换，单事务）
guiwei model-library import apply \
  --artifact release/system-model-library-b78fe78e.zip \
  --plan-digest <preview 输出的计划摘要> --yes
```

注意事项：

- `import preview` 无写入；存在冲突时退出码为 1，需先处理冲突再应用。
- `apply` 必须带预演输出的 `plan-digest` 与 `--yes`，幂等键保证重复提交安全。
- 目标环境已有被移除系统模型的绑定时，整包失败并返回缺口清单；先解除绑定或确认后再执行。
- 不要解压后手工复制模型或资产；导入只能经 `model-library import` 通道完成。
- 该包不包含家庭模型、草稿、未发布 revision、工作台记录与 Source，不能作为数据库备份使用。
