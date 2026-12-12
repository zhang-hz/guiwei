-- 0035 系统库批次并发上限 1–4 → 1–16。
--
-- 背景：DeepSeek harness 放开作者/评价预算后，批次调度需要更高并发（成本由部署自行承担，
-- 不设默认成本上限）。本迁移只放宽 `clay_library_batches.concurrency` 的 CHECK，不改数据、
-- 不改其它队列语义；旧值 1–4 仍是合法子集。
--
-- 幂等：先 DROP IF EXISTS 再 ADD；约束名使用显式 ck_ 前缀。
-- 权威设计：docs/progress/system-library-architecture-proposal.md §6.2。

ALTER TABLE clay_library_batches
  DROP CONSTRAINT IF EXISTS clay_library_batches_concurrency_check;
ALTER TABLE clay_library_batches
  DROP CONSTRAINT IF EXISTS ck_clay_library_batches_concurrency;
ALTER TABLE clay_library_batches
  ADD CONSTRAINT ck_clay_library_batches_concurrency
  CHECK (concurrency BETWEEN 1 AND 16);
