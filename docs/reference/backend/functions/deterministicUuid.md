# Function: deterministicUuid()

```ts
function deterministicUuid(namespace: string, name: string): string;
```

由名称生成确定性的 UUID（跨环境稳定，重复执行幂等）。

## Parameters

### namespace

`string`

命名空间（如 `system-category`），用于隔离不同实体域。

### name

`string`

业务名称。

## Returns

`string`

形如 `xxxxxxxx-xxxx-5xxx-yxxx-xxxxxxxxxxxx` 的 UUID 字符串。

## Remarks

使用 SHA-256 前 16 字节并设置 UUID v5 版本位/变体位；不依赖数据库扩展，
使种子在迁移前也可计算 ID。碰撞概率与 UUID v5 相同（可忽略），最终由唯一约束兜底。
