# Interface: ClayCompileStats

编译统计（与 revision 的统计列对应）。

## Properties

### bbox?

```ts
readonly bbox?: {
  max: readonly [number, number, number];
  min: readonly [number, number, number];
  size: readonly [number, number, number];
};
```

包围盒（cm）。

#### max

```ts
readonly max: readonly [number, number, number];
```

#### min

```ts
readonly min: readonly [number, number, number];
```

#### size

```ts
readonly size: readonly [number, number, number];
```

***

### colorLevels?

```ts
readonly colorLevels?: number;
```

明度层级数。

***

### colors?

```ts
readonly colors?: readonly string[];
```

使用的颜色集合。

***

### irBytes?

```ts
readonly irBytes?: number;
```

IR canonical JSON 字节数。

***

### nodes

```ts
readonly nodes: number;
```

节点数（含 group）。

***

### parts

```ts
readonly parts: number;
```

部件数（非 group）。

***

### sourceBytes?

```ts
readonly sourceBytes?: number;
```

源码字节数。

***

### triangles

```ts
readonly triangles: number;
```

三角面数。
