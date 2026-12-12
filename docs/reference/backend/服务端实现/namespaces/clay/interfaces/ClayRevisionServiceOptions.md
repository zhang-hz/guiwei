# Interface: ClayRevisionServiceOptions

服务选项。

## Properties

### compiler

```ts
readonly compiler: ClayCompilePort;
```

编译端口（生产=独立子进程；测试=内存假实现）。

***

### urls?

```ts
readonly urls?: ClayAssetUrls;
```

资产 URL 生成器（缺省=API 路由约定）。
