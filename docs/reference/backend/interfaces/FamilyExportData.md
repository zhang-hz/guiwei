# Interface: FamilyExportData

家庭导出内容（只读投影；不含照片字节）。

## Properties

### cabinets

```ts
readonly cabinets: readonly Readonly<Record<string, unknown>>[];
```

***

### containers

```ts
readonly containers: readonly Readonly<Record<string, unknown>>[];
```

***

### family

```ts
readonly family: {
  id: string;
  name: string;
  timezone: string;
};
```

#### id

```ts
readonly id: string;
```

#### name

```ts
readonly name: string;
```

#### timezone

```ts
readonly timezone: string;
```

***

### items

```ts
readonly items: readonly Readonly<Record<string, unknown>>[];
```

***

### rooms

```ts
readonly rooms: readonly Readonly<Record<string, unknown>>[];
```
