/**
 * 上下文剪枝测试。
 *
 * 覆盖：工具级 retention（head/tail/headTail + 精确 omitted 计数）、会话级陈旧工具结果分级剪枝、
 * 策略校验与 CJK/emoji 码点安全。
 */
import { describe, expect, it } from 'vitest';

import type { LlmMessage } from '../contracts/call.js';
import {
  assertValidPrunePolicy,
  charLimitForRank,
  DEFAULT_TOOL_RESULT_PRUNE_POLICY,
  pruneContent,
  pruneStaleToolResults,
} from './prune.js';

describe('pruneContent（工具级 retention）', () => {
  it('none 模式不剪枝', () => {
    const content = '甲'.repeat(100);
    expect(pruneContent(content, { mode: 'none' })).toEqual({ text: content, omittedChars: 0, truncated: false });
  });

  it('head 模式保留开头并给出精确省略计数', () => {
    const content = 'a'.repeat(100);
    const pruned = pruneContent(content, { mode: 'head', maxChars: 20 });
    expect(pruned.truncated).toBe(true);
    expect(pruned.omittedChars).toBe(80);
    expect(pruned.text.startsWith('a'.repeat(20))).toBe(true);
    expect(pruned.text).toContain('[已省略 80 字符');
  });

  it('tail 模式保留结尾', () => {
    const content = `${'头'.repeat(90)}${'尾'.repeat(10)}`;
    const pruned = pruneContent(content, { mode: 'tail', maxChars: 10 });
    expect(pruned.omittedChars).toBe(90);
    expect(pruned.text.endsWith('尾'.repeat(10))).toBe(true);
  });

  it('headTail 分别保留开头与结尾', () => {
    const content = `${'A'.repeat(30)}${'B'.repeat(40)}${'C'.repeat(30)}`;
    const pruned = pruneContent(content, { mode: 'headTail', headChars: 5, tailChars: 3 });
    expect(pruned.omittedChars).toBe(92);
    expect(pruned.text.startsWith('AAAAA')).toBe(true);
    expect(pruned.text.endsWith('CCC')).toBe(true);
  });

  it('内容不超过上限时不截断（边界相等）', () => {
    const content = '中'.repeat(20);
    const pruned = pruneContent(content, { mode: 'head', maxChars: 20 });
    expect(pruned).toEqual({ text: content, omittedChars: 0, truncated: false });
  });

  it('按码点计数，不把 CJK/emoji 截成半个字符', () => {
    const content = '🧪'.repeat(10);
    const pruned = pruneContent(content, { mode: 'head', maxChars: 4 });
    expect(pruned.omittedChars).toBe(6);
    expect(pruned.text.startsWith('🧪🧪🧪🧪')).toBe(true);
  });

  it('上限为 0 时只保留省略标记', () => {
    const pruned = pruneContent('abcdef', { mode: 'head', maxChars: 0 });
    expect(pruned.omittedChars).toBe(6);
    expect(pruned.text).toContain('[已省略 6 字符');
  });
});

describe('pruneStaleToolResults（会话级陈旧剪枝）', () => {
  /** 构造指定字符数的工具消息。 */
  function toolMessage(length: number): LlmMessage {
    return { role: 'tool', toolCallId: 'call-1', content: 'x'.repeat(length) };
  }

  /** 大小超过默认阈值的工具消息不受裁剪。 */
  it('最近一条工具结果使用 recentChars 上限', () => {
    const messages = [toolMessage(9_000)];
    const pruned = pruneStaleToolResults(messages);
    expect(pruned[0]?.content.length).toBeLessThan(9_000);
    expect(pruned[0]?.content).toContain('[已省略');
  });

  it('按新旧名次应用 8192/4096/1024 默认阈值', () => {
    const messages = [toolMessage(5_000), toolMessage(5_000), toolMessage(5_000), toolMessage(300)];
    const pruned = pruneStaleToolResults(messages);
    const texts = pruned.map((message) => message.content);
    // 最近（索引 3）内容 300 字符，不裁剪。
    expect(texts[3]).not.toContain('已省略');
    // 名次 1（索引 2）上限 4096，被裁剪。
    expect(texts[2]).toContain('[已省略');
    // 名次 2（索引 1）仍属 mid 上限 4096。
    expect(texts[1]).toContain('[已省略');
    // 名次 3（索引 0）上限 1024，省略更多。
    expect(texts[0]).toContain('[已省略');
  });

  it('不修改非 tool 消息与输入数组', () => {
    const original: LlmMessage[] = [
      { role: 'assistant', content: 'y'.repeat(20_000) },
      toolMessage(20_000),
    ];
    const pruned = pruneStaleToolResults(original);
    expect(pruned[0]).toBe(original[0]);
    expect(original[1]?.content).toHaveLength(20_000);
  });

  it('支持自定义策略与名次计算', () => {
    const policy = { recentChars: 100, recentCount: 1, midChars: 50, midCount: 1, oldChars: 10 };
    expect(charLimitForRank(0, policy)).toBe(100);
    expect(charLimitForRank(1, policy)).toBe(50);
    expect(charLimitForRank(5, policy)).toBe(10);
    const pruned = pruneStaleToolResults([toolMessage(80), toolMessage(120)], policy);
    expect(pruned[1]?.content).toContain('[已省略');
    expect(pruned[0]?.content).toContain('[已省略');
  });
});

describe('assertValidPrunePolicy', () => {
  it('拒绝负值、非法条数与倒置阈值', () => {
    expect(() => assertValidPrunePolicy({ ...DEFAULT_TOOL_RESULT_PRUNE_POLICY, recentCount: 0 })).toThrow(
      /recentCount 必须 ≥ 1/,
    );
    expect(() =>
      assertValidPrunePolicy({ recentChars: 10, recentCount: 1, midChars: 20, midCount: 1, oldChars: 5 }),
    ).toThrow(/recentChars ≥ midChars/);
    expect(() =>
      assertValidPrunePolicy({ recentChars: 10, recentCount: 1, midChars: 10, midCount: 1, oldChars: 10.5 }),
    ).toThrow(/非负整数/);
  });
});
