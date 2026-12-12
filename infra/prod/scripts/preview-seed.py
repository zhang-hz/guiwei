#!/usr/bin/env python3
"""预览环境测试账号与演示数据幂等播种。

职责：
1. 维护 root-only 预览账号凭据文件（登录 ID/密码/家庭名）；密码首次生成后固定复用，只落
   `/srv/example/secrets/preview-account.env`（0600 root），任何输出/日志都不打印密码；
2. 以幂等 SQL 写入账号身份链（users/families/family_members/password_credentials）；
3. 以真实 API（密码登录会话）幂等播种预览家庭的空间与物品数据，确保登录后即可浏览/编辑 UI；
4. 输出非敏感摘要并原子写 `ops/preview-seed.json` 供 `ops preview status` 只读展示。

边界：
- 只允许在 dev 环境由 `ops preview seed` 调用；不写生产库、不访问公网/生产主机；
- 不修改系统种子、不重建库、不改 schema、不触碰既有真实家庭数据（只 upsert 固定预览账号与
  自身家庭下的演示数据）；
- 不打印密码、Cookie、token；不把凭据写入仓库文档或构建产物；
- 仅以官方 HTTP API 创建业务数据（房间/柜子/收纳盒/物品），不手写业务表；身份链写入复用
  `tests/e2e/fixtures/seed-real-api-account.mjs` 的密码凭据形状（Argon2id，参数一致）。

依赖方向：Python 标准库 + 宿主 `docker`（访问 dev PostgreSQL 容器）+ `node`
（`@node-rs/argon2` 由 app 工作区依赖提供）+ 目标站点自身 HTTPS API。
禁止被业务代码或测试入口引用。

关键不变量：
- 幂等：账号按 `login_id`、家庭成员按 `(family_id,user_id)`、密码凭据按 `user_id` upsert；
  房间/柜子/收纳盒/物品按名称复用，重复执行不产生重复数据；
- 固定账号：登录 ID 与家庭名来自凭据文件；密码只在文件缺失时生成一次；
- 家庭账号链与业务数据写入成功后校验：密码登录 200 且 items 列表包含全部演示物品；
- 失败时返回非 0 并保留已有数据，不删除任何既有行。
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import shutil
import ssl
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from urllib.parse import quote
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(os.environ.get("OPS_ENV_ROOT", "/srv/example"))
APP = Path(os.environ.get("OPS_ENV_APP", str(ROOT / "app")))
OPS_DIR = Path(os.environ.get("OPS_ENV_OPS", str(ROOT / "ops")))
SECRETS_DIR = Path(os.environ.get("OPS_ENV_SECRETS", str(ROOT / "secrets")))
HOST = os.environ.get("OPS_ENV_HOST", "127.0.0.1")
BASE_URL = f"https://{HOST}"
API_BASE = f"{BASE_URL}/api/v1"
CA_FILE = ROOT / "certs" / "guiwei-root.crt"
SECRETS_FILE = SECRETS_DIR / "preview-account.env"
STATE_FILE = OPS_DIR / "preview-seed.json"

DEFAULT_LOGIN_ID = "preview"
DEFAULT_DISPLAY_NAME = "预览测试"
DEFAULT_FAMILY_NAME = "预览家庭"

# Argon2id 参数必须与 API 登录校验使用的 @node-rs/argon2 默认/测试口径一致。
ARGON2_OPTIONS = {"memoryCost": 19456, "timeCost": 2, "parallelism": 1}

# 演示数据：名称是幂等键，重复执行按名称复用。
ROOMS = (("预览客厅", 0), ("预览储物间", 1), ("预览玄关", 2))
CABINETS = (
    ("预览书柜", "预览客厅", "bookshelf"),
    ("预览衣柜", "预览储物间", "wardrobe"),
    ("预览鞋柜", "预览玄关", "shoe_rack"),
)
CONTAINERS = (
    ("预览文具盒", "预览书柜", 0),
    ("预览围巾盒", "预览衣柜", 0),
    ("预览小物盒", "预览鞋柜", 0),
)
ITEMS = (
    ("预览雨伞", {"container": "预览文具盒"}, {"description": "黑色折叠伞", "color": "black", "quantity": 1}),
    ("预览螺丝刀套装", {"cell": "预览书柜"}, {"description": "十字/一字两用螺丝刀", "color": "灰色", "quantity": 1}),
    ("预览围巾", {"container": "预览围巾盒"}, {"description": "秋冬羊毛围巾", "color": "米色", "quantity": 2}),
    ("预览充电器", {"cell": "预览衣柜"}, {"description": "65W 氮化镓快充", "color": "白色", "quantity": 1}),
    ("预览备用钥匙", {"inbox": True}, {"description": "入户门备用钥匙", "color": "银色", "quantity": 2}),
    ("预览旅行插座", {"inbox": True}, {"description": "多国转换插头", "color": "黑色", "quantity": 1}),
    ("预览手电筒", {"cell": "预览鞋柜"}, {"description": "USB 充电手电筒", "color": "橙色", "quantity": 1}),
    ("预览记号笔", {"container": "预览小物盒"}, {"description": "黑色油性记号笔", "color": "黑色", "quantity": 3}),
)

PAGE_ROUTES = ("/items", "/add", "/new-cabinet", "/notifications", "/family")


class SeedError(RuntimeError):
    """预览播种失败；消息不含密码等敏感值。"""


def log(message: str) -> None:
    """向 stderr 输出人类可读进度；stdout 只保留结构化摘要。"""
    print(f"[preview-seed] {message}", file=sys.stderr, flush=True)


def utcnow() -> str:
    """当前 UTC 时间（秒级，`Z` 结尾）。"""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_env_file(path: Path) -> dict[str, str]:
    """解析 KEY=VALUE 形式的凭据文件；不存在时返回空字典。"""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip()
    return values


def read_or_create_credentials() -> dict[str, str]:
    """读取预览凭据；密码缺失时生成一次并以 0600 root 原子写入。"""
    existing = parse_env_file(SECRETS_FILE)
    login_id = existing.get("PREVIEW_ACCOUNT_LOGIN_ID") or DEFAULT_LOGIN_ID
    family_name = existing.get("PREVIEW_FAMILY_NAME") or DEFAULT_FAMILY_NAME
    password = existing.get("PREVIEW_ACCOUNT_PASSWORD") or ""
    created = False
    if not password:
        password = secrets.token_urlsafe(24)
        created = True
    if created or not SECRETS_FILE.exists():
        SECRETS_DIR.mkdir(parents=True, exist_ok=True)
        payload = (
            "# 预览环境固定测试账号（仅 .51 dev；禁止复制到生产/仓库）\n"
            f"PREVIEW_ACCOUNT_LOGIN_ID={login_id}\n"
            f"PREVIEW_ACCOUNT_PASSWORD={password}\n"
            f"PREVIEW_FAMILY_NAME={family_name}\n"
        )
        directory = str(SECRETS_FILE.parent)
        fd, tmp = tempfile.mkstemp(prefix=".preview-account.", dir=directory)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
            os.chmod(tmp, 0o600)
            os.replace(tmp, SECRETS_FILE)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        log(f"预览账号凭据已写入 {SECRETS_FILE}（0600，密码不打印）")
    return {
        "login_id": login_id,
        "password": password,
        "family_name": family_name,
        "display_name": existing.get("PREVIEW_ACCOUNT_DISPLAY_NAME") or DEFAULT_DISPLAY_NAME,
    }


def find_postgres_container() -> str:
    """按 compose 标签定位 dev PostgreSQL 容器；回退固定的 dev 容器名。"""
    try:
        completed = subprocess.run(
            [
                "docker",
                "ps",
                "--filter",
                "label=com.docker.compose.project=guiwei",
                "--filter",
                "label=com.docker.compose.service=postgres",
                "-q",
            ],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
        container = (completed.stdout or "").strip().splitlines()
        if container:
            return container[0]
    except (OSError, subprocess.SubprocessError) as error:
        raise SeedError(f"无法定位 PostgreSQL 容器：{error}") from error
    fallback = "guiwei-postgres-1"
    probe = subprocess.run(
        ["docker", "inspect", "--format", "{{.Id}}", fallback],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if probe.returncode == 0:
        return fallback
    raise SeedError("未找到 dev PostgreSQL 容器（compose 项目 guiwei / 服务 postgres）")


def psql_script(container: str, sql: str) -> str:
    """在 dev PostgreSQL 容器内执行只带固定环境变量的 psql 脚本。"""
    completed = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            container,
            "sh",
            "-c",
            'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -X -q -A -t',
        ],
        input=sql,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    if completed.returncode != 0:
        detail = (completed.stderr or "").strip().replace("\n", " ")[:400]
        raise SeedError(f"PostgreSQL 写入失败：{detail}")
    return completed.stdout or ""


def sql_literal(value: str) -> str:
    """把字符串转成 SQL 单引号字面量（仅用于固定键值，不接受外部输入）。"""
    return "'" + value.replace("'", "''") + "'"


def hash_password(password: str) -> str:
    """用 app 工作区的 `@node-rs/argon2` 计算密码摘要（密文不落 stdout）。"""
    node = shutil.which("node")
    if node is None:
        raise SeedError("宿主机缺少 node，无法计算预览账号密码摘要")
    backend_package = APP / "packages" / "backend" / "package.json"
    if not backend_package.is_file():
        raise SeedError(f"app 工作区缺少 backend 包：{backend_package}")
    script = """
