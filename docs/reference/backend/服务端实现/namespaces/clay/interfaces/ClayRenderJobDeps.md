# Interface: ClayRenderJobDeps

渲染任务依赖（全部可注入；worker 组合根装配生产实现）。

## Properties

### derivatives

```ts
readonly derivatives: ClayRenderJobDerivatives;
```

***

### renderer

```ts
readonly renderer: ClayRenderJobRenderer;
```

***

### revisions

```ts
readonly revisions: ClayRenderJobRevisions;
```

***

### store

```ts
readonly store: ClayRenderJobStore;
```

## Methods

### run()

```ts
run<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
```

短事务运行器（读 revision / 媒体落库/revision 更新）。

#### Type Parameters

##### T

`T`

#### Parameters

##### work

(`tx`: [`SqlExecutor`](../../../../interfaces/SqlExecutor.md)) => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>
