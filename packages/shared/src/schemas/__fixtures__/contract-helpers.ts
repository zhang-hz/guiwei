/**
 * 契约测试辅助函数。
 *
 * 用途：断言 DTO schema 的字段集合与 data-and-api 逐项一致（多字段/缺字段都要暴露），
 * 并统一解析正例与拒绝非法样例的写法。
 * 约束：仅测试消费（`tsconfig` 与构建排除本目录）。
 */
import { expect } from 'vitest';
import type { z } from 'zod';

/** 具备 `.shape` 的 Zod 对象类型（响应/请求 DTO 均为对象 schema）。 */
export interface ObjectSchemaLike {
  readonly shape: Readonly<Record<string, z.ZodType>>;
}

/**
 * 断言 schema 顶层字段集合与文档字段列表一致（顺序无关）。
 *
 * @param schema 对象 schema。
 * @param expected 文档中列出的字段名（data-and-api 代码块逐项抄录）。
 */
export function expectShapeKeys(
  schema: ObjectSchemaLike,
  expected: readonly string[],
): void {
  expect(Object.keys(schema.shape).sort()).toEqual([...expected].sort());
}

/**
 * 解析正例并返回输出。
 *
 * @param schema 任意 schema。
 * @param sample 合法样例。
 * @returns 解析后的输出。
 */
export function parseSample<T extends z.ZodType>(schema: T, sample: unknown): z.output<T> {
  return schema.parse(sample);
}

/**
 * 断言一组样例全部被 schema 拒绝。
 *
 * @param schema 任意 schema。
 * @param samples 非法样例。
 */
export function expectRejects(schema: z.ZodType, samples: readonly unknown[]): void {
  for (const sample of samples) {
    expect(schema.safeParse(sample).success).toBe(false);
  }
}
