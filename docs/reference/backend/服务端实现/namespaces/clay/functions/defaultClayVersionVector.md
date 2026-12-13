# Function: defaultClayVersionVector()

```ts
function defaultClayVersionVector(): {
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
};
```

共享默认版本向量（失败路径审计/错误结果）。

## Returns

### clayIrVersion

```ts
clayIrVersion: number;
```

IR 版本。

### compilerVersion

```ts
compilerVersion: string;
```

编译器版本。

### kitVersion

```ts
kitVersion: string;
```

Kit 版本。

### qualityProfile

```ts
qualityProfile: "standard";
```

质量档（Clay 固定 standard）。

### sandboxVersion

```ts
sandboxVersion: string;
```

沙箱版本。
