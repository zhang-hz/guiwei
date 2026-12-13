/**
 * 开发预览数据源的测试延迟。
 *
 * 仅 `?slow=1` 时由 dev-preview 使用，让截图/E2E 能稳定看到 PageState 的 loading 骨架；
 * 生产构建不包含 dev-preview 模块，因此不会把延迟带进产品运行时。
 */
export function withSlowPreview<T>(value: T, delayMs: number): T {
  if (typeof value === "function") {
    const fn = value as (...args: unknown[]) => unknown;
    return (async (...args: unknown[]) => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return fn(...args);
    }) as unknown as T;
  }
  if (value && typeof value === "object") {
    return new Proxy(value as object, {
      get(target, property, receiver) {
        return withSlowPreview(Reflect.get(target, property, receiver), delayMs);
      },
    }) as T;
  }
  return value;
}
