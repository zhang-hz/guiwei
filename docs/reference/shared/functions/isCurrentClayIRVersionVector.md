# Function: isCurrentClayIRVersionVector()

```ts
function isCurrentClayIRVersionVector(vector: unknown): vector is { compilerVersion: string; format: "guiwei.clay.version-vector"; irVersion: 2; kitVersion: string; presetVersion: string; rendererVersion: string; sandboxVersion: string; viewSetVersion: string };
```

判断版本向量是否与当前运行面兼容。

## Parameters

### vector

`unknown`

待检查向量（未知输入）。

## Returns

`vector is { compilerVersion: string; format: "guiwei.clay.version-vector"; irVersion: 2; kitVersion: string; presetVersion: string; rendererVersion: string; sandboxVersion: string; viewSetVersion: string }`

结构合法且 IR 版本为当前版本时为 true。
