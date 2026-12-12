#!/usr/bin/env python3
"""Compose 服务期望配置与运行容器实际配置的只读比较器。

职责：
- 读取 `docker compose config --format json` 中的单个服务定义，与 `docker inspect` 导出的
  运行容器安全/资源字段逐项比较，输出 `ok`、`drift` 或 `missing` 及差异清单；
- 只比较容器创建期生效且 compose 显式声明的字段：镜像、运行用户、cap_drop/cap_add、
  pids 上限、只读根、no-new-privileges/security_opt、privileged、init；
- 比较结果供 `deploy.sh` 判断 postgres 是否需要在本轮维护窗口内按 compose 重建一次。

边界：
- 不启动/重建/停止容器，不改 compose 文件，不读取或输出容器环境变量与 secrets 内容；
- 不判断容器健康（由 `_lib.sh` 的 `container_health*` 负责），不决定重建命令；
- 不覆盖 compose 未声明的字段：未声明即不参与比较，避免把 Docker 默认值当成漂移。

依赖方向：只依赖 Python 标准库；不导入仓库内其它模块，也不 source shell 库。调用方是
`deploy.sh`（写路径）与宿主回归测试，二者都只消费 JSON 输出与退出码。

关键不变量：
- 输入缺失、JSON 无效、服务不存在或 inspect 缺少 HostConfig 时 fail-closed（退出 4/3），
  不把“无法比较”当成“一致”；
- 比较保持确定性：列表按规范化后排序，差异按固定字段顺序输出；
- 输出与证据只含配置值（能力名、用户、镜像引用、pids 等），不含环境变量或凭据；
- 退出码：0 一致、1 漂移、2 用法错误、3 运行容器缺失/不可读、4 输入或服务定义无效。

用法：
  service-config-check.py --compose compose.json --service postgres --inspect inspect.json \
      [--json-out summary.json]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

EXIT_OK = 0
EXIT_DRIFT = 1
EXIT_USAGE = 2
EXIT_MISSING = 3
EXIT_INVALID = 4


def _as_list(value: Any) -> list[str]:
    """把 compose/inspect 的列表字段规范为去空白的字符串列表。"""
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if not isinstance(value, (list, tuple)):
        return []
    return [str(item).strip() for item in value if str(item).strip()]


def normalize_capabilities(value: Any) -> list[str]:
    """把 capability 名称规范为不带 `CAP_` 前缀的大写集合（排序后返回）。

    Docker inspect 的 CapAdd 使用 `CAP_CHOWN`，compose 使用 `CHOWN`；两者语义相同，
    比较前必须归一。返回排序列表便于确定性差异输出。
    """
    names = set()
    for item in _as_list(value):
        name = item.upper()
        if name.startswith("CAP_"):
            name = name[4:]
        if name:
            names.add(name)
    return sorted(names)


def _as_bool(value: Any) -> bool:
    """把 compose/inspect 的可空布尔字段规范为布尔值（None 视为 false）。"""
    return bool(value) if value is not None else False


def _as_pids(value: Any) -> int | None:
    """把 pids 上限规范为正整数；空值、0 或非法值返回 None（表示未设置）。"""
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _service_limits(service: dict[str, Any]) -> dict[str, Any]:
    """读取 compose 服务的 `deploy.resources.limits`；缺失时返回空字典。"""
    deploy = service.get("deploy")
    if not isinstance(deploy, dict):
        return {}
    resources = deploy.get("resources")
    if not isinstance(resources, dict):
        return {}
    limits = resources.get("limits")
    return limits if isinstance(limits, dict) else {}


def assess(service: dict[str, Any], inspect: dict[str, Any]) -> dict[str, Any]:
    """比较一个 compose 服务与一个运行容器的配置。

    参数：
        service: `docker compose config --format json` 的 `services.<name>` 对象。
        inspect: 调用方从 `docker inspect` 提取的字典，至少包含 `image`、`user`、
            `hostConfig`；`hostConfig` 可只含本模块比较的字段。

    返回：
        `{"schemaVersion": 1, "status": "ok|drift|missing", "service": ...,
        "differences": [{"field","expected","actual"}], "checkedFields": [...]}`。
        `status=missing` 表示没有可用的 `hostConfig`（容器缺失或 inspect 未导出）。

    失败方式：不抛异常；输入结构异常由调用方在 `main` 中转为退出码 4。
    """
    host = inspect.get("hostConfig")
    if not isinstance(host, dict) or not host:
        return {
            "schemaVersion": 1,
            "service": service.get("name") or "",
            "status": "missing",
            "differences": [],
            "checkedFields": [],
        }

    differences: list[dict[str, Any]] = []
    checked: list[str] = []
    limits = _service_limits(service)

    def compare(field: str, expected: Any, actual: Any) -> None:
        checked.append(field)
        if expected != actual:
            differences.append({"field": field, "expected": expected, "actual": actual})

    compare("image", str(service.get("image") or ""), str(inspect.get("image") or ""))
    compare("user", str(service.get("user") or ""), str(inspect.get("user") or ""))
    compare(
        "cap_drop",
        normalize_capabilities(service.get("cap_drop")),
        normalize_capabilities(host.get("CapDrop")),
    )
    compare(
        "cap_add",
        normalize_capabilities(service.get("cap_add")),
        normalize_capabilities(host.get("CapAdd")),
    )
    compare("read_only", _as_bool(service.get("read_only")), _as_bool(host.get("ReadonlyRootfs")))
    compare(
        "security_opt",
        sorted(_as_list(service.get("security_opt"))),
        sorted(_as_list(host.get("SecurityOpt"))),
    )
    compare("privileged", _as_bool(service.get("privileged")), _as_bool(host.get("Privileged")))
    compare("init", _as_bool(service.get("init")), _as_bool(host.get("Init")))

    expected_pids = _as_pids(limits.get("pids"))
    if expected_pids is not None:
        compare("pids", expected_pids, _as_pids(host.get("PidsLimit")))

    return {
        "schemaVersion": 1,
        "service": service.get("name") or "",
        "status": "drift" if differences else "ok",
        "differences": differences,
        "checkedFields": checked,
    }


def load_json(path: str) -> Any:
    """读取 JSON 文件；文件缺失或内容无效时抛出 `ValueError`/`OSError`。"""
    with Path(path).open(encoding="utf-8") as handle:
        return json.load(handle)


def write_json(path: str | None, payload: dict[str, Any]) -> None:
    """原子写入摘要 JSON（0600）；`path` 为空时只输出到 stdout。"""
    if not path:
        return
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.name + ".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2, sort_keys=True)
        handle.write("\n")
    temporary.chmod(0o600)
    temporary.replace(target)


def main(argv: list[str] | None = None) -> int:
    """CLI 入口：读取输入、比较并输出摘要；返回上述退出码。"""
    parser = argparse.ArgumentParser(description="比较 compose 服务期望配置与运行容器实际配置")
    parser.add_argument("--compose", required=True, help="docker compose config --format json 输出")
    parser.add_argument("--service", required=True, help="compose 服务名")
    parser.add_argument("--inspect", required=True, help="docker inspect 过滤后的容器配置 JSON")
    parser.add_argument("--json-out", help="摘要写入路径（可选）")
    args = parser.parse_args(argv)

    try:
        compose = load_json(args.compose)
        inspect = load_json(args.inspect)
    except (OSError, ValueError) as error:
        print(f"service-config-check: 输入不可读或不是合法 JSON：{error}", file=sys.stderr)
        return EXIT_INVALID

    services = compose.get("services") if isinstance(compose, dict) else None
    service = services.get(args.service) if isinstance(services, dict) else None
    if not isinstance(service, dict):
        print(f"service-config-check: compose 中不存在服务 {args.service}", file=sys.stderr)
        return EXIT_INVALID
    service = dict(service)
    service.setdefault("name", args.service)
    if not isinstance(inspect, dict):
        print("service-config-check: inspect 输入必须是 JSON 对象", file=sys.stderr)
        return EXIT_INVALID

    summary = assess(service, inspect)
    if summary["status"] == "missing":
        print(
            f"service-config-check: 容器配置不可用（service={args.service}，缺少 hostConfig）",
            file=sys.stderr,
        )
        write_json(args.json_out, summary)
        return EXIT_MISSING

    write_json(args.json_out, summary)
    print(json.dumps(summary, ensure_ascii=False, sort_keys=True))
    return EXIT_DRIFT if summary["status"] == "drift" else EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
