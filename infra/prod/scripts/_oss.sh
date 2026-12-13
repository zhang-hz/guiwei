#!/usr/bin/env bash
# 目标环境 OSS 备份公共库（由 ops-backup.sh / ops-verify.sh / ops-drill.sh / ops-restore.sh source）。
#
# 设计约束（ops 2.0，见 docs/architecture/operations/devops-platform.md §4）：
# - 凭据只在所选环境的 secrets/ossutilconfig（root 600）：本库不读取、不打印、不落日志；
# - bucket 默认存储类为 Archive：上传后对象为冻结态，读取/下载前必须由 ossutil restore 解冻（分钟级）；
# - OSS 是备份唯一权威存储：日备份保留 GUIWEI_BACKUP_OSS_RETAIN_DAYS（默认 30 天，与
#   bucket lifecycle 30 天口径一致）；本地不保留备份副本（旧 PITR/basebackup/WAL 已移除）；
# - 校验以远端 listing 的 size + ETag(MD5) 与本地文件逐一对账；多段上传对象（ETag 含 "-"）退化为
#   size 校验并计数报告，不静默当作通过；
# - 对象清单记录与按记录对账只枚举载荷目录；清单输出文件必须位于上传目录之外，
#   避免日志或清单自身成为远端对象/幻影对象；
# - 本库只做上传/校验/清理/解冻/下载编排，不读写业务数据，不触碰数据库。
# shellcheck shell=bash

OSS_ENV_FILE="$OPS_ENV_OSS_ENV_FILE"
OSS_UTIL_CONFIG="$OPS_ENV_OSS_CONFIG"

# 配置加载结果（供调用方判断与写状态；调用方脚本会读取这些全局变量）。
# shellcheck disable=SC2034
OSS_ENABLED=0
OSS_BUCKET=""
OSS_ENDPOINT=""
OSS_PREFIX=""
OSS_BACKUP_URI=""
OSS_RETAIN_DAYS=30
# 最近一次远端校验/清理/解冻的统计值。
OSS_VERIFY_RESULT="skip"
OSS_VERIFY_FILES=0
OSS_VERIFY_OBJECTS=0
OSS_VERIFY_BYTES=0
OSS_VERIFY_MD5=0
OSS_VERIFY_MULTIPART=0
OSS_VERIFY_DIR_MARKERS=0
OSS_PRUNED=0
OSS_THAW_SECONDS=0

# 读取目标环境的 backup-oss.env 与依赖检查；未启用或缺依赖时 OSS_ENABLED=0 并说明原因。
# 返回：0=可用，1=未启用/不可用（调用方按“跳过异地”处理，不视为备份失败）。
oss_load_config() {
  OSS_ENABLED=0
  [ -f "$OSS_ENV_FILE" ] || { log "OSS 未配置：$OSS_ENV_FILE 不存在"; return 1; }
  # shellcheck disable=SC1090
  . "$OSS_ENV_FILE"
  if [ "${GUIWEI_BACKUP_OSS_ENABLED:-0}" != "1" ]; then
    log "OSS 未启用：GUIWEI_BACKUP_OSS_ENABLED!=1"
    return 1
  fi
  if [ -z "${GUIWEI_BACKUP_OSS_BUCKET:-}" ] || [ -z "${GUIWEI_BACKUP_OSS_ENDPOINT:-}" ] || [ -z "${GUIWEI_BACKUP_OSS_PREFIX:-}" ]; then
    log "WARN  OSS 配置不完整（bucket/endpoint/prefix 必填），跳过异地"
    return 1
  fi
  if ! command -v ossutil >/dev/null 2>&1; then
    log "WARN  ossutil 未安装，跳过 OSS 异地"
    return 1
  fi
  if [ ! -r "$OSS_UTIL_CONFIG" ]; then
    log "WARN  OSS 凭据配置不可读（$OSS_UTIL_CONFIG，需 root 600），跳过异地"
    return 1
  fi
  OSS_BUCKET="$GUIWEI_BACKUP_OSS_BUCKET"
  OSS_ENDPOINT="$GUIWEI_BACKUP_OSS_ENDPOINT"
  OSS_PREFIX="${GUIWEI_BACKUP_OSS_PREFIX#/}"
  OSS_PREFIX="${OSS_PREFIX%/}"
  case "$OSS_PREFIX" in
    ''|*..*|*[!A-Za-z0-9._/-]*) log "WARN  OSS prefix 非法：$OSS_PREFIX"; return 1 ;;
  esac
  OSS_BACKUP_URI="oss://$OSS_BUCKET/$OSS_PREFIX"
  OSS_RETAIN_DAYS="${GUIWEI_BACKUP_OSS_RETAIN_DAYS:-30}"
  case "$OSS_RETAIN_DAYS" in (*[!0-9]*|'') OSS_RETAIN_DAYS=30 ;; esac
  if [ "$OSS_RETAIN_DAYS" != "30" ]; then
    log "WARN  GUIWEI_BACKUP_OSS_RETAIN_DAYS=$OSS_RETAIN_DAYS 与 30 天保留口径不一致；lifecycle 受管规则固定 30 天，需同步 backup-oss.env 后重新备份"
  fi
  OSS_ENABLED=1
  return 0
}

