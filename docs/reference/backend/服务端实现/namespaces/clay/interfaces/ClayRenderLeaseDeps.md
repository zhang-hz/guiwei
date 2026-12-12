# Interface: ClayRenderLeaseDeps

协调器依赖（生产实现由 API/worker 组合根注入；测试用 fakes）。

## Properties

### config

```ts
readonly config: ClayRenderLeaseConfig;
```

***

### derivatives

```ts
readonly derivatives: Pick<ClayRenderJobDerivatives, "stage" | "persist">;
```

媒体派生（stage 在事务外；persist 在事务内）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

***

### newId?

```ts
readonly newId?: () => string;
```

#### Returns

`string`

***

### newLeaseToken?

```ts
readonly newLeaseToken?: () => string;
```

#### Returns

`string`

***

### now?

```ts
readonly now?: () => Date;
```

#### Returns

`Date`

***

### revisions

```ts
readonly revisions: Pick<ClayRevisionService, "assertAvailable" | "getIr" | "getMany">;
```

revision 读取/可用性校验（任务创建、领取时下发 IR）。

***

### sleep?

```ts
readonly sleep?: (ms: number) => Promise<void>;
```

#### Parameters

##### ms

`number`

#### Returns

`Promise`\<`void`\>

***

### store

```ts
readonly store: Pick<ClayRenderJobStore, "updateRevisionAssets" | "ensureFileRef" | "audit">;
```

revision 资产写入/引用/审计（与 render-job 共用实现）。
