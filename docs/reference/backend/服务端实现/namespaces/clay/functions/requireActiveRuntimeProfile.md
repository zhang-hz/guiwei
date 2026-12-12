# Function: requireActiveRuntimeProfile()

```ts
function requireActiveRuntimeProfile(pool: Pool): Promise<string>;
```

读取 active RuntimeProfile（供 Worker 登记候选时取值；端口不缓存）。

## Parameters

### pool

`Pool`

连接池。

## Returns

`Promise`\<`string`\>

当前 RuntimeProfile 标识。

## Throws

import('./errors.js').ModelLibraryError 环境状态缺失时 503 `NOT_READY`。