# 统一的 ossutil 调用（凭据走 600 配置文件，避免出现在进程参数里）。
oss_cmd() {
  ossutil "$@" --config-file "$OSS_UTIL_CONFIG" -e "$OSS_ENDPOINT"
}

# 输出当前 OSS 目标摘要（不含凭据）。
oss_target_summary() {
  printf 'bucket=%s endpoint=%s prefix=%s retain_days=%s' \
    "$OSS_BUCKET" "$OSS_ENDPOINT" "$OSS_PREFIX" "$OSS_RETAIN_DAYS"
}

# 校验备份目录名（时间戳[-标签]）：只允许安全字符，防止拼接出前缀外的路径。
oss_valid_dir_name() {
  printf '%s' "$1" | grep -Eq '^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$'
}

# 由备份目录名解析 UTC 时间戳（秒）；解析失败返回非 0。
oss_name_epoch() {
  local n="$1" y m d hh mm ss
  y=${n:0:4}; m=${n:4:2}; d=${n:6:2}; hh=${n:9:2}; mm=${n:11:2}; ss=${n:13:2}
  date -u -d "$y-$m-$d $hh:$mm:$ss" +%s 2>/dev/null
}

# 上传目录到 OSS（cp -r；保留本地目录相对结构）。
# 用法：oss_upload_dir <本地目录> <远端 URI>
oss_upload_dir() {
  local src="${1%/}" dst="${2%/}" logf
  logf=$(mktemp /tmp/guiwei-oss-cp.XXXXXX) || return 1
  if oss_cmd cp -r "$src/" "$dst/" --force >"$logf" 2>&1; then
    log "PASS  OSS 上传：$dst/（$(grep -E 'Upload done' "$logf" | tail -1 | sed 's/^[[:space:]]*//')"
    rm -f "$logf"
    return 0
  fi
  log "FAIL  OSS 上传：$dst（$(tail -3 "$logf" | tr '\n' ' ')）"
  rm -f "$logf"
  return 1
}

