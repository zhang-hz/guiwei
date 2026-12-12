# Interface: ClayRenderJobStore

revision 资产写入端口（生产=repository+audit；测试=内存假实现）。

## Methods

### audit()

```ts
audit(tx: SqlExecutor, input: {
  action: string;
  familyId: string | null;
  modelId: string;
  requestId: string | null;
  revision: number;
  summary: Readonly<Record<string, unknown>>;
}): Promise<void>;
```

写审计（成功/复用/失败）。

#### Parameters

##### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### input

###### action

`string`

###### familyId

`string` \| `null`

###### modelId

`string`

###### requestId

`string` \| `null`

###### revision

`number`

###### summary

`Readonly`\<`Record`\<`string`, `unknown`\>\>

#### Returns

`Promise`\<`void`\>

***

### ensureFileRef()

```ts
ensureFileRef(tx: SqlExecutor, input: {
  fileId: string;
  modelId: string;
  revision: number;
}): Promise<void>;
```

登记 `file_refs`（owner_type='clay_model_revision'，owner_revision=revision）。

#### Parameters

##### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### input

###### fileId

`string`

###### modelId

`string`

###### revision

`number`

#### Returns

`Promise`\<`void`\>

***

### updateRevisionAssets()

```ts
updateRevisionAssets(
   tx: SqlExecutor, 
   modelId: string, 
   revision: number, 
   patch: {
  previewFileIds: readonly string[];
  renderKey: string;
  thumbFileId: string;
}
): Promise<void>;
```

更新 revision 派生列（render_key/thumb_file_id/preview_file_ids）。

#### Parameters

##### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### modelId

`string`

##### revision

`number`

##### patch

###### previewFileIds

readonly `string`[]

###### renderKey

`string`

###### thumbFileId

`string`

#### Returns

`Promise`\<`void`\>
