# Interface: RevisionContentIdentityInput

revision 内容身份的计算输入（登记环境提交）。

## Properties

### assets

```ts
readonly assets: readonly {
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
```

资产清单。

***

### irAssetDigest

```ts
readonly irAssetDigest: string;
```

运行 IR 资产摘要。

***

### runtimeProfile

```ts
readonly runtimeProfile: string;
```

内容所属 RuntimeProfile。

***

### sourceDigest

```ts
readonly sourceDigest: string | null;
```

创作 Source 规范化摘要；导入环境/不可重编译为 null。

***

### versionVector

```ts
readonly versionVector: Readonly<Record<string, unknown>>;
```

版本向量。
