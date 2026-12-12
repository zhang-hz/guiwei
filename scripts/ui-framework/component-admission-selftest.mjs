#!/usr/bin/env node
/**
 * 组件准入规则自检夹具（`ui-framework-check --selftest` 使用）。
 *
 * 职责：用内存夹具验证 REG-06…REG-13 的命中与放行：未登记新增、未审批/无评审引用、
 * 作者自审/批准角色不符/裁决不符、单消费视觉 canonical、同角色冲突、冻结消费、
 * 领域组合越界、迁移闭环缺失；防止规则退化成空扫描或误伤合法记录。
 *
 * 边界：不含真实 IO、不读仓库文件、不判断组件视觉实现；夹具只构造最小记录与文本。
 *
 * 依赖方向：只依赖 `component-admission.mjs` 的纯校验函数与 Node 内置能力；禁止依赖
 * 业务源码、React 或 CI 入口。
 *
 * 关键不变量：
 * - 每条规则至少有一个「命中」夹具与一个「放行/不误伤」夹具；
 * - 夹具的评审文档同时覆盖机器头合法、自审、批准角色与裁决不符四种情况；
 * - 自检失败必须由调用方（`--selftest`）以非零退出码暴露，不得被基线冻结掩盖。
 */

import {
  validateAdmissionCoverage,
  validateAdmissionMetadata,
  validateAdmissionReviews,
  validateConsumptionFreeze,
  validateDomainCompositions,
  validateMigrationClosure,
  validateRoleCollisions,
  validateSingleConsumerVisual,
} from "./component-admission.mjs";

/**
 * 自检：用内存夹具验证准入规则命中与放行（供 `ui-framework-check --selftest` 调用）。
 *
 * @returns {{passed: number, failed: Array<{case: string, detail: string}>}} 自检结果。
 */
