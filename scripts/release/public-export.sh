#!/usr/bin/env bash
# 归位 GUIWEI 公开仓 fresh-history 导出器。
#
# 职责：从当前 Git 树的单个提交导出公开候选树，按排除清单移除私有进度/内部运维目录，
# 可选应用仓库外的脱敏映射，运行公开面泄漏门禁，通过后才在空目录初始化单提交仓库。
#
# 边界：默认 dry-run，只生成暂存树与扫描报告；`--apply` 才执行 `git init`/`git add`/`git commit`。
# 本脚本永不添加 remote、永不执行 `git push`、不改写源仓库历史、不碰生产/测试主机、不运行测试或构建。
#
# 依赖方向：调用方是维护者或发布 Agent；依赖 git、tar、node、python3（仅脱敏映射时）与
# `scripts/release/public-scan.mjs`；不 source 宿主 ops 脚本，不被应用运行时依赖。
#
# 关键不变量：
# - 只导出 `git archive <ref>` 的受版本控制内容，未跟踪文件与私有 refs/tags 永不进入候选树；
# - `docs/progress/`、`.artifacts/` 与排除清单中的内部路径在扫描前删除；
# - 指向已排除私有进度的 Markdown 链接降级为纯文本说明，公开树不保留断链；
# - 脱敏映射含真实值，必须位于源仓库之外，脚本只回显替换计数，不回显值；
# - 门禁 critical/high 未清零即失败，失败时保留暂存树供复核，不创建公开提交；
# - 公开仓库固定单提交 `master`；tag 与推送由 Lead 在发布窗口显式执行。

set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
EXPORTER_VERSION=1

REF=HEAD
OUT=""
EXCLUDE_FILE="$SCRIPT_DIR/public-export.exclude"
REDACTION_MAP=""
LITERAL_FILE=""
APPLY=0
KEEP_STAGE=0
ALLOW_DIRTY=0
COMMIT_MESSAGE="chore: initial public snapshot"

usage() {
  cat <<'EOF'
用法：bash scripts/release/public-export.sh [选项]

导出公开候选树（默认 dry-run，只生成暂存树并跑泄漏门禁）：
  --ref <rev>             源提交，默认 HEAD
  --out <dir>             --apply 时创建单提交公开仓的目标目录（必须不存在或为空）
  --exclude-file <file>   排除清单，默认 scripts/release/public-export.exclude
  --redaction-map <file>  仓库外的脱敏映射（TSV：原文<TAB>替换值）；不提供则仅做排除
  --literal-file <file>   仓库外的精确字面量清单（JSON：类别 -> 数组），供扫描器识别生产 IP/主机名等
  --apply                 门禁通过后初始化公开仓并提交（不会 push）
  --dry-run               只生成暂存树（默认）
  --keep-stage            成功后也保留暂存树
  --allow-dirty           允许工作树有未提交改动，但只导出 --ref 指向的提交；--apply 禁止
  --commit-message <msg>  初始提交说明，默认 “chore: initial public snapshot”
  -h, --help              显示本帮助

退出码：0 成功；1 工作树/门禁失败；2 用法错误；3 依赖或源仓库不满足前置。

示例：
  bash scripts/release/public-export.sh --ref HEAD
  bash scripts/release/public-export.sh --ref HEAD \
    --literal-file "$HOME/.config/guiwei/public-literals.json" \
    --redaction-map "$HOME/.config/guiwei/public-redactions.tsv" --out /tmp/guiwei-public --apply

依赖：git、tar、node；提供 --redaction-map 时需要 python3。首次公开只生成一个 `master` 提交，
历史深度必须为 1；公开仓的 tag、Release 与推送在门禁通过后由 Lead/发布 Agent 执行。
EOF
}

die() {
  local code="$1"; shift
  printf 'public-export: %s\n' "$*" >&2
  exit "$code"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die 3 "缺少依赖：$1"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:-}"; shift 2 ;;
    --out) OUT="${2:-}"; shift 2 ;;
    --exclude-file) EXCLUDE_FILE="${2:-}"; shift 2 ;;
    --redaction-map) REDACTION_MAP="${2:-}"; shift 2 ;;
    --literal-file) LITERAL_FILE="${2:-}"; shift 2 ;;
    --apply) APPLY=1; shift ;;
    --dry-run) APPLY=0; shift ;;
    --keep-stage) KEEP_STAGE=1; shift ;;
    --allow-dirty) ALLOW_DIRTY=1; shift ;;
    --commit-message) COMMIT_MESSAGE="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die 2 "未知参数：$1（见 --help）" ;;
  esac