import { createRequire } from 'node:module';
const load = createRequire(process.argv[1]);
const { hash } = load('@node-rs/argon2');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', async () => {
  const value = await hash(input, %s);
  process.stdout.write(value);
});
""".strip() % json.dumps(ARGON2_OPTIONS)
    completed = subprocess.run(
        [node, "--input-type=module", "-e", script, str(backend_package)],
        input=password,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    digest = (completed.stdout or "").strip()
    if completed.returncode != 0 or not digest:
        detail = (completed.stderr or "").strip().replace("\n", " ")[:300]
        raise SeedError(f"Argon2 摘要计算失败：{detail}")
    return digest


def seed_identity(container: str, credentials: dict[str, str], password_hash: str) -> tuple[str, str]:
    """幂等写入账号身份链并返回 (user_id, family_id)。"""
    login = sql_literal(credentials["login_id"])
    display = sql_literal(credentials["display_name"])
    family = sql_literal(credentials["family_name"])
    password_hash_literal = sql_literal(password_hash)
    sql = f"""
BEGIN;
INSERT INTO users (id, login_id, display_name, locale, timezone)
VALUES (gen_random_uuid(), {login}, {display}, 'zh-CN', 'Asia/Shanghai')
ON CONFLICT (login_id) DO UPDATE
  SET display_name = EXCLUDED.display_name, status = 'active', deleted_at = NULL, updated_at = now();
