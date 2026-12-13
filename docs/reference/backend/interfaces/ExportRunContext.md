# Interface: ExportRunContext

Worker 导出执行上下文（由 handler 适配 JobHandlerContext）。

## Properties

### familyId

```ts
readonly familyId: string;
```

任务归属家庭。

***

### jobId

```ts
readonly jobId: string;
```

任务 id（进度/审计）。

## Methods

### progress()

```ts
progress(input: {
  message?: string;
  progress?: number;
  stage: string;
}): Promise<void>;
```

上报阶段进度。

#### Parameters

##### input

###### message?

`string`

###### progress?

`number`

###### stage

`string`

#### Returns

`Promise`\<`void`\>

***

### withFamilyTransaction()

```ts
withFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
```

家庭作用域事务。

#### Type Parameters

##### T

`T`

#### Parameters

##### familyId

`string`

##### work

(`tx`: [`Tx`](Tx.md)) => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>
