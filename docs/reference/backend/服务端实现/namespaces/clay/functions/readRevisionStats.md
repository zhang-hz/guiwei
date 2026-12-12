# Function: readRevisionStats()

```ts
function readRevisionStats(row: ClayRevisionRow): {
  irBytes?: number;
  nodes: number;
  parts: number;
  sourceBytes?: number;
  triangles: number;
};
```

把数据库行映射为 revision 统计。

## Parameters

### row

[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)

## Returns

### irBytes?

```ts
irBytes?: number;
```

IR 序列化字节数。

### nodes

```ts
nodes: number;
```

节点数（含 group）。

### parts

```ts
parts: number;
```

部件数（非 group 节点）。

### sourceBytes?

```ts
sourceBytes?: number;
```

源码字节数（仅 revision 记录；IR 本身不含）。

### triangles

```ts
triangles: number;
```

三角面数（编译期测算，渲染前复核）。
