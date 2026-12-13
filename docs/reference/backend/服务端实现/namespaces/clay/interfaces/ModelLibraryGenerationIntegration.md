# Interface: ModelLibraryGenerationIntegration

模型库生成回调与媒体资产端口（Worker 组合根装配）。

## Properties

### assets

```ts
readonly assets: {
  persistIr(tx: SqlExecutor, staged: StagedModelIr, familyId: string | null): Promise<void>;
  stageIr(bytes: Buffer): Promise<StagedModelIr>;
  stat(tx: SqlExecutor, sha256Hex: string, familyId: string | null): Promise<
     | {
     mime: string;
     sizeBytes: number;
   }
    | null>;
};
```

模型库资产端口需要的媒体写入/读取能力（IR 资产与预览资产元数据）。

#### persistIr()

```ts
persistIr(
   tx: SqlExecutor, 
   staged: StagedModelIr, 
   familyId: string | null
): Promise<void>;
```

事务内登记 IR 文件行（同摘要复用；跨归属冲突 fail-closed）。

##### Parameters

###### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

###### staged

[`StagedModelIr`](StagedModelIr.md)

###### familyId

`string` \| `null`

##### Returns

`Promise`\<`void`\>

#### stageIr()

```ts
stageIr(bytes: Buffer): Promise<StagedModelIr>;
```

事务外把 IR canonical JSON 字节写入内容寻址存储。

##### Parameters

###### bytes

`Buffer`

##### Returns

`Promise`\<[`StagedModelIr`](StagedModelIr.md)\>

#### stat()

```ts
stat(
   tx: SqlExecutor, 
   sha256Hex: string, 
   familyId: string | null
): Promise<
  | {
  mime: string;
  sizeBytes: number;
}
| null>;
```

按摘要读取已提交文件元数据；缺失返回 null。

##### Parameters

###### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

###### sha256Hex

`string`

###### familyId

`string` \| `null`

##### Returns

`Promise`\<
  \| \{
  `mime`: `string`;
  `sizeBytes`: `number`;
\}
  \| `null`\>

***

### callbacks

```ts
readonly callbacks: {
  failRun(requestId: string, input: {
     cancelled: boolean;
     errorCode: string | null;
     errorSummary: string | null;
     modelRunId: string;
  }): Promise<void>;
  markRunRunning(modelRunId: string, requestId: string): Promise<void>;
  readRuntimeProfile(): Promise<string>;
  registerCandidate(requestId: string, candidate: ModelCandidateRegistration): Promise<{
     created: boolean;
  }>;
};
```

模型库命令回调（经模型库服务执行，各自独立事务）。

#### failRun()

```ts
failRun(requestId: string, input: {
  cancelled: boolean;
  errorCode: string | null;
  errorSummary: string | null;
  modelRunId: string;
}): Promise<void>;
```

回调模型库 Run 失败/取消终态（幂等；已终态不改）。

##### Parameters

###### requestId

`string`

###### input

###### cancelled

`boolean`

###### errorCode

`string` \| `null`

###### errorSummary

`string` \| `null`

###### modelRunId

`string`

##### Returns

`Promise`\<`void`\>

#### markRunRunning()

```ts
markRunRunning(modelRunId: string, requestId: string): Promise<void>;
```

标记模型库 Run 开始执行（幂等；非 queued 不改）。

##### Parameters

###### modelRunId

`string`

###### requestId

`string`

##### Returns

`Promise`\<`void`\>

#### readRuntimeProfile()

```ts
readRuntimeProfile(): Promise<string>;
```

读取当前 RuntimeProfile（候选内容所属运行格式）。

##### Returns

`Promise`\<`string`\>

#### registerCandidate()

```ts
registerCandidate(requestId: string, candidate: ModelCandidateRegistration): Promise<{
  created: boolean;
}>;
```

登记候选 revision（校验摘要/资产并推进 run/target 状态）。

##### Parameters

###### requestId

`string`

###### candidate

[`ModelCandidateRegistration`](ModelCandidateRegistration.md)

##### Returns

`Promise`\<\{
  `created`: `boolean`;
\}\>
