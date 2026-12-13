#requires -Version 5.1
<#
.SYNOPSIS
    管理归位 GUIWEI 开发库的 SSH 隧道（开发机 127.0.0.1:5432 → 主机回环 127.0.0.1:5432）。

.DESCRIPTION
    在 Windows 开发机上建立、检查或停止到 192.0.2.51 的本地端口转发，使 API 与集成测试
    可以用 localhost:5432 访问主机上的 dev PostgreSQL 容器。数据库端口不对局域网暴露，
    唯一入口是该 SSH 隧道。

    安全约束：
    - 主机地址、用户与项目级 known_hosts 路径从仓库外 C:\Data\Code\secrets\host.env 读取；
      脚本只检查并使用这些值，不打印任何凭据内容，也不读取密码。
    - 使用 StrictHostKeyChecking=yes 与项目级 known_hosts，不读写全局 known_hosts。
    - 隧道只监听本地回环 127.0.0.1，禁止改为 0.0.0.0（否则等于把开发库暴露给局域网）。

    SSH 客户端选择：
    主机为 OpenSSH 10.2，其密钥交换算法集合与 Windows 自带 OpenSSH 9.5 不兼容
    （表现为 choose_kex: unsupported KEX method），因此优先使用 Git for Windows 附带的
    OpenSSH；两者都可用时以 -SshPath 显式指定。

.PARAMETER Action
    Start（默认）建立隧道；Stop 停止隧道；Status 检查状态；Restart 重建隧道。

.PARAMETER LocalPort
    开发机监听端口，默认 5432。

.PARAMETER RemotePort
    主机侧目标端口，默认 5432。

.PARAMETER SshPath
    显式指定 ssh 客户端路径；默认按 Git for Windows、PATH 顺序选择。

.EXAMPLE
    pwsh -File scripts/dev/db-tunnel.ps1
    建立隧道。

.EXAMPLE
    pwsh -File scripts/dev/db-tunnel.ps1 -Action Stop
    停止隧道。

.NOTES
    运行时状态（PID 与参数）保存在 %LOCALAPPDATA%\guiwei-dev\，不写入仓库。
#>
[CmdletBinding()]
param(
    [ValidateSet('Start', 'Stop', 'Status', 'Restart')]
    [string]$Action = 'Start',

    [ValidateRange(1, 65535)]
    [int]$LocalPort = 5432,

    [ValidateRange(1, 65535)]
    [int]$RemotePort = 5432,

    [string]$SshPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$HostEnvPath = if ($env:GUIWEI_HOST_ENV) { $env:GUIWEI_HOST_ENV } else { 'C:\Data\Code\secrets\host.env' }
$StateDir = Join-Path $env:LOCALAPPDATA 'guiwei-dev'
$StatePath = Join-Path $StateDir ("db-tunnel-{0}.json" -f $LocalPort)
$StateErrLog = Join-Path $StateDir ("db-tunnel-{0}.err.log" -f $LocalPort)
$LauncherPath = Join-Path $StateDir ("db-tunnel-{0}.cmd" -f $LocalPort)

# 读取 key=value 形式的凭据文件；只返回内存映射，任何调用方都不得打印其中的值。
function Read-EnvFile {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "凭据文件不存在：$Path"
    }
    $map = @{}
    foreach ($line in Get-Content -LiteralPath $Path -Encoding utf8) {
        $trimmed = $line.Trim()
        if ($trimmed.Length -eq 0 -or $trimmed.StartsWith('#')) { continue }
        $eq = $trimmed.IndexOf('=')
        if ($eq -lt 1) { continue }
        $key = $trimmed.Substring(0, $eq).Trim()
        $value = $trimmed.Substring($eq + 1).Trim()
        if ($value.Length -ge 2) {
            $first = $value.Substring(0, 1)
            $last = $value.Substring($value.Length - 1, 1)
            if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
                $value = $value.Substring(1, $value.Length - 2)
            }
        }
        if ($key) { $map[$key] = $value }
    }
    return $map
}

