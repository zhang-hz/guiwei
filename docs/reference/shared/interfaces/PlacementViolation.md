# Interface: PlacementViolation

叠放坐标违规项；`path` 指向输入下标路径，服务端映射 422 `PLACEMENT_INVALID`。

## Properties

### code

```ts
readonly code: "PLACEMENT_INVALID";
```

稳定错误码；叠放坐标问题固定为 `PLACEMENT_INVALID`。

***

### message

```ts
readonly message: string;
```

中文说明。

***

### path

```ts
readonly path: string;
```

字段路径，例如 `containers[2].units`。
