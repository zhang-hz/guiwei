#!/usr/bin/env python3
"""OSS 备份生命周期规则的期望配置计算、回读 JSON 提取与只读核对。

职责：从 `ossutil api get-bucket-lifecycle` 的输出中提取首个完整 JSON 文档（兼容 v2 在
JSON 后追加的 `0.xxx(s) elapsed` 等非 JSON 行），把配置规范化为规则列表，校验受管规则
（ID/前缀/Status/Expiration 天数）是否与 30 天保留口径一致，并在 `plan` 时输出合并了现有
非受管规则的完整配置，供 `ops backup lifecycle --apply` 幂等写回。

边界：不调用 ossutil、不访问网络、不删除任何备份对象；只做输出解析、配置生成与比较。
`apply` 的远端查询与写回由 `ops-backup-lifecycle.sh` 完成。不处理 transition：备份对象
上传即为 Archive，生命周期只按 30 天过期；受管规则出现 Transition 时视为漂移并由 plan
重写掉。

依赖方向：Python 标准库；被 `infra/prod/tests/test_backup_lifecycle.py` 直接导入测试，
禁止反向导入宿主 shell 库或读取环境配置。

关键不变量：
- 回读输出只取首个 JSON 文档；空输出、坏 JSON、多个 JSON 文档一律报错，不按空配置猜测；
- 只替换 ID 等于受管 ID 的规则；其它规则原样保留（不静默覆盖他人的生命周期策略）；
- 其它规则与备份前缀重叠时视为冲突并拒绝 apply，避免多规则同时作用导致不可预期删除；
- 期望规则只含 ID/Prefix/Status/Expiration.Days，且 Days 必须是 1..3650 的整数；
- 输出 JSON 是确定性的（键排序），同一输入重复执行得到同一结果。
"""
from __future__ import annotations

import argparse
import json
import sys
from typing import Any

SCHEMA_VERSION = 1
EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2
EXIT_PREREQ = 4


class LifecycleError(Exception):
    """配置不可解析或不满足安全约束。"""


def _case_get(mapping: dict[str, Any], key: str) -> Any:
    """按大小写不敏感读取字段；兼容 ossutil JSON/XML 转 JSON 的键名差异。"""
    if key in mapping:
        return mapping[key]
    lowered = key.lower()
    for name, value in mapping.items():
        if str(name).lower() == lowered:
            return value
    return None


def normalize_config(raw: Any) -> list[dict[str, Any]]:
    """把生命周期配置规范化为规则 dict 列表。

    接受 `{"Rule": [...]}`、`{"Rule": {...}}`、`{"LifecycleConfiguration": {...}}` 与裸
    规则列表；空配置返回空列表。结构不可识别时抛 LifecycleError。
    """
    if raw is None or raw == {} or raw == []:
        return []
    node = raw
    if isinstance(node, dict):
        wrapped = _case_get(node, 'LifecycleConfiguration')
        if wrapped is not None:
            node = wrapped
    if isinstance(node, dict):
        rules = _case_get(node, 'Rule')
        if rules is None:
            # 有些输出把规则直接放在顶层；只有存在 ID/Prefix/Status 时才接受。
            if _case_get(node, 'ID') is not None or _case_get(node, 'Prefix') is not None:
                rules = [node]
            elif not node:
                rules = []
            else:
                raise LifecycleError('生命周期配置缺少 Rule 字段')
    else:
        rules = node
    if isinstance(rules, dict):
        rules = [rules]
    if not isinstance(rules, list):
        raise LifecycleError('生命周期 Rule 字段不是对象或数组')
    normalized: list[dict[str, Any]] = []
    for item in rules:
        if not isinstance(item, dict):
            raise LifecycleError('生命周期规则不是对象')
        normalized.append(item)
    return normalized


def rule_prefix(rule: dict[str, Any]) -> str:
    """提取规则前缀；同时兼容 Prefix 与 Filter.Prefix 两种写法。"""
    prefix = _case_get(rule, 'Prefix')
    if prefix:
        return str(prefix)
    filter_node = _case_get(rule, 'Filter')
    if isinstance(filter_node, dict):
        prefix = _case_get(filter_node, 'Prefix')
        if prefix:
            return str(prefix)
    return ''


def rule_id(rule: dict[str, Any]) -> str:
    """提取规则 ID；缺失返回空串。"""
    value = _case_get(rule, 'ID')
    return '' if value is None else str(value)


