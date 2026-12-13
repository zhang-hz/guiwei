# Class: ManualKillSwitch

可手动切换的 kill switch；测试与部署开关接入使用。

## Constructors

### Constructor

```ts
new ManualKillSwitch(): ManualKillSwitch;
```

#### Returns

`ManualKillSwitch`

## Methods

### isKilled()

```ts
isKilled(): boolean;
```

是否已打开。

#### Returns

`boolean`

***

### setKilled()

```ts
setKilled(killed: boolean): void;
```

设置开关状态。

#### Parameters

##### killed

`boolean`

为 `true` 时停止新的外发调用。

#### Returns

`void`
