/**
 * 供应链扫描入口的纯函数与接线测试。
 *
 * 职责：验证 pnpm audit JSON 解析/阻断阈值、registry 前置识别、镜像 digest 固定校验，
 * 以及 release 适配器确实把扫描段放在构建之前；同时用仓库真实 compose/Dockerfile
 * 断言外部镜像均以 digest 固定。
 *
 * 边界：不执行 pnpm audit、不联网、不调用扫描器、不构建镜像。
 *
 * 依赖方向：Node 内置模块 + vitest + scripts/security/scan.mjs；不导入业务源码。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// @ts-expect-error 扫描器是无类型声明的 .mjs，测试以运行时导出契约为准
import * as scan from '../../scripts/security/scan.mjs';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('pnpm audit 解析与阈值', () => {
  it('HIGH/CRITICAL 阻断，低危只记录', () => {
    const report = scan.parseAuditReport(
      JSON.stringify({
        advisories: {
          '1': { module_name: 'left-pad', severity: 'high', title: 'x', vulnerable_versions: '<1.0.0', url: 'u' },
          '2': { module_name: 'low-pkg', severity: 'low', title: 'y', vulnerable_versions: '<2', url: 'u' },
        },
        metadata: { dependencies: 10 },
      }),
    );
    const evaluated = scan.evaluateAuditReport(report);
    expect(evaluated.status).toBe('findings');
    expect(evaluated.blocking).toBe(1);
    expect(evaluated.counts.high).toBe(1);
    expect(evaluated.counts.low).toBe(1);
    expect(report.metadata.dependencies).toBe(10);
  });

  it('无告警时通过', () => {
    const evaluated = scan.evaluateAuditReport(scan.parseAuditReport('{"advisories":{},"metadata":{}}'));
    expect(evaluated.status).toBe('pass');
    expect(evaluated.blocking).toBe(0);
  });

  it('识别 registry 不可达前置', () => {
    expect(scan.detectAuditPrecondition('', 'ERR_PNPM_META_FETCH_FAIL')).toContain('registry');
    expect(scan.detectAuditPrecondition('', 'ENOTFOUND registry.npmjs.org')).toContain('registry');
    expect(scan.detectAuditPrecondition('', '{"advisories":{}}')).toBeNull();
  });
});

describe('镜像固定与扫描接线', () => {
  it('仓库外部镜像全部 digest 固定（含 ARG 间接 FROM）', () => {
    const violations = scan.assertPinnedImages(scan.readImageSourceFiles());
    expect(violations).toEqual([]);
  });

  it('未固定 digest 的 compose/Dockerfile 被识别', () => {
    const violations = scan.assertPinnedImages([
      { path: 'x.yml', text: 'services:\n  a:\n    image: nginx:1.27\n' },
      { path: 'Dockerfile', text: 'ARG BASE=node:24\nFROM ${BASE} AS base\n' },
    ]);
    expect(violations.map((entry: { image: string }) => entry.image)).toEqual(['nginx:1.27', 'FROM node:24']);
  });

  it('release 适配器在构建前执行依赖/镜像来源扫描', async () => {
    // @ts-expect-error 适配器是无类型声明的 .mjs，测试以运行时导出契约为准
    const module = await import('../../scripts/ci/adapters/release.mjs');
    const plan = module.default.buildPlan({ profile: 'release', runId: '20260101T000000Z-abcdef' });
    expect(plan.skipReason).toBeUndefined();
    expect(plan.steps.length).toBeGreaterThanOrEqual(3);
    expect(plan.steps[0].label).toContain('扫描');
    expect(plan.steps[0].args.join(' ')).toContain('scripts/security/scan.mjs');
    expect(plan.steps[0].args.join(' ')).toContain('--deps');
    expect(plan.steps[0].args.join(' ')).toContain('--static');
    expect(plan.steps[0].args.join(' ')).toContain('.artifacts/ci/20260101T000000Z-abcdef/security-scan.json');
    expect(plan.steps[0].args.join(' ')).not.toContain('--image');
  });
});

describe('扫描报告不写入敏感内容', () => {
  it('扫描脚本源码不读取 secrets/环境凭据', () => {
    const source = readFileSync(join(REPO_ROOT, 'scripts/security/scan.mjs'), 'utf8');
    expect(source).not.toMatch(/SECRETS_DIR|secrets\//u);
    expect(source).not.toMatch(/process\.env\.(?:TOKEN|PASSWORD|SECRET|API_KEY)/u);
  });
});


describe('镜像漏洞扫描', () => {
  it('解析 trivy 报告并按 HIGH/CRITICAL 阻断', () => {
    const parsed = scan.parseTrivyReport(
      JSON.stringify({
        Results: [
          {
            Vulnerabilities: [
              { VulnerabilityID: 'CVE-1', PkgName: 'openssl', Severity: 'HIGH', Title: 'x' },
              { VulnerabilityID: 'CVE-2', PkgName: 'zlib', Severity: 'MEDIUM', Title: 'y' },
            ],
          },
        ],
      }),
    );
    const evaluated = scan.evaluateImageScan(parsed);
    expect(evaluated.status).toBe('findings');
    expect(evaluated.blocking).toBe(1);
    expect(evaluated.counts.high).toBe(1);
    expect(evaluated.counts.medium).toBe(1);
  });

  it('解析 grype 报告并识别通过', () => {
    const parsed = scan.parseGrypeReport(
      JSON.stringify({ matches: [{ vulnerability: { id: 'GHSA-1', severity: 'High' }, artifact: { name: 'pkg' } }] }),
    );
    expect(scan.evaluateImageScan(parsed)).toMatchObject({ status: 'findings', blocking: 1 });
    expect(scan.evaluateImageScan(scan.parseGrypeReport('{"matches":[]}'))).toMatchObject({
      status: 'pass',
      blocking: 0,
    });
  });

  it('扫描器缺失时记录 unavailable 缺口而非通过', () => {
    const result = scan.runImageScan(['guiwei/api:v1'], {
      probe: () => ({ status: 1, stdout: '' }),
    });
    expect(result.status).toBe('unavailable');
    expect(result.images.every((entry: { status: string }) => entry.status === 'unavailable')).toBe(true);
  });

  it('扫描器真实调用按结果汇总，错误不伪造通过', () => {
    const probe = () => ({ status: 0, stdout: 'trivy 0.60.0\n' });
    const passSpawn = () => ({
      status: 0,
      stdout: JSON.stringify({ Results: [] }),
      stderr: '',
    });
    const pass = scan.runImageScan(['guiwei/api:v1', 'guiwei/api:v1'], { probe, spawn: passSpawn });
    expect(pass.status).toBe('pass');
    expect(pass.images).toHaveLength(1);

    const findingsSpawn = () => ({
      status: 0,
      stdout: JSON.stringify({
        Results: [{ Vulnerabilities: [{ VulnerabilityID: 'CVE-9', PkgName: 'p', Severity: 'CRITICAL' }] }],
      }),
      stderr: '',
    });
    const findings = scan.runImageScan(['guiwei/api:v1'], { probe, spawn: findingsSpawn });
    expect(findings.status).toBe('findings');
    expect(findings.blocking).toBe(1);

    const errorSpawn = () => ({ status: 2, stdout: '', stderr: 'permission denied', error: null });
    const errored = scan.runImageScan(['guiwei/api:v1'], { probe, spawn: errorSpawn });
    expect(errored.status).toBe('error');
  });

  it('从 release-build 指针解析 build-info 镜像并拒绝越界路径', () => {
    const directory = mkdtempSync(join(REPO_ROOT, '.artifacts', 'scan-test-'));
    try {
      const buildInfoPath = join(directory, 'build-info.json');
      writeFileSync(
        buildInfoPath,
        JSON.stringify({
          images: {
            app: { api: { image: 'guiwei/api:v1' }, worker: { image: 'guiwei/worker:v1' } },
            renderer: { image: { image: 'guiwei/renderer:v1' } },
          },
        }),
        'utf8',
      );
      const pointerPath = join(directory, 'release-build.json');
      writeFileSync(
        pointerPath,
        JSON.stringify({ buildInfo: buildInfoPath.replace(`${REPO_ROOT}/`, '') }),
        'utf8',
      );
      expect(scan.resolveImagesFrom(pointerPath)).toEqual([
        'guiwei/api:v1',
        'guiwei/worker:v1',
        'guiwei/renderer:v1',
      ]);
      expect(() => scan.resolveImagesFrom('../../etc/passwd')).toThrow(/越界/u);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('--images-from 无法解析时以 precondition 退出并写缺口', async () => {
    const reportPath = join(REPO_ROOT, '.artifacts', 'ci', 'scan-wiring-test', 'image-scan.json');
    mkdirSync(join(REPO_ROOT, '.artifacts', 'ci', 'scan-wiring-test'), { recursive: true });
    try {
      const code = await scan.main([
        '--images-from',
        '.artifacts/ci/scan-wiring-test/missing.json',
        '--report',
        reportPath,
      ]);
      expect(code).toBe(4);
      const report = JSON.parse(readFileSync(reportPath, 'utf8'));
      expect(report.imageScan.status).toBe('precondition-unmet');
      expect(report.gaps.length).toBeGreaterThan(0);
    } finally {
      rmSync(join(REPO_ROOT, '.artifacts', 'ci', 'scan-wiring-test'), {
        recursive: true,
        force: true,
      });
    }
  });
});
