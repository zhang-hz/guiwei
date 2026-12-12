# Interface: ModelLibraryRunReconcilePort

收敛回调（由 Worker 组合根接到模型库命令服务）。

## Methods

### failRun()

```ts
failRun(input: {
  cancelled: boolean;
  errorCode: string | null;
  errorSummary: string | null;
  modelRunId: string;
}): Promise<void>;
```

回调模型库 Run 失败/取消终态（幂等：已终态 Run 不改）。

#### Parameters

##### input

模型库 Run id、终态、错误码与脱敏摘要。

###### cancelled

`boolean`

###### errorCode

`string` \| `null`

###### errorSummary

`string` \| `null`

###### modelRunId

`string`

#### Returns

`Promise`\<`void`\>
