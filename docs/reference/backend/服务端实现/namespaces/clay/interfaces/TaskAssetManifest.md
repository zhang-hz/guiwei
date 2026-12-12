# Interface: TaskAssetManifest

任务资产 manifest（result JSONB）。

## Properties

### images

```ts
readonly images: readonly {
  fileId: string;
  height: number;
  sha256: string;
  view: "hero" | "front" | "right" | "back" | "left" | "thumb";
  width: number;
}[];
```

***

### renderedBy?

```ts
readonly renderedBy?: "client" | "server";
```

***

### rendererVersion

```ts
readonly rendererVersion: string;
```

***

### renderMs?

```ts
readonly renderMs?: number;
```

***

### versions?

```ts
readonly versions?: Readonly<Record<string, unknown>>;
```

***

### viewSetVersion?

```ts
readonly viewSetVersion?: string;
```
