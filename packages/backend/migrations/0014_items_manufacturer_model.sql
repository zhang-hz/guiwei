-- 物品信息扩展：厂家（manufacturer）与型号（model_name）可选列。
--
-- 背景：手动添加/编辑需要录入厂家与型号；品牌/条码/价格/规格沿用既有列。
-- 兼容：仅新增 nullable 列，不改变既有列类型/约束/默认值；旧客户端读写不受影响。
-- 长度（≤80）由 API 的 Zod 校验保证，与 name/description 的应用层校验方式一致。

ALTER TABLE items
  ADD COLUMN manufacturer text NULL,
  ADD COLUMN model_name text NULL;