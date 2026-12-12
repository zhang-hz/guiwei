#!/usr/bin/env bash
# 未启用 OSS 环境的隔离本地归档读取与校验库（由 backup/verify/drill/restore/gc 共用）。
#
# 职责：定位与枚举 `$ROOT/backups-local/<UTC>-<label>/` 归档，读取 `metadata.env` 计数，
# 并完整校验归档（文件存在性、SHA256SUMS 复算、manifest 结构与大小、数据库转储可解析、
# 媒体归档可解压）。
#
# 边界：不创建或删除归档、不写 ops 状态、不恢复数据库、不访问 OSS/CDN；归档只属于
# 未启用 OSS 的环境，生产环境不得 source 后使用。校验只读，失败返回非零并打印原因。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本文件 → backup/verify/drill/restore/gc 命令脚本；
# 本文件不反向 source 命令脚本，也不定义环境固定表。
#
# 关键不变量：
# - 归档 ID 只接受 `<UTC 时间戳>Z[-标签]`，路径必须直接位于 `$ROOT/backups-local/`；
# - 归档不冒充生产 OSS 权威存储：manifest 必须标注 `authority=local-archive-deviation`；
# - `SHA256SUMS` 必须覆盖全部清单对象，逐文件复算通过才算校验成功；
# - 数据库转储只做 `pg_restore --list` 结构与对象解析，不恢复、不落库。

# 归档根目录；只允许环境根目录下的固定子目录，不接受调用方覆盖到其他路径。
local_archive_root() {
  printf '%s\n' "$ROOT/backups-local"
}

# 判断归档 ID 是否为 <UTC 时间戳>Z[-标签]；成功返回 0。
local_archive_valid_id() {
  printf '%s' "${1:-}" | grep -Eq '^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$'
}

# 列出全部成功归档 ID（按名称倒序，最新在前）；目录不存在时输出为空。
local_archive_list() {
  local root
  root=$(local_archive_root)
  [ -d "$root" ] || return 0
  find "$root" -maxdepth 1 -mindepth 1 -type d \
    -name '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z-*' \
    ! -name '.failed-*' ! -name '.work-*' -printf '%f\n' 2>/dev/null | sort -r
}

# 解析归档路径：指定 ID 时校验存在性；缺省时取最新；找不到返回 1 且不输出。
# 用法：local_archive_find [ID]
local_archive_find() {
  local id="${1:-}" root path
  root=$(local_archive_root)
  if [ -z "$id" ]; then
    id=$(local_archive_list | head -1)
    [ -n "$id" ] || return 1
  else
    local_archive_valid_id "$id" || return 1
  fi
  path="$root/$id"
  [ -d "$path" ] || return 1
  printf '%s\n' "$path"
}

# 读取归档 metadata.env 的键值；缺失输出空串。
# 用法：local_archive_meta <目录> <键>
local_archive_meta() {
  awk -F= -v key="${2:-}" '$1==key {sub(/^[^=]*=/, ""); print; exit}' "$1/metadata.env" 2>/dev/null || true
}

# 完整校验一个归档目录；通过返回 0，失败打印原因并返回 1。
# 用法：local_archive_verify <目录>
local_archive_verify() {
  local dir="$1" manifest="$1/manifest.json"
  [ -d "$dir" ] || { log "FAIL  归档目录不存在：$dir" >&2; return 1; }
  local name
  for name in db.dump media.tgz metadata.env manifest.json SHA256SUMS; do
    [ -s "$dir/$name" ] || { log "FAIL  缺少归档文件：$name" >&2; return 1; }
  done
  if ! ( cd "$dir" && sha256sum -c SHA256SUMS >/dev/null 2>&1 ); then
    log "FAIL  SHA256SUMS 复算不一致：$dir" >&2
    return 1
  fi
  if ! python3 - "$manifest" "$dir" <<'PY'
import json, os, re, sys
path, directory = sys.argv[1], sys.argv[2]
data = json.load(open(path, encoding='utf-8'))
if data.get('schemaVersion') != 1:
    raise SystemExit('manifest schemaVersion 不是 1')
if data.get('authority') != 'local-archive-deviation':
    raise SystemExit('manifest 未标注本地归档偏差')
base = os.path.basename(directory.rstrip('/'))
if re.match(r'^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$', base) and data.get('backupId') and data['backupId'] != base:
    raise SystemExit('manifest backupId 与目录名不一致')
files = data.get('files')
if not isinstance(files, list) or not files:
    raise SystemExit('manifest 缺少 files')
names = set()
for item in files:
    name = item.get('name')
    if not name:
        raise SystemExit('manifest files 存在空对象名')
    names.add(name)
    target = os.path.join(directory, name)
    if not os.path.isfile(target):
        raise SystemExit(f'manifest 对象不存在：{name}')
    if os.path.getsize(target) != item.get('size'):
        raise SystemExit(f"大小不一致：{name}")
if not {'db.dump', 'media.tgz', 'metadata.env'}.issubset(names):
    raise SystemExit('manifest 未覆盖全部归档对象')
# SHA256SUMS 必须覆盖 manifest 声明的全部对象，且不能引用目录外路径。
sums = set()
for line in open(os.path.join(directory, 'SHA256SUMS'), encoding='utf-8'):
    parts = line.strip().split(None, 1)
    if len(parts) != 2:
        continue
    value = parts[1].lstrip('*')
    if value not in names and value != 'manifest.json':
        raise SystemExit(f'SHA256SUMS 引用未声明对象：{value}')
    sums.add(value)
missing = names - sums
if missing:
    raise SystemExit('SHA256SUMS 缺少对象：' + ','.join(sorted(missing)))
PY
  then
    log "FAIL  manifest 结构、大小或摘要清单校验失败：$dir" >&2
    return 1
  fi
  # 数据库转储必须可被 pg_restore 解析（不恢复、不落临时库）。
  if ! compose exec -T postgres pg_restore --list < "$dir/db.dump" >/dev/null 2>&1; then
    log "FAIL  pg_restore 无法解析 db.dump：$dir" >&2
    return 1
  fi
  if ! tar -tzf "$dir/media.tgz" >/dev/null 2>&1; then
    log "FAIL  媒体归档不可读：$dir" >&2
    return 1
  fi
  return 0
}
