#!/usr/bin/env python3
"""备份基线判定：把数据库只读计数分类为正常数据、fresh-minimal 基线或不可备份状态。

职责：
- 打印采集备份判定所需计数的单条只读 SQL（`--print-query`）；
- 解析 psql 返回的计数行，判定是否允许生成备份，并在允许时给出
  `baseline=normal|fresh-minimal` 元数据与基线警告；
- 为 `ops-backup.sh` 输出结构化 JSON 与 `metadata.env` 追加段。

边界：不连接数据库、不执行备份、不写 `ops/backup.json` 或 OSS 对象；调用方负责先读取
计数并把判定结果并入备份元数据。不做运行面、媒体或 OSS 健康判断。

依赖方向：Python 标准库；只被 `ops-backup.sh` 调用；禁止反向导入宿主 shell 库或读取
环境变量来放宽判定。

关键不变量：
- schema 最高版本必须不低于 `0019`，否则拒绝（`ops 2.0` 只支持 Clay 硬切后的 schema）；
- 业务表清单按 0039 后的模型库 schema：旧目录/发布/快照/发行/审查表已在 0039 删除，不再查询；
  当前模型库计数为 `models/model_revisions/model_targets/model_batches/model_runs/library_state`
  与已发布系统模型数（`models` 当前指针）；
- 模型库表在 0037 才引入：更早 schema 的备份（部署前备份）用 `to_regclass` 条件计数取 0，
  同一字段契约兼容 0019–0039，生产升级的“迁移前备份”不会因新表尚不存在而失败；
- `fresh-minimal` 仅当 schema 达标、`clay_models/system_models/models/model_revisions/系统分类/
  users/families/items/files` 均为 0、且系统商品与商品条码都存在时成立，对应 fresh 部署
  “空 schema + bundle 迁移 + minimal seed”的可运行基线；
- 所有关键计数为 0 的空库拒绝备份；存在商品但条码缺失等半初始化状态按“seed 特征不成立”
  拒绝，并给出可诊断原因；
- 存在任一业务数据（Clay 模型/模型库模型与 revision/用户/家庭/物品等）时按 `normal` 放行，
  不因 `system_models=0` 误判为空库；
- 判定结果只取决于计数行与固定常量，不接受环境变量、标签或命令行开关绕过。

用法：
  backup-baseline.py --print-query
  backup-baseline.py --counts '0020|19|0|0|0|0|0|24|24|0|0|0|0|0' \
      [--json-out FILE] [--metadata-out FILE]
"""

from __future__ import annotations

import argparse
import json
import re
import sys

EXIT_OK = 0
EXIT_REJECT = 1
EXIT_USAGE = 2

# ops 2.0 只支持当前生产 schema；低于该版本说明数据库尚未完成 Clay 硬切迁移。
MIN_SCHEMA_VERSION = 19

# 计数行的固定顺序；SQL 与解析共用同一份定义，避免查询与字段错位。
# 0039 后 schema：不含已删除的旧目录/发布/快照/发行/审查表；保留仍在使用的 Clay 生成内部表
# （clay_models/clay_model_revisions）与商品目录基线计数。
COUNT_FIELDS: tuple[str, ...] = (
    'schema_max_version',
    'schema_migrations_count',
    'clay_models_db',
    'clay_model_revisions_db',
    'models_db',
    'model_revisions_db',
    'model_targets_db',
    'model_batches_db',
    'model_runs_db',
    'library_state_db',
    'system_models_db',
    'catalog_products_db',
    'product_barcodes_db',
    'system_categories_db',
    'users_db',
    'families_db',
    'items_db',
    'files_db',
)

# 出现任一非零即视为存在业务数据：正常库放行，不再要求 system_models 也非零。
# `library_state_db` 是单例环境状态，不属于业务数据，fresh-minimal 基线也存在 1 行。
BUSINESS_COUNT_FIELDS: tuple[str, ...] = (
    'clay_models_db',
    'clay_model_revisions_db',
    'models_db',
    'model_revisions_db',
    'model_targets_db',
    'model_batches_db',
    'model_runs_db',
    'system_models_db',
    'system_categories_db',
    'users_db',
    'families_db',
    'items_db',
    'files_db',
)

