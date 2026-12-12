-- 库存耗尽语义：允许 items.quantity = 0（库存取用最后一件/盘点归零）。
--
-- 背景：库存型物品的 `items.quantity` 由库存服务按 `item_inventory.remaining` 同步；
-- 旧约束 `quantity > 0` 导致取最后一件时同步 0 触发约束失败（HTTP 500）。
-- 语义：quantity 表示当前可用数量，允许 0（已用完），仍保持非负整数（与库存 remaining 一致）。
-- 兼容：仅放宽下界，不改变列类型/默认值/其它约束；非库存物品仍由 API 校验 quantity ≥ 1。

ALTER TABLE items DROP CONSTRAINT IF EXISTS items_quantity_check;
ALTER TABLE items
  ADD CONSTRAINT items_quantity_check CHECK (quantity >= 0 AND quantity = trunc(quantity));
