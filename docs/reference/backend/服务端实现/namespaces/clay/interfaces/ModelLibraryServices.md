# Interface: ModelLibraryServices

模型库服务集合。

## Properties

### catalog

```ts
readonly catalog: ModelLibraryCatalogService;
```

目录/详情/revision 列表/引用/环境读视图。

***

### models

```ts
readonly models: ModelLibraryModelService;
```

Model/Revision 命令与端口回调。

***

### profile

```ts
readonly profile: ModelLibraryProfileService;
```

RuntimeProfile：preflight 与原子 cutover。

***

### release

```ts
readonly release: ModelLibraryReleaseService;
```

发行链：导出、导入 dry-run/apply、导入资产暂存与发行链状态。

***

### workbench

```ts
readonly workbench: ModelLibraryWorkbenchService;
```

target/batch/run 工作台命令与查询。
