# Class: MediaGcService

媒体 GC 服务。

## Constructors

### Constructor

```ts
new MediaGcService(options: MediaGcServiceOptions): MediaGcService;
```

#### Parameters

##### options

[`MediaGcServiceOptions`](../interfaces/MediaGcServiceOptions.md)

事务、存储与时钟。

#### Returns

`MediaGcService`

## Methods

### run()

```ts
run(requestId: string): Promise<GcReport>;
```

执行一轮 GC。

#### Parameters

##### requestId

`string`

请求/任务关联标识（日志）。

#### Returns

`Promise`\<[`GcReport`](../interfaces/GcReport.md)\>

本轮清理报告。
