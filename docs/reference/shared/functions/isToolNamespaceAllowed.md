# Function: isToolNamespaceAllowed()

```ts
function isToolNamespaceAllowed(namespace: "runtime" | "production" | "shared.read", host: "runtime" | "production"): boolean;
```

判断命名空间在给定宿主是否可用。

## Parameters

### namespace

`"runtime"` \| `"production"` \| `"shared.read"`

工具命名空间。

### host

`"runtime"` \| `"production"`

Harness 宿主。

## Returns

`boolean`

`shared.read` 恒可用；`runtime` 仅运行时；`production` 仅生产。