# 正整数计数字段：解析时只接受非负整数；与 COUNT_FIELDS 保持同一顺序。
INT_FIELDS: tuple[str, ...] = COUNT_FIELDS[1:]


def count_if_exists(table: str) -> str:
    """返回“表存在才计数、否则为 0”的单值 SQL 表达式。

    `models`/`model_revisions` 等模型库表在 0037 才引入，而备份发生在迁移之前（生产升级时
    schema 仍是旧版本）；用 `to_regclass` 条件 + 运行期查询让同一字段契约兼容 0019–0039，
    避免部署前备份因新表尚不存在而失败。表达式只读，不修改数据库。
    """
    return (
        "(select case when to_regclass('public.{table}') is null then 0 else "
        "coalesce((xpath('/row/c/text()', query_to_xml('select count(*) as c from {table}', "
        "false, true, '')))[1]::text::int, 0) end)"
    ).format(table=table)


def build_query() -> str:
    """返回采集备份判定计数的单条只读 SQL。

    SQL 不修改数据库；模型库表按 `count_if_exists` 条件计数（旧 schema 返回 0）。
    """
    system_models = (
        "(select case when to_regclass('public.models') is null then 0 else "
        "coalesce((xpath('/row/c/text()', query_to_xml("
        "'select count(*) as c from models where scope = ''system'' "
        "and current_revision_digest is not null', false, true, '')))[1]::text::int, 0) end)"
    )
    return (
        "select "
        "(select coalesce(max(version),'none') from schema_migrations) || '|' || "
        "(select count(*) from schema_migrations) || '|' || "
        "(select count(*) from clay_models) || '|' || "
        "(select count(*) from clay_model_revisions) || '|' || "
        + count_if_exists('models') + " || '|' || "
        + count_if_exists('model_revisions') + " || '|' || "
        + count_if_exists('model_targets') + " || '|' || "
        + count_if_exists('model_batches') + " || '|' || "
        + count_if_exists('model_runs') + " || '|' || "
        + count_if_exists('library_state') + " || '|' || "
        + system_models + " || '|' || "
        "(select count(*) from catalog_products) || '|' || "
        "(select count(*) from product_barcodes) || '|' || "
        "(select count(*) from categories where family_id is null and is_system) || '|' || "
        "(select count(*) from users) || '|' || "
        "(select count(*) from families) || '|' || "
        "(select count(*) from items) || '|' || "
        "(select count(*) from files)"
    )


def parse_counts(row: str) -> dict[str, object]:
    """解析 psql 计数行；字段数或整数格式不合法时抛 ValueError。"""
    parts = row.strip().split('|')
    if len(parts) != len(COUNT_FIELDS):
        raise ValueError(
            f'计数行字段数不符：期望 {len(COUNT_FIELDS)}，实际 {len(parts)}（{row[:200]}）'
        )
    counts: dict[str, object] = {'schema_max_version': parts[0].strip()}
    for name, raw in zip(INT_FIELDS, parts[1:]):
        value = raw.strip()
        if not re.fullmatch(r'[0-9]+', value):
            raise ValueError(f'计数不是非负整数：{name}={value!r}')
        counts[name] = int(value)
    return counts


