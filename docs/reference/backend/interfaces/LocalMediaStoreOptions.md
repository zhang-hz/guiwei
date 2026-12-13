# Interface: LocalMediaStoreOptions

本地磁盘 MediaStore 构造选项。

## Properties

### logger?

```ts
readonly logger?: AppLogger;
```

日志器（可选；磁盘水位告警使用）。

***

### now?

```ts
readonly now?: () => Date;
```

时钟注入（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### root

```ts
readonly root: string;
```

存储根目录（部署配置 `MEDIA_ROOT`）。
