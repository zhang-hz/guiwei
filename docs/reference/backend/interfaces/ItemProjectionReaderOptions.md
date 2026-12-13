# Interface: ItemProjectionReaderOptions

投影读取器选项。

## Properties

### db

```ts
readonly db: Queryable;
```

数据库/UoW（只用 `pool` 只读查询）。

***

### location

```ts
readonly location: ItemLocationReader;
```

位置读取端口（spaces 模块实现）。

***

### memberId?

```ts
readonly memberId?: string;
```

可选成员 id：配置后投影 `favorite` 为该成员的收藏状态；未配置时 `favorite` 为家庭内
任一成员收藏的家庭级聚合（Worker 索引快照语义）。

***

### photoUrl?

```ts
readonly photoUrl?: (fileId: string) => string;
```

照片 URL 生成（默认 `/api/v1/media/<fileId>/content`）。

#### Parameters

##### fileId

`string`

#### Returns

`string`