def classify(counts: dict[str, object]) -> dict[str, object]:
    """按固定规则判定备份是否允许；返回结构化结果（ok/baseline/warning/problems）。"""
    result: dict[str, object] = {
        'ok': False,
        'baseline': None,
        'warning': None,
        'problems': [],
        'counts': counts,
    }
    problems: list[str] = result['problems']  # type: ignore[assignment]
    schema = str(counts.get('schema_max_version') or '')

    if not re.fullmatch(r'[0-9]+', schema):
        problems.append(f'schema_migrations 无有效版本（{schema or "空"}）；数据库未迁移或表结构异常')
        return result
    if int(schema) < MIN_SCHEMA_VERSION:
        problems.append(
            f'schema {schema} 低于 {MIN_SCHEMA_VERSION:04d}；ops 2.0 不支持旧 schema，拒绝生成备份'
        )
        return result

    business = sum(int(counts[name]) for name in BUSINESS_COUNT_FIELDS)  # type: ignore[arg-type]
    products = int(counts['catalog_products_db'])  # type: ignore[arg-type]
    barcodes = int(counts['product_barcodes_db'])  # type: ignore[arg-type]

    if business == 0 and products == 0 and barcodes == 0:
        problems.append('空库：所有关键计数为 0（无 seed 商品/条码、无业务数据），拒绝生成空备份')
        return result

    if business > 0:
        result['ok'] = True
        result['baseline'] = 'normal'
        return result

    # 到这里业务计数全为 0，只可能是 seed 商品/条码；必须成对存在，才符合 fresh seed 特征。
    if products > 0 and barcodes > 0:
        result['ok'] = True
        result['baseline'] = 'fresh-minimal'
        result['warning'] = (
            '备份源为 fresh-minimal 基线（clay_models=0 models=0 model_revisions=0 '
            'system_models=0，仅 seed '
            f'商品 {products}/条码 {barcodes}）：按新基线放行'
        )
        return result

    problems.append(
        'seed 特征不成立：业务计数为 0，但 '
        f'catalog_products={products}、product_barcodes={barcodes}；拒绝把半初始化库当作备份基线'
    )
    return result


def metadata_lines(result: dict[str, object]) -> list[str]:
    """生成 `metadata.env` 追加行；只包含判定与计数，不含时间/主机等调用方字段。"""
    counts = result['counts']
    assert isinstance(counts, dict)
    lines = [f'baseline={result["baseline"]}']
    warning = result.get('warning')
    lines.append(f'baseline_warning={warning or ""}')
    for name in COUNT_FIELDS:
        lines.append(f'{name}={counts[name]}')
    return lines


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description='判定备份源数据库是否为正常数据、fresh-minimal 基线或应拒绝的空库'
    )
    parser.add_argument('--print-query', action='store_true', help='打印采集计数的只读 SQL 并退出')
    parser.add_argument('--counts', help='psql 返回的以 | 分隔的计数行')
    parser.add_argument('--json-out', help='允许备份时写入结构化判定 JSON')
    parser.add_argument('--metadata-out', help='允许备份时写入 metadata.env 追加段')
    args = parser.parse_args(argv)

    if args.print_query:
        print(build_query())
        return EXIT_OK
    if not args.counts:
        parser.print_usage(sys.stderr)
        print('缺少 --counts（或使用 --print-query）', file=sys.stderr)
        return EXIT_USAGE

    try:
        counts = parse_counts(args.counts)
    except ValueError as exc:
        print(f'[backup-baseline] 计数解析失败：{exc}', file=sys.stderr)
        return EXIT_REJECT

    result = classify(counts)
    if not result['ok']:
        for problem in result['problems']:  # type: ignore[union-attr]
            print(f'[backup-baseline] 拒绝备份：{problem}', file=sys.stderr)
        return EXIT_REJECT

    payload = json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    if args.json_out:
        with open(args.json_out, 'w', encoding='utf-8') as handle:
            handle.write(payload)
    else:
        sys.stdout.write(payload)
    if args.metadata_out:
        with open(args.metadata_out, 'w', encoding='utf-8') as handle:
            handle.write('\n'.join(metadata_lines(result)) + '\n')
    print(
        f'[backup-baseline] baseline={result["baseline"]} '
        f'schema={counts["schema_max_version"]} products={counts["catalog_products_db"]} '
        f'barcodes={counts["product_barcodes_db"]}',
        file=sys.stderr,
    )
    if result.get('warning'):
        print(f'[backup-baseline] WARN  {result["warning"]}', file=sys.stderr)
    return EXIT_OK


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
