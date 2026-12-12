# Class: ConfigError

配置校验错误：聚合所有问题项，只包含键路径与原因，不包含环境变量值。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ConfigError(issues: readonly string[]): ConfigError;
```

#### Parameters

##### issues

readonly `string`[]

配置问题列表（已脱敏，不含任何值）。

#### Returns

`ConfigError`

#### Overrides

`Error.constructor`

## Properties

### issues

```ts
readonly issues: readonly string[];
```

供日志/CLI 展示的问题列表（键路径: 原因）。