# 记录远端对象清单（供 ops verify 免解冻对账）：对本地目录内每个对象 stat 远端 size/ETag。
# 输出文件必须位于上传目录之外：清单属于诊断/状态中间件，不能把自身或日志写进对象集合。
# 用法：oss_record_remote_objects <本地目录> <远端 URI> <输出清单文件>
oss_record_remote_objects() {
  local local_dir="${1%/}" remote_uri="${2%/}" out="$3" path rel stat_out size etag
  : > "$out"
  while IFS= read -r -d '' path; do
    rel=${path#"$local_dir"/}
    stat_out=$(oss_cmd stat "$remote_uri/$rel" 2>/dev/null || true)
    size=$(printf '%s\n' "$stat_out" | awk -F: '/^ *Content-Length/{gsub(/ /,"",$2); print $2; exit}')
    etag=$(printf '%s\n' "$stat_out" | awk -F: '/^ *Etag/{gsub(/[" ]/,"",$2); print tolower($2); exit}')
    printf '%s\t%s\t%s\n' "$rel" "${size:-0}" "$etag" >> "$out"
  done < <(find "$local_dir" -type f -print0 | LC_ALL=C sort -z)
}

# 按 backup.json 的 objects 清单对账远端 listing（名称/大小/ETag 与多余对象）。
# 输出结果 JSON；全部一致返回 0，任何差异返回 1。清单缺失/为空时按“无期望对象”对账，
# 由调用方决定是否作为前置拒绝；本函数只负责对账，不写 ops 状态。
# 用法：oss_verify_recorded_objects <状态文件> <listing 文件> <远端 URI> <结果 JSON>
oss_verify_recorded_objects() {
  python3 - "$1" "$2" "$3" "$4" <<'PY'
import json, re, sys

seg_path, listing, remote_dir, out_path = sys.argv[1:5]
seg = json.load(open(seg_path, encoding='utf-8'))
objects = seg.get('objects') or []
expected = {row['name']: (int(row.get('size') or 0), (row.get('etag') or '').lower())
            for row in objects if row.get('name')}
prefix = remote_dir.rstrip('/') + '/'
actual = {}
for line in open(listing, encoding='utf-8', errors='replace'):
    parts = line.split()
    if len(parts) < 8 or not re.match(r'^\d{4}-\d{2}-\d{2}$', parts[0]):
        continue
    name = parts[7]
    if not name.startswith(prefix):
        continue
    rel = name[len(prefix):]
    if rel.endswith('/'):
        continue
    try:
        actual[rel] = (int(parts[4]), parts[6].lower())
    except ValueError:
        continue
problems = []
for name, (size, etag) in sorted(expected.items()):
    entry = actual.get(name)
    if entry is None:
        problems.append(f'远端缺少对象：{name}')
    elif entry[0] != size:
        problems.append(f'大小不一致：{name} expected={size} actual={entry[0]}')
    elif etag and re.fullmatch(r'[0-9a-f]{32}', etag) and entry[1] != etag:
        problems.append(f'ETag 不一致：{name}')
for name in sorted(set(actual) - set(expected))[:10]:
    problems.append(f'远端存在多余对象：{name}')
result = {'ok': not problems, 'objects': len(expected), 'actualObjects': len(actual),
          'remoteDir': remote_dir, 'problems': problems[:20]}
json.dump(result, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False)
sys.exit(0 if not problems else 1)
PY
}

# 远端逐文件对账：对象数/字节数/ETag(MD5)/目录占位对象；结果写入 OSS_VERIFY_*。
# 用法：oss_verify_remote <本地目录> <远端 URI>
oss_verify_remote() {
  local local_dir="${1%/}" remote_uri="${2%/}" tmp rc
  tmp=$(mktemp -d /tmp/guiwei-oss-verify.XXXXXX) || return 1
  OSS_VERIFY_RESULT="fail"
  if ! oss_cmd ls -r "$remote_uri/" >"$tmp/ls.txt" 2>"$tmp/ls.err"; then
    log "FAIL  OSS 远端列举失败：$(tail -2 "$tmp/ls.err" | tr '\n' ' ')"
    rm -rf "$tmp"
    return 1
  fi
  local out
  out=$(python3 - "$local_dir" "$remote_uri" "$tmp/ls.txt" 2>"$tmp/human.log" <<'PY'
import hashlib
import os
import re
import sys

local_dir, remote_uri, ls_file = sys.argv[1], sys.argv[2], sys.argv[3]
prefix = remote_uri.rstrip('/') + '/'


def read_remote():
    objects = {}
    dir_markers = 0
    with open(ls_file, encoding='utf-8', errors='replace') as fh:
        for line in fh:
            parts = line.rstrip('\n').split()
            # 长格式：日期 时间 时区 CST 字节 存储类 ETag 对象URI（我们的文件名不含空格）。
            if len(parts) < 8 or not re.match(r'^\d{4}-\d{2}-\d{2}$', parts[0]):
                continue
            size, etag, uri = parts[4], parts[6].lower(), parts[7]
            if not uri.startswith(prefix):
                continue
            rel = uri[len(prefix):]
            if rel.endswith('/'):
                dir_markers += 1
                continue
            try:
                objects[rel] = (int(size), etag)
            except ValueError:
                continue
    return objects, dir_markers


def read_local():
    files = {}
    for root, _dirs, names in os.walk(local_dir):
        for name in names:
            path = os.path.join(root, name)
            rel = os.path.relpath(path, local_dir).replace(os.sep, '/')
            digest = hashlib.md5()
            size = 0
            with open(path, 'rb') as fh:
                for chunk in iter(lambda: fh.read(1024 * 1024), b''):
                    digest.update(chunk)
                    size += len(chunk)
            files[rel] = (size, digest.hexdigest())
    return files


remote, dir_markers = read_remote()
local = read_local()
problems = []
md5_checked = 0
multipart = 0
for rel, (size, md5) in sorted(local.items()):
    remote_entry = remote.get(rel)
    if remote_entry is None:
        problems.append(f'远端缺少对象：{rel}')
        continue
    remote_size, remote_etag = remote_entry
    if remote_size != size:
        problems.append(f'大小不一致：{rel} local={size} remote={remote_size}')
        continue
    if re.fullmatch(r'[0-9a-f]{32}', remote_etag):
        md5_checked += 1
        if remote_etag != md5:
            problems.append(f'MD5 不一致：{rel} local={md5} remote={remote_etag}')
    elif '-' in remote_etag:
        multipart += 1
    else:
        problems.append(f'ETag 无法识别：{rel} etag={remote_etag}')
extra = sorted(set(remote) - set(local))
for rel in extra[:20]:
    problems.append(f'远端存在多余对象：{rel}')
if len(extra) > 20:
    problems.append(f'远端多余对象共 {len(extra)} 个（仅列前 20）')
total_bytes = sum(size for size, _ in local.values())
total_objects = len(local)
for problem in problems:
    print(problem)
print(f'OSS_VERIFY_FILES={total_objects}')
print(f'OSS_VERIFY_OBJECTS={len(remote)}')
print(f'OSS_VERIFY_BYTES={total_bytes}')
print(f'OSS_VERIFY_MD5={md5_checked}')
print(f'OSS_VERIFY_MULTIPART={multipart}')
print(f'OSS_VERIFY_DIR_MARKERS={dir_markers}')
print('OSS_VERIFY_RESULT=' + ('ok' if not problems else 'fail'))
sys.exit(0 if not problems else 10)
PY
)
  rc=$?
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    case "$line" in
      OSS_*=*) : ;;
      *) log "      OSS 校验：$line" ;;
    esac
  done <"$tmp/human.log"
  eval "$(printf '%s\n' "$out" | grep -E '^OSS_[A-Z0-9_]+=')" 2>/dev/null || true
  OSS_VERIFY_RESULT="${OSS_VERIFY_RESULT:-fail}"
  rm -rf "$tmp"
  if [ "$rc" -eq 0 ] && [ "$OSS_VERIFY_RESULT" = "ok" ]; then
    log "PASS  OSS 远端校验：files=${OSS_VERIFY_FILES:-0} objects=${OSS_VERIFY_OBJECTS:-0} bytes=${OSS_VERIFY_BYTES:-0} md5=${OSS_VERIFY_MD5:-0} multipart=${OSS_VERIFY_MULTIPART:-0} 目录占位=${OSS_VERIFY_DIR_MARKERS:-0}"
    return 0
  fi
  log "FAIL  OSS 远端校验：files=${OSS_VERIFY_FILES:-0} md5=${OSS_VERIFY_MD5:-0} multipart=${OSS_VERIFY_MULTIPART:-0}（目标 $remote_uri）"
  return 1
}

