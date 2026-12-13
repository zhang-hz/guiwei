/**
 * 模型库纯函数单元测试：内容摘要规范化、资产清单校验、视图派生与批次状态重算。
 *
 * 覆盖不变量：内容身份确定性（§3.3/§7.2）、资产清单完整性（§3.8）、发布所需 hero（§11.3）、
 * 目录预览排序（§5.2）、批次状态汇总（§4.2）。纯函数测试不触碰数据库。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  assertAssetInventory,
  canonicalJsonText,
  computeRevisionContentDigest,
  computeBatchStatus,
  configureModelAssetBaseUrl,
  hasHeroPreview,
  isModelAssetDigest,
  modelAssetUrl,
  previewsFromAssets,
  resolvableAssetShas,
} from './content.js';
import type { ModelRevisionAsset } from '@guiwei/shared';

/** 构造合法资产项。 */
function asset(
  role: ModelRevisionAsset['role'],
  digestHex: string,
  overrides: Partial<ModelRevisionAsset> = {},
): ModelRevisionAsset {
  return {
    digest: `sha256:${digestHex.repeat(64).slice(0, 64)}`,
    role,
    ordinal: 0,
    sizeBytes: 1024,
    mime: 'image/webp',
    ...overrides,
  };
}

/** 构造合法资产清单（含 ir 与 hero）。 */
function validAssets(): ModelRevisionAsset[] {
  return [
    asset('ir', 'a', { mime: 'application/json' }),
    asset('preview_hero', 'b'),
    asset('preview_front', 'c'),
  ];
}

afterEach(() => {
  configureModelAssetBaseUrl(undefined);
});

describe('canonicalJsonText', () => {
  it('对象键按 jsonb 顺序（先长度后字节序）输出', () => {
    expect(canonicalJsonText({ bb: 2, a: 1 })).toBe('{"a":1,"bb":2}');
    expect(canonicalJsonText({ formatVersion: 1, format: 'x' })).toBe(
      '{"format":"x","formatVersion":1}',
    );
  });

  it('数组保持顺序，数字使用最短往返表示', () => {
    expect(canonicalJsonText([3, 1.5, 2])).toBe('[3,1.5,2]');
  });
});

describe('computeRevisionContentDigest', () => {
  const base = {
    runtimeProfile: 'clay-runtime/4',
    sourceDigest: null,
    irAssetDigest: validAssets()[0]!.digest,
    assets: validAssets(),
    versionVector: { ir: '2', kit: '1.4.0' },
  };

  it('同一内容得到同一摘要（确定性）', () => {
    const first = computeRevisionContentDigest(base);
    const second = computeRevisionContentDigest({ ...base, assets: [...base.assets].reverse() });
    expect(first).toBe(second);
    expect(isModelAssetDigest(first)).toBe(true);
  });

  it('内容字段变化产生新摘要', () => {
    const digest = computeRevisionContentDigest(base);
    expect(computeRevisionContentDigest({ ...base, runtimeProfile: 'clay-runtime/5' })).not.toBe(digest);
    expect(computeRevisionContentDigest({ ...base, sourceDigest: `sha256:${'d'.repeat(64)}` })).not.toBe(
      digest,
    );
    expect(computeRevisionContentDigest({ ...base, versionVector: { ir: '3' } })).not.toBe(digest);
  });

  it('资产清单非法时拒绝计算', () => {
    expect(() =>
      computeRevisionContentDigest({ ...base, assets: [asset('preview_hero', 'b')] }),
    ).toThrowError(/ir/);
  });
});

