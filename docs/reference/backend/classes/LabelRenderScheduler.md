# Class: LabelRenderScheduler

标签渲染调度器。

## Constructors

### Constructor

```ts
new LabelRenderScheduler(options?: LabelRenderSchedulerOptions): LabelRenderScheduler;
```

#### Parameters

##### options?

[`LabelRenderSchedulerOptions`](../interfaces/LabelRenderSchedulerOptions.md) = `{}`

并发/排队/超时配置。

#### Returns

`LabelRenderScheduler`

## Methods

### run()

```ts
run<T>(task: () => T | Promise<T>, options?: LabelRenderTaskOptions): Promise<T>;
```

提交一个渲染任务（受并发/排队/超时/取消约束）。

#### Type Parameters

##### T

`T`

#### Parameters

##### task

() => `T` \| `Promise`\<`T`\>

渲染任务（同步或异步；返回结果）。

##### options?

[`LabelRenderTaskOptions`](../interfaces/LabelRenderTaskOptions.md) = `{}`

取消信号与超时覆盖。

#### Returns

`Promise`\<`T`\>

任务结果。

#### Throws

LabelRenderError('render') 排队超限或超时。

#### Throws

LabelRenderCanceledError 入口信号已取消或排队中被取消。

***

### stats()

```ts
stats(): LabelRenderSchedulerStats;
```

读取统计。

#### Returns

[`LabelRenderSchedulerStats`](../interfaces/LabelRenderSchedulerStats.md)