def _days(value: Any) -> int | None:
    """把 Days 字段转成整数；非整数/越界返回 None。"""
    if isinstance(value, str) and value.isdigit():
        value = int(value)
    if not isinstance(value, int) or isinstance(value, bool):
        return None
    return value if 1 <= value <= 3650 else None


def managed_rule_problem(rule: dict[str, Any] | None, prefix: str, days: int) -> str | None:
    """返回受管规则与期望不一致的原因；一致返回 None。"""
    if rule is None:
        return 'missing'
    status = _case_get(rule, 'Status')
    if str(status) != 'Enabled':
        return 'status'
    if rule_prefix(rule) != prefix:
        return 'prefix'
    expiration = _case_get(rule, 'Expiration')
    if not isinstance(expiration, dict):
        return 'expiration'
    if _days(_case_get(expiration, 'Days')) != days:
        return 'days'
    if _case_get(expiration, 'CreatedBeforeDate') is not None:
        return 'created-before-date'
    if _case_get(rule, 'Transition') is not None or _case_get(rule, 'NoncurrentVersionTransition') is not None:
        return 'transition'
    return None


def prefixes_overlap(left: str, right: str) -> bool:
    """判断两个前缀是否重叠（相等或一个包含另一个）；空前缀视为覆盖整个 bucket。"""
    if not left or not right:
        return True
    return left.startswith(right) or right.startswith(left)


def find_conflicts(rules: list[dict[str, Any]], managed_id: str, prefix: str) -> list[dict[str, str]]:
    """找出与备份前缀重叠的非受管规则；这些规则参与删除/转储时拒绝 apply。"""
    conflicts: list[dict[str, str]] = []
    for rule in rules:
        rid = rule_id(rule)
        if rid == managed_id:
            continue
        other_prefix = rule_prefix(rule)
        if not prefixes_overlap(other_prefix, prefix):
            continue
        if _case_get(rule, 'Expiration') is None and _case_get(rule, 'Transition') is None \
                and _case_get(rule, 'AbortMultipartUpload') is None:
            continue
        conflicts.append({'id': rid or '<none>', 'prefix': other_prefix or '<empty>',
                          'reason': '前缀与备份前缀重叠，拒绝静默覆盖现有生命周期规则'})
    return conflicts


def desired_rule(managed_id: str, prefix: str, days: int) -> dict[str, Any]:
    """生成受管规则：只包含 30 天过期，不做存储类 transition。"""
    return {
        'ID': managed_id,
        'Prefix': prefix,
        'Status': 'Enabled',
        'Expiration': {'Days': days},
    }


def build_plan(raw: Any, managed_id: str, prefix: str, days: int) -> dict[str, Any]:
    """计算状态与期望配置；不修改输入。"""
    if not managed_id or any(ch.isspace() for ch in managed_id):
        raise LifecycleError('rule-id 不能为空且不能包含空白')
    if not prefix.endswith('/'):
        raise LifecycleError('prefix 必须以 / 结尾')
    if not 1 <= days <= 3650:
        raise LifecycleError('days 必须在 1..3650 之间')
    rules = normalize_config(raw)
    managed = next((rule for rule in rules if rule_id(rule) == managed_id), None)
    problem = managed_rule_problem(managed, prefix, days)
    conflicts = find_conflicts(rules, managed_id, prefix)
    desired_rules = [rule for rule in rules if rule_id(rule) != managed_id]
    desired_rules.append(desired_rule(managed_id, prefix, days))
    action = 'update' if (problem is not None or conflicts) else 'noop'
    summary = {
        'schemaVersion': SCHEMA_VERSION,
        'ruleId': managed_id,
        'prefix': prefix,
        'days': days,
        'rulesTotal': len(rules),
        'managedPresent': managed is not None,
        'problem': problem,
        'compliant': problem is None and not conflicts,
        'conflicts': conflicts,
        'action': action,
    }
    if action == 'update' and not conflicts:
        summary['desired'] = {'Rule': desired_rules}
    return summary