function Get-RequiredSetting {
    param(
        [Parameter(Mandatory)][hashtable]$Map,
        [Parameter(Mandatory)][string]$Key
    )
    if (-not $Map.ContainsKey($Key) -or [string]::IsNullOrWhiteSpace([string]$Map[$Key])) {
        throw "凭据文件缺少必需键 $Key：$HostEnvPath"
    }
    return [string]$Map[$Key]
}

# 主机 OpenSSH 版本与 Windows 自带客户端不兼容，优先 Git for Windows 的 OpenSSH。
function Resolve-SshPath {
    param([string]$Override)
    if ($Override) {
        if (-not (Test-Path -LiteralPath $Override -PathType Leaf)) {
            throw "指定的 ssh 客户端不存在：$Override"
        }
        return (Resolve-Path -LiteralPath $Override).Path
    }
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Git\usr\bin\ssh.exe'),
        (Join-Path $env:ProgramFiles 'Git\bin\ssh.exe')
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return $candidate }
    }
    $command = Get-Command ssh -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    throw '未找到 ssh 客户端：请安装 Git for Windows 或在 PATH 中提供 OpenSSH。'
}

# 连接 127.0.0.1:Port 判定本地监听是否已就绪；短超时避免脚本卡顿。
function Test-LoopbackPort {
    param([Parameter(Mandatory)][int]$Port)
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $pending = $client.ConnectAsync([System.Net.IPAddress]::Loopback, $Port)
        if (-not $pending.Wait(1500)) { return $false }
        # Windows PowerShell 5.1（.NET Framework）拒绝对 Task 调用 EndConnect，连接状态以 Connected 为准。
        return $client.Connected
    }
    catch {
        return $false
    }
    finally {
        $client.Dispose()
    }
}

function Format-ProcessArg {
    param([Parameter(Mandatory)][string]$Value)
    if ($Value -match '\s') { return '"' + $Value + '"' }
    return $Value
}

function Read-State {
    if (-not (Test-Path -LiteralPath $StatePath -PathType Leaf)) { return $null }
    try {
        return Get-Content -LiteralPath $StatePath -Raw -Encoding utf8 | ConvertFrom-Json
    }
    catch {
        return $null
    }
}

# 校验登记的 PID 仍是对应隧道进程：核对命令行特征，避免 PID 复用后误杀无关进程。
function Get-TunnelProcess {
    param($State)
    if (-not $State -or -not $State.pid) { return $null }
    $process = Get-Process -Id ([int]$State.pid) -ErrorAction SilentlyContinue
    if (-not $process) { return $null }
    $signature = "127.0.0.1:$($State.localPort):127.0.0.1:$($State.remotePort)"
    $commandLine = (Get-CimInstance Win32_Process -Filter "ProcessId=$($State.pid)" -ErrorAction SilentlyContinue).CommandLine
    if ($commandLine -and $commandLine.Contains($signature)) { return $process }
    return $null
}

# 按转发参数与目标主机在进程中定位隧道 ssh：WMI 进程视图可能略滞后于端口就绪，
# 这里做有限重试；状态文件缺失时也用它兜底识别（避免把隧道误判成“端口被其它进程占用”）。
function Find-TunnelSshProcessId {
    param([hashtable]$Settings)
    if (-not $Settings) { return $null }
    $signature = "127.0.0.1:${LocalPort}:127.0.0.1:${RemotePort}"
    $target = "$($Settings.user)@$($Settings.host)"
    $deadline = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $deadline) {
        $found = Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($signature) -and $_.CommandLine.Contains($target) } |
            Select-Object -First 1
        if ($found) { return [int]$found.ProcessId }
        Start-Sleep -Milliseconds 250
    }
    return $null
}

function Remove-State {
    foreach ($path in @($StatePath, $StateErrLog, $LauncherPath)) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
    }
}

