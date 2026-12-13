# Interface: AiModelSnapshotPort

模型索引端口（只读、请求内；实现由模型库目录投影适配，不写任何表）。

## Methods

### read()

```ts
read(scope: FamilyScope): Promise<AiModelSnapshotRead>;
```

读取当前家庭可见的已发布模型源行。

#### Parameters

##### scope

[`FamilyScope`](FamilyScope.md)

家庭作用域（只来自服务端会话）。

#### Returns

`Promise`\<[`AiModelSnapshotRead`](AiModelSnapshotRead.md)\>

可见模型与截断标记。
