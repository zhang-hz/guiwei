# Function: runStatusCommand()

```ts
function runStatusCommand(options: GlobalOptions): Promise<number>;
```

`status` 命令：只读检查数据库健康与迁移状态。

## Parameters

### options

[`GlobalOptions`](../../../context/interfaces/GlobalOptions.md)

全局选项（operator 必填，缺失时由上下文装配抛 ConfigError）。

## Returns

`Promise`\<`number`\>

进程退出码：0 全部健康，1 存在待执行迁移或数据库不可用。

## Remarks

- 只读观测：不写审计、不修改数据；
- 仍要求 operator（`--operator` 或 `OPS_OPERATOR_ID`）：所有 CLI 命令统一身份口径，
  便于部署脚本用同一调用约定，也让后续按身份记录只读访问时有稳定来源；
- 任何一项不健康时退出码为 1，便于部署脚本做健康门禁。

## Throws

ConfigError 配置非法或缺少 operator 身份时抛出（由 [withCliContext](../../../context/functions/withCliContext.md) 统一处理）。
