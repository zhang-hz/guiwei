/**
 * P7 旅程骨架索引检查：把 `testing-and-quality.md` §3.2 的关键旅程与现有自动化覆盖/待补状态显式列出。
 *
 * 本检查不复制已有套件的业务断言：covered 旅程指向现有真实链路/E2E 套件（避免重复维护），
 * pending 旅程以**显式 SKIP + 原因 + 依赖**记录，P4d-3 页面/库存/导出等检查点提交后逐条转为
 * 真实 API + 双家庭夹具的端到端旅程；manual 旅程保留真机清单。
 *
 * 运行：`node tests/e2e/run.mjs --check p7-journeys`（不需要真实 API；真实 API 旅程由 `real-api` 检查承载）。
 */

import { JOURNEY_STATUS, P7_JOURNEYS } from '../journeys/catalog.mjs';

export const meta = {
  name: 'p7-journeys',
  title: 'P7 旅程骨架索引：covered/pending/manual 与依赖（不重复业务断言）',
  heavy: false,
};

export async function run({ mode, checker }) {
  if (mode !== 'dev') {
    checker.skip('P7 旅程骨架索引', '仅 dev 模式运行；preview 无后端会话，由 preview smoke/routes 覆盖守卫语义');
    return;
  }

  const ids = P7_JOURNEYS.map((journey) => journey.id);
  checker.check('P7 旅程目录完整且 id 唯一', new Set(ids).size === ids.length && ids.length >= 13, `journeys=${ids.length}`);
  checker.check(
    'P7 旅程状态均显式（covered/pending/manual）',
    P7_JOURNEYS.every((journey) => Object.values(JOURNEY_STATUS).includes(journey.status)),
  );

  for (const journey of P7_JOURNEYS) {
    if (journey.status === JOURNEY_STATUS.covered) {
      checker.skip(
        `P7/${journey.id}：${journey.title}`,
        `已由现有套件覆盖：${(journey.coveredBy ?? []).join('；')}。跨页 E2E 编排待 P4d-3 页面（inbox/trash/find/scan）提交后串成单条旅程。`,
      );
    } else if (journey.status === JOURNEY_STATUS.pending) {
      checker.skip(
        `P7/${journey.id}：${journey.title}`,
        `待补：${journey.reason ?? '页面/依赖未就绪'}`,
      );
    } else {
      checker.skip(`P7/${journey.id}：${journey.title}`, `人工/真机：${journey.reason ?? '见 L10 清单'}`);
    }
  }
}
