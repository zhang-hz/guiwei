#Requires -Version 5.1
<#
.SYNOPSIS
  GUIWEI 本地质量门禁：按阶段运行 lint / typecheck / unit / integration / contract / e2e。

.DESCRIPTION
  设计约束：
  - 单一入口、分阶段、可单独执行；未接入的阶段显式 SKIP（加 -Strict 视为失败），严禁静默跳过关键门禁；
  - 并发保守：unit 最多 2 worker，integration 单 fork，contract 串行，e2e 串行且全程只允许一个浏览器实例；
  - 浏览器阶段启动前检查跨进程浏览器锁（与 apps/web/scripts/isolated-browser.mjs 共用同一锁文件），
    锁被占用立即拒绝，避免本机/开发主机被并发放大压垮；
  - 命令来源按「根 package.json scripts → apps/web scripts → 内置工具」顺序探测，
    等工程脚本与测试基建接入后无需修改调用方式；本脚本不修改任何根配置。

.PARAMETER Stages
  要运行的阶段，默认全部（lint,typecheck,unit,integration,contract,e2e）。

.PARAMETER List
  只列出阶段、命令探测结果与并发参数，不执行任何测试。

.PARAMETER DryRun
  解析并打印每个阶段将执行的命令与环境变量，不实际运行。

.PARAMETER Strict
  将 SKIP 视为失败，用于发布前全量门禁。

.PARAMETER KeepGoing
  某阶段失败后继续后续阶段；默认第一个失败即停止，避免失败态连锁污染。

.EXAMPLE
  pwsh scripts/gates/run-gates.ps1 -List
  pwsh scripts/gates/run-gates.ps1 -Stages lint,typecheck
  pwsh scripts/gates/run-gates.ps1 -Strict
