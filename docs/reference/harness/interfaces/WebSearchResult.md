# Interface: WebSearchResult

一次搜索的结果。

## Properties

### citations

```ts
readonly citations: readonly WebSearchCitation[];
```

来源引用（按相关性排序）。

***

### query

```ts
readonly query: string;
```

查询词（回显，便于审计）。

***

### summary

```ts
readonly summary: string;
```

摘要文本（公开资料归纳，非系统记忆）。
