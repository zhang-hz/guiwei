/**
 * 3D 场景共享导入门面。
 *
 * 原因：Scene.tsx 原为单文件，所有子组件直接引用 react/three/drei 与领域类型；
 * 拆分后子组件统一从本门面按命名空间引用（`Lib.useMemo`、`Lib.Cabinet`），
 * 避免每个文件重复维护一长串 import 并减少 tree-shaking 噪音。
 * 新增场景依赖时只改这里，保持副作用显式可审计。
 */
export { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
export { Canvas, useFrame, useThree } from "@react-three/fiber";
export { ContactShadows, Environment, Lightformer, OrbitControls, RoundedBox } from "@react-three/drei";
export * as THREE from "three";
export type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
export type { Cabinet, Cell, Container, Item, Mood } from "../../data/model";
export { generateCells, layoutContainerStack } from "../../data/model";
export { SCENE_PALETTES } from "../palettes";
export type { ScenePalette } from "../palettes";
export { useMergedGroup } from "../mergeMeshes";
export { setScenePoster } from "../scenePosterCache";
