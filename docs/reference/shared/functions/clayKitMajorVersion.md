# Function: clayKitMajorVersion()

```ts
function clayKitMajorVersion(kitVersion: string): number | null;
```

解析 `clay-kit/<n>` 的 Kit 主版本号。

## Parameters

### kitVersion

`string`

Kit 版本字符串（如 `clay-kit/3`）。

## Returns

`number` \| `null`

非负整数主版本；格式不匹配时返回 `null`。
