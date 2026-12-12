# Interface: QuotaServiceOptions

配额服务构造选项。

## Properties

### logger?

```ts
readonly logger?: AppLogger;
```

日志器（水位告警）。

***

### quotaBytes

```ts
readonly quotaBytes: number;
```

家庭配额（字节）。

***

### store

```ts
readonly store: MediaStore;
```

存储端口（磁盘水位）。
