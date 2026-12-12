-- 0029 标签域锁序修复：实体硬删触发器先锁码行（按 id 升序）再改绑定。
--
-- 背景：0028 的 AFTER DELETE 触发器先 UPDATE code_bindings、再 UPDATE codes；而 transfer/retire
-- 写路径按设计 §5.7 先锁 codes 再改绑定。并发「转移/退役 × 实体硬删（purge）」时两条路径以相反
-- 顺序持有码/绑定行，存在死锁可能（PG 检测后报 40P01，UoW 仅兜底重试一次）。
--
-- 修法：以 CREATE OR REPLACE 重定义同一触发器函数（不改已发布的 0028 迁移，避免校验和漂移），
-- 先按码 id 升序 `SELECT ... FOR UPDATE` 锁定该实体所有开放绑定对应的码，再执行原来的
-- 「关闭绑定 → 退役码」语句；语义与幂等性保持不变（已删除实体重复触发仍 0 行影响）。
--
-- 边界：只替换函数定义并重建触发器；不建表、不改数据、不改变触发器触发时机（AFTER DELETE）。
-- 依赖：0028 已创建 items/containers 触发器与 code_bindings/codes 表。
-- 不变量：函数体最终仍是「关闭本条实体的开放绑定 → 仅退役刚关闭绑定的 active 码」，
-- 历史码不误伤；软删不触发（触发器只在 DELETE 上）；锁序和 transfer/retire 一致。

CREATE OR REPLACE FUNCTION gw_retire_codes_for_deleted_entity() RETURNS trigger
  LANGUAGE plpgsql AS $$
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
    FROM codes c
   WHERE c.id IN (
     SELECT b.code_id
       FROM code_bindings b
      WHERE b.entity_type = v_entity_type
        AND b.entity_id = OLD.id
        AND b.unbound_at IS NULL
   )
   ORDER BY c.id
   FOR UPDATE;

  -- 同一语句内先关闭本条实体的开放绑定，再用 RETURNING 精确退役刚关闭的码，避免误伤历史码。
  WITH closed AS (
    UPDATE code_bindings
       SET unbound_at = now(),
           close_reason = 'entity_purged'
     WHERE entity_type = v_entity_type
       AND entity_id = OLD.id
       AND unbound_at IS NULL
    RETURNING code_id
  )
  UPDATE codes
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

DROP TRIGGER IF EXISTS trg_items_retire_codes ON items;
CREATE TRIGGER trg_items_retire_codes
  AFTER DELETE ON items
  FOR EACH ROW EXECUTE FUNCTION gw_retire_codes_for_deleted_entity();

DROP TRIGGER IF EXISTS trg_containers_retire_codes ON containers;
CREATE TRIGGER trg_containers_retire_codes
  AFTER DELETE ON containers
  FOR EACH ROW EXECUTE FUNCTION gw_retire_codes_for_deleted_entity();
