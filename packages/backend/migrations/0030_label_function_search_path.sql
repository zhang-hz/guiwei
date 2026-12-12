-- 0030 标签域函数 schema 限定：修复 PostgreSQL 17 转储在 search_path='' 硬化下无法恢复的缺陷。
--
-- 背景：PostgreSQL 17 起 pg_dump 在转储头部写入
-- `SELECT pg_catalog.set_config('search_path', '', false)`，pg_restore 恢复会话内 search_path 为空。
-- PL/pgSQL 函数体创建时不校验对象引用、执行时才解析；0028 的 gw_label_format 以未限定名调用
-- gw_label_check_digit，而 codes 的 CHECK ck_codes_code_format 在数据装载时调用 gw_label_format，
-- 于是 COPY codes 报 `function gw_label_check_digit(text) does not exist`，任何含 codes 数据的
-- 备份都无法 drill/restore（生产恢复同样受影响）。0028 的实体硬删触发器函数也以未限定名访问
-- code_bindings/codes，属于同类隐患。
--
-- 修法（纯 additive，不修改 0028/0029 已发布文件，避免校验和漂移）：用 CREATE OR REPLACE FUNCTION
-- 重定义 0028/0029 创建的全部 label 函数：
-- 1. 函数体内引用一律加 `public.`：嵌套函数调用 public.gw_label_check_digit、触发器内表
--    public.code_bindings/public.codes；
-- 2. 函数级 `SET search_path = pg_catalog, public`：即使函数体后续出现未限定引用，或调用方会话的
--    search_path 被清空（pg_restore/autovacuum/逻辑复制等），执行期仍解析到 public；pg_dump 会把
--    该 SET 写进新转储的 CREATE FUNCTION，因此本修复对新备份生效；
-- 3. 保留 0029 的锁序语义（先按 codes.id 升序 FOR UPDATE 再关闭绑定/退役码），CREATE OR REPLACE
--    保持函数 OID，触发器仍指向同一函数；触发器重建只为让 EXECUTE FUNCTION 使用 public. 限定。
--
-- 幂等：CREATE OR REPLACE FUNCTION + DROP TRIGGER IF EXISTS；不改表/数据/约束，空库全量迁移与
-- 已升级库前向迁移结果一致；重复执行只替换同一定义。
-- 依赖：0028/0029 已创建 codes/code_bindings 表与三个函数；不依赖业务代码。
-- 前向兼容：函数签名与输出（码串 = GW-{家庭4位}-{类型1位}{序列6位}-{校验位}）逐字符不变，与
-- packages/shared/src/pure/label-code.ts 的 golden 向量一致，旧应用镜像可在本迁移后的 schema 上运行。

-- ---------------------------------------------------------------------------
-- 1. 校验位函数：只依赖 pg_catalog 内建函数；补 SET search_path 保持三个函数配置一致。
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gw_label_check_digit(body text) RETURNS integer
  LANGUAGE plpgsql IMMUTABLE STRICT
  SET search_path = pg_catalog, public AS $$
DECLARE
  index integer;
  position integer := 1;
  digit integer;
  sum integer := 0;
BEGIN
  IF body !~ '^[0-9]{11}$' THEN
    RETURN -1;
  END IF;
  FOR index IN REVERSE 11..1 LOOP
    digit := substr(body, index, 1)::integer;
    IF position % 2 = 1 THEN
      digit := digit * 2;
      IF digit > 9 THEN
        digit := digit - 9;
      END IF;
    END IF;
    sum := sum + digit;
    position := position + 1;
  END LOOP;
  RETURN (10 - (sum % 10)) % 10;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. 码格式化函数：嵌套调用 public.gw_label_check_digit，函数级 search_path 兜底。
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gw_label_format(namespace char(4), code_type smallint, serial integer)
  RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT
  SET search_path = pg_catalog, public AS $$
DECLARE
  body text;
BEGIN
  body := namespace::text || code_type::text || lpad(serial::text, 6, '0');
  RETURN 'GW-' || namespace::text || '-' || code_type::text || lpad(serial::text, 6, '0')
    || '-' || public.gw_label_check_digit(body)::text;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. 实体硬删触发器函数：表引用加 public. 限定；锁序与 0029 完全一致。
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gw_retire_codes_for_deleted_entity() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
DECLARE
  v_entity_type text;
BEGIN
  v_entity_type := CASE TG_TABLE_NAME
    WHEN 'items' THEN 'item'
    WHEN 'containers' THEN 'container'
    ELSE NULL
  END;
  IF v_entity_type IS NULL THEN
    RETURN OLD;
  END IF;

  -- 锁序：与 transfer/retire 一致，先按 id 升序锁定待退役码，再更新 code_bindings/codes。
  -- 排序后加锁保证并发 purge 之间也不会互相逆序。
  PERFORM 1
    FROM public.codes c
   WHERE c.id IN (
     SELECT b.code_id
       FROM public.code_bindings b
      WHERE b.entity_type = v_entity_type
        AND b.entity_id = OLD.id
        AND b.unbound_at IS NULL
   )
   ORDER BY c.id
   FOR UPDATE;

  -- 同一语句内先关闭本条实体的开放绑定，再用 RETURNING 精确退役刚关闭的码，避免误伤历史码。
  WITH closed AS (
    UPDATE public.code_bindings
       SET unbound_at = now(),
           close_reason = 'entity_purged'
     WHERE entity_type = v_entity_type
       AND entity_id = OLD.id
       AND unbound_at IS NULL
    RETURNING code_id
  )
  UPDATE public.codes
     SET state = 'retired',
         retired_at = now(),
         retired_reason = 'entity_purged',
         version = version + 1,
         updated_at = now()
   WHERE id IN (SELECT code_id FROM closed)
     AND state = 'active';

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_items_retire_codes ON public.items;
CREATE TRIGGER trg_items_retire_codes
  AFTER DELETE ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.gw_retire_codes_for_deleted_entity();

DROP TRIGGER IF EXISTS trg_containers_retire_codes ON public.containers;
CREATE TRIGGER trg_containers_retire_codes
  AFTER DELETE ON public.containers
  FOR EACH ROW EXECUTE FUNCTION public.gw_retire_codes_for_deleted_entity();