function Invoke-Status {
    param([hashtable]$Settings)
    $state = Read-State
    $process = Get-TunnelProcess -State $state
    $listening = Test-LoopbackPort -Port $LocalPort
    if (-not $process -and $listening -and $Settings) {
        $detectedId = Find-TunnelSshProcessId -Settings $Settings
        if ($detectedId) { $process = Get-Process -Id $detectedId -ErrorAction SilentlyContinue }
    }
    $target = if ($Settings) { "$($Settings.user)@$($Settings.host)" } else { '（未加载 host.env）' }
    Write-Host ("隧道目标：{0}  本地端口：127.0.0.1:{1}  远端：127.0.0.1:{2}" -f $target, $LocalPort, $RemotePort)
    if ($process) {
        Write-Host ("状态：运行中（PID {0}）；本地端口监听：{1}" -f $process.Id, $(if ($listening) { '是' } else { '否（进程存在但端口未就绪）' }))
    }
    elseif ($listening) {
        Write-Host '状态：127.0.0.1 端口已被其它进程占用，未确认是本项目隧道。'
    }
    else {
        Write-Host '状态：未建立。运行 scripts/dev/db-tunnel.ps1 建立隧道。'
    }
}

function Invoke-Start {
    param([hashtable]$Settings, [string]$Ssh)
    $existing = Get-TunnelProcess -State (Read-State)
    if (-not $existing -and (Test-LoopbackPort -Port $LocalPort)) {
        $detectedId = Find-TunnelSshProcessId -Settings $Settings
        if ($detectedId) { $existing = Get-Process -Id $detectedId -ErrorAction SilentlyContinue }
    }
    if ($existing -and (Test-LoopbackPort -Port $LocalPort)) {
        Write-Host ("隧道已存在（PID {0}），无需重复建立。" -f $existing.Id)
        return
    }
    if (Test-LoopbackPort -Port $LocalPort) {
        throw "本地端口 127.0.0.1:$LocalPort 已被其它进程占用（可能是本机 PostgreSQL）；请先释放端口或改用 -LocalPort。"
    }
    $knownHosts = $Settings.knownHosts
    if (-not (Test-Path -LiteralPath $knownHosts -PathType Leaf)) {
        throw "项目级 known_hosts 不存在：$knownHosts；请确认主机密钥指纹后创建该文件，禁止改用忽略校验的方式连接。"
    }
    if (-not (Test-Path -LiteralPath $StateDir -PathType Container)) {
        New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
    }
    Remove-State

    $arguments = @(
        '-N',
        '-o', "UserKnownHostsFile=$knownHosts",
        '-o', 'StrictHostKeyChecking=yes',
        '-o', 'BatchMode=yes',
        '-o', 'ExitOnForwardFailure=yes',
        '-o', 'ServerAliveInterval=15',
        '-o', 'ServerAliveCountMax=3',
        '-o', 'ConnectTimeout=10',
        '-L', "127.0.0.1:${LocalPort}:127.0.0.1:${RemotePort}",
        "$($Settings.user)@$($Settings.host)"
    ) | ForEach-Object { Format-ProcessArg -Value $_ }

    # 经 WMI 创建进程：CreateProcess 由 WMI 代理执行，不继承调用方的 stdout/stderr 管道句柄。
    # 若直接 Start-Process，ssh 会长期持有调用方的管道写端，导致用管道捕获输出的调用方在 EOF 上挂起。
    # 批处理文件只承载 ssh 参数与 stderr 重定向，不含任何凭据。
    $launcherLines = @(
        '@echo off',
        ('"' + $Ssh + '" ' + ($arguments -join ' ') + ' 2>"' + $StateErrLog + '"')
    )
    [System.IO.File]::WriteAllLines($LauncherPath, $launcherLines, [System.Text.Encoding]::ASCII)
    $createResult = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = 'cmd.exe /c "' + $LauncherPath + '"'
    }
    if ($createResult.ReturnValue -ne 0) {
        throw "无法启动 SSH 隧道进程（WMI 返回码 $($createResult.ReturnValue)）。"
    }

    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline -and -not (Test-LoopbackPort -Port $LocalPort)) {
        Start-Sleep -Milliseconds 250
    }
    $sshProcessId = Find-TunnelSshProcessId -Settings $Settings
    if (-not (Test-LoopbackPort -Port $LocalPort)) {
        $detail = if (Test-Path -LiteralPath $StateErrLog) {
            (Get-Content -LiteralPath $StateErrLog -Tail 20 -Encoding utf8) -join [Environment]::NewLine
        }
        else { '（无 ssh 错误输出）' }
        if ($sshProcessId) { Stop-Process -Id $sshProcessId -Force -ErrorAction SilentlyContinue }
        Stop-Process -Id $createResult.ProcessId -Force -ErrorAction SilentlyContinue
        throw "隧道建立失败（端口 127.0.0.1:$LocalPort 未就绪）。ssh 输出：`n$detail"
    }

    $state = [ordered]@{
        pid         = $sshProcessId
        launcherPid = $createResult.ProcessId
        sshPath     = $Ssh
        localPort   = $LocalPort
        remotePort  = $RemotePort
        host        = $Settings.host
        user        = $Settings.user
        startedAt   = (Get-Date).ToString('o')
    }
    $state | ConvertTo-Json | Set-Content -LiteralPath $StatePath -Encoding utf8
    $pidText = if ($sshProcessId) { [string]$sshProcessId } else { '未取得（按端口就绪判定）' }
    Write-Host ("隧道已建立：127.0.0.1:{0} → {1}:127.0.0.1:{2}（PID {3}）" -f $LocalPort, $Settings.host, $RemotePort, $pidText)
}

