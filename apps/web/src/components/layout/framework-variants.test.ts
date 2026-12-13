/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * 框架内部禁止单页 DIY 的静态审计（ui-diy-exceptions.md §5）。
 *
 * 覆盖四类约束：
 * 1. 框架导出的每个布局组件都有 ≥2 个真实使用点；Pattern 原语按 Pattern Registry
 *    的 Preview/Stable 登记放行「1 个真实消费点 + 明确可复用设计依据」（§5 提取标准 1）；
 * 2. 通用变体只表达密度/尺寸等语义维度，且每个变体值有 ≥2 个使用文件；
 * 3. 框架组件不读取路由/页面名，L1 CSS 不出现页面名前缀选择器；
 * 4. Sheet 只有一个公共入口，PageHeader 不提供 className 逃生口。
 */
const SRC = resolve(import.meta.dirname, "../..");
const LAYOUT = join(SRC, "components/layout");

function walkTsx(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return walkTsx(full);
    if (!full.endsWith(".tsx") || full.endsWith(".test.tsx")) return [];
    return [full];
  });
}

function walkCss(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return walkCss(full);
    return full.endsWith(".css") ? [full] : [];
  });
}

function source(file: string): string {
  return readFileSync(file, "utf8");
}

function tsxFiles(): string[] {
  return walkTsx(SRC);
}

function cssFiles(): string[] {
  return walkCss(SRC);
}

/** 使用该组件的文件数（框架复用必须按消费文件计，标签次数会掩盖单页复用）。 */
function countFiles(component: string): number {
  return tsxFiles().filter((file) => new RegExp(`<${component}\\b`, "u").test(source(file))).length;
}

function countVariantFiles(component: string, pattern: string): number {
  return tsxFiles().filter((file) =>
    new RegExp(`<${component}\\b[\\s\\S]{0,320}?${pattern}`, "u").test(source(file)),
  ).length;
}

/**
 * 组合出口：部分反馈原语只由共享组合层渲染，页面不直接写标签。
 * 这类组件的「真实使用」按组合层被多少产品文件消费计，并要求组合层确实渲染它；
 * 不是把未使用组件加白名单。
 */
const COMPOSED_VIA: ReadonlyArray<{ component: string; wrapper: string; wrapperFile: string }> = [
  { component: "StatePanel", wrapper: "PageState", wrapperFile: "app/states/PageState.tsx" },
];

/**
 * Pattern Registry（`docs/design/patterns/README.md`）中状态为 Preview/Stable 的组件映射。
 *
 * Pattern 生命周期规定：Preview = 至少一个真实页面按规格实现。因此 Pattern 原语允许
 * 「1 个真实消费文件 + 登记表中有对应 Pattern ID 与组件映射」；登记行被删除或状态退回
 * Draft 时，本审计立即回到 ≥2 消费文件要求。例外依据在登记表，不在本文件另设白名单。
 */
const PATTERN_REGISTRY = resolve(SRC, "../../..", "docs/design/patterns/README.md");

/** 解析 Pattern Registry 的组件映射列，返回已进入 Preview/Stable 的组件名集合。 */
function patternRegisteredComponents(): Set<string> {
  const components = new Set<string>();
  if (!existsSync(PATTERN_REGISTRY)) return components;
  const rows = source(PATTERN_REGISTRY)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"))
    .map((line) => line.split("|").map((cell) => cell.trim()));
  const header = rows.find((cells) => cells.includes("组件映射"));
  if (!header) return components;
  const mappingIndex = header.indexOf("组件映射");
  const statusIndex = header.indexOf("状态");
  if (mappingIndex < 0 || statusIndex < 0) return components;
  for (const cells of rows) {
    if (cells === header) continue;
    const status = cells[statusIndex] ?? "";
    if (status !== "Preview" && status !== "Stable") continue;
    for (const match of (cells[mappingIndex] ?? "").matchAll(/`([A-Za-z][A-Za-z0-9]*)`/gu)) {
      if (match[1]) components.add(match[1]);
    }
  }
  return components;
}

/** 已登记 Pattern 原语（模块初始化时解析一次；登记表缺失/解析失败时集合为空）。 */
const PATTERN_COMPONENTS = patternRegisteredComponents();

/** 导出的布局组件是否在真实产品代码里有 ≥2 个消费文件（Pattern 原语可经登记表放行）。 */
function isConsumed(component: string): boolean {
  const composition = COMPOSED_VIA.find((entry) => entry.component === component);
  if (composition) {
    if (countFiles(composition.wrapper) < 2) return false;
    return source(join(SRC, composition.wrapperFile)).includes(`<${component}`);
  }
  if (PATTERN_COMPONENTS.has(component)) return countFiles(component) >= 1;
  return countFiles(component) >= 2;
}

