# Interface: ModelRunRow

`model_runs` 表行。

## Properties

### cancel\_requested\_at

```ts
readonly cancel_requested_at: Date | null;
```

取消请求时间。

***

### content\_digest

```ts
readonly content_digest: string | null;
```

成功登记的候选 revision 摘要。

***

### created\_at

```ts
readonly created_at: Date;
```

创建时间。

***

### created\_by

```ts
readonly created_by: string | null;
```

创建者。

***

### error\_code

```ts
readonly error_code: string | null;
```

失败分类码。

***

### error\_summary

```ts
readonly error_summary: string | null;
```

失败脱敏摘要。

***

### execution\_ref

```ts
readonly execution_ref: string | null;
```

内容生产链执行引用。

***

### finished\_at

```ts
readonly finished_at: Date | null;
```

结束时间。

***

### id

```ts
readonly id: string;
```

run id。

***

### started\_at

```ts
readonly started_at: Date | null;
```

开始时间。

***

### status

```ts
readonly status: ModelRunStatusRow;
```

run 状态。

***

### target\_id

```ts
readonly target_id: string;
```

所属 target id。