# 远端保留：日备份按 RETAIN_DAYS 删除过期时间戳目录（ops 2.0 无 basebackup/WAL 副本）。
# 清理失败只告警（不阻断备份），结果写入 OSS_PRUNED。
oss_prune_remote() {
  local tmp now epoch name pruned
  tmp=$(mktemp -d /tmp/guiwei-oss-prune.XXXXXX) || return 1
  now=$(date +%s)
  pruned=0
  if oss_cmd ls "$OSS_BACKUP_URI/" -d >"$tmp/daily.ls" 2>"$tmp/daily.err"; then
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      oss_valid_dir_name "$name" || continue
      epoch=$(oss_name_epoch "$name") || continue
      if [ $((now - epoch)) -le $((OSS_RETAIN_DAYS * 86400)) ]; then
        continue
      fi
      if oss_cmd rm -r -f "$OSS_BACKUP_URI/$name/" >/dev/null 2>&1; then
        pruned=$((pruned + 1))
        log "PASS  OSS 清理过期备份：$name（超过 ${OSS_RETAIN_DAYS} 天）"
      else
        log "WARN  OSS 清理失败：$name"
      fi
    done < <(sed -e 's/\r$//' -e "s#^$OSS_BACKUP_URI/##" -e 's#/$##' "$tmp/daily.ls" | grep -E '^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$' || true)
  else
    log "WARN  OSS 远端备份枚举失败（清理跳过）：$(tail -2 "$tmp/daily.err" | tr '\n' ' ')"
  fi
  OSS_PRUNED=$pruned
  rm -rf "$tmp"
  return 0
}