describe("框架通用组件的使用点", () => {
  it("布局出口里的组件都有 ≥2 个真实消费文件，没有单页组件", () => {
    const barrel = source(join(LAYOUT, "index.ts"));
    const exported = [...barrel.matchAll(/from "\.\/([A-Za-z0-9]+)"/gu)]
      .map((match) => match[1])
      // shell-chrome 是壳层状态模块（Provider/hooks），不是可计数的布局组件。
      .filter((component) => component !== "shell-chrome");
    const missing = exported.filter((component) => !isConsumed(component));
    expect(missing, `单文件/未使用组件：${missing.join("、")}`).toEqual([]);
  });

  it("ActionTile 至少 Home + Add 两个消费页，空间页快捷瓦片不回流", () => {
    // 空间页的重复快捷入口已在客户端页面整改中收敛（主操作在页头与工具行），
    // ActionTile 保留首页与添加页两个真实消费点，满足布局组件 ≥2 消费文件的约束。
    expect(countFiles("ActionTile")).toBeGreaterThanOrEqual(2);
    expect(source(join(SRC, "screens/Home.tsx"))).toContain("<ActionTile");
    expect(source(join(SRC, "screens/AddItem.tsx"))).toContain("<ActionTile");
    expect(source(join(SRC, "screens/Spaces.tsx"))).not.toContain("spaces-quick-actions");
    expect(source(join(SRC, "screens/Spaces.tsx"))).not.toContain("<ActionTile");
  });

  it("MediaCard / ReminderRow / RoomCard 都有 Home 之外的真实第二消费页", () => {
    expect(countFiles("MediaCard")).toBeGreaterThanOrEqual(2);
    expect(source(join(SRC, "screens/Spaces.tsx"))).toContain("<MediaCard");
    expect(source(join(SRC, "screens/Home.tsx"))).toContain("<MediaCard");

    expect(countFiles("ReminderRow")).toBeGreaterThanOrEqual(2);
    expect(source(join(SRC, "screens/Notifications.tsx"))).toContain("<ReminderRow");
    expect(source(join(SRC, "screens/Home.tsx"))).toContain("<ReminderRow");

    expect(countFiles("RoomCard")).toBeGreaterThanOrEqual(2);
    expect(source(join(SRC, "screens/Spaces.tsx"))).toContain("<RoomCard");
    expect(source(join(SRC, "screens/Home.tsx"))).toContain("<RoomCard");

    // 旧的 feature 私有副本不得回流：共享卡片只保留 components/layout 一个实现。
    expect(existsSync(join(SRC, "features/home/components/MediaCard.tsx"))).toBe(false);
    expect(existsSync(join(SRC, "features/home/components/ReminderRow.tsx"))).toBe(false);
  });

  it("PageHeader 至少 4 个页面使用，regular / compact 两种密度都 ≥2 个文件", () => {
    expect(countFiles("PageHeader")).toBeGreaterThanOrEqual(4);
    expect(countVariantFiles("PageHeader", 'density="compact"')).toBeGreaterThanOrEqual(2);
    expect(countVariantFiles("PageHeader", 'density="regular"')).toBeGreaterThanOrEqual(2);
  });

  it("EntryCard 为首页私有卡片：单消费页不得留在框架出口", () => {
    // 找物页空态由「浏览全部物品」大卡改为 hero + 文字动作后，EntryCard 只剩首页
    // 「模型库」一个消费点；按框架内部禁止单页 DIY 的约束，下沉到首页特性目录，
    // 不留在 components/layout 出口。
    expect(source(join(LAYOUT, "index.ts"))).not.toContain('from "./EntryCard"');
    expect(existsSync(join(LAYOUT, "EntryCard.tsx"))).toBe(false);
    expect(existsSync(join(SRC, "features/home/components/EntryCard.tsx"))).toBe(true);
    expect(countFiles("EntryCard")).toBe(1);
    expect(source(join(SRC, "screens/Home.tsx"))).toContain("<EntryCard");
  });

  it("ListRow 至少 Rooms/Find/Notifications 三个消费页，旧手写行不回流", () => {
    expect(countFiles("ListRow")).toBeGreaterThanOrEqual(3);
    // 找物命中卡在找物页专属组件内组合 ListRow；页面只保留结果列表容器。
    for (const consumer of [
      "screens/Rooms.tsx",
      "screens/Notifications.tsx",
      "components/screens/FindResultCard.tsx",
    ]) {
      expect(source(join(SRC, consumer)), `${consumer} 应使用 ListRow`).toContain("<ListRow");
    }
    // 旧的手写行容器/空态/开关不得作为「页面私有实现」回流。
    expect(source(join(SRC, "screens/Rooms.tsx"))).not.toContain("className={`room-row");
    expect(source(join(SRC, "screens/Find.tsx"))).not.toContain('className="find-result"');
    expect(source(join(SRC, "screens/Find.tsx"))).not.toContain('className="empty-state"');
    expect(source(join(SRC, "screens/Notifications.tsx"))).not.toContain('className="notify-muted-empty"');
    expect(source(join(SRC, "screens/Notifications.tsx"))).not.toContain("notify-switch");
  });

  it("SetupGuide 至少 Home 空态与 Install 引导两个消费页", () => {
    expect(countFiles("SetupGuide")).toBeGreaterThanOrEqual(2);
  });

  it("StatBlock 只保留一种视觉，且 Home/Family/Spaces 复用", () => {
    expect(countFiles("StatBlock")).toBeGreaterThanOrEqual(2);
    expect(source(join(LAYOUT, "StatBlock.tsx"))).not.toMatch(/variant/u);
    expect(source(join(SRC, "styles/content-blocks.css"))).not.toContain(".stat-block--");
  });

  it("CardSection compact / SettingsRow compact / 列表 compact 都 ≥2 个文件", () => {
    expect(countVariantFiles("CardSection", 'density="compact"')).toBeGreaterThanOrEqual(2);
    expect(countVariantFiles("SettingsRow", 'density="compact"')).toBeGreaterThanOrEqual(2);
    expect(count(/<div className="list-group" data-density="compact"/gu)).toBeGreaterThanOrEqual(2);
  });
});

