# Interface: ManifestDigestInput

参与 `manifestDigest` 的字段集合（不含 exportedAt 与自身）。

## Properties

### assets

```ts
readonly assets: readonly {
  digest: string;
  mime: string;
  sizeBytes: number;
}[];
```

***

### formatVersion

```ts
readonly formatVersion: number;
```

***

### models

```ts
readonly models: readonly {
  currentRevision: {
     assets: {
        digest: string;
        mime: string;
        ordinal: number;
        role:   | "preview_hero"
           | "preview_front"
           | "preview_right"
           | "preview_back"
           | "preview_left"
           | "cover"
           | "evidence"
           | "ir";
        sizeBytes: number;
     }[];
     contentDigest: string;
     evaluation: Record<string, unknown>;
     irAssetDigest: string;
     measurements: Record<string, unknown>;
     runtimeProfile: string;
     versionVector: Record<string, unknown>;
  };
  id: string;
  metadata: {
     category: string | null;
     coverAssetDigest: string | null;
     description: string | null;
     name: string;
     tags: string[];
  };
  publishedAt: string;
}[];
```

***

### runtimeProfile

```ts
readonly runtimeProfile: string;
```