done

[ -n "$REF" ] || die 2 "--ref 不能为空"
[ -n "$COMMIT_MESSAGE" ] || die 2 "--commit-message 不能为空"
[ -f "$EXCLUDE_FILE" ] || die 3 "排除清单不存在：$EXCLUDE_FILE"
if [ "$APPLY" -eq 1 ] && [ -z "$OUT" ]; then
  die 2 "--apply 需要 --out <dir>"
fi
if [ "$APPLY" -eq 1 ] && [ "$ALLOW_DIRTY" -eq 1 ]; then
  die 2 "--apply 不允许 --allow-dirty：公开提交必须来自已提交的源树"
fi
if [ "$APPLY" -eq 1 ] && [ -z "$LITERAL_FILE" ]; then
  die 2 "--apply 需要 --literal-file：没有精确字面量清单就无法证明生产 IP/主机名/别名未进入公开树"
fi

require_cmd git
require_cmd tar
require_cmd node

git -C "$REPO_ROOT" rev-parse --git-dir >/dev/null 2>&1 || die 3 "不是 Git 仓库：$REPO_ROOT"
SRC_COMMIT=$(git -C "$REPO_ROOT" rev-parse --verify "$REF^{commit}" 2>/dev/null) \
  || die 3 "无法解析 --ref：$REF"