# 输出远端最新日备份目录名（时间戳排序）；无备份返回非 0。
oss_latest_remote_dir() {
  local tmp name
  tmp=$(mktemp /tmp/guiwei-oss-latest.XXXXXX) || return 1
  if ! oss_cmd ls "$OSS_BACKUP_URI/" -d >"$tmp" 2>/dev/null; then
    rm -f "$tmp"
    return 1
  fi
  name=$(sed -e 's/\r$//' -e "s#^$OSS_BACKUP_URI/##" -e 's#/$##' "$tmp" \
    | grep -E '^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$' | sort | tail -1)
  rm -f "$tmp"
  [ -n "$name" ] || return 1
  printf '%s\n' "$name"
}

# 解冻（restore）远端目录并轮询到全部对象可读；结果写入 OSS_THAW_SECONDS。
# 用法：oss_restore_and_wait <远端 URI> [超时秒数，默认 900]
oss_restore_and_wait() {
  local remote_uri="${1%/}" timeout="${2:-900}" tmp start waited pending obj stat_out
  tmp=$(mktemp -d /tmp/guiwei-oss-restore.XXXXXX) || return 1
  start=$(date +%s)
  if ! oss_cmd restore "$remote_uri/" -r -f >"$tmp/restore.log" 2>&1; then
    log "FAIL  OSS 解冻请求失败：$(tail -3 "$tmp/restore.log" | tr '\n' ' ')"
    rm -rf "$tmp"
    return 1
  fi
  log "PASS  OSS 解冻请求：$(grep -E 'Restore done' "$tmp/restore.log" | tail -1 | sed 's/^[[:space:]]*//')"
  if ! oss_cmd ls -r "$remote_uri/" >"$tmp/ls.txt" 2>"$tmp/ls.err"; then
    log "FAIL  OSS 解冻后列举失败：$(tail -2 "$tmp/ls.err" | tr '\n' ' ')"
    rm -rf "$tmp"
    return 1
  fi
  awk -v p="$remote_uri/" '{ uri = $8; if (index(uri, p) == 1) { rel = substr(uri, length(p) + 1); if (rel != "" && rel !~ /\/$/) print rel } }' \
    "$tmp/ls.txt" >"$tmp/objects.txt"
  [ -s "$tmp/objects.txt" ] || { log "FAIL  OSS 解冻目录内没有对象：$remote_uri"; rm -rf "$tmp"; return 1; }
  waited=0
  while :; do
    pending=0
    while IFS= read -r obj; do
      stat_out=$(oss_cmd stat "$remote_uri/$obj" 2>/dev/null || true)
      case "$stat_out" in
        *'ongoing-request="false"'*) : ;;
        *) pending=$((pending + 1)) ;;
      esac
    done <"$tmp/objects.txt"
    [ "$pending" -eq 0 ] && break
    if [ "$waited" -ge "$timeout" ]; then
      log "FAIL  OSS 解冻超时：${waited}s 后仍有 $pending 个对象未就绪（$remote_uri）"
      rm -rf "$tmp"
      return 1
    fi
    sleep 5
    waited=$((waited + 5))
  done
  OSS_THAW_SECONDS=$(( $(date +%s) - start ))
  log "PASS  OSS 解冻完成：${OSS_THAW_SECONDS}s（对象 $(wc -l <"$tmp/objects.txt" | tr -d '[:space:]') 个）"
  rm -rf "$tmp"
  return 0
}

# 下载远端目录到本地（必须已解冻）。
# 用法：oss_download_dir <远端 URI> <本地目录>（目录需已存在）
oss_download_dir() {
  local remote_uri="${1%/}" dest="${2%/}" logf
  logf=$(mktemp /tmp/guiwei-oss-dl.XXXXXX) || return 1
  if oss_cmd cp -r "$remote_uri/" "$dest/" --force >"$logf" 2>&1; then
    log "PASS  OSS 下载：$remote_uri → $dest（$(grep -E 'Download done' "$logf" | tail -1 | sed 's/^[[:space:]]*//')"
    rm -f "$logf"
    return 0
  fi
  log "FAIL  OSS 下载：$remote_uri（$(tail -5 "$logf" | tr '\n' ' ')）"
  rm -f "$logf"
  return 1
}
