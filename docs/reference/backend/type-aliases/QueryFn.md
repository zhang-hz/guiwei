# Type Alias: QueryFn

```ts
type QueryFn = <R>(text: string, values?: readonly unknown[]) => Promise<QueryResult<R>>;
```

参数化 SQL 访问函数。

## Type Parameters

### R

`R` *extends* `QueryResultRow` = `QueryResultRow`

结果行类型；默认 `QueryResultRow`。

## Parameters

### text

`string`

单条 SQL 语句（不支持一次传入多条语句；迁移文件由迁移运行器单独执行）。

### values?

readonly `unknown`[]

位置参数（`$1`、`$2` …），不得包含未脱敏密钥。

## Returns

`Promise`\<`QueryResult`\<`R`\>\>

PG 查询结果。

## Remarks

所有 SQL 必须通过参数绑定传入值，禁止字符串拼接用户输入；返回 `pg` 的查询结果对象。
repository 层只接收本类型（或持有本类型的 Tx），从而保证「事务外 SQL」与「跨模块 SQL」
不会以自由函数的形式扩散到业务代码。
