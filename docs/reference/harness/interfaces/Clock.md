# Interface: Clock

可注入时钟；测试用固定时钟保证超时/熔断/预算是确定性的。

## Methods

### now()

```ts
now(): Date;
```

返回当前时刻（UTC）。

#### Returns

`Date`
