# Function: isCurrentRuntimeProfile()

```ts
function isCurrentRuntimeProfile(revision: Pick<ModelRevisionRow, "runtime_profile">, state: Pick<LibraryStateRow, "active_runtime_profile">): boolean;
```

判断 revision 是否为当前 RuntimeProfile。

## Parameters

### revision

`Pick`\<[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md), `"runtime_profile"`\>

revision 行。

### state

`Pick`\<[`LibraryStateRow`](../interfaces/LibraryStateRow.md), `"active_runtime_profile"`\>

环境状态行。

## Returns

`boolean`

profile 匹配返回 true。
