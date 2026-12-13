# Function: deriveExpiryState()

```ts
function deriveExpiryState(input: {
  expiresAt?: string | null;
  today: string;
  warnDays?: number;
}): ExpiryState;
```

派生单个有效期的状态。

## Parameters

### input

到期日（`YYYY-MM-DD`）、家庭时区「今天」与临期窗口天数。

#### expiresAt?

`string` \| `null`

#### today

`string`

#### warnDays?

`number`

## Returns

[`ExpiryState`](../type-aliases/ExpiryState.md)

`expired`（到期日早于今天）、`expiring`（今天 ≤ 到期日 < 今天 + 窗口）、
`ok`（窗口外）或 `no_expiry`（无有效期/日期非法）。
