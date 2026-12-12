# Interface: CursorPage\<T\>

游标分页响应。

## Type Parameters

### T

`T`

## Properties

### hasMore

```ts
readonly hasMore: boolean;
```

是否还有下一页。

***

### items

```ts
readonly items: T[];
```

当前页条目。

***

### nextCursor

```ts
readonly nextCursor: string | null;
```

下一页游标；无更多时 null。

***

### total?

```ts
readonly total?: number;
```

总数（仅管理台/通知列表返回，仅展示用途）。
