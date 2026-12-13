import type { Mood } from "../data/model";

export interface ScenePalette {
  platform: string;
  platformEdge: string;
  cabinet: string;
  cabinetFront: string;
  cabinetInner: string;
  wood: string;
  woodDark: string;
  metal: string;
  shadow: string;
  glow: string;
  key: string;
  fill: string;
  sky: string;
  ground: string;
  ambient: string;
}

export const SCENE_PALETTES: Record<Mood, ScenePalette> = {
  porcelain: {
    platform: "#e7ddca",
    platformEdge: "#d8cbb4",
    cabinet: "#efe6d5",
    cabinetFront: "#f7f0e4",
    cabinetInner: "#e6dac6",
    wood: "#c8a878",
    woodDark: "#a9855a",
    metal: "#b7a58a",
    shadow: "#6b5233",
    glow: "#ffcf8f",
    key: "#fff1dc",
    fill: "#dbe6ff",
    sky: "#fff8ec",
    ground: "#8a7b64",
    ambient: "#fff3e0",
  },
  studio: {
    platform: "#e4eaf2",
    platformEdge: "#d2dae6",
    cabinet: "#f2f5fa",
    cabinetFront: "#fbfcff",
    cabinetInner: "#e5ebf3",
    wood: "#c3ccd8",
    woodDark: "#a3afbe",
    metal: "#aab6c4",
    shadow: "#38506e",
    glow: "#bfe0ff",
    key: "#ffffff",
    fill: "#cfe2ff",
    sky: "#f4f8ff",
    ground: "#6a7b90",
    ambient: "#eef4ff",
  },
  dusk: {
    platform: "#463b2d",
    platformEdge: "#332b20",
    cabinet: "#5c4d3a",
    cabinetFront: "#6a5a43",
    cabinetInner: "#43382a",
    wood: "#8a6a45",
    woodDark: "#6b5136",
    metal: "#9a7f5b",
    shadow: "#000000",
    glow: "#ffb060",
    key: "#ffe0b0",
    fill: "#8fa9d8",
    sky: "#4a3826",
    ground: "#1c150d",
    ambient: "#8a6640",
  },
};
