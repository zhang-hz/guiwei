# Function: canManageEnvironment()

```ts
function canManageEnvironment(actor: ModelLibraryActor): boolean;
```

判断执行者能否执行发行链/环境级管理命令（导入导出、Profile 切换、健康视图）。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

## Returns

`boolean`

管理员返回 true。
