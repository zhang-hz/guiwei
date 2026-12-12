# Function: isToolNamespaceAllowed()

```ts
function isToolNamespaceAllowed(namespace: ToolNamespace, host: HarnessHost): boolean;
```

判断命名空间在给定宿主是否可用。

## Parameters

### namespace

[`ToolNamespace`](../type-aliases/ToolNamespace.md)

工具命名空间。

### host

[`HarnessHost`](../type-aliases/HarnessHost.md)

Harness 宿主。

## Returns

`boolean`

`shared.read` 恒可用；`runtime` 仅运行时宿主；`production` 仅生产宿主。
