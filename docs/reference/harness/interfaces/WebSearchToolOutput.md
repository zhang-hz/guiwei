# Interface: WebSearchToolOutput

工具规范化输出。

## Properties

### citations

```ts
readonly citations: readonly WebSearchCitation[];
```

来源引用。

***

### degraded

```ts
readonly degraded: boolean;
```

是否降级（搜索不可用/参数非法时跳过，不阻塞）。

***

### query

```ts
readonly query: string;
```

查询词。

***

### reason

```ts
readonly reason: string | null;
```

降级原因码（正常为 null）。

***

### summary

```ts
readonly summary: string;
```

摘要（降级时为空串或跳过说明）。