describe('assertAssetInventory', () => {
  it('合法清单通过', () => {
    expect(() => assertAssetInventory(validAssets()[0]!.digest, validAssets())).not.toThrow();
  });

  it('空清单、缺 ir、ir 不一致、重复项均拒绝', () => {
    expect(() => assertAssetInventory(validAssets()[0]!.digest, [])).toThrow();
    expect(() =>
      assertAssetInventory(validAssets()[0]!.digest, [asset('preview_hero', 'b')]),
    ).toThrow();
    expect(() =>
      assertAssetInventory(`sha256:${'e'.repeat(64)}`, validAssets()),
    ).toThrow();
    const duplicated = [validAssets()[0]!, validAssets()[0]!];
    expect(() => assertAssetInventory(validAssets()[0]!.digest, duplicated)).toThrow();
  });

  it('未知角色与非 sha256 摘要拒绝', () => {
    expect(() =>
      assertAssetInventory(validAssets()[0]!.digest, [
        ...validAssets(),
        { ...asset('preview_back', 'f'), role: 'unknown' as never },
      ]),
    ).toThrow();
    expect(() =>
      assertAssetInventory(validAssets()[0]!.digest, [
        ...validAssets(),
        { ...asset('evidence', 'f'), digest: 'sha256:nothex' },
      ]),
    ).toThrow();
  });
});

describe('资产派生', () => {
  it('hero 判定与可解析摘要排除 IR', () => {
    const assets = validAssets();
    expect(hasHeroPreview(assets)).toBe(true);
    expect(hasHeroPreview([assets[0]!])).toBe(false);
    expect(resolvableAssetShas(assets)).toHaveLength(2);
    expect(resolvableAssetShas(assets)).not.toContain(assets[0]!.digest.slice(7));
  });

  it('预览按 hero/front/right/back/left 顺序输出', () => {
    const previews = previewsFromAssets([
      asset('preview_back', 'd'),
      asset('preview_hero', 'b'),
      asset('preview_front', 'c'),
    ]);
    expect(previews.map((preview) => preview.view)).toEqual(['hero', 'front', 'back']);
    expect(previews[0]!.contentUrl).toBe(modelAssetUrl(`sha256:${'b'.repeat(64)}`));
  });
});

describe('modelAssetUrl', () => {
  const digestHex = 'b'.repeat(64);

  it('未配置公开基址时保持同源私有路径', () => {
    expect(modelAssetUrl(`sha256:${digestHex}`)).toBe(`/api/v1/model-assets/${digestHex}`);
    // 裸十六进制摘要与带前缀摘要生成同一地址。
    expect(modelAssetUrl(digestHex)).toBe(`/api/v1/model-assets/${digestHex}`);
  });

  it('配置公开基址后生成 CDN 能力 URL，并归一化尾部斜杠', () => {
    configureModelAssetBaseUrl('https://cdn.example.test/');
    expect(modelAssetUrl(`sha256:${digestHex}`)).toBe(
      `https://cdn.example.test/api/v1/cdn/model-assets/${digestHex}`,
    );
  });

  it('配置影响预览派生 DTO，恢复空配置后回到同源路径', () => {
    const assets = [asset('preview_hero', 'b'), asset('ir', 'a', { mime: 'application/json' })];
    configureModelAssetBaseUrl('https://cdn.example.test');
    expect(previewsFromAssets(assets)[0]!.contentUrl).toBe(
      `https://cdn.example.test/api/v1/cdn/model-assets/${digestHex}`,
    );
    configureModelAssetBaseUrl();
    expect(previewsFromAssets(assets)[0]!.contentUrl).toBe(
      `/api/v1/model-assets/${digestHex}`,
    );
  });
});

describe('computeBatchStatus', () => {
  it('全部终结且无失败为 done；有失败为 failed', () => {
    expect(computeBatchStatus(['done', 'done'], 'running')).toBe('done');
    expect(computeBatchStatus(['done', 'failed'], 'running')).toBe('failed');
    expect(computeBatchStatus(['done', 'cancelled'], 'running')).toBe('done');
  });

  it('存在未终结 target 时为 running；空批次保持 open', () => {
    expect(computeBatchStatus(['done', 'queued'], 'open')).toBe('running');
    expect(computeBatchStatus([], 'open')).toBe('open');
  });

  it('取消是单向终态', () => {
    expect(computeBatchStatus(['done'], 'cancelled')).toBe('cancelled');
  });
});
