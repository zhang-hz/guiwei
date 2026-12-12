# Interface: RateLimiter

速率限制端口；按家庭/能力/成员预占，防止超卖。

## Remarks

超限时网关返回 `rate_limited` 分类，不调用 Provider、不计供应商成本。

## Methods

### check()

```ts
check(request: {
  capability:   | "add_item"
     | "complete_item"
     | "storage_advice"
     | "find.parse"
     | "find.answer"
     | "web.search"
     | "model.author"
     | "model.review"
     | "system.memory";
  familyId: string | null;
  runId: string;
}): RateLimitDecision;
```

检查并预占一次调用额度。

#### Parameters

##### request

能力、Run ID 与家庭作用域（系统级为 `null`）。

###### capability

  \| `"add_item"`
  \| `"complete_item"`
  \| `"storage_advice"`
  \| `"find.parse"`
  \| `"find.answer"`
  \| `"web.search"`
  \| `"model.author"`
  \| `"model.review"`
  \| `"system.memory"`

###### familyId

`string` \| `null`

###### runId

`string`

#### Returns

[`RateLimitDecision`](RateLimitDecision.md)

允许或拒绝（含可选重试等待）。
