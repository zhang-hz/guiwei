# Interface: ItemLocationSnapshot

物品位置快照（由 spaces 模块的位置端口返回）。

## Properties

### cabinetId

```ts
cabinetId: string | null;
```

柜体 id。

***

### cabinetName

```ts
cabinetName: string | null;
```

柜体名称。

***

### cellKey

```ts
cellKey: string | null;
```

格位 key。

***

### containerId

```ts
containerId: string | null;
```

容器 id。

***

### pathText

```ts
pathText: string;
```

完整中文位置路径（如「书房 · 抽屉柜 · 第 2 层 · 文件盒」）；待归位时返回「待归位」。

***

### roomId

```ts
roomId: string | null;
```

房间 id。

***

### roomName

```ts
roomName: string | null;
```

房间名称。
