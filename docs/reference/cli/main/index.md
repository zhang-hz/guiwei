# main

离线运维 CLI 入口（部署级命令）。

职责：解析参数并分派 `migrate` / `seed` / `status` / `runs` / `jobs` / `ops` / `account` /
`audit` / `model-library`（别名 `library`）命令；所有命令只在本机以部署凭据运行，不暴露网络接口。
参数解析刻意保持无依赖（不引入 commander 等），以便在最小镜像中运行。

已退役命令：`catalog list|publish|rollback`（旧目录条目/发布台账语义）与 `models render`
（按旧 revision 序号入队渲染）不再注册；模型库发行链与 RuntimeProfile 操作使用
`model-library` 命令组。

退出码约定：0 成功；1 运行失败（配置/迁移/种子/数据库）；2 用法错误。

权威文档：`docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
