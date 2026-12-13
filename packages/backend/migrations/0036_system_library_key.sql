-- 系统模型可移植身份：新 system 模型必须带 library_key。
-- NOT VALID 只约束后续写入；旧数据由后续回填后再 VALIDATE。
ALTER TABLE clay_models
  ADD CONSTRAINT clay_models_system_library_key_check
  CHECK (scope <> 'system' OR library_key IS NOT NULL) NOT VALID;

-- 同一未删除 system 模型的 library_key 唯一；家庭模型和 NULL key 不参与。
CREATE UNIQUE INDEX IF NOT EXISTS uq_clay_models_system_library_key
  ON clay_models (library_key)
  WHERE scope = 'system' AND library_key IS NOT NULL AND deleted_at IS NULL;
