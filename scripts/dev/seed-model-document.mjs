#!/usr/bin/env node
/**
 * 已退役：旧模型文档/目录条目的 dev 夹具写入脚本。
 *
 * 职责：保留稳定退出入口，明确告知该 dev 夹具面已随旧模型文档/目录发布链退役；旧目录/
 * 发布/快照/发行表（catalog_entries、clay_publications、catalog_snapshots 等）已由 0039 删除，
 * 新模型库以 `models`/`model_revisions` 为唯一身份与当前指针。
 *
 * 边界：不连接数据库、不写任何表、不读取凭据；不保留旧表写入或旧 API 可执行路径。
 * 替代：模型库测试数据由 `ops test --profile db` 的隔离测试夹具构造；dev 演示内容由
 * 模型库发行物导入（`ops library import`）或管理员在模型库工作台创建。
 *
 * 退出码：2 = 已退役（调用方据此判定该夹具不可用，而不是静默写入旧表）。
 */
process.stderr.write(
  '[seed-model-document] 已退役：旧模型文档/目录表已删除（0039）；' +
    '模型库测试夹具请使用 `ops test --profile db`，dev 内容请经模型库发行物或工作台创建。\n',
);
process.exitCode = 2;