INSERT INTO families (id, name, owner_user_id, settings)
SELECT gen_random_uuid(), {family}, u.id, '{{"timezone":"Asia/Shanghai","ai":{{"enabled":true}}}}'::jsonb
FROM users u
WHERE u.login_id = {login}
  AND NOT EXISTS (SELECT 1 FROM families f WHERE f.owner_user_id = u.id AND f.deleted_at IS NULL);
INSERT INTO family_members (id, family_id, user_id, role, ai_enabled)
SELECT gen_random_uuid(), f.id, u.id, 'owner', true
FROM users u
JOIN families f ON f.owner_user_id = u.id AND f.deleted_at IS NULL
WHERE u.login_id = {login}
ON CONFLICT (family_id, user_id) DO UPDATE
  SET role = 'owner', ai_enabled = true, updated_at = now();
INSERT INTO password_credentials (user_id, password_hash, params_version)
SELECT u.id, {password_hash_literal}, 1 FROM users u WHERE u.login_id = {login}
ON CONFLICT (user_id) DO UPDATE
  SET password_hash = EXCLUDED.password_hash, params_version = 1, updated_at = now();
COMMIT;
SELECT 'USER|' || id FROM users WHERE login_id = {login};
SELECT 'FAMILY|' || id FROM families WHERE owner_user_id = (SELECT id FROM users WHERE login_id = {login})
  AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
