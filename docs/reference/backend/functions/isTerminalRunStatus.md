# Function: isTerminalRunStatus()

```ts
function isTerminalRunStatus(status: 
  | "done"
  | "queued"
  | "running"
  | "waiting_human"
  | "failed"
  | "canceled"
  | null): boolean;
```

Run 是否已终态（不可再被执行/追加步骤）。

## Parameters

### status

  \| `"done"`
  \| `"queued"`
  \| `"running"`
  \| `"waiting_human"`
  \| `"failed"`
  \| `"canceled"`
  \| `null`

## Returns

`boolean`
