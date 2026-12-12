# Function: readModelLibraryRunBinding()

```ts
function readModelLibraryRunBinding(input: unknown): 
  | ModelLibraryRunBinding
  | null;
```

读取 `runs.input.modelLibrary` 绑定。

## Parameters

### input

`unknown`

`runs.input`（未知 JSON）。

## Returns

  \| [`ModelLibraryRunBinding`](../interfaces/ModelLibraryRunBinding.md)
  \| `null`

绑定；legacy 内容链 Run 返回 null。