def extract_json_payload(text: str) -> Any:
    """从 ossutil 原始输出提取首个完整 JSON 文档。

    ossutil v2 会在 stdout 的 JSON 后追加 `0.123(s) elapsed` 等非 JSON 行，部分版本还会
    在 JSON 前输出提示行。本函数定位首个 `{`/`[`，用 `JSONDecoder.raw_decode` 只解析该
    文档，并忽略尾部纯文本；同时拒绝空输出、坏 JSON、多个 JSON 文档与标量顶层。

    参数：`text` 为 ossutil 的完整 stdout（可含前缀/尾部非 JSON 行）。
    返回：解析后的 JSON 对象或数组。
    失败：输出为空、不含 JSON、JSON 语法错误、包含多个 JSON 文档或顶层不是对象/数组时
    抛出 LifecycleError；诊断包含行/列或原因，调用方据此返回非零并写审计。
    """
    if not isinstance(text, str) or not text.strip():
        raise LifecycleError('ossutil 输出为空，无法回读 JSON')
    decoder = json.JSONDecoder()
    start = next((index for index, char in enumerate(text) if char in '{['), None)
    if start is None:
        raise LifecycleError('ossutil 输出不含 JSON 对象或数组')
    try:
        value, end = decoder.raw_decode(text, start)
    except json.JSONDecodeError as exc:
        raise LifecycleError(
            f'ossutil JSON 无法解析：{exc.msg}（第 {exc.lineno} 行第 {exc.colno} 列）'
        ) from exc
    tail = text[end:].strip()
    if tail:
        # 尾部允许 elapsed/提示行；若还能解析出第二个 JSON 文档则视为多义输出，拒绝猜测。
        for offset, char in enumerate(tail):
            if char not in '{[':
                continue
            try:
                decoder.raw_decode(tail, offset)
            except json.JSONDecodeError:
                continue
            raise LifecycleError('ossutil 输出包含多个 JSON 文档，拒绝猜测')
    if not isinstance(value, (dict, list)):
        raise LifecycleError(f'ossutil JSON 顶层必须是对象或数组：{type(value).__name__}')
    return value


def load_json(path: str) -> Any:
    """读取 lifecycle JSON 文件；空文件返回 `{}`，非空内容按 ossutil 输出规则提取。"""
    try:
        with open(path, encoding='utf-8') as handle:
            text = handle.read()
    except FileNotFoundError:
        return {}
    if not text.strip():
        return {}
    return extract_json_payload(text)


def emit(payload: dict[str, Any]) -> None:
    """输出稳定排序的 JSON。"""
    print(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='OSS 备份生命周期 JSON 提取、期望配置计算与核对')
    sub = parser.add_subparsers(dest='command', required=True)
    extract = sub.add_parser('extract', help='从 ossutil 原始输出提取首个 JSON 文档')
    extract.add_argument('--raw', required=True, help='ossutil stdout 原样保存文件')
    extract.add_argument('--out', required=True, help='提取后的纯 JSON 输出文件')
    for name in ('plan', 'status'):
        item = sub.add_parser(name)
        item.add_argument('--current', required=True, help='get-bucket-lifecycle 的 JSON 文件；空/不存在视为无配置')
        item.add_argument('--rule-id', required=True)
        item.add_argument('--prefix', required=True, help='bucket 内备份前缀，必须以 / 结尾')
        item.add_argument('--days', required=True, type=int)
        item.add_argument('--out', help='plan：action=update 时把写回配置写到该文件')
        item.add_argument('--json', action='store_true', help='保留 JSON 输出（默认即 JSON）')
    args = parser.parse_args(argv)
    try:
        if args.command == 'extract':
            with open(args.raw, encoding='utf-8') as handle:
                payload = extract_json_payload(handle.read())
            with open(args.out, 'w', encoding='utf-8') as handle:
                json.dump(payload, handle, ensure_ascii=False, sort_keys=True)
                handle.write('\n')
            return EXIT_OK
        raw = load_json(args.current)
        summary = build_plan(raw, args.rule_id, args.prefix, args.days)
        if args.command == 'plan' and args.out and summary['action'] == 'update':
            with open(args.out, 'w', encoding='utf-8') as handle:
                json.dump(summary['desired'], handle, ensure_ascii=False, indent=2, sort_keys=True)
                handle.write('\n')
        summary.pop('desired', None)
        emit(summary)
        if args.command == 'status' and not summary['compliant']:
            return EXIT_PREREQ
        if summary['conflicts']:
            return EXIT_PREREQ
        return EXIT_OK
    except LifecycleError as exc:
        if args.command == 'extract':
            print(f'ossutil JSON 提取失败：{exc}', file=sys.stderr)
            return EXIT_USAGE
        emit({'schemaVersion': SCHEMA_VERSION, 'ok': False, 'error': str(exc)})
        return EXIT_USAGE
    except OSError as exc:
        if args.command == 'extract':
            print(f'ossutil JSON 提取失败：文件访问失败：{exc}', file=sys.stderr)
            return EXIT_FAIL
        emit({'schemaVersion': SCHEMA_VERSION, 'ok': False, 'error': f'文件访问失败：{exc}'})
        return EXIT_FAIL


if __name__ == '__main__':
    sys.exit(main())
