# Interface: CreateAdminServicesOptions

完整组合根选项。

## Properties

### access

```ts
readonly access: FileAccessService;
```

媒体文件访问（下载 URL / 导入文件读取）。

***

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）。

#### Returns

`Date`

***

### importFile

```ts
readonly importFile: AdminImportFilePort;
```

导入文件读取端口（CSV）。

***

### inventoryRisk?

```ts
readonly inventoryRisk?: InventoryRiskReader;
```

库存风险只读读模型（inventory 模块；省略时管理台低库存/临期保持空占位）。

***

### items

```ts
readonly items: ItemService;
```

物品服务（唯一写入口）。

***

### jobs

```ts
readonly jobs: JobsService;
```

任务服务。

***

### media

```ts
readonly media: MediaService;
```

媒体门面（归档文件引用登记）。

***

### opsControlSocket?

```ts
readonly opsControlSocket?: string;
```

本机控制代理 Unix socket；缺省 `/run/guiwei-ops/control.sock`。

***

### opsHost?

```ts
readonly opsHost?: OpsHostPort;
```

宿主控制端口（测试注入）；省略时按 `opsControlSocket` 创建 Unix socket 代理客户端。

***

### pool

```ts
readonly pool: Pool;
```

连接池（Worker 导出任务读取归属）。

***

### quota

```ts
readonly quota: QuotaService;
```

媒体配额服务。

***

### store

```ts
readonly store: MediaStore;
```

媒体存储端口。

***

### taxonomy?

```ts
readonly taxonomy?: TaxonomyService;
```

分类/标签目录服务（导入按名称解析/自动创建；测试宿主可省略）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
