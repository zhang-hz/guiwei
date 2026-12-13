# 安装仓库级 Git 提交钩子。
#
# 做法：把当前仓库的 core.hooksPath 指向 scripts/hooks，钩子文件随仓库版本管理，
# 无需复制到 .git/hooks，也不会因重新克隆而丢失（重新克隆后执行一次本脚本即可）。
# 钩子内容：密钥扫描 -> oxlint -> TypeScript 类型检查；任一失败阻断提交。
#
# 运行方式：pnpm -w hooks:install（或 pwsh -NoProfile -File scripts/hooks/install.ps1）

$ErrorActionPreference = 'Stop'

$repoRoot = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($repoRoot)) {
    throw '当前目录不是 Git 仓库：请在 GUIWEI 仓库内运行本脚本。'
}

Set-Location -LiteralPath $repoRoot

$hookDirectory = 'scripts/hooks'
$preCommitPath = Join-Path $hookDirectory 'pre-commit'

if (-not (Test-Path -LiteralPath $preCommitPath)) {
    throw "缺少提交钩子脚本：$preCommitPath"
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw '未找到 node：提交钩子依赖 Node.js 运行。'
}

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    throw '未找到 pnpm：提交钩子依赖 pnpm 执行工作区门禁。'
}

& git config --local core.hooksPath $hookDirectory
if ($LASTEXITCODE -ne 0) {
    throw '写入 core.hooksPath 失败。'
}

$configuredPath = (& git config --local --get core.hooksPath)
if ($configuredPath -ne $hookDirectory) {
    throw "提交钩子安装失败：core.hooksPath = $configuredPath"
}

Write-Host "已启用提交钩子：core.hooksPath = $hookDirectory"
Write-Host '钩子顺序：密钥扫描 -> oxlint 静态检查 -> TypeScript 类型检查'
Write-Host '临时跳过：git commit --no-verify（仅在确认无密钥且本地检查已单独通过时使用）'
Write-Host '卸载：git config --local --unset core.hooksPath'