export function selftestComponentAdmission() {
  const failed = [];
  let passed = 0;
  /** 断言某规则数量。 */
  const expectRule = (label, violations, rule, count) => {
    const actual = violations.filter((item) => item.rule === rule).length;
    if (actual === count) {
      passed += 1;
      return;
    }
    failed.push({ case: label, detail: `规则 ${rule} 期望 ${count} 条，实际 ${actual} 条` });
  };
  /** 断言无违规。 */
  const expectClean = (label, violations) => {
    if (violations.length === 0) {
      passed += 1;
      return;
    }
    failed.push({
      case: label,
      detail: `期望无违规，实际 ${violations.length} 条：${violations.map((item) => item.key).join(", ")}`,
    });
  };

  const reviewDoc = `<!-- admission-review: proposal=docs/progress/component-proposals/PROPOSAL-fixture.md; author=实现者; reviewer=独立评审; approvedBy=Lead -->
<!-- admission-verdict: component=FixtureDock; verdict=pass -->
<!-- admission-verdict: component=FixtureRow; verdict=merge -->
<!-- admission-verdict: component=FixtureMedia; verdict=pass -->`;
  const proposalDoc = "# 提案夹具";
  const repoTexts = new Map([
    ["docs/progress/component-proposals/REVIEW-fixture.md", reviewDoc],
    ["docs/progress/component-proposals/PROPOSAL-fixture.md", proposalDoc],
  ]);
  /** 夹具评审文档读取器。 */
  const readRepoText = (file) => repoTexts.get(file) ?? null;
  const consumerText = (name) =>
    `import { ${name} } from "./fixture";\n\n/** 使用夹具。 */\nexport const View = () => <${name} />;`;
  const webTexts = new Map([
    ["features/fixture/components/ConsumerA.tsx", consumerText("FixtureDock")],
    [
      "features/fixture/components/ConsumerB.tsx",
      `${consumerText("FixtureDock")}\n${consumerText("FixtureSecond")}`,
    ],
    ["features/fixture/components/ConsumerC.tsx", consumerText("FixtureRow")],
    ["features/fixture/components/FixtureDock.tsx", "export function FixtureDock() { return null; }"],
    ["features/fixture/components/FixtureRow.tsx", "export function FixtureRow() { return null; }"],
    [
      "features/fixture/components/FixtureMedia.tsx",
      "import { MediaStage } from '../../../components/layout';\nexport function FixtureMedia() { return <MediaStage>x</MediaStage>; }",
    ],
  ]);
  const readWebText = (file) => webTexts.get(file) ?? null;
  /** 夹具存量判定：仅 FixtureRowLegacy 属于存量基线。 */
  const legacyIs = (file) =>
    file === "components/layout/FixtureRowLegacy.tsx" ||
    file === "components/layout/FormFixtureDock.tsx";
  const noLegacy = () => false;
  const baseRecord = {
    kind: "shared",
    file: "components/layout/FixtureDock.tsx",
    exports: ["FixtureDock"],
    status: "canonical",
    visual: "owned",
    approvedBy: "Lead",
    reviewRef: "docs/progress/component-proposals/REVIEW-fixture.md#fixturedock",
    replaces: [],
    consumers: ["features/fixture/components/ConsumerA.tsx", "features/fixture/components/ConsumerB.tsx"],
    migration: "",
  };
  const legacyRow = {
    kind: "shared",
    file: "components/layout/FixtureRowLegacy.tsx",
    exports: ["FixtureRowLegacy"],
    status: "canonical",
    visual: "owned",
    approvedBy: "legacy-grandfather",
    reviewRef: "docs/design/component-admission.md#6",
    replaces: [],
    consumers: [],
    migration: "",
  };

  // 1) 合法新 canonical：审批、视觉消费双场景、无同角色冲突、迁移闭环。
  const goodRecords = [{ ...baseRecord }, legacyRow];
  expectClean(
    "合法 canonical 记录放行",
    [
      ...validateAdmissionMetadata(goodRecords, { readWebText, isLegacy: legacyIs }),
      ...validateAdmissionReviews(goodRecords, { readRepoText, isLegacy: legacyIs }),
    ],
  );
  const actualConsumers = new Map([
    [
      "FixtureDock",
      new Set(["features/fixture/components/ConsumerA.tsx", "features/fixture/components/ConsumerB.tsx"]),
    ],
    ["FixtureRowLegacy", new Set()],
  ]);
  expectRule(
    "双场景视觉 canonical 通过单消费规则",
    validateSingleConsumerVisual(goodRecords, actualConsumers, legacyIs),
    "REG-09",
    0,
  );

  // 2) 未审批（缺 Lead）/ 无 reviewRef。
  const missingApproval = [
    { ...baseRecord, approvedBy: "self" },
    {
      ...baseRecord,
      file: "components/layout/FixtureSecond.tsx",
      exports: ["FixtureSecond"],
      approvedBy: "Lead",
      reviewRef: "",
      consumers: ["features/fixture/components/ConsumerB.tsx"],
    },
  ];
  expectRule(
    "未审批/缺评审引用被拒绝",
    validateAdmissionMetadata(missingApproval, { readWebText, isLegacy: noLegacy }),
    "REG-07",
    2,
  );

  // 3) 自审 / 批准角色不符 / 组件级裁决不符。
  const selfReviewDocs = new Map(repoTexts);
  selfReviewDocs.set(
    "docs/progress/component-proposals/REVIEW-fixture.md",
    reviewDoc.replace("reviewer=独立评审", "reviewer=实现者"),
  );
  const selfReviewViolations = validateAdmissionReviews([{ ...baseRecord }], {
    readRepoText: (file) => selfReviewDocs.get(file) ?? null,
    isLegacy: noLegacy,
  });
  expectRule("作者自审被拒绝", selfReviewViolations, "REG-08", 1);

  const rejectedDocs = new Map(repoTexts);
  rejectedDocs.set(
    "docs/progress/component-proposals/REVIEW-fixture.md",
    reviewDoc.replace("verdict=pass", "verdict=merge"),
  );
  const verdictViolations = validateAdmissionReviews([{ ...baseRecord }], {
    readRepoText: (file) => rejectedDocs.get(file) ?? null,
    isLegacy: noLegacy,
  });
  expectRule("裁决非 pass 的 canonical 被拒绝", verdictViolations, "REG-08", 1);

  const unapprovedDocs = new Map(repoTexts);
  unapprovedDocs.set(
    "docs/progress/component-proposals/REVIEW-fixture.md",
    reviewDoc.replace("approvedBy=Lead", "approvedBy=作者"),
  );
  const approvedByViolations = validateAdmissionReviews([{ ...baseRecord }], {
    readRepoText: (file) => unapprovedDocs.get(file) ?? null,
    isLegacy: noLegacy,
  });
  expectRule("评审文档批准人非 Lead 被拒绝", approvedByViolations, "REG-08", 2);

  // 4) 单消费视觉 canonical。
  const singleConsumer = new Map([["FixtureDock", new Set(["features/fixture/components/ConsumerA.tsx"])]]);
  expectRule(
    "单消费视觉 canonical 被拒绝",
    validateSingleConsumerVisual([{ ...baseRecord }], singleConsumer, noLegacy),
    "REG-09",
    1,
  );
  // 零视觉单消费结构原语放行（MediaStage 类）。
  expectRule(
    "零视觉结构原语单消费放行",
    validateSingleConsumerVisual(
      [{ ...baseRecord, visual: "none" }],
      singleConsumer,
      noLegacy,
    ),
    "REG-09",
    0,
  );

  // 5) 同类角色冲突（ActionDock vs FormActionDock 型）。
  const collisionRecords = [
    {
      ...baseRecord,
      file: "components/layout/FixtureDock.tsx",
      exports: ["FixtureDock"],
    },
    {
      ...legacyRow,
      file: "components/layout/FormFixtureDock.tsx",
      exports: ["FormFixtureDock"],
    },
  ];
  expectRule(
    "新增同角色 Dock 被拒绝",
    validateRoleCollisions(collisionRecords, legacyIs),
    "REG-10",
    1,
  );
  const replacesRecords = collisionRecords.map((record, index) =>
    index === 0
      ? { ...record, replaces: ["components/layout/FormFixtureDock.tsx#FormFixtureDock"] }
      : { ...record, status: "deprecated", visual: "owned", migration: "合并进 FixtureDock" },
  );
  expectClean(
    "replaces 声明的替代关系放行",
    validateRoleCollisions(replacesRecords, legacyIs),
  );

  // 6) 未登记新组件 / 导出漂移。
  const scanned = [
    { file: "components/layout/FixtureDock.tsx", exports: ["FixtureDock"] },
    { file: "features/fixture/components/Unregistered.tsx", exports: ["Unregistered"] },
  ];
  const snapshot = new Map([["components/layout/FixtureRowLegacy.tsx", ["FixtureRowLegacy"]]]);
  expectRule(
    "未登记新组件被拒绝",
    validateAdmissionCoverage(scanned, [{ ...baseRecord }], snapshot),
    "REG-06",
    1,
  );
  expectRule(
    "导出漂移被拒绝",
    validateAdmissionCoverage(
      [{ file: "components/layout/FixtureDock.tsx", exports: ["FixtureDock", "FixtureDockExtra"] }],
      [{ ...baseRecord }],
      snapshot,
    ),
    "REG-06",
    1,
  );
  expectRule(
    "快照缺失被拒绝",
    validateAdmissionCoverage(scanned, [{ ...baseRecord }], null),
    "REG-06",
    2,
  );

  // 7) 冻结组件新增消费。
  const frozenRecord = {
    ...baseRecord,
    status: "deprecated",
    migration: "合并进 FixtureDock",
    consumers: ["features/fixture/components/ConsumerA.tsx"],
  };
  expectRule(
    "deprecated 新增消费被拒绝",
    validateConsumptionFreeze(
      [frozenRecord],
      new Map([
        [
          "FixtureDock",
          new Set([
            "features/fixture/components/ConsumerA.tsx",
            "features/fixture/components/ConsumerB.tsx",
          ]),
        ],
      ]),
    ),
    "REG-11",
    1,
  );

  // 8) 领域组合边界：零视觉却引 CSS / 跨 feature 视觉 / 反向依赖页面模块 / 组合未登记能力。
  const domainBase = {
    kind: "domain",
    file: "features/fixture/components/FixtureMedia.tsx",
    exports: ["FixtureMedia"],
    feature: "fixture",
    status: "domain-composition",
    visual: "none",
    approvedBy: "Lead",
    reviewRef: "docs/progress/component-proposals/REVIEW-fixture.md#fixturemedia",
    replaces: [],
    consumers: ["screens/FixturePage.tsx"],
    composes: ["MediaStage"],
    migration: "",
  };
  expectClean(
    "合法零视觉领域组合放行",
    validateDomainCompositions([domainBase], {
      readWebText: (file) => webTexts.get(file) ?? null,
      canonicalNames: new Set(["MediaStage"]),
    }),
  );
  expectRule(
    "零视觉领域组合引 CSS 被拒绝",
    validateDomainCompositions([{ ...domainBase }], {
      readWebText: () =>
        "import styles from './Fixture.module.css';\nexport function FixtureMedia() { return null; }",
      canonicalNames: new Set(["MediaStage"]),
    }),
    "REG-12",
    1,
  );
  expectRule(
    "领域视觉反向依赖页面模块被拒绝",
    validateDomainCompositions([{ ...domainBase, visual: "domain" }], {
      readWebText: () =>
        "import styles from '../../../components/screens/ItemDetail.module.css';\nexport function FixtureMedia() { return null; }",
      canonicalNames: new Set(["MediaStage"]),
    }),
    "REG-12",
    1,
  );
  expectRule(
    "领域组合引用未登记能力被拒绝",
    validateDomainCompositions([{ ...domainBase, composes: ["UndefinedWidget"] }], {
      readWebText: (file) => webTexts.get(file) ?? null,
      canonicalNames: new Set(["MediaStage"]),
    }),
    "REG-12",
    1,
  );

  // 9) 迁移闭环：replaces 指向仍生效 canonical / 废弃无去向。
  const liveTarget = [
    { ...baseRecord, replaces: ["components/layout/FixtureRowLegacy.tsx#FixtureRowLegacy"] },
    { ...legacyRow },
  ];
  expectRule(
    "replaces 指向仍生效组件被拒绝",
    validateMigrationClosure(liveTarget, { repoFileExists: () => true }),
    "REG-13",
    1,
  );
  expectRule(
    "废弃组件无迁移说明被拒绝",
    validateMigrationClosure(
      [
        {
          ...baseRecord,
          status: "deprecated",
          migration: "",
          consumers: ["features/fixture/components/ConsumerA.tsx"],
        },
      ],
      { repoFileExists: () => true },
    ),
    "REG-13",
    1,
  );
  expectClean(
    "deprecated + 迁移说明放行",
    validateMigrationClosure(
      [{ ...baseRecord, status: "deprecated", migration: "删除或合并", consumers: ["features/fixture/components/ConsumerA.tsx"] }],
      { repoFileExists: () => true },
    ),
  );

  return { passed, failed };
}

