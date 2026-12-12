# Interface: CapabilityRoute

能力路由：某能力的主/备端点。

## Properties

### capability

```ts
readonly capability: 
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "model.review"
  | "system.memory";
```

能力 ID。

***

### fallbackEndpointId

```ts
readonly fallbackEndpointId: string | null;
```

回退端点 ID；`null` 表示不配置回退（失败即降级）。

***

### primaryEndpointId

```ts
readonly primaryEndpointId: string;
```

主端点 ID。
