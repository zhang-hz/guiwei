# Interface: AuthoringRenderPortDeps

authoring 渲染端口依赖。

## Properties

### client

```ts
readonly client: Pick<ClayRenderClient, "render">;
```

渲染服务 HTTP 客户端（`RENDERER_URL` 配置）。

***

### derivatives

```ts
readonly derivatives: Pick<MediaDerivativeService, "stage" | "persist" | "findByDerivativeKey">;
```

媒体派生资产服务（stage/persist/findByDerivativeKey）。

***

### familyId

```ts
readonly familyId: string | null;
```

任务所属家庭；系统目录生成时为 null。

***

### logger?

```ts
readonly logger?: AppLogger;
```

日志器（渲染/落盘失败诊断；不含源码正文）。

***

### modelId

```ts
readonly modelId: string;
```

模型 id（资产 meta/审计）。

***

### requestId?

```ts
readonly requestId?: string;
```

事务关联 id（缺省 `clay.render.authoring:<modelId>:<revision>:<runId>`）。

***

### revision

```ts
readonly revision: number;
```

revision 号（资产 meta/审计）。

***

### runId

```ts
readonly runId: string;
```

生产 Run id（资产 meta/审计）。

***

### uow

```ts
readonly uow: Pick<UnitOfWork, "runSystem">;
```

单元工作（系统作用域事务；媒体 `files` 表写入）。