function Invoke-Stop {
    param([hashtable]$Settings)
    $stopped = 0
    $state = Read-State
    if ($state) {
        foreach ($processIdValue in @($state.pid, $state.launcherPid)) {
            if (-not $processIdValue) { continue }
            if (Get-Process -Id ([int]$processIdValue) -ErrorAction SilentlyContinue) {
                Stop-Process -Id ([int]$processIdValue) -Force -ErrorAction SilentlyContinue
                $stopped++
            }
        }
    }
    # 兼容状态文件缺失或 PID 记录过期：按转发参数与目标主机特征清理残留 ssh 进程，避免误杀其它隧道。
    if ($Settings) {
        $signature = "127.0.0.1:${LocalPort}:127.0.0.1:${RemotePort}"
        $target = "$($Settings.user)@$($Settings.host)"
        $leftovers = Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($signature) -and $_.CommandLine.Contains($target) }
        foreach ($leftover in $leftovers) {
            Stop-Process -Id $leftover.ProcessId -Force -ErrorAction SilentlyContinue
            $stopped++
        }
    }
    Remove-State
    if ($stopped -gt 0) { Write-Host ("隧道已停止（清理进程 {0} 个）。" -f $stopped) }
    else { Write-Host '未发现运行中的隧道进程。' }
}

$settings = $null
try {
    switch ($Action) {
        'Status' {
            if (Test-Path -LiteralPath $HostEnvPath -PathType Leaf) {
                $envMap = Read-EnvFile -Path $HostEnvPath
                $settings = @{
                    host       = Get-RequiredSetting -Map $envMap -Key 'GUIWEI_HOST'
                    user       = Get-RequiredSetting -Map $envMap -Key 'GUIWEI_HOST_USER'
                    knownHosts = Get-RequiredSetting -Map $envMap -Key 'GUIWEI_SSH_KNOWN_HOSTS'
                }
            }
            Invoke-Status -Settings $settings
        }
        default {
            $envMap = Read-EnvFile -Path $HostEnvPath
            $settings = @{
                host       = Get-RequiredSetting -Map $envMap -Key 'GUIWEI_HOST'
                user       = Get-RequiredSetting -Map $envMap -Key 'GUIWEI_HOST_USER'
                knownHosts = Get-RequiredSetting -Map $envMap -Key 'GUIWEI_SSH_KNOWN_HOSTS'
            }
            $ssh = Resolve-SshPath -Override $SshPath
            if ($Action -eq 'Stop') {
                Invoke-Stop -Settings $settings
            }
            else {
                if ($Action -eq 'Restart') { Invoke-Stop -Settings $settings }
                Invoke-Start -Settings $settings -Ssh $ssh
            }
        }
    }
    exit 0
}
catch {
    Write-Error $_.Exception.Message
    exit 1
}
