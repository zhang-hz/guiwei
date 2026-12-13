import { CABINETS, CONTAINERS, FIND_SCENARIOS, ITEMS, ROOMS, type FindScenario } from "./mock";
import {
  generateCells,
  locationPath,
  type Cabinet,
  type Cell,
  type Container,
  type Item,
  type Room,
} from "./model";

export interface SearchHit {
  item: Item;
  cabinet?: Cabinet;
  cell?: Cell;
  locationText: string;
  scenario?: FindScenario;
  score: number;
}

export interface SearchOutcome {
  hits: SearchHit[];
  answer: string;
  keywords: string[];
  scenario?: FindScenario;
}

export interface SearchSource {
  items: Item[];
  cabinets: Cabinet[];
  rooms: Room[];
  containers: Container[];
}

function findScenario(query: string): FindScenario | undefined {
  const scored = FIND_SCENARIOS.map((scenario) => {
    let score = 0;
    for (const keyword of scenario.keywords) {
      if (query.includes(keyword)) score += 2;
      else if (keyword.includes(query) || query.includes(keyword.slice(0, 2))) score += 0.6;
    }
    if (query.includes(scenario.question.slice(0, 4))) score += 1;
    return { scenario, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.scenario;
}

function directMatches(query: string, items: Item[]): Item[] {
  if (!query) return [];
  return items.filter((item) => {
    if (item.name.includes(query) || query.includes(item.name)) return true;
    if (item.tags.some((tag) => tag.includes(query) || query.includes(tag))) return true;
    if (item.category.includes(query) || query.includes(item.category)) return true;
    return false;
  });
}

export function searchItems(query: string, source?: Partial<SearchSource>): SearchOutcome {
  const clean = query.trim();
  const items = source?.items ?? ITEMS;
  const cabinets = source?.cabinets ?? CABINETS;
  const rooms = source?.rooms ?? ROOMS;
  const containers = source?.containers ?? CONTAINERS;
  if (!clean) return { hits: [], answer: "", keywords: [] };

  const scenario = findScenario(clean);
  const direct = directMatches(clean, items);
  const cabinetById = new Map(cabinets.map((cabinet) => [cabinet.id, cabinet]));

  const ordered: { item: Item; scenario?: FindScenario }[] = [];
  if (scenario) {
    const item = items.find((entry) => entry.id === scenario.itemId);
    if (item) ordered.push({ item, scenario });
  }
  for (const item of direct) {
    if (!ordered.some((entry) => entry.item.id === item.id)) ordered.push({ item });
  }
  if (ordered.length === 0 && scenario) {
    const item = items.find((entry) => entry.id === scenario.itemId);
    if (item) ordered.push({ item, scenario });
  }

  const hits: SearchHit[] = ordered.slice(0, 6).map((entry, index) => {
    const cabinet = cabinetById.get(entry.item.cabinetId);
    const cell = cabinet
      ? generateCells(cabinet.id, cabinet.structure).find((c) => c.key === entry.item.cellKey)
      : undefined;
    const location = locationPath(entry.item, cabinets, rooms, containers);
    return {
      item: entry.item,
      cabinet,
      cell,
      locationText: location.text,
      scenario: entry.scenario,
      score: 1 - index * 0.12,
    };
  });

  const keywords =
    scenario?.keywords ??
    Array.from(
      new Set(
        clean
          .replace(/[，。？！,.?!\s]/g, " ")
          .split(" ")
          .filter((token) => token.length > 0)
          .slice(0, 4),
      ),
    );

  const answer = scenario
    ? scenario.answer
    : hits.length > 0
      ? `在${hits[0].locationText}找到了「${hits[0].item.name}」。`
      : "暂时没有找到相关物品。试试换个说法，或者从房间列表里翻一翻。";

  return { hits, answer, keywords, scenario };
}

/** 统一入口：把用户输入变成可播放的找物剧本 */
export function firstHitForScenario(query: string): SearchHit | undefined {
  return searchItems(query).hits[0];
}
