# Interface: CreatedRenderTask

任务创建结果（task=null 表示无在线客户端/灰度关闭，调用方立即服务端渲染）。

## Properties

### kind

```ts
readonly kind: ClayRenderTaskKind;
```

***

### replayed

```ts
readonly replayed: boolean;
```

***

### taskId

```ts
readonly taskId: string | null;
```
