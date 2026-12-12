# Function: isRegistrableSideEffect()

```ts
function isRegistrableSideEffect(effect: 
  | "read"
  | "compute"
  | "draft_write"
  | "evidence_write"
  | "human_handoff"
  | "publish"): boolean;
```

判断副作用等级是否允许注册为工具。

## Parameters

### effect

  \| `"read"`
  \| `"compute"`
  \| `"draft_write"`
  \| `"evidence_write"`
  \| `"human_handoff"`
  \| `"publish"`

副作用等级。

## Returns

`boolean`

`publish` 返回 `false`（发布由管线 service/CLI 执行），其余返回 `true`。