#>
[CmdletBinding()]
param(
  [string[]]$Stages,
  [switch]$List,
  [switch]$DryRun,
  [switch]$Strict,
  [switch]$KeepGoing
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$WebRoot = Join-Path $RepoRoot 'apps/web'
$BrowserLockPath = Join-Path ([System.IO.Path]::GetTempPath()) 'guiwei-isolated-browser.lock'
$LockCorruptGraceSeconds = 30
$StageOrder = @('lint', 'typecheck', 'unit', 'integration', 'contract', 'e2e')

# 支持两种调用形态：PowerShell 会话内 `-Stages lint,typecheck`，以及
# `powershell.exe -File ... -Stages "lint,typecheck"`（-File 会把整串当一个参数）。
if ($PSBoundParameters.ContainsKey('Stages') -and $Stages) {
  $requested = @($Stages | ForEach-Object { ([string]$_).Split(',') } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
} else {
  $requested = @($StageOrder)
}
$unknownStages = @($requested | Where-Object { $StageOrder -notcontains $_ })
if ($unknownStages.Count -gt 0) {
  Write-Host ("未知阶段：{0}；可用阶段：{1}" -f ($unknownStages -join ', '), ($StageOrder -join ', ')) -ForegroundColor Red
  exit 2
}

# 每个阶段的职责、脚本名、并发参数与工具匹配规则。
# ConcurrencyFlags 只在探测到的脚本正文包含对应工具名时追加，避免把 vitest/playwright 参数
# 传给自定义 runner；Env 作为兜底，两者都生效时以 CLI 参数为准。
$StageMeta = [ordered]@{
  lint        = @{ Title = '静态检查'; RootScript = 'lint'; WebScript = 'lint'; ToolPattern = 'oxlint|eslint'; Browser = $false; Cwd = $RepoRoot; ConcurrencyFlags = @(); Env = @{} }
  typecheck   = @{ Title = '类型检查'; RootScript = 'typecheck'; WebScript = 'typecheck'; ToolPattern = '\btsc\b'; Browser = $false; Cwd = $RepoRoot; ConcurrencyFlags = @(); Env = @{} }
  unit        = @{ Title = '单元测试'; RootScript = 'test:unit'; WebScript = 'test:unit'; ToolPattern = 'vitest'; Browser = $false; Cwd = $RepoRoot; ConcurrencyFlags = @('--maxWorkers=2'); Env = @{ VITEST_MAX_THREADS = '2'; VITEST_MAX_FORKS = '2' } }
  integration = @{ Title = '模块集成测试'; RootScript = 'test:integration'; WebScript = 'test:integration'; ToolPattern = 'vitest'; Browser = $false; Cwd = $RepoRoot; ConcurrencyFlags = @('--maxWorkers=1', '--no-file-parallelism'); Env = @{ VITEST_MAX_THREADS = '1'; VITEST_MAX_FORKS = '1' } }
  contract    = @{ Title = 'API 契约测试'; RootScript = 'test:contract'; WebScript = 'test:contract'; ToolPattern = 'vitest'; Browser = $false; Cwd = $RepoRoot; ConcurrencyFlags = @('--maxWorkers=1', '--no-file-parallelism'); Env = @{ VITEST_MAX_THREADS = '1'; VITEST_MAX_FORKS = '1' } }
  e2e         = @{ Title = 'E2E 冒烟'; RootScript = 'test:e2e:smoke'; WebScript = 'test:e2e:smoke'; ToolPattern = 'playwright'; Browser = $true; Cwd = $RepoRoot; ConcurrencyFlags = @('--workers=1'); Env = @{ PLAYWRIGHT_WORKERS = '1' } }
}

function Get-PackageScripts([string]$PackageJsonPath) {
  $scripts = @{}
  if (-not (Test-Path -LiteralPath $PackageJsonPath)) { return $scripts }
  try {
    # 显式按 UTF-8 读取：Windows PowerShell 5.1 的 Get-Content 默认按 ANSI 解码无 BOM 的
    # UTF-8 文件，中文描述会破坏 JSON 解析，导致脚本清单探测不到。
    $packageText = [System.IO.File]::ReadAllText($PackageJsonPath, [System.Text.UTF8Encoding]::new($false))
    $package = $packageText | ConvertFrom-Json
  } catch {
    return $scripts
  }
  if ($null -eq $package.scripts) { return $scripts }
  foreach ($property in $package.scripts.PSObject.Properties) { $scripts[$property.Name] = [string]$property.Value }
  return $scripts
}

# 与 isolated-browser.mjs 的 inspectBrowserLock 保持同一判定口径；
# 这里只做只读预检，陈旧锁留给启动时由 mjs 原子回收，避免 PowerShell 侧误删活跃锁。
function Get-BrowserLockState {
  if (-not (Test-Path -LiteralPath $BrowserLockPath)) {
    return [pscustomobject]@{ State = 'free'; Reason = '锁文件不存在' }
  }
  $raw = $null
  try {
    $raw = [System.IO.File]::ReadAllText($BrowserLockPath, [System.Text.UTF8Encoding]::new($false))
  } catch {
    $raw = $null
  }
  $payload = $null
  try { $payload = $raw | ConvertFrom-Json } catch { $payload = $null }
  $hasPid = $null -ne $payload -and $null -ne $payload.PSObject.Properties['pid']
  if (-not $hasPid) {
    $age = (Get-Date) - (Get-Item -LiteralPath $BrowserLockPath).LastWriteTime
    if ($age.TotalSeconds -lt $LockCorruptGraceSeconds) {
      return [pscustomobject]@{ State = 'active'; Reason = '锁文件正在写入或已损坏（宽限期内按占用处理）' }
    }
    return [pscustomobject]@{ State = 'stale'; Reason = '锁文件不可解析且超过宽限期，启动时自动回收' }
  }
  $holderPid = [int]$payload.pid
  if ($holderPid -eq $PID) {
    return [pscustomobject]@{ State = 'stale'; Reason = "锁 pid=$holderPid 属于当前门禁进程，启动时自动回收" }
  }
  $localHost = [System.Net.Dns]::GetHostName()
  if ($payload.PSObject.Properties['hostname'] -and $payload.hostname -and $payload.hostname -ne $localHost) {
    return [pscustomobject]@{ State = 'active'; Reason = "锁由另一台主机（$($payload.hostname)）写入，无法验证进程存活" }
  }
  $holder = Get-Process -Id $holderPid -ErrorAction SilentlyContinue
  if ($null -ne $holder) {
    $scriptInfo = if ($payload.PSObject.Properties['script']) { "，持有者 $($payload.script)" } else { '' }
    return [pscustomobject]@{ State = 'active'; Reason = "持锁进程 pid=$holderPid 仍在运行$scriptInfo" }
  }
  return [pscustomobject]@{ State = 'stale'; Reason = "持锁进程 pid=$holderPid 已退出，启动时自动回收" }
}

function Get-BrowserOrphanHint {
  $orphans = @(Get-Process -Name 'WebKitWebProcess', 'WebKitNetworkProcess' -ErrorAction SilentlyContinue)
  if ($orphans.Count -eq 0) { return '' }
  return "检测到 $($orphans.Count) 个 WebKit 子进程仍在运行；若锁已空闲但测试异常，请先确认无残留浏览器进程再手动清理。"
}

# 集成测试依赖本机 SSH 隧道映射的开发库；提前探测端口可把「隧道没起」变成清晰的前置失败，
# 避免集成测试在连接超时上浪费时间和留下误导性的堆栈。
function Test-DevDatabasePort {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $connectTask = $client.ConnectAsync('127.0.0.1', 5432)
    if (-not $connectTask.Wait(1500)) { return $false }
    return $client.Connected
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function New-StageCommandList([string[]]$Items) {
  $list = [System.Collections.Generic.List[string]]::new()
  foreach ($item in $Items) { $list.Add($item) }
  # 逗号包一层防止 PowerShell 把 List 展开成多个返回值，导致调用方拿到普通数组。
  return , $list
}

function Resolve-StageCommand([string]$Stage) {
  $meta = $StageMeta[$Stage]
  $rootScripts = Get-PackageScripts (Join-Path $RepoRoot 'package.json')
  $webScripts = Get-PackageScripts (Join-Path $WebRoot 'package.json')

  $resolved = [pscustomobject]@{
    Stage    = $Stage
    Title    = $meta.Title
    Browser  = [bool]$meta.Browser
    Source   = $null
    ScriptBody = $null
    Cwd      = $meta.Cwd
    Command  = $null
    Env      = @{}
    Concurrency = @()
    SkipReason = $null
    LockState = $null
    Blocked  = $false
  }
  # 环境变量逐个复制，避免修改共享的阶段定义；门禁只验证，不在阶段开始时隐式安装依赖
  # （pnpm 默认可能在 run 前自检并重装，既拖慢门禁又可能与并行任务抢 node_modules）。
  foreach ($key in $meta.Env.Keys) { $resolved.Env[$key] = $meta.Env[$key] }
  $resolved.Env['npm_config_verify_deps_before_run'] = 'false'

  if ($meta.RootScript -and $rootScripts.ContainsKey($meta.RootScript)) {
    $body = $rootScripts[$meta.RootScript]
    $command = New-StageCommandList @('pnpm', 'run', $meta.RootScript)
    $appliedFlags = @()
    if ($body -match $meta.ToolPattern -and @($meta.ConcurrencyFlags).Count -gt 0) {
      foreach ($flag in $meta.ConcurrencyFlags) { $command.Add($flag) }
      $appliedFlags = @($meta.ConcurrencyFlags)
    }
    $resolved.Source = "根 package.json: $($meta.RootScript)"
    $resolved.ScriptBody = $body
    $resolved.Command = $command
    $resolved.Concurrency = $appliedFlags
  } elseif ($meta.WebScript -and $webScripts.ContainsKey($meta.WebScript)) {
    $body = $webScripts[$meta.WebScript]
    $command = New-StageCommandList @('pnpm', '--dir', 'apps/web', 'run', $meta.WebScript)
    $appliedFlags = @()
    if ($body -match $meta.ToolPattern -and @($meta.ConcurrencyFlags).Count -gt 0) {
      foreach ($flag in $meta.ConcurrencyFlags) { $command.Add($flag) }
      $appliedFlags = @($meta.ConcurrencyFlags)
    }
    $resolved.Source = "apps/web/package.json: $($meta.WebScript)"
    $resolved.ScriptBody = $body
    $resolved.Cwd = $WebRoot
    $resolved.Command = $command
    $resolved.Concurrency = $appliedFlags
  } elseif ($Stage -eq 'typecheck' -and (Test-Path -LiteralPath (Join-Path $WebRoot 'node_modules/typescript/bin/tsc'))) {
    $resolved.Source = '内置回退：apps/web 的 tsc'
    $resolved.Command = New-StageCommandList @('pnpm', '--dir', 'apps/web', 'exec', 'tsc', '-b')
    $resolved.Cwd = $WebRoot
  } else {
    $resolved.SkipReason = if ($meta.Browser) {
      '尚未接入 E2E 命令（等待测试基建；浏览器隔离已由 smoke-browser-isolation.mjs 单独验证）'
    } else {
      "尚未接入 $Stage 命令（等待工程骨架/测试基建提供 pnpm 脚本）"
    }
  }

  # 工程骨架用 scripts/reserved-gate.mjs 承载「尚未接入」的命令，并让命令本身显式失败。
  # 门禁识别到该占位时明确标 SKIP（-Strict 下仍失败），避免门禁因占位命令直接变红，
  # 又不把占位伪装成通过。该判定放在浏览器锁预检之前：占位命令不会启动浏览器，无需抢锁。
  $probeText = @($resolved.ScriptBody, $resolved.Command -join ' ') | Where-Object { $_ }
  if (($probeText -join ' ') -match 'reserved-gate\.mjs') {
    $resolved.SkipReason = "命令仍为预留占位（$($resolved.Source)），依赖的测试基建接入后替换"
    $resolved.Command = $null
    $resolved.ScriptBody = $null
  }

  if ($resolved.Browser -and -not $resolved.SkipReason) {
    $lock = Get-BrowserLockState
    $resolved.LockState = $lock
    if ($lock.State -eq 'active') {
      # 浏览器阶段绝不并发：锁被占用时直接拒绝执行，而不是排队等待。
      $resolved.SkipReason = "浏览器锁被占用，拒绝并发运行：$($lock.Reason)"
      $resolved.Blocked = $true
    } else {
      $orphanHint = Get-BrowserOrphanHint
      if ($orphanHint) { Write-Host "警告：$orphanHint" -ForegroundColor Yellow }
    }
  }

  # 集成测试前置：本机开发库隧道必须在监听，否则测试无法连接测试 schema。
  if ($Stage -eq 'integration' -and -not $resolved.SkipReason -and -not (Test-DevDatabasePort)) {
    $resolved.SkipReason = '开发数据库隧道未就绪（127.0.0.1:5432 不可达）；先运行 pnpm -w dev:db:tunnel 并确认数据库健康'
    $resolved.Blocked = $true
  }
  return $resolved
}

function Format-StageCommand($Resolved) {
  if ($null -eq $Resolved.Command) { return '（未解析）' }
  return ($Resolved.Command -join ' ')
}

function Show-StagePlan($Plan) {
  $rows = foreach ($item in $Plan) {
    [pscustomobject]@{
      阶段     = $item.Stage
      职责     = $item.Title
      状态     = if ($item.SkipReason) { if ($item.Blocked) { 'BLOCKED' } else { 'SKIP' } } else { 'READY' }
      命令来源 = if ($item.Source) { $item.Source } else { '—' }
      并发参数 = if (@($item.Concurrency).Count -gt 0) { ($item.Concurrency -join ' ') } else { '—' }
      命令     = Format-StageCommand $item
    }
  }
  $rows | Format-Table -AutoSize -Wrap
  foreach ($item in $Plan) {
    if ($item.SkipReason) { Write-Host "[$($item.Stage)] $($item.SkipReason)" -ForegroundColor DarkYellow }
  }
}

function Show-DryRunPlan($Plan) {
  foreach ($item in $Plan) {
    Write-Host "===== $($item.Stage) / $($item.Title) ====="
    if ($item.SkipReason) { Write-Host "SKIP: $($item.SkipReason)" -ForegroundColor DarkYellow; continue }
    Write-Host "来源: $($item.Source)"
    Write-Host "目录: $($item.Cwd)"
    Write-Host "命令: $(Format-StageCommand $item)"
    if (@($item.Env.Keys).Count -gt 0) {
      $envPairs = foreach ($key in $item.Env.Keys) { "$key=$($item.Env[$key])" }
      Write-Host "环境: $($envPairs -join ' ')"
    }
  }
}

function Invoke-StageCommand($Resolved) {
  $environmentBackup = @{}
  foreach ($key in $Resolved.Env.Keys) {
    $environmentBackup[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, [string]$Resolved.Env[$key], 'Process')
  }
  Write-Host "命令：$(Format-StageCommand $Resolved)"
  $exitCode = 1
  try {
    Push-Location -LiteralPath $Resolved.Cwd
    try {
      $arguments = [string[]]@()
      if ($Resolved.Command.Count -gt 1) {
        $arguments = [string[]]@($Resolved.Command | Select-Object -Skip 1)
      }
      # 显式 Out-Host：子命令输出必须直接进控制台，不能被函数返回值捕获（否则调用方拿到的
      # $exitCode 会混入输出文本并变成数组，阶段结果与输出都会失真）。
      & $Resolved.Command[0] @arguments | Out-Host
      $exitCode = $LASTEXITCODE
    } finally {
      Pop-Location
    }
  } catch {
    Write-Host "阶段命令无法执行：$($_.Exception.Message)" -ForegroundColor Red
    $exitCode = 1
  } finally {
    foreach ($key in $environmentBackup.Keys) {
      [Environment]::SetEnvironmentVariable($key, $environmentBackup[$key], 'Process')
    }
  }
  return $exitCode
}

$selected = @($StageOrder | Where-Object { $requested -contains $_ })
$plan = @(foreach ($stage in $selected) { Resolve-StageCommand $stage })

if ($List) {
  Write-Host "GUIWEI 门禁阶段（仓库：$RepoRoot）" -ForegroundColor Cyan
  Show-StagePlan $plan
  exit 0
}

if ($DryRun) {
  Show-DryRunPlan $plan
  exit 0
}

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Write-Error 'pnpm 未安装或不在 PATH；门禁无法运行。'
  exit 2
}

Write-Host "GUIWEI 门禁开始：$($selected -join ', ')（unit≤2 worker，integration 单 fork，e2e 串行单浏览器）" -ForegroundColor Cyan

$summary = [System.Collections.Generic.List[object]]::new()
$hasFailure = $false

foreach ($resolved in $plan) {
  Write-Host ""
  Write-Host "==> [$($resolved.Stage)] $($resolved.Title)" -ForegroundColor Cyan
  $status = 'skipped'
  if ($resolved.SkipReason) {
    if ($resolved.Blocked -or $Strict) {
      $status = 'failed'
      Write-Host ($resolved.SkipReason + $(if ($Strict -and -not $resolved.Blocked) { '（-Strict：SKIP 视为失败）' } else { '' })) -ForegroundColor Red
    } else {
      Write-Host ("SKIP：" + $resolved.SkipReason) -ForegroundColor DarkYellow
    }
  } else {
    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $exitCode = Invoke-StageCommand $resolved
    $stopwatch.Stop()
    $seconds = [Math]::Round($stopwatch.Elapsed.TotalSeconds, 1)
    if ($exitCode -eq 0) {
      $status = 'passed'
      Write-Host ("PASS（{0}s）" -f $seconds) -ForegroundColor Green
    } else {
      $status = 'failed'
      Write-Host ("FAIL（退出码 {0}，{1}s）" -f $exitCode, $seconds) -ForegroundColor Red
    }
  }

  $summary.Add([pscustomobject]@{
      阶段   = $resolved.Stage
      状态   = $status.ToUpperInvariant()
      来源   = if ($resolved.Source) { $resolved.Source } else { '—' }
      命令   = Format-StageCommand $resolved
    })

  if ($status -eq 'failed') {
    $hasFailure = $true
    if (-not $KeepGoing) {
      Write-Host "默认在首个失败阶段停止；使用 -KeepGoing 可继续后续阶段。" -ForegroundColor DarkYellow
      break
    }
  }
}

Write-Host ""
Write-Host "===== 门禁汇总 =====" -ForegroundColor Cyan
$summary | Format-Table -AutoSize -Wrap

if ($hasFailure) {
  Write-Host '门禁未通过。' -ForegroundColor Red
  exit 1
}
Write-Host '门禁通过（含 SKIP/BLOCKED 说明，关注最终报告）。' -ForegroundColor Green
exit 0
