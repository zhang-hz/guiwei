#!/usr/bin/env python3
"""CDN 缓存规则契约：路径优先级权重、阿里云函数载荷与回读对账。

职责：维护 `/assets/`、`/api/v1/cdn/` 等具体路径与兜底 `/` 的 TTL/权重表，校验“更具体
路径权重更高”与“兜底权重最低”，派生配置档案、`BatchSetCdnDomainConfig` 的 Functions
载荷与审计摘要，并把 `DescribeCdnDomainConfigs` 回读解析为可对账的规则列表。

边界：不调用云厂商 API、不读取或打印凭据、不写状态文件；只做纯数据校验与转换。
依赖方向：仅 Python 标准库；被 `cdn.sh` 以子进程调用，被宿主静态测试直接导入；
禁止反向依赖宿主 shell、读取环境变量或网络。

关键不变量：
- 权重取 1–99，数值越大优先级越高（阿里云 `path_based_ttl_set` 语义）；
- 对任意两条规则，若 A 的路径是 B 的路径前缀（A 更宽），则 weight(B) > weight(A)；
  兜底 `/` 存在且权重严格小于其它规则，权重在全表内唯一；
- 站点资源 `/assets/` 与公开媒体/模型资产 `/api/v1/cdn/` 都是 1 年 immutable 长缓存，
  权重高于入口/兜底；两者之间 `/assets/` 权重更高，互不为前缀；
- 规则表是唯一权威：profile、写入载荷、回读对账与摘要都从同一张表派生；
- 对账不忽略漂移：缺失、TTL/权重不符、重复路径与未受管规则都进入结果。

用法：
  cdn-cache-rules.py profile
  cdn-cache-rules.py functions
  cdn-cache-rules.py summary
  cdn-cache-rules.py weights
  cdn-cache-rules.py diff --actual <DescribeCdnDomainConfigs JSON 文件>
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
EXIT_DRIFT = 10
EXIT_UNMANAGED = 11

# 阿里云 path_based_ttl_set 的 TTL 上限按三年保守校验；当前规则远低于该值。
MAX_TTL = 94608000

# 规则顺序即写入与摘要顺序，按权重从高到低排列，便于人工核对优先级。
# 权重不是“规则顺序号”：阿里云数值越大越优先，具体路径必须高于兜底 `/`。
# `/assets/` 是构建产物的内容 hash 路径；`/api/v1/cdn/` 是公开媒体/模型资产的内容寻址
# URL（fileId 为 UUID、模型资产为 sha256），两者都可安全地按一年 immutable 缓存。
DEFAULT_RULES: tuple[dict[str, Any], ...] = (
    {"path": "/assets/", "ttl": 31536000, "weight": 99, "immutable": True},
    {"path": "/api/v1/cdn/", "ttl": 31536000, "weight": 98, "immutable": True},
    {"path": "/.well-known/", "ttl": 0, "weight": 92},
    {"path": "/sw.js", "ttl": 0, "weight": 91},
    {"path": "/index.html", "ttl": 0, "weight": 90},
    {"path": "/static/", "ttl": 86400, "weight": 80},
    {"path": "/", "ttl": 0, "weight": 1},
)


class RuleError(Exception):
    """缓存规则缺失、重复、越界或违反路径优先级约束。"""


def default_rules() -> list[dict[str, Any]]:
    """返回权威缓存规则表的副本。

    返回值按权重从高到低排列；调用方可继续校验、派生载荷或摘要。
    """
    return [dict(rule) for rule in DEFAULT_RULES]


def _is_int(value: Any) -> bool:
    """判断是否为真正的整数；排除 bool（bool 是 int 的子类）。"""
    return isinstance(value, int) and not isinstance(value, bool)


def _validate_path(path: Any) -> None:
    """校验单个路径：绝对路径、无空白/通配符/上跳，长度受控。"""
    if not isinstance(path, str) or not path.startswith("/"):
        raise RuleError(f"缓存规则路径必须是绝对路径：{path!r}")
    if len(path) > 512:
        raise RuleError(f"缓存规则路径过长：{path!r}")
    if any(char.isspace() for char in path):
        raise RuleError(f"缓存规则路径不能包含空白：{path!r}")
    if "*" in path or "?" in path or "#" in path:
        raise RuleError(f"缓存规则路径不能包含通配符或查询片段：{path!r}")
    if ".." in path:
        raise RuleError(f"缓存规则路径不能包含上跳片段：{path!r}")


def _is_broader(broader: str, path: str) -> bool:
    """判断 broader 是否是 path 的严格路径前缀（覆盖范围更宽）。"""
    return path != broader and path.startswith(broader)


def validate_rules(rules: list[dict[str, Any]]) -> None:
    """校验缓存规则表；任何不满足优先级或取值范围的情况抛 RuleError。

    约束：至少包含兜底 `/` 与一条具体路径；路径与权重唯一；权重 1–99；TTL 非负；
    对任意前缀关系，更长（更具体）的路径权重必须更高；兜底 `/` 权重严格最低。
    """
    if not isinstance(rules, list) or not rules:
        raise RuleError("缓存规则不能为空")
    seen_paths: set[str] = set()
    seen_weights: set[int] = set()
    by_path: dict[str, dict[str, Any]] = {}
    for rule in rules:
        if not isinstance(rule, dict):
            raise RuleError("缓存规则必须是对象")
        path = rule.get("path")
        ttl = rule.get("ttl")
        weight = rule.get("weight")
        _validate_path(path)
        if not _is_int(ttl) or not 0 <= ttl <= MAX_TTL:
            raise RuleError(f"缓存规则 TTL 必须是 0–{MAX_TTL} 的整数：{path} ttl={ttl!r}")
        if not _is_int(weight) or not 1 <= weight <= 99:
            raise RuleError(f"缓存规则权重必须是 1–99 的整数：{path} weight={weight!r}")
        if "immutable" in rule and not isinstance(rule["immutable"], bool):
            raise RuleError(f"缓存规则 immutable 必须是布尔值：{path}")
        if path in seen_paths:
            raise RuleError(f"缓存规则路径重复：{path}")
        if weight in seen_weights:
            raise RuleError(f"缓存规则权重重复，优先级不唯一：weight={weight}")
        seen_paths.add(path)
        seen_weights.add(weight)
        by_path[path] = rule
    fallback = by_path.get("/")
    if fallback is None:
        raise RuleError("缓存规则缺少兜底路径 /")
    if len(by_path) < 2:
        raise RuleError("缓存规则除兜底 / 外至少需要一条具体路径")
    lowest = min(rule["weight"] for rule in rules)
    if fallback["weight"] != lowest:
        raise RuleError("兜底 / 的权重必须严格最小，否则会覆盖具体路径")
    for broader in rules:
        for path_rule in rules:
            if _is_broader(broader["path"], path_rule["path"]) and path_rule["weight"] <= broader["weight"]:
                raise RuleError(
                    "路径优先级倒置："
                    f"{path_rule['path']} 比 {broader['path']} 更具体，"
                    f"权重 {path_rule['weight']} 必须高于 {broader['weight']}"
                )


def profile_rules(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """派生写入配置档案（ops/cdn.json 摘要）的规则列表，保留 TTL/权重/immutable。"""
    validate_rules(rules)
    profile: list[dict[str, Any]] = []
    for rule in rules:
        item: dict[str, Any] = {"path": rule["path"], "ttl": rule["ttl"], "weight": rule["weight"]}
        if "immutable" in rule:
            item["immutable"] = rule["immutable"]
        profile.append(item)
    return profile


def functions_payload(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """派生阿里云 BatchSetCdnDomainConfig 的 Functions 载荷（argValue 为字符串）。"""
    validate_rules(rules)
    payload: list[dict[str, Any]] = []
    for rule in rules:
        payload.append(
            {
                "functionName": "path_based_ttl_set",
                "functionArgs": [
                    {"argName": "path", "argValue": rule["path"]},
                    {"argName": "ttl", "argValue": str(rule["ttl"])},
                    {"argName": "weight", "argValue": str(rule["weight"])},
                ],
            }
        )
    return payload


def rules_summary(rules: list[dict[str, Any]]) -> str:
    """输出按权重从高到低的审计摘要：`/assets/=99 > … > /=1`。"""
    validate_rules(rules)
    ordered = sorted(rules, key=lambda rule: (-rule["weight"], rule["path"]))
    return " > ".join(f"{rule['path']}={rule['weight']}" for rule in ordered)


def weights_csv(rules: list[dict[str, Any]]) -> str:
    """输出机器可读的权重列表：`/assets/=99,/api/v1/cdn/=98,...,/=1`。"""
    validate_rules(rules)
    ordered = sorted(rules, key=lambda rule: (-rule["weight"], rule["path"]))
    return ",".join(f"{rule['path']}={rule['weight']}" for rule in ordered)


def _case_get(mapping: dict[str, Any], *names: str) -> Any:
    """按候选键名与大小写不敏感方式读取字段，兼容 CLI 与 API 的键名差异。"""
    for name in names:
        if name in mapping:
            return mapping[name]
    lowered = {str(key).lower() for key in names}
    for key, value in mapping.items():
        if str(key).lower() in lowered:
            return value
    return None


def parse_domain_configs(raw: Any) -> list[dict[str, Any]]:
    """把 DescribeCdnDomainConfigs 输出解析为 path/ttl/weight 规则列表。

    接受完整响应、`DomainConfigs` 包裹对象、`DomainConfig` 列表或裸配置列表；空配置返回
    空列表。只保留 `path_based_ttl_set`，其它功能配置（回源 Host/SNI 等）不参与缓存对账。
    结构或字段不可解析时抛 RuleError，不静默跳过，避免把坏配置当成一致。
    """
    if raw is None or raw == {} or raw == []:
        return []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise RuleError(f"DescribeCdnDomainConfigs JSON 无法解析：{exc}") from exc
    if isinstance(raw, list):
        configs: Any = raw
    elif isinstance(raw, dict):
        # 空响应/空包裹与“没有缓存规则”等价；不能把空 dict 当成原始配置继续解析。
        node: Any = _case_get(raw, "DomainConfigs")
        if node is None:
            node = raw
        if isinstance(node, dict):
            configs = _case_get(node, "DomainConfig")
            if configs is None:
                return []
        elif isinstance(node, list):
            configs = node
        else:
            raise RuleError("DescribeCdnDomainConfigs 输出结构不可识别")
    else:
        raise RuleError("DescribeCdnDomainConfigs 输出结构不可识别")
    if isinstance(configs, dict):
        configs = [configs]
    if not isinstance(configs, list):
        raise RuleError("DomainConfig 不是对象或数组")
    rules: list[dict[str, Any]] = []
    for config in configs:
        if not isinstance(config, dict):
            raise RuleError("DomainConfig 条目不是对象")
        if _case_get(config, "FunctionName") != "path_based_ttl_set":
            continue
        args_node = _case_get(config, "FunctionArgs") or {}
        if not isinstance(args_node, dict):
            raise RuleError("path_based_ttl_set 的 FunctionArgs 不是对象")
        arg_list = _case_get(args_node, "FunctionArg") or []
        if isinstance(arg_list, dict):
            arg_list = [arg_list]
        if not isinstance(arg_list, list):
            raise RuleError("path_based_ttl_set 的 FunctionArg 不是数组")
        values: dict[str, Any] = {}
        for arg in arg_list:
            if not isinstance(arg, dict):
                raise RuleError("FunctionArg 条目不是对象")
            name = _case_get(arg, "ArgName")
            value = _case_get(arg, "ArgValue")
            if name is not None:
                values[str(name).lower()] = value
        path = values.get("path")
        ttl = values.get("ttl")
        weight = values.get("weight")
        _validate_path(path)
        if not isinstance(ttl, str) or not ttl.isdigit():
            raise RuleError(f"回读 TTL 不是非负整数：{path} ttl={ttl!r}")
        if not isinstance(weight, str) or not weight.isdigit():
            raise RuleError(f"回读权重不是非负整数：{path} weight={weight!r}")
        rules.append({"path": path, "ttl": int(ttl), "weight": int(weight)})
    return sorted(rules, key=lambda rule: (-rule["weight"], rule["path"]))


def diff_rules(desired: list[dict[str, Any]], actual: list[dict[str, Any]]) -> dict[str, Any]:
    """对账期望规则与回读规则；返回漂移、未受管规则与可读问题列表。

    `extra` 表示存在不在权威表内的 path_based_ttl_set 规则：写入无法删除它们，调用方应
    在写入前拒绝（fail-closed）而不是留下无法收敛的配置。`duplicates` 表示回读同一路径
    出现多次，同样视为不可自动收敛。
    """
    validate_rules(desired)
    desired_by_path = {rule["path"]: rule for rule in desired}
    actual_by_path: dict[str, dict[str, Any]] = {}
    duplicates: list[str] = []
    for rule in actual:
        path = rule["path"]
        if path in actual_by_path:
            duplicates.append(path)
        else:
            actual_by_path[path] = rule
    drift: list[dict[str, Any]] = []
    problems: list[str] = []
    for path in duplicates:
        problems.append(f"回读存在重复路径：{path}")
    for expected in desired:
        path = expected["path"]
        found = actual_by_path.get(path)
        if found is None:
            drift.append(
                {
                    "path": path,
                    "problem": "missing",
                    "expected": {"ttl": expected["ttl"], "weight": expected["weight"]},
                    "actual": None,
                }
            )
            problems.append(f"缺少规则：{path}（期望 ttl={expected['ttl']} weight={expected['weight']}）")
            continue
        mismatches = []
        if found["ttl"] != expected["ttl"]:
            mismatches.append("ttl")
        if found["weight"] != expected["weight"]:
            mismatches.append("weight")
        if mismatches:
            drift.append(
                {
                    "path": path,
                    "problem": "+".join(mismatches),
                    "expected": {"ttl": expected["ttl"], "weight": expected["weight"]},
                    "actual": {"ttl": found["ttl"], "weight": found["weight"]},
                }
            )
            problems.append(
                f"规则不符：{path} 期望 ttl={expected['ttl']} weight={expected['weight']}，"
                f"实际 ttl={found['ttl']} weight={found['weight']}"
            )
    extra = [
        {"path": rule["path"], "ttl": rule["ttl"], "weight": rule["weight"]}
        for rule in actual
        if rule["path"] not in desired_by_path
    ]
    for item in extra:
        problems.append(f"存在未受管规则：{item['path']}（ttl={item['ttl']} weight={item['weight']}）")
    return {
        "schemaVersion": SCHEMA_VERSION,
        "ok": not problems,
        "changed": bool(problems),
        "expectedRules": len(desired),
        "actualRules": len(actual),
        "drift": drift,
        "extra": extra,
        "duplicates": duplicates,
        "summary": rules_summary(desired),
        "problems": problems,
    }


def _load_json_file(path: str) -> Any:
    """读取 JSON 文件；空文件视为空配置，`-` 从标准输入读取。"""
    if path == "-":
        text = sys.stdin.read()
    else:
        with open(path, encoding="utf-8") as handle:
            text = handle.read()
    if not text.strip():
        return {}
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RuleError(f"JSON 无法解析：{exc}") from exc


def emit(payload: Any) -> None:
    """输出稳定排序的 JSON。"""
    print(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="CDN 缓存规则契约、载荷与回读对账")
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("profile", "functions", "summary", "weights"):
        sub.add_parser(name)
    diff_parser = sub.add_parser("diff")
    diff_parser.add_argument("--actual", required=True, help="DescribeCdnDomainConfigs JSON 文件；- 表示标准输入")
    args = parser.parse_args(argv)
    try:
        rules = default_rules()
        validate_rules(rules)
        if args.command == "profile":
            emit(profile_rules(rules))
            return EXIT_OK
        if args.command == "functions":
            emit(functions_payload(rules))
            return EXIT_OK
        if args.command == "summary":
            print(rules_summary(rules))
            return EXIT_OK
        if args.command == "weights":
            print(weights_csv(rules))
            return EXIT_OK
        actual = parse_domain_configs(_load_json_file(args.actual))
        result = diff_rules(rules, actual)
        emit(result)
        if result["extra"] or result["duplicates"]:
            return EXIT_UNMANAGED
        return EXIT_OK if result["ok"] else EXIT_DRIFT
    except RuleError as exc:
        emit({"schemaVersion": SCHEMA_VERSION, "ok": False, "error": str(exc)})
        return EXIT_USAGE
    except OSError as exc:
        emit({"schemaVersion": SCHEMA_VERSION, "ok": False, "error": f"文件访问失败：{exc}"})
        return EXIT_FAIL


if __name__ == "__main__":
    sys.exit(main())
