# Function: createApiDependencies()

```ts
function createApiDependencies(input: {
  admin?: AdminServices;
  auth: AuthService;
  clock?: () => Date;
  config: Config;
  containers: ContainerService;
  extensions?: readonly ApiExtension[];
  family: FamilyService;
  home: HomeService;
  inventory: InventoryService;
  items: ItemService;
  jobs: JobsService;
  labels: LabelsServices;
  logger: AppLogger;
  lots: LotService;
  notify?: NotifyServices;
  pool: Pool;
  rateLimiter?: FixedWindowRateLimiter;
  runs: RunsService;
  scenes: SceneService;
  sessionResolver: SessionResolver;
  spaces: SpaceService;
  sseConnections?: SseConnectionRegistry;
  taxonomy: TaxonomyService;
  uow: UnitOfWork;
}): ApiDependencies;
```

创建 API 依赖集合的默认实现（组合根与测试共用装配逻辑）。

## Parameters

### input

必须注入的配置、连接池、UoW、日志、服务、会话解析器与可选项。

#### admin?

`AdminServices`

管理/运维服务；省略表示该宿主未装配管理台。

#### auth

`AuthService`

#### clock?

() => `Date`

#### config

`Config`

#### containers

`ContainerService`

#### extensions?

readonly [`ApiExtension`](../type-aliases/ApiExtension.md)[]

#### family

`FamilyService`

#### home

`HomeService`

#### inventory

`InventoryService`

#### items

`ItemService`

#### jobs

`JobsService`

#### labels

[`LabelsServices`](../interfaces/LabelsServices.md)

#### logger

`AppLogger`

#### lots

`LotService`

#### notify?

`NotifyServices`

通知域服务；省略时由依赖工厂以 items 只读计数端口装配默认实现。

#### pool

`Pool`

#### rateLimiter?

[`FixedWindowRateLimiter`](../../plugins/rate-limit/classes/FixedWindowRateLimiter.md)

#### runs

`RunsService`

#### scenes

`SceneService`

#### sessionResolver

[`SessionResolver`](../interfaces/SessionResolver.md)

#### spaces

`SpaceService`

#### sseConnections?

[`SseConnectionRegistry`](../interfaces/SseConnectionRegistry.md)

#### taxonomy

`TaxonomyService`

#### uow

`UnitOfWork`

## Returns

[`ApiDependencies`](../interfaces/ApiDependencies.md)

完整依赖集合。