if [ "$ALLOW_DIRTY" -eq 0 ] && [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
  die 1 "工作树不干净。请先提交，或仅在预览时使用 --allow-dirty（不导出未提交改动）"
fi

if [ -n "$REDACTION_MAP" ]; then
  [ -f "$REDACTION_MAP" ] && [ -r "$REDACTION_MAP" ] || die 3 "脱敏映射不可读：$REDACTION_MAP"
  MAP_ABS=$(readlink -f "$REDACTION_MAP")
  case "$MAP_ABS" in
    "$REPO_ROOT"/*) die 2 "脱敏映射含真实值，必须放在源仓库之外：$REDACTION_MAP" ;;
  esac
  require_cmd python3
fi

if [ -n "$LITERAL_FILE" ]; then
  [ -f "$LITERAL_FILE" ] && [ -r "$LITERAL_FILE" ] || die 3 "字面量清单不可读：$LITERAL_FILE"
  LITERAL_ABS=$(readlink -f "$LITERAL_FILE")
  case "$LITERAL_ABS" in
    "$REPO_ROOT"/*) die 2 "字面量清单含真实值，必须放在源仓库之外：$LITERAL_FILE" ;;
  esac
fi

STAGE=$(mktemp -d "${TMPDIR:-/tmp}/guiwei-public-export.XXXXXX")
STAGE_KEPT=0
on_exit() {
  local rc=$?
  if [ "$STAGE_KEPT" -eq 1 ] || [ "$KEEP_STAGE" -eq 1 ] || { [ "$APPLY" -eq 0 ] && [ "$rc" -eq 0 ]; }; then
    printf 'public-export: 暂存树保留在 %s\n' "$STAGE"
  else
    rm -rf -- "$STAGE"
  fi
}
trap on_exit EXIT

printf 'public-export: 导出 %s (%s) -> 暂存树\n' "$SRC_COMMIT" "$REF"
git -C "$REPO_ROOT" archive --format=tar "$SRC_COMMIT" | tar -xf - -C "$STAGE" \
  || die 1 "归档或解包失败"

# 强制私有目录与构建产物不进入候选树；不依赖排除清单是否完整。
rm -rf -- \
  "$STAGE/.git" \
  "$STAGE/.artifacts" \
  "$STAGE/docs/progress" \
  "$STAGE/node_modules" \
  "$STAGE/dist" \
  "$STAGE/coverage" \
  "$STAGE/playwright-report" \
  "$STAGE/test-results"

# 按前缀应用排除清单；拒绝绝对路径与上跳，避免误删暂存树之外的内容。
while IFS= read -r raw || [ -n "$raw" ]; do
  line=${raw%%#*}
  line=$(printf '%s' "$line" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
  [ -n "$line" ] || continue
  case "$line" in
    /*|..|../*|*/..|*/../*) die 2 "非法排除项（不得绝对路径或上跳）：$line" ;;
  esac
  rm -rf -- "$STAGE/$line"
done < "$EXCLUDE_FILE"

REDACTION_FILES=0
REDACTION_REPLACEMENTS=0
if [ -n "$REDACTION_MAP" ]; then
  printf 'public-export: 应用仓库外脱敏映射（只回显计数）\n'
  STATS=$(python3 - "$STAGE" "$MAP_ABS" <<'PY'
import os, sys

stage, map_path = sys.argv[1], sys.argv[2]
pairs = []
seen = set()
with open(map_path, 'r', encoding='utf-8') as handle:
    for number, raw in enumerate(handle, 1):
        line = raw.rstrip('\n')
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        parts = line.split('\t')
        if len(parts) != 2:
            raise SystemExit(f'map line {number}: 需要恰好一个 TAB 分隔原文与替换值')
        literal, replacement = parts
        if len(literal) < 3:
            raise SystemExit(f'map line {number}: 原文过短（至少 3 字符）')
        if not replacement:
            raise SystemExit(f'map line {number}: 替换值不能为空')
        if literal in seen:
            raise SystemExit(f'map line {number}: 重复原文')
        seen.add(literal)
        pairs.append((literal.encode('utf-8'), replacement.encode('utf-8')))
pairs.sort(key=lambda item: len(item[0]), reverse=True)

changed_files = 0
replacements = 0
for root, dirs, files in os.walk(stage):
    dirs[:] = [name for name in dirs if name != '.git']
    for name in files:
        path = os.path.join(root, name)
        try:
            if os.path.getsize(path) > 16 * 1024 * 1024:
                continue
            with open(path, 'rb') as handle:
                data = handle.read()
        except OSError:
            continue
        if b'\0' in data[:4096]:
            continue
        original = data
        for literal, replacement in pairs:
            count = data.count(literal)
            if count:
                data = data.replace(literal, replacement)
                replacements += count
        if data != original:
            with open(path, 'wb') as handle:
                handle.write(data)
            changed_files += 1
print(f'{changed_files} {replacements}')
PY
) || die 3 "脱敏映射应用失败"
  read -r REDACTION_FILES REDACTION_REPLACEMENTS <<< "$STATS"
fi

PRIVATE_LINK_REWRITES=$(node "$SCRIPT_DIR/public-normalize-links.mjs" "$STAGE") \
  || die 3 "私有进度链接降级失败（public-normalize-links.mjs）"

FILE_COUNT=$(find "$STAGE" -type f | wc -l | tr -d ' ')
EXCLUDE_SHA=$(sha256sum "$EXCLUDE_FILE" | awk '{print $1}')
REDACTION_SHA=""
if [ -n "$REDACTION_MAP" ]; then
  REDACTION_SHA=$(sha256sum "$MAP_ABS" | awk '{print $1}')
fi
LITERAL_SHA=""
if [ -n "$LITERAL_FILE" ]; then
  LITERAL_SHA=$(sha256sum "$LITERAL_ABS" | awk '{print $1}')
fi

cat > "$STAGE/PUBLIC-EXPORT.json" <<EOF
{
  "schema": 1,
  "exporter": "public-export.sh",
  "exporterVersion": ${EXPORTER_VERSION},
  "sourceRef": $(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$REF"),
  "sourceCommit": "${SRC_COMMIT}",
  "exportedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "history": { "plannedCommits": 1, "branch": "master" },
  "files": ${FILE_COUNT},
  "excludeFileSha256": "${EXCLUDE_SHA}",
  "redactionMapSha256": $(node -e 'process.stdout.write(process.argv[1] ? JSON.stringify(process.argv[1]) : "null")' "$REDACTION_SHA"),
  "literalFileSha256": $(node -e 'process.stdout.write(process.argv[1] ? JSON.stringify(process.argv[1]) : "null")' "$LITERAL_SHA"),
  "redactionFiles": ${REDACTION_FILES},
  "redactionReplacements": ${REDACTION_REPLACEMENTS},
  "privateLinkRewrites": ${PRIVATE_LINK_REWRITES},
  "policy": {
    "privateProgressExcluded": true,
    "artifactsExcluded": true,
    "leakGate": "critical,high"
  }
}
EOF

SCAN_JSON=$(mktemp "${TMPDIR:-/tmp}/guiwei-public-scan.XXXXXX.json")
printf 'public-export: 运行公开面泄漏门禁（critical/high）\n'
SCAN_ARGS=(--root "$STAGE" --public-tree --fail-on critical,high --json "$SCAN_JSON")
if [ -n "$LITERAL_FILE" ]; then
  SCAN_ARGS+=(--literal-file "$LITERAL_ABS" --require-literals)
else
  printf 'public-export: WARN 未提供 --literal-file；精确生产 IP/主机名/别名/bucket 不会被识别。\n' >&2
fi
if ! node "$SCRIPT_DIR/public-scan.mjs" "${SCAN_ARGS[@]}"; then
  STAGE_KEPT=1
  printf 'public-export: 门禁未通过，未创建公开仓。暂存树：%s\n' "$STAGE" >&2
  printf 'public-export: 扫描报告：%s\n' "$SCAN_JSON" >&2
  printf 'public-export: 处理方式：在仓库外维护脱敏映射并重跑，或经 Lead 决策扩大排除范围。\n' >&2
  exit 1
fi

# 将扫描摘要并入公开清单；该文件只含类别与计数，不含命中值。
node - "$STAGE/PUBLIC-EXPORT.json" "$SCAN_JSON" <<'NODE'
const fs = require('node:fs');
const [manifestPath, scanPath] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const scan = JSON.parse(fs.readFileSync(scanPath, 'utf8'));
manifest.scan = scan.summary;
manifest.scanFiles = scan.filesScanned;
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
NODE

if [ "$APPLY" -eq 0 ]; then
  printf 'public-export: dry-run 通过；未创建 Git 仓库，未添加 remote，未推送。\n'
  printf 'public-export: 复核暂存树后使用 --out <dir> --apply 创建单提交公开仓。\n'
  exit 0
fi

OUT_ABS=$(readlink -m "$OUT")
case "$OUT_ABS" in
  /|"$REPO_ROOT"|"$REPO_ROOT"/*) die 2 "--out 不能是仓库本身或仓库内目录：$OUT" ;;
esac
if [ -e "$OUT_ABS" ] && [ ! -d "$OUT_ABS" ]; then
  die 2 "--out 已存在且不是目录：$OUT"
fi
if [ -d "$OUT_ABS" ] && [ -n "$(find "$OUT_ABS" -mindepth 1 -maxdepth 1 -print -quit)" ]; then
  die 2 "--out 目录非空，拒绝覆盖：$OUT"
fi
mkdir -p "$OUT_ABS"
cp -a "$STAGE/." "$OUT_ABS/"

git -C "$OUT_ABS" init -q -b master
git -C "$OUT_ABS" add -A
git -C "$OUT_ABS" \
  -c user.name="${GIT_AUTHOR_NAME:-GUIWEI release}" \
  -c user.email="${GIT_AUTHOR_EMAIL:-release@localhost}" \
  commit -q -m "$COMMIT_MESSAGE"

POST_ARGS=(--root "$OUT_ABS" --public-tree --expect-single-commit --fail-on critical,high --quiet)
if [ -n "$LITERAL_FILE" ]; then
  POST_ARGS+=(--literal-file "$LITERAL_ABS" --require-literals)
fi
node "$SCRIPT_DIR/public-scan.mjs" "${POST_ARGS[@]}" \
  || die 1 "公开仓提交后复扫失败：检查历史深度与泄漏门禁"

printf 'public-export: 公开仓已创建：%s\n' "$OUT_ABS"
printf 'public-export: HEAD=%s，提交数=%s\n' \
  "$(git -C "$OUT_ABS" rev-parse --short HEAD)" \
  "$(git -C "$OUT_ABS" rev-list --count HEAD)"
printf 'public-export: 未添加 remote、未推送、未创建 tag。下一步由 Lead 执行：\n'
printf '  git -C %q remote add origin <public-repo-url>\n' "$OUT_ABS"
printf '  git -C %q push -u origin master\n' "$OUT_ABS"
printf '  git -C %q tag -a <version> -m <version> && git -C %q push origin <version>\n' "$OUT_ABS" "$OUT_ABS"