function count(pattern: RegExp): number {
  return tsxFiles().reduce((total, file) => {
    const matches = source(file).match(pattern);
    return total + (matches?.length ?? 0);
  }, 0);
}

describe("框架变体命名与上下文约束", () => {
  const PAGE_NAMES = /(?:home|family|find|spaces|rooms|cabinet|item|inbox|trash|notifications|scan|manage|admin|add|import)/u;

  it("density/变体值只使用通用词，不使用页面名", () => {
    const values = new Set<string>();
    for (const file of tsxFiles()) {
      for (const match of source(file).matchAll(/(?:density|data-density)="([^"]+)"/gu)) {
        values.add(match[1]);
      }
    }
    expect([...values].sort()).toEqual(["compact", "regular"]);
    for (const value of values) expect(value).not.toMatch(PAGE_NAMES);
  });

  it("框架组件不读取路由/页面名决定样式", () => {
    const frameworkFiles = [
      ...readdirSync(LAYOUT)
        .filter((name) => name.endsWith(".tsx") && !name.endsWith(".test.tsx"))
        .map((name) => join(LAYOUT, name)),
      ...[
        "ShellFab.tsx",
        "GlassSearch.tsx",
        "Overlays.tsx",
        "Bits.tsx",
        "PullToRefresh.tsx",
        "SyncIndicator.tsx",
        "IsoCabinet.tsx",
      ].map((name) =>
        name === "ShellFab.tsx"
          ? join(SRC, "app/shell", name)
          : join(SRC, "components", name),
      )
        .filter((file) => existsSync(file)),
    ];
    for (const file of frameworkFiles) {
      const text = source(file);
      const rel = file.slice(SRC.length + 1);
      expect(text, `${rel} 不得读取路由上下文`).not.toMatch(
        /useLocation|useSearchParams|useParams|location\.pathname|pathname/u,
      );
    }
  });

  it("L1 CSS 不出现页面名前缀选择器（home-*/family-*/find-* 等）", () => {
    const l1 = [
      "styles/content-blocks.css",
      "styles/page-head.css",
      "styles/shell-fab.css",
      "styles/layout-primitives.css",
    ];
    for (const rel of l1) {
      const text = source(join(SRC, rel));
      const selectors = [...text.matchAll(/^\s*\.([a-z][\w-]*)/gmu)].map((match) => match[1]);
      const pageNamed = selectors.filter((name) =>
        /^(?:home|family|find|spaces|rooms|inbox|trash|notifications|scan|onboarding|join|install|add|import|inventory)(?:-|$)/u.test(
          name,
        ),
      );
      expect(pageNamed, `${rel} 出现页面命名选择器`).toEqual([]);
    }
  });

  it("PageHeader 不提供 className 逃生口，页面通过语义 props 组合", () => {
    const header = source(join(LAYOUT, "PageHeader.tsx"));
    expect(header).not.toContain("titleClassName");
    expect(header).not.toContain("captionClassName");
  });

  it("SettingsRow 的 layout 只属于 dependent 变体，纵向字段交给 FormField", () => {
    const row = source(join(LAYOUT, "SettingsRow.tsx"));
    const primitives = source(join(SRC, "styles/layout-primitives.css"));
    // dependent 变体吸收原 DependentSettingRow（registry 合并路径），普通设置行不提供 layout。
    expect(row).toContain("variant?: SettingsRowVariant");
    expect(row).toContain("layout?: SettingsRowLayout");
    expect(row).toContain('variant === "dependent"');
    expect(primitives).toContain('.settings-row[data-variant="dependent"]');
    // layout 样式必须限定在 dependent 变体上，普通 .settings-row 不按 layout 切换。
    expect(primitives).not.toContain('settings-row[data-layout="stack"]');
    expect(source(join(LAYOUT, "FormField.tsx"))).toContain("layout?: \"stack\" | \"inline\"");
  });

  it("Sheet 只有一个公共入口，footer 能力合并进 layout/Sheet", () => {
    const overlays = source(join(SRC, "components/Overlays.tsx"));
    expect(overlays).not.toMatch(/export function Sheet\b/u);
    expect(overlays).not.toContain("footerClassName");

    const sheet = source(join(LAYOUT, "Sheet.tsx"));
    expect(sheet).toContain("footer?: ReactNode");
    expect(sheet).toContain("footerVariant?: SheetFooterVariant");
    expect(sheet).toContain('SheetFooterVariant = "default" | "flush"');
    expect(sheet).not.toContain("footerClassName");

    const importers = tsxFiles().filter((file) => /import \{ Sheet \} from/u.test(source(file)));
    for (const file of importers) {
      const text = source(file);
      const specifier = text.match(/import \{ Sheet \} from "([^"]+)"/u)?.[1];
      expect(specifier, `${file.slice(SRC.length + 1)} 的 Sheet 导入`).toBeTruthy();
      // 解析相对/绝对说明符后必须落在唯一公共入口（barrel 或 layout/Sheet），
      // 同目录 import 写 `./Sheet` 也合法，但不得指向别处的第二份实现。
      const resolved = resolve(dirname(file), specifier!);
      expect(
        [join(LAYOUT, "Sheet"), LAYOUT],
        `${file.slice(SRC.length + 1)} 的 Sheet 入口`,
      ).toContain(resolved);
    }
    expect(source(join(SRC, "styles/layout-primitives.css"))).toContain(".sheet__foot--flush");
  });

  it("FAB 是语义壳层组件：无 Home 命名、无 pathname 判断、入口来自导航声明", () => {
    expect(existsSync(join(SRC, "components/HomeFab.tsx"))).toBe(false);
    const shellFab = source(join(SRC, "app/shell/ShellFab.tsx"));
    expect(shellFab).toContain('className="shell-fab');
    expect(shellFab).toContain("entry: ShellEntry");
    const routes = source(join(SRC, "app/router/AppRoutes.tsx"));
    expect(routes).not.toContain('location.pathname === "/"');
    expect(routes).toContain("shellEntry");
    // grep 门禁：页面命名/旧组件名不再出现在源码与样式里。
    for (const file of [...tsxFiles(), ...cssFiles()]) {
      const rel = file.slice(SRC.length + 1);
      const text = source(file);
      expect(text, `${rel} 仍引用 HomeFab/home-fab`).not.toMatch(/HomeFab|home-fab/u);
    }
    expect(cssFiles().some((file) => /home-fab\.css$/u.test(file))).toBe(false);
  });

  it("变体样式落在 L1，页面样式不新增 data-density 视觉规则", () => {
    const primitives = source(join(SRC, "styles/layout-primitives.css"));
    expect(primitives).toContain('.settings-row[data-density="compact"]');
    expect(primitives).toContain('.card-section[data-density="compact"]');
    const controls = source(join(SRC, "styles/controls.css"));
    expect(controls).toContain('.list-group[data-density="compact"] .list-row');
    const pageHead = source(join(SRC, "styles/page-head.css"));
    expect(pageHead).toContain('.page-head[data-density="compact"]');
  });
});
