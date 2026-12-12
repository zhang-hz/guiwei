# Interface: ApiDependencies

API 依赖集合。

## Properties

### admin?

```ts
readonly admin?: AdminServices;
```

管理/运维服务（未装配时管理端点为 503 NOT_READY）。

***

### auth

```ts
readonly auth: AuthService;
```

认证服务。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### config

```ts
readonly config: Config;
```

部署配置（只读）。

***

### containers

```ts
readonly containers: ContainerService;
```

容器服务（格位/收纳盒）。

***

### extensions?

```ts
readonly extensions?: readonly ApiExtension[];
```

测试扩展路由（生产为空）。

***

### family

```ts
readonly family: FamilyService;
```

家庭服务。

***

### home

```ts
readonly home: HomeService;
```

首页聚合服务。

***

### inventory

```ts
readonly inventory: InventoryService;
```

库存服务（原子操作/阈值/流水）。

***

### items

```ts
readonly items: ItemService;
```

物品域服务。

***

### jobs

```ts
readonly jobs: JobsService;
```

任务服务。

***

### labels

```ts
readonly labels: LabelsServices;
```

标签域服务包（码/模板/记录/渲染端口）。

***

### logger

```ts
readonly logger: AppLogger;
```

结构化日志器（同时作为 Fastify 的 logger 实例）。

***

### lots

```ts
readonly lots: LotService;
```

批次服务（CRUD/FEFO）。

***

### notify

```ts
readonly notify: NotifyServices;
```

通知域服务（列表/已读/提醒规则；未注入时由依赖工厂按 items 计数端口装配）。

***

### pool

```ts
readonly pool: Pool;
```

数据库连接池。

***

### rateLimiter

```ts
readonly rateLimiter: FixedWindowRateLimiter;
```

单进程限流器（写接口/搜索等端点按 §6.7 使用）。

***

### runs

```ts
readonly runs: RunsService;
```

Run 服务。

***

### scenes

```ts
readonly scenes: SceneService;
```

场景服务（ETag/位置树/柜内分组）。

***

### sessionResolver

```ts
readonly sessionResolver: SessionResolver;
```

会话解析器。

***

### spaces

```ts
readonly spaces: SpaceService;
```

空间域服务（房间/柜体/结构）。

***

### sseConnections

```ts
readonly sseConnections: SseConnectionRegistry;
```

SSE 连接登记器。

***

### taxonomy

```ts
readonly taxonomy: TaxonomyService;
```

分类/标签目录服务（系统分类只读 + 家庭分类/标签 CRUD）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