"""
    output = psql_script(container, sql)
    user_id = ""
    family_id = ""
    for line in output.splitlines():
        if line.startswith("USER|"):
            user_id = line.split("|", 1)[1].strip()
        elif line.startswith("FAMILY|"):
            family_id = line.split("|", 1)[1].strip()
    if not user_id or not family_id:
        raise SeedError("账号身份链写入后未取到 user/family id")
    return user_id, family_id


class ApiClient:
    """目标站点同源 HTTPS API 客户端（只用于 dev 预览播种与校验）。"""

    def __init__(self) -> None:
        self.cookie: str | None = None
        if CA_FILE.is_file():
            self.context = ssl.create_default_context(cafile=str(CA_FILE))
        else:
            log(f"WARN 未找到内部 CA（{CA_FILE}），预览播种降级为不校验证书（仅 dev）")
            self.context = ssl._create_unverified_context()  # noqa: SLF001 - 仅 dev 兜底，生产禁止

    def _open(self, method: str, path: str, body: dict | None, headers: dict[str, str]):
        payload = None
        request_headers = {"Origin": BASE_URL, "Accept": "application/json", **headers}
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            request_headers["Content-Type"] = "application/json"
        if self.cookie:
            request_headers["Cookie"] = self.cookie
        request = urllib.request.Request(
            f"{API_BASE}{path}", data=payload, headers=request_headers, method=method
        )
        try:
            return urllib.request.urlopen(request, timeout=20, context=self.context)
        except urllib.error.HTTPError as error:
            detail = ""
            try:
                detail = error.read().decode("utf-8", errors="replace")[:400]
            except OSError:
                detail = ""
            raise SeedError(f"API {method} {path} -> HTTP {error.code}：{detail}") from error
        except urllib.error.URLError as error:
            raise SeedError(f"API {method} {path} 不可达：{error.reason}") from error

    def request(self, method: str, path: str, body: dict | None = None, idempotency: str | None = None) -> dict:
        """执行请求并返回 JSON 对象；非 JSON 响应返回空对象。"""
        headers: dict[str, str] = {}
        if idempotency:
            headers["Idempotency-Key"] = idempotency
        response = self._open(method, path, body, headers)
        with response:
            cookies = response.headers.get_all("Set-Cookie") or []
            if cookies and self.cookie is None:
                self.cookie = cookies[0].split(";", 1)[0].strip()
            raw = response.read().decode("utf-8", errors="replace")
            if not raw.strip():
                return {}
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError as error:
                raise SeedError(f"API {method} {path} 返回非 JSON：{raw[:200]}") from error
            return parsed if isinstance(parsed, dict) else {"items": parsed}

    def login(self, login_id: str, password: str) -> dict:
        """密码登录并保存会话 Cookie；成功返回响应体。"""
        response = self._open("POST", "/auth/login/password", {"loginId": login_id, "password": password}, {})
        with response:
            cookies = response.headers.get_all("Set-Cookie") or []
            if not cookies:
                raise SeedError("密码登录成功但未返回会话 Cookie")
            self.cookie = cookies[0].split(";", 1)[0].strip()
            raw = response.read().decode("utf-8", errors="replace")
            try:
                return json.loads(raw) if raw.strip() else {}
            except json.JSONDecodeError:
                return {}

    def get(self, path: str) -> dict:
        """GET 请求。"""
        return self.request("GET", path)

    def post(self, path: str, body: dict, idempotency: str | None = None) -> dict:
        """POST 请求；写端点按契约携带幂等键。"""
        return self.request("POST", path, body, idempotency)


def idempotency_key(name: str) -> str:
    """按资源名生成稳定幂等键（16–128 字符）。"""
    digest = hashlib.sha256(f"preview-seed/{name}".encode("utf-8")).hexdigest()
    return f"preview-seed-{digest[:32]}"


def list_rooms(client: ApiClient) -> dict[str, dict]:
    """房间名 → 条目。"""
    payload = client.get("/rooms")
    return {item.get("name"): item for item in payload.get("items") or [] if isinstance(item, dict)}


def list_cabinets(client: ApiClient, room_id: str) -> dict[str, dict]:
    """房间内柜体名 → 条目。"""
    payload = client.get(f"/cabinets?roomId={quote(room_id, safe='')}")
    return {item.get("name"): item for item in payload.get("items") or [] if isinstance(item, dict)}


def location_tree(client: ApiClient) -> dict:
    """读取位置树（房间 → 柜体 → 格位 → 容器）。"""
    return client.get("/locations/tree?withContainers=true")


def list_cell_containers(client: ApiClient, cell_key: str) -> dict[str, dict]:
    """格位内顶层容器名 → 条目。"""
    payload = client.get(f"/cells/{quote(cell_key, safe='')}/containers")
    return {item.get("name"): item for item in payload.get("items") or [] if isinstance(item, dict)}


def list_items(client: ApiClient) -> dict[str, dict]:
    """物品名 → 条目（API 单页上限 100；预览演示数据规模远小于上限）。"""
    payload = client.get("/items?limit=100&sort=name")
    return {item.get("name"): item for item in payload.get("items") or [] if isinstance(item, dict)}


def seeded_preview_family_tree(client: ApiClient) -> dict[str, dict]:
    """在目标站点内确保演示空间存在（幂等），返回结构索引。"""
    created = {"rooms": 0, "cabinets": 0, "containers": 0, "items": 0}
    reused = {"rooms": 0, "cabinets": 0, "containers": 0, "items": 0}

    rooms = list_rooms(client)
    room_ids: dict[str, str] = {}
    for name, sort_order in ROOMS:
        existing = rooms.get(name)
        if existing is None:
            payload = client.post("/rooms", {"name": name, "sortOrder": sort_order})
            room = payload.get("room") or payload
            room_ids[name] = str(room.get("id") or "")
            created["rooms"] += 1
        else:
            room_ids[name] = str(existing.get("id") or "")
            reused["rooms"] += 1
        if not room_ids[name]:
            raise SeedError(f"房间缺少 id：{name}")

    cabinet_ids: dict[str, str] = {}
    for name, room_name, template in CABINETS:
        cabinets = list_cabinets(client, room_ids[room_name])
        existing = cabinets.get(name)
        if existing is None:
            payload = client.post(
                "/cabinets",
                {"roomId": room_ids[room_name], "name": name, "template": template},
            )
            cabinet = payload.get("cabinet") or payload
            cabinet_ids[name] = str(cabinet.get("id") or "")
            created["cabinets"] += 1
        else:
            cabinet_ids[name] = str(existing.get("id") or "")
            reused["cabinets"] += 1
        if not cabinet_ids[name]:
            raise SeedError(f"柜体缺少 id：{name}")

    tree = location_tree(client)
    cells_by_cabinet: dict[str, list[dict]] = {}
    for room in tree.get("rooms") or []:
        for cabinet in room.get("cabinets") or []:
            if cabinet.get("id") in cabinet_ids.values():
                cells_by_cabinet[str(cabinet.get("id"))] = list(cabinet.get("cells") or [])

    container_ids: dict[str, dict] = {}
    for name, cabinet_name, cell_index in CONTAINERS:
        cabinet_id = cabinet_ids[cabinet_name]
        cells = cells_by_cabinet.get(cabinet_id) or []
        if not cells:
            raise SeedError(f"柜体没有格位：{cabinet_name}")
        cell = cells[min(cell_index, len(cells) - 1)]
        cell_key = str(cell.get("key") or "")
        if not cell_key:
            raise SeedError(f"格位缺少 cellKey：{cabinet_name}")
        containers = list_cell_containers(client, cell_key)
        existing = containers.get(name)
        if existing is None:
            payload = client.post(
                f"/cells/{quote(cell_key, safe='')}/containers",
                {"kind": "box", "name": name, "placement": {"layer": 0, "column": 0, "units": 1}},
                idempotency=idempotency_key(name),
            )
            container = payload.get("container") or payload
            created["containers"] += 1
        else:
            container = existing
            reused["containers"] += 1
        container_ids[name] = {"id": str(container.get("id") or ""), "cellKey": cell_key}
        if not container_ids[name]["id"]:
            raise SeedError(f"收纳盒缺少 id：{name}")

    items = list_items(client)
    item_results: list[dict] = []
    for name, placement, extra in ITEMS:
        existing = items.get(name)
        if existing is None:
            body = {"name": name, **extra}
            if "container" in placement:
                target = container_ids[placement["container"]]
                body["placement"] = {"containerId": target["id"]}
            elif "cell" in placement:
                cabinet_id = cabinet_ids[placement["cell"]]
                cells = cells_by_cabinet.get(cabinet_id) or []
                if not cells:
                    raise SeedError(f"柜体没有格位：{placement['cell']}")
                body["placement"] = {"cellKey": str(cells[-1].get("key") or "")}
            else:
                body["placement"] = {"inbox": True}
            payload = client.post("/items", body, idempotency=idempotency_key(name))
            item = payload.get("item") or payload
            created["items"] += 1
        else:
            item = existing
            reused["items"] += 1
        item_results.append(
            {
                "name": name,
                "id": str(item.get("id") or ""),
                "placement": placement,
            }
        )

    counts = {
        "rooms": len(ROOMS),
        "cabinets": len(CABINETS),
        "containers": len(CONTAINERS),
        "items": len(ITEMS),
    }
    items_after = list_items(client)
    missing = [name for name, _, _ in ITEMS if name not in items_after]
    if missing:
        raise SeedError(f"播种后 items 列表缺少演示物品：{', '.join(missing)}")
    return {
        "roomIds": room_ids,
        "cabinetIds": cabinet_ids,
        "containerIds": container_ids,
        "items": item_results,
        "counts": counts,
        "created": created,
        "reused": reused,
    }


def write_state(result: dict) -> None:
    """原子写预览播种状态（0600 root；不含密码）。"""
    OPS_DIR.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".preview-seed.", dir=str(OPS_DIR))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(result, handle, ensure_ascii=False, indent=2, sort_keys=True)
            handle.write("\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, STATE_FILE)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def run(dry_run: bool) -> int:
    """执行播种主流程。"""
    credentials = read_or_create_credentials()
    log(f"预览账号：{credentials['login_id']}（密码保存在 {SECRETS_FILE}，不打印）")
    if dry_run:
        print(
            json.dumps(
                {
                    "status": "dry-run",
                    "loginId": credentials["login_id"],
                    "familyName": credentials["family_name"],
                    "secretsFile": str(SECRETS_FILE),
                    "planned": {
                        "rooms": [name for name, _ in ROOMS],
                        "cabinets": [name for name, _, _ in CABINETS],
                        "containers": [name for name, _, _ in CONTAINERS],
                        "items": [name for name, _, _ in ITEMS],
                    },
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0

    container = find_postgres_container()
    password_hash = hash_password(credentials["password"])
    user_id, family_id = seed_identity(container, credentials, password_hash)
    log(f"账号身份链就绪：user={user_id[:8]}… family={family_id[:8]}…")

    client = ApiClient()
    login = client.login(credentials["login_id"], credentials["password"])
    log("预览账号密码登录成功")
    family_name = ""
    user_display = ""
    if isinstance(login.get("user"), dict):
        user_display = str(login["user"].get("displayName") or "")
    if isinstance(login.get("family"), dict):
        family_name = str(login["family"].get("name") or "")

    tree = seeded_preview_family_tree(client)
    result = {
        "schemaVersion": 1,
        "status": "ok",
        "seededAt": utcnow(),
        "loginId": credentials["login_id"],
        "displayName": user_display or credentials["display_name"],
        "familyId": family_id,
        "familyName": family_name or credentials["family_name"],
        "counts": tree["counts"],
        "created": tree["created"],
        "reused": tree["reused"],
        "items": tree["items"],
        "routes": {route: f"{BASE_URL}{route}" for route in PAGE_ROUTES},
        "secretsFile": str(SECRETS_FILE),
    }
    write_state(result)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str]) -> int:
    """参数解析与错误落点；只接受 `--dry-run`。"""
    dry_run = False
    for argument in argv:
        if argument in ("-h", "--help"):
            print(__doc__)
            return 0
        if argument == "--dry-run":
            dry_run = True
            continue
        print(f"ERROR: 未知参数：{argument}", file=sys.stderr)
        return 2
    try:
        return run(dry_run)
    except SeedError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
