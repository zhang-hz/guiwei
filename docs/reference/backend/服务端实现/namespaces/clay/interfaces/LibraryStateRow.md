# Interface: LibraryStateRow

`library_state` 单例行。

## Properties

### active\_runtime\_profile

```ts
readonly active_runtime_profile: string;
```

当前 RuntimeProfile。

***

### catalog\_version

```ts
readonly catalog_version: number;
```

目录版本号（ETag/缓存失效）。

***

### current\_release\_digest

```ts
readonly current_release_digest: string | null;
```

最近成功导入发行物摘要提示。

***

### id

```ts
readonly id: number;
```

固定单例 id（=1）。

***

### updated\_at

```ts
readonly updated_at: Date;
```

最近一次环境级状态变更时间。
