/**
 * 模型库生成适配纯函数单元测试：内容链 Run 绑定读取。
 *
 * 覆盖：模型库标记完整/缺失/结构非法/legacy Run 的读取结果。
 * 边界：纯函数，不访问数据库/端口。
 */
import { describe, expect, it } from 'vitest';

import { readModelLibraryRunBinding } from './generation-model-library.js';

describe('readModelLibraryRunBinding', () => {
  it('读取完整绑定', () => {
    const binding = readModelLibraryRunBinding({
      mode: 'create',
      modelLibrary: { modelRunId: 'run-1', targetId: 'target-1', modelId: 'model-1' },
    });
    expect(binding).toEqual({ modelRunId: 'run-1', targetId: 'target-1', modelId: 'model-1' });
  });

  it('legacy 内容链 Run 无标记时返回 null', () => {
    expect(readModelLibraryRunBinding({ mode: 'create' })).toBeNull();
    expect(readModelLibraryRunBinding(null)).toBeNull();
    expect(readModelLibraryRunBinding('raw')).toBeNull();
  });

  it('标记结构非法时返回 null（不猜测身份）', () => {
    expect(readModelLibraryRunBinding({ modelLibrary: {} })).toBeNull();
    expect(
      readModelLibraryRunBinding({ modelLibrary: { modelRunId: 1, targetId: 't', modelId: 'm' } }),
    ).toBeNull();
    expect(readModelLibraryRunBinding({ modelLibrary: [] })).toBeNull();
  });
});
