import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ProfessionId } from '../types/meta';
import { META_EASE } from './MotionPrimitives';

export type WorkSceneId =
  | 'founder_exec'
  | 'software_eng'
  | 'product_design'
  | 'data_finance'
  | 'study_science'
  | 'health_ops';

interface SceneLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed?: boolean;
}

interface SceneNode {
  cx: number;
  cy: number;
  r: number;
  pulse?: boolean;
}

interface WorkSceneSpec {
  id: WorkSceneId;
  shortLabel: string;
  badgeText: string;
  inkPaths: string[];
  accentLines: SceneLine[];
  accentNodes: SceneNode[];
  accentCircles?: { cx: number; cy: number; r: number; dashed?: boolean }[];
}

export const WORK_SCENES: readonly WorkSceneSpec[] = [
  {
    id: 'founder_exec',
    shortLabel: 'Negócios',
    badgeText: 'Negócios & Gestão',
    inkPaths: [
      'M 28 112 C 36 86, 54 88, 60 106 C 68 124, 82 72, 98 76 C 114 80, 122 114, 140 94 C 156 76, 158 42, 184 30',
    ],
    accentLines: [
      { x1: 98, y1: 76, x2: 88, y2: 34 },
      { x1: 98, y1: 76, x2: 146, y2: 52 },
      { x1: 98, y1: 76, x2: 60, y2: 58 },
      { x1: 98, y1: 76, x2: 140, y2: 94 },
    ],
    accentNodes: [
      { cx: 98, cy: 76, r: 8.5, pulse: true },
      { cx: 88, cy: 34, r: 6.5 },
      { cx: 146, cy: 52, r: 7 },
      { cx: 60, cy: 58, r: 6 },
      { cx: 184, cy: 30, r: 6.5, pulse: true },
    ],
  },
  {
    id: 'software_eng',
    shortLabel: 'Código',
    badgeText: 'Código & Engenharia',
    inkPaths: [
      'M 68 48 L 36 84 L 68 120',
      'M 122 38 L 98 130',
      'M 152 48 L 184 84 L 152 120',
    ],
    accentLines: [
      { x1: 76, y1: 58, x2: 110, y2: 84 },
      { x1: 110, y1: 84, x2: 144, y2: 58 },
      { x1: 110, y1: 84, x2: 110, y2: 122 },
      { x1: 84, y1: 108, x2: 110, y2: 84, dashed: true },
    ],
    accentNodes: [
      { cx: 110, cy: 84, r: 8.5, pulse: true },
      { cx: 76, cy: 58, r: 6.5 },
      { cx: 144, cy: 58, r: 6.5 },
      { cx: 110, cy: 122, r: 6 },
      { cx: 84, cy: 108, r: 5.5 },
    ],
  },
  {
    id: 'product_design',
    shortLabel: 'Design',
    badgeText: 'Produto & Design',
    inkPaths: [
      'M 44 44 C 84 41, 132 41, 162 45 C 165 72, 165 102, 161 124 C 126 127, 80 127, 44 123 C 41 98, 41 68, 44 44 Z',
      'M 56 110 C 82 50, 136 118, 178 46',
    ],
    accentLines: [
      { x1: 68, y1: 68, x2: 148, y2: 46, dashed: true },
      { x1: 116, y1: 84, x2: 178, y2: 46 },
    ],
    accentNodes: [
      { cx: 68, cy: 68, r: 6.5 },
      { cx: 148, cy: 46, r: 6 },
      { cx: 116, cy: 84, r: 7.5, pulse: true },
      { cx: 178, cy: 46, r: 7, pulse: true },
    ],
    accentCircles: [{ cx: 112, cy: 84, r: 22, dashed: true }],
  },
  {
    id: 'data_finance',
    shortLabel: 'Dados',
    badgeText: 'Dados & Finanças',
    inkPaths: [
      'M 40 38 V 128 H 184',
      'M 48 114 C 74 110, 92 78, 118 86 C 142 92, 154 54, 178 40',
    ],
    accentLines: [
      { x1: 68, y1: 124, x2: 68, y2: 108 },
      { x1: 100, y1: 124, x2: 100, y2: 88 },
      { x1: 132, y1: 124, x2: 132, y2: 94 },
      { x1: 166, y1: 124, x2: 166, y2: 52 },
      { x1: 68, y1: 108, x2: 100, y2: 88, dashed: true },
      { x1: 100, y1: 88, x2: 132, y2: 94, dashed: true },
      { x1: 132, y1: 94, x2: 166, y2: 52, dashed: true },
    ],
    accentNodes: [
      { cx: 68, cy: 108, r: 6 },
      { cx: 100, cy: 88, r: 6.5 },
      { cx: 132, cy: 94, r: 6 },
      { cx: 166, cy: 52, r: 8, pulse: true },
    ],
  },
  {
    id: 'study_science',
    shortLabel: 'Estudo',
    badgeText: 'Estudo & Pesquisa',
    inkPaths: [
      'M 110 56 C 88 44, 58 46, 38 56 V 124 C 58 114, 88 114, 110 126 C 132 114, 162 114, 182 124 V 56 C 162 46, 132 44, 110 56 Z',
      'M 110 56 V 126',
    ],
    accentLines: [
      { x1: 110, y1: 42, x2: 84, y2: 26 },
      { x1: 110, y1: 42, x2: 138, y2: 26 },
      { x1: 110, y1: 42, x2: 110, y2: 18 },
    ],
    accentNodes: [
      { cx: 110, cy: 42, r: 8, pulse: true },
      { cx: 84, cy: 26, r: 5.5 },
      { cx: 138, cy: 26, r: 5.5 },
      { cx: 110, cy: 18, r: 6 },
    ],
    accentCircles: [{ cx: 110, cy: 36, r: 18, dashed: true }],
  },
  {
    id: 'health_ops',
    shortLabel: 'Ritmo',
    badgeText: 'Saúde & Operações',
    inkPaths: ['M 26 86 H 70 L 86 50 L 108 122 L 126 66 L 140 86 H 194'],
    accentLines: [
      { x1: 110, y1: 48, x2: 110, y2: 60 },
      { x1: 110, y1: 108, x2: 110, y2: 120 },
    ],
    accentNodes: [
      { cx: 86, cy: 50, r: 6.5 },
      { cx: 108, cy: 122, r: 6.5 },
      { cx: 126, cy: 66, r: 7, pulse: true },
      { cx: 164, cy: 86, r: 6 },
    ],
    accentCircles: [{ cx: 110, cy: 84, r: 34, dashed: true }],
  },
];

export function getSceneIdForProfession(professionId?: ProfessionId): WorkSceneId {
  switch (professionId) {
    case 'software_engineering':
    case 'engineering':
      return 'software_eng';
    case 'product_management':
    case 'design':
    case 'content_creation':
      return 'product_design';
    case 'data_science':
    case 'finance':
    case 'marketing':
      return 'data_finance';
    case 'student':
    case 'scientist':
    case 'researcher':
    case 'educator':
    case 'writer':
    case 'legal':
      return 'study_science';
    case 'healthcare':
    case 'operations':
    case 'human_resources':
    case 'consultant':
    case 'other':
      return 'health_ops';
    case 'founder':
    case 'sales':
    default:
      return 'founder_exec';
  }
}

type PathCmd =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number];

type Point2D = readonly [number, number];
type ConstellationNode = readonly [number, number, number, boolean];

interface MorphSceneRaw {
  id: string;
  label: string;
  cmds: readonly PathCmd[];
  nodes: readonly ConstellationNode[];
  edges: readonly (readonly [number, number])[];
}

interface MorphSceneCompiled {
  id: string;
  label: string;
  points: Point2D[];
  nodes: readonly ConstellationNode[];
  edges: readonly (readonly [number, number])[];
}

const VIEW_W = 248;
const VIEW_H = 208;
const SAMPLE_COUNT = 144;
const HOLD_MS = 1750;
const MORPH_MS = 850;
const SLOT_MS = HOLD_MS + MORPH_MS;
const MANUAL_MORPH_MS = 600;
const MANUAL_HOLD_MS = 4000;

function resamplePath(cmds: readonly PathCmd[], count = SAMPLE_COUNT): Point2D[] {
  const dense: [number, number][] = [];
  let cx = 0;
  let cy = 0;

  for (const cmd of cmds) {
    const op = cmd[0];
    if (op === 'M') {
      cx = cmd[1];
      cy = cmd[2];
      dense.push([cx, cy]);
    } else if (op === 'L') {
      const tx = cmd[1];
      const ty = cmd[2];
      const dist = Math.hypot(tx - cx, ty - cy);
      const steps = Math.max(4, Math.ceil(dist / 4));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        dense.push([cx + (tx - cx) * t, cy + (ty - cy) * t]);
      }
      cx = tx;
      cy = ty;
    } else if (op === 'Q') {
      const [, qx, qy, tx, ty] = cmd;
      const steps = 20;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        dense.push([
          mt * mt * cx + 2 * mt * t * qx + t * t * tx,
          mt * mt * cy + 2 * mt * t * qy + t * t * ty,
        ]);
      }
      cx = tx;
      cy = ty;
    } else {
      const [, c1x, c1y, c2x, c2y, tx, ty] = cmd;
      const steps = 28;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        dense.push([
          mt * mt * mt * cx + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * tx,
          mt * mt * mt * cy + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ty,
        ]);
      }
      cx = tx;
      cy = ty;
    }
  }

  if (dense.length === 0) {
    return Array.from({ length: count }, () => [VIEW_W / 2, VIEW_H / 2] as const);
  }
  if (dense.length === 1) {
    return Array.from({ length: count }, () => dense[0]);
  }

  const cumLen = new Float64Array(dense.length);
  for (let i = 1; i < dense.length; i++) {
    cumLen[i] = cumLen[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]);
  }
  const totalLen = cumLen[dense.length - 1] || 1;

  const out: Point2D[] = [];
  let cursor = 1;
  for (let i = 0; i < count; i++) {
    const target = (i / (count - 1)) * totalLen;
    while (cursor < dense.length - 1 && cumLen[cursor] < target) {
      cursor++;
    }
    const prevLen = cumLen[cursor - 1];
    const segLen = cumLen[cursor] - prevLen;
    const localT = segLen > 1e-6 ? Math.max(0, Math.min(1, (target - prevLen) / segLen)) : 0;
    const p0 = dense[cursor - 1];
    const p1 = dense[cursor];
    out.push([p0[0] + (p1[0] - p0[0]) * localT, p0[1] + (p1[1] - p0[1]) * localT]);
  }
  return out;
}

const RAW_PROFESSION_SCENES: readonly MorphSceneRaw[] = [
  {
    id: 'product_management',
    label: 'Gestão de produtos',
    cmds: [
      ['M', 124, 38],
      ['L', 144, 58],
      ['L', 124, 78],
      ['L', 104, 58],
      ['L', 124, 38],
      ['L', 104, 58],
      ['L', 124, 78],
      ['L', 128, 112],
      ['L', 128, 150],
      ['L', 108, 150],
      ['L', 108, 162],
      ['Q', 108, 170, 100, 170],
      ['L', 56, 170],
      ['Q', 48, 170, 48, 160],
      ['L', 48, 144],
      ['Q', 48, 136, 56, 136],
      ['L', 100, 136],
      ['Q', 108, 136, 108, 144],
      ['L', 108, 154],
      ['L', 128, 154],
      ['L', 128, 126],
      ['Q', 128, 118, 136, 118],
      ['L', 186, 118],
      ['Q', 194, 118, 194, 126],
      ['L', 194, 152],
      ['Q', 194, 160, 186, 160],
      ['L', 136, 160],
      ['Q', 128, 160, 128, 152],
    ],
    nodes: [
      [124, 38, 6.2, true],
      [96, 98, 4.6, false],
      [78, 153, 5.5, true],
      [154, 98, 4.6, false],
      [180, 74, 5.6, true],
      [164, 139, 5.6, true],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [1, 5],
      [0, 3],
      [3, 4],
      [3, 5],
    ],
  },
  {
    id: 'software_engineering',
    label: 'Engenheiro(a) de software',
    cmds: [
      ['M', 96, 68],
      ['C', 82, 82, 66, 98, 54, 114],
      ['C', 68, 134, 86, 156, 104, 178],
      ['C', 114, 138, 126, 96, 136, 56],
      ['C', 156, 76, 176, 96, 194, 118],
      ['C', 180, 136, 164, 152, 148, 168],
    ],
    nodes: [
      [102, 58, 5.6, true],
      [74, 116, 4.8, false],
      [122, 106, 6.2, true],
      [120, 144, 4.8, false],
      [170, 126, 6.0, true],
      [148, 78, 4.2, false],
    ],
    edges: [
      [0, 2],
      [1, 2],
      [2, 3],
      [2, 4],
      [2, 5],
    ],
  },
  {
    id: 'engineering',
    label: 'Engenharia',
    cmds: [
      ['M', 46, 170],
      ['L', 68, 170],
      ['L', 68, 76],
      ['C', 94, 150, 154, 150, 180, 76],
      ['L', 180, 170],
      ['L', 202, 170],
      ['L', 56, 170],
    ],
    nodes: [
      [68, 76, 6.0, true],
      [124, 60, 6.2, true],
      [180, 76, 6.0, true],
      [96, 110, 4.6, false],
      [152, 110, 4.6, false],
      [124, 134, 5.0, false],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [0, 3],
      [3, 5],
      [5, 4],
      [4, 2],
      [1, 5],
    ],
  },
  {
    id: 'human_resources',
    label: 'Recursos humanos',
    cmds: [
      ['M', 46, 174],
      ['C', 50, 144, 54, 132, 68, 132],
      ['C', 82, 132, 84, 144, 88, 166],
      ['C', 92, 126, 98, 108, 124, 108],
      ['C', 150, 108, 156, 126, 160, 166],
      ['C', 164, 144, 166, 132, 180, 132],
      ['C', 194, 132, 198, 144, 202, 174],
    ],
    nodes: [
      [64, 102, 4.8, false],
      [94, 60, 5.0, false],
      [124, 78, 6.4, true],
      [154, 60, 5.0, false],
      [184, 102, 4.8, false],
      [124, 142, 5.8, true],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [0, 2],
      [2, 3],
      [3, 4],
      [2, 4],
      [2, 5],
    ],
  },
  {
    id: 'finance',
    label: 'Finanças',
    cmds: [
      ['M', 48, 174],
      ['L', 48, 148],
      ['Q', 48, 144, 52, 144],
      ['L', 72, 144],
      ['Q', 76, 144, 76, 148],
      ['L', 76, 174],
      ['L', 104, 174],
      ['L', 104, 122],
      ['Q', 104, 118, 108, 118],
      ['L', 130, 118],
      ['Q', 134, 118, 134, 122],
      ['L', 134, 174],
      ['L', 160, 174],
      ['L', 160, 90],
      ['Q', 160, 86, 164, 86],
      ['L', 186, 86],
      ['Q', 190, 86, 190, 90],
      ['L', 190, 174],
      ['L', 204, 174],
    ],
    nodes: [
      [62, 128, 4.8, false],
      [92, 108, 5.0, false],
      [122, 88, 5.5, true],
      [152, 68, 5.8, true],
      [184, 44, 6.8, true],
      [152, 68, 4.0, false],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    cmds: [
      ['M', 56, 132],
      ['L', 56, 106],
      ['L', 138, 72],
      ['L', 138, 156],
      ['L', 78, 132],
      ['L', 74, 162],
      ['L', 92, 162],
      ['L', 90, 136],
      ['C', 114, 122, 142, 96, 154, 84],
      ['C', 164, 98, 166, 118, 158, 136],
    ],
    nodes: [
      [146, 68, 4.6, false],
      [166, 52, 5.2, true],
      [182, 82, 4.8, false],
      [194, 112, 6.4, true],
      [176, 142, 4.8, false],
      [162, 170, 4.6, false],
    ],
    edges: [
      [0, 1],
      [1, 3],
      [2, 3],
      [0, 3],
      [3, 4],
      [4, 5],
    ],
  },
  {
    id: 'sales',
    label: 'Vendas',
    cmds: [
      ['M', 50, 76],
      ['C', 82, 62, 166, 62, 198, 76],
      ['C', 166, 86, 82, 86, 50, 76],
      ['C', 74, 94, 104, 112, 108, 132],
      ['L', 110, 170],
      ['Q', 124, 176, 138, 170],
      ['L', 140, 132],
      ['C', 144, 112, 174, 94, 198, 76],
    ],
    nodes: [
      [86, 82, 5.0, false],
      [124, 74, 4.6, false],
      [162, 82, 5.0, false],
      [112, 116, 4.8, false],
      [136, 116, 4.8, false],
      [124, 152, 6.8, true],
    ],
    edges: [
      [0, 3],
      [1, 3],
      [1, 4],
      [2, 4],
      [3, 5],
      [4, 5],
    ],
  },
  {
    id: 'operations',
    label: 'Operações',
    cmds: [
      ['M', 124, 122],
      ['C', 150, 76, 200, 80, 200, 122],
      ['C', 200, 164, 150, 168, 124, 122],
      ['C', 98, 76, 48, 80, 48, 122],
      ['C', 48, 164, 98, 168, 124, 122],
    ],
    nodes: [
      [76, 86, 5.0, false],
      [124, 62, 6.2, true],
      [172, 86, 5.0, false],
      [124, 122, 5.8, true],
      [76, 158, 5.0, false],
      [172, 158, 5.0, false],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [0, 3],
      [2, 3],
      [3, 4],
      [3, 5],
    ],
  },
  {
    id: 'data_science',
    label: 'Ciência de dados',
    cmds: [
      ['M', 50, 68],
      ['L', 50, 170],
      ['L', 200, 170],
      ['C', 170, 168, 156, 158, 142, 120],
      ['C', 134, 96, 128, 88, 122, 88],
      ['C', 116, 88, 110, 96, 102, 120],
      ['C', 88, 158, 74, 168, 54, 168],
    ],
    nodes: [
      [72, 150, 4.8, false],
      [96, 120, 5.2, false],
      [116, 74, 6.4, true],
      [142, 108, 5.2, true],
      [164, 96, 4.8, false],
      [186, 62, 6.4, true],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [2, 4],
      [3, 4],
      [4, 5],
    ],
  },
  {
    id: 'design',
    label: 'Design',
    cmds: [
      ['M', 64, 170],
      ['L', 64, 92],
      ['Q', 64, 78, 78, 84],
      ['L', 144, 168],
      ['L', 192, 152],
      ['L', 186, 74],
      ['Q', 184, 66, 174, 66],
      ['L', 130, 64],
      ['L', 110, 134],
    ],
    nodes: [
      [64, 170, 6.0, true],
      [68, 78, 4.8, false],
      [122, 64, 4.8, false],
      [126, 126, 6.2, true],
      [190, 74, 6.0, true],
      [186, 168, 4.8, false],
    ],
    edges: [
      [1, 3],
      [2, 3],
      [3, 5],
      [2, 4],
    ],
  },
  {
    id: 'scientist',
    label: 'Cientista',
    cmds: [
      ['M', 98, 56],
      ['L', 150, 56],
      ['L', 140, 58],
      ['L', 140, 86],
      ['L', 188, 162],
      ['Q', 194, 176, 176, 176],
      ['L', 72, 176],
      ['Q', 54, 176, 60, 162],
      ['L', 108, 86],
      ['L', 108, 58],
    ],
    nodes: [
      [144, 72, 5.4, true],
      [104, 86, 4.8, false],
      [124, 112, 5.6, false],
      [124, 144, 6.6, true],
      [88, 156, 5.0, false],
      [160, 156, 5.0, false],
    ],
    edges: [
      [0, 2],
      [1, 2],
      [2, 3],
      [3, 4],
      [3, 5],
    ],
  },
  {
    id: 'legal',
    label: 'Jurídico',
    cmds: [
      ['M', 94, 178],
      ['L', 154, 178],
      ['L', 124, 178],
      ['L', 124, 58],
      ['L', 124, 84],
      ['L', 64, 92],
      ['L', 48, 138],
      ['L', 80, 138],
      ['L', 64, 92],
      ['L', 184, 92],
      ['L', 168, 138],
      ['L', 200, 138],
      ['L', 184, 92],
    ],
    nodes: [
      [124, 58, 6.4, true],
      [64, 92, 5.6, true],
      [184, 92, 5.6, true],
      [124, 114, 5.2, false],
      [64, 138, 4.2, false],
      [184, 138, 4.2, false],
    ],
    edges: [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
    ],
  },
];

const PROFESSION_SCENES: readonly MorphSceneCompiled[] = RAW_PROFESSION_SCENES.map((scene) => ({
  id: scene.id,
  label: scene.label,
  points: resamplePath(scene.cmds, SAMPLE_COUNT),
  nodes: scene.nodes,
  edges: scene.edges,
}));

export function getMorphSceneIndexForProfession(professionId?: ProfessionId): number | null {
  if (!professionId) return null;
  switch (professionId) {
    case 'product_management':
    case 'founder':
      return 0;
    case 'software_engineering':
      return 1;
    case 'engineering':
      return 2;
    case 'human_resources':
    case 'educator':
      return 3;
    case 'finance':
      return 4;
    case 'marketing':
    case 'writer':
      return 5;
    case 'sales':
      return 6;
    case 'operations':
    case 'consultant':
    case 'other':
      return 7;
    case 'data_science':
    case 'researcher':
      return 8;
    case 'design':
    case 'content_creation':
      return 9;
    case 'scientist':
    case 'student':
    case 'healthcare':
      return 10;
    case 'legal':
      return 11;
    default:
      return 0;
  }
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

interface LiveSnapshot {
  points: [number, number][];
  nodes: [number, number, number, boolean][];
  edges: readonly (readonly [number, number])[];
}

interface ManualTransitionState {
  from: LiveSnapshot;
  toIdx: number;
  startMs: number;
  durationMs: number;
  holdUntilMs: number;
}

function cloneSceneSnapshot(scene: MorphSceneCompiled): LiveSnapshot {
  return {
    points: scene.points.map(([x, y]) => [x, y]),
    nodes: scene.nodes.map(([x, y, r, halo]) => [x, y, r, halo]),
    edges: scene.edges,
  };
}

interface WelcomeMorphIllustrationProps {
  variant?: 'hero' | 'compact';
  activeProfessionId?: ProfessionId;
  isDark?: boolean;
}

export const WelcomeMorphIllustration: React.FC<WelcomeMorphIllustrationProps> = ({
  variant = 'hero',
  activeProfessionId,
  isDark,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const lockedSceneIdx = getMorphSceneIndexForProfession(activeProfessionId);
  const [displaySceneIdx, setDisplaySceneIdx] = useState<number>(() => lockedSceneIdx ?? 0);
  const staticSceneIdx = prefersReducedMotion ? displaySceneIdx : null;
  const [docTheme, setDocTheme] = useState<string>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-theme') || 'obsidian'
      : 'obsidian',
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const displayIdxRef = useRef<number>(lockedSceneIdx ?? 0);
  const loopOriginIdxRef = useRef<number>(lockedSceneIdx ?? 0);
  const loopEpochRef = useRef<number>(
    typeof performance !== 'undefined' ? performance.now() : Date.now(),
  );
  const manualTransitionRef = useRef<ManualTransitionState | null>(null);
  const lastSnapshotRef = useRef<LiveSnapshot>(
    cloneSceneSnapshot(PROFESSION_SCENES[lockedSceneIdx ?? 0]),
  );

  useEffect(() => {
    if (typeof isDark === 'boolean' || typeof document === 'undefined') return;
    const root = document.documentElement;
    const syncTheme = () => {
      setDocTheme(root.getAttribute('data-theme') || 'obsidian');
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [isDark]);

  const resolvedIsDark =
    typeof isDark === 'boolean'
      ? isDark
      : ['obsidian', 'claude', 'glass'].includes(docTheme);

  const isHero = variant === 'hero';
  const isCompactLocked = !isHero && lockedSceneIdx !== null;

  const updateDisplayedIdx = useCallback((nextIdx: number) => {
    if (displayIdxRef.current !== nextIdx) {
      displayIdxRef.current = nextIdx;
      setDisplaySceneIdx(nextIdx);
    }
  }, []);

  const triggerManualMorph = useCallback(
    (targetIdx: number, holdMs = MANUAL_HOLD_MS) => {
      const clamped = ((targetIdx % PROFESSION_SCENES.length) + PROFESSION_SCENES.length) % PROFESSION_SCENES.length;
      const now = performance.now();
      manualTransitionRef.current = {
        from: {
          points: lastSnapshotRef.current.points.map(([x, y]) => [x, y]),
          nodes: lastSnapshotRef.current.nodes.map(([x, y, r, halo]) => [x, y, r, halo]),
          edges: lastSnapshotRef.current.edges,
        },
        toIdx: clamped,
        startMs: now,
        durationMs: MANUAL_MORPH_MS,
        holdUntilMs: now + MANUAL_MORPH_MS + holdMs,
      };
      updateDisplayedIdx(clamped);
    },
    [updateDisplayedIdx],
  );

  useEffect(() => {
    if (lockedSceneIdx === null) return;
    triggerManualMorph(lockedSceneIdx, Number.MAX_SAFE_INTEGER);
  }, [lockedSceneIdx, triggerManualMorph]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const inkColor = resolvedIsDark ? '#F5F3EE' : '#1C1917';
    const accentColor = resolvedIsDark ? '#5EEAD4' : '#1B6B52';

    const syncCanvasSize = () => {
      const rectW = container.clientWidth || (isHero ? 228 : isCompactLocked ? 104 : 116);
      const rectH = container.clientHeight || (isHero ? 190 : isCompactLocked ? 64 : 96);
      const dpr = Math.min(window.devicePixelRatio || 2, 3);
      const targetW = Math.max(1, Math.round(rectW * dpr));
      const targetH = Math.max(1, Math.round(rectH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      return { rectW, rectH, dpr };
    };

    let sizeInfo = syncCanvasSize();

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderFrameAt = (nowMs: number) => {

      const { rectW, rectH, dpr } = sizeInfo;
      const scale = Math.min(rectW / VIEW_W, rectH / VIEW_H);
      const offsetX = (rectW - VIEW_W * scale) / 2;
      const offsetY = (rectH - VIEW_H * scale) / 2;

      let fromPoints: readonly Point2D[];
      let toPoints: readonly Point2D[];
      let fromNodes: readonly ConstellationNode[];
      let toNodes: readonly ConstellationNode[];
      let fromEdges: readonly (readonly [number, number])[];
      let toEdges: readonly (readonly [number, number])[];
      let morphT = 0;
      let morphEased = 0;

      const manual = prefersReducedMotion ? null : manualTransitionRef.current;

      if (staticSceneIdx !== null) {
        const scene = PROFESSION_SCENES[lockedSceneIdx ?? staticSceneIdx];
        fromPoints = toPoints = scene.points;
        fromNodes = toNodes = scene.nodes;
        fromEdges = toEdges = scene.edges;
      } else if (lockedSceneIdx !== null) {
        const targetScene = PROFESSION_SCENES[lockedSceneIdx];
        if (manual && manual.toIdx === lockedSceneIdx && nowMs - manual.startMs < manual.durationMs) {
          morphT = Math.max(0, Math.min(1, (nowMs - manual.startMs) / manual.durationMs));
          morphEased = easeInOutCubic(morphT);
          fromPoints = manual.from.points;
          toPoints = targetScene.points;
          fromNodes = manual.from.nodes;
          toNodes = targetScene.nodes;
          fromEdges = manual.from.edges;
          toEdges = targetScene.edges;
        } else {
          morphT = 0;
          morphEased = 0;
          fromPoints = targetScene.points;
          toPoints = targetScene.points;
          fromNodes = targetScene.nodes;
          toNodes = targetScene.nodes;
          fromEdges = targetScene.edges;
          toEdges = targetScene.edges;
          updateDisplayedIdx(lockedSceneIdx);
        }
      } else if (manual) {
        const targetScene = PROFESSION_SCENES[manual.toIdx];
        if (nowMs - manual.startMs < manual.durationMs) {
          morphT = Math.max(0, Math.min(1, (nowMs - manual.startMs) / manual.durationMs));
          morphEased = easeInOutCubic(morphT);
          fromPoints = manual.from.points;
          toPoints = targetScene.points;
          fromNodes = manual.from.nodes;
          toNodes = targetScene.nodes;
          fromEdges = manual.from.edges;
          toEdges = targetScene.edges;
        } else if (nowMs < manual.holdUntilMs) {
          morphT = 0;
          morphEased = 0;
          fromPoints = targetScene.points;
          toPoints = targetScene.points;
          fromNodes = targetScene.nodes;
          toNodes = targetScene.nodes;
          fromEdges = targetScene.edges;
          toEdges = targetScene.edges;
        } else {
          loopOriginIdxRef.current = manual.toIdx;
          loopEpochRef.current = nowMs;
          manualTransitionRef.current = null;
          morphT = 0;
          morphEased = 0;
          fromPoints = targetScene.points;
          toPoints = targetScene.points;
          fromNodes = targetScene.nodes;
          toNodes = targetScene.nodes;
          fromEdges = targetScene.edges;
          toEdges = targetScene.edges;
        }
      } else {
        const elapsed = Math.max(0, nowMs - loopEpochRef.current);
        const totalScenes = PROFESSION_SCENES.length;
        const slotOffset = Math.floor(elapsed / SLOT_MS);
        const inSlotMs = elapsed % SLOT_MS;
        const fromIdx = (loopOriginIdxRef.current + slotOffset) % totalScenes;
        const nextIdx = (fromIdx + 1) % totalScenes;
        const fromScene = PROFESSION_SCENES[fromIdx];
        const nextScene = PROFESSION_SCENES[nextIdx];

        if (inSlotMs <= HOLD_MS) {
          morphT = 0;
          morphEased = 0;
          updateDisplayedIdx(fromIdx);
        } else {
          morphT = Math.max(0, Math.min(1, (inSlotMs - HOLD_MS) / MORPH_MS));
          morphEased = easeInOutCubic(morphT);
          updateDisplayedIdx(morphEased >= 0.5 ? nextIdx : fromIdx);
        }

        fromPoints = fromScene.points;
        toPoints = nextScene.points;
        fromNodes = fromScene.nodes;
        toNodes = nextScene.nodes;
        fromEdges = fromScene.edges;
        toEdges = nextScene.edges;
      }

      const flowAmp = Math.sin(morphT * Math.PI) * 3.5;
      const curPoints: [number, number][] = new Array(SAMPLE_COUNT);
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        const u = i / (SAMPLE_COUNT - 1);
        const wave = flowAmp * Math.sin(u * Math.PI * 2);
        const px = fromPoints[i][0] + (toPoints[i][0] - fromPoints[i][0]) * morphEased + wave * 0.45;
        const py = fromPoints[i][1] + (toPoints[i][1] - fromPoints[i][1]) * morphEased - wave;
        curPoints[i] = [px, py];
      }

      const curNodes: [number, number, number, boolean][] = new Array(fromNodes.length);
      for (let i = 0; i < fromNodes.length; i++) {
        const fn = fromNodes[i];
        const tn = toNodes[i] || fn;
        curNodes[i] = [
          fn[0] + (tn[0] - fn[0]) * morphEased,
          fn[1] + (tn[1] - fn[1]) * morphEased,
          fn[2] + (tn[2] - fn[2]) * morphEased,
          tn[3] || fn[3],
        ];
      }

      lastSnapshotRef.current = {
        points: curPoints,
        nodes: curNodes,
        edges: morphEased >= 0.5 ? toEdges : fromEdges,
      };

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rectW, rectH);
      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      const pulseScale = prefersReducedMotion ? 1 : 1 + 0.08 * Math.sin(nowMs * 0.0032);

      // 1. Soft emerald outer halos
      for (let i = 0; i < curNodes.length; i++) {
        const [nx, ny, nr, haloFrom] = fromNodes[i];
        const haloTo = (toNodes[i] || fromNodes[i])[3];
        const haloStrength =
          (haloFrom ? 1 : 0) * (1 - morphEased) + (haloTo ? 1 : 0) * morphEased;
        if (haloStrength <= 0.02) continue;

        const cx = curNodes[i][0];
        const cy = curNodes[i][1];
        const baseR = curNodes[i][2] * (haloStrength > 0.5 ? pulseScale : 1);

        ctx.globalAlpha = 0.14 * haloStrength;
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 2.7, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 0.26 * haloStrength;
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 2.1, 0, Math.PI * 2);
        ctx.stroke();

        // Keep strict ref use tidy without unused locals warning
        void nx;
        void ny;
        void nr;
      }

      // 2. Emerald constellation connector edges (cross-faded)
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';

      if (1 - morphEased > 0.02) {
        ctx.globalAlpha = (1 - morphEased) * 0.72;
        ctx.beginPath();
        for (const [a, b] of fromEdges) {
          const na = curNodes[a];
          const nb = curNodes[b];
          if (!na || !nb) continue;
          ctx.moveTo(na[0], na[1]);
          ctx.lineTo(nb[0], nb[1]);
        }
        ctx.stroke();
      }

      if (morphEased > 0.02) {
        ctx.globalAlpha = morphEased * 0.72;
        ctx.beginPath();
        for (const [a, b] of toEdges) {
          const na = curNodes[a];
          const nb = curNodes[b];
          if (!na || !nb) continue;
          ctx.moveTo(na[0], na[1]);
          ctx.lineTo(nb[0], nb[1]);
        }
        ctx.stroke();
      }

      // 3. Continuous hand-drawn calligraphic ink stroke
      ctx.globalAlpha = 1;
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = isHero ? 4.5 : 5.0;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(curPoints[0][0], curPoints[0][1]);
      for (let i = 1; i < curPoints.length - 1; i++) {
        const mx = (curPoints[i][0] + curPoints[i + 1][0]) * 0.5;
        const my = (curPoints[i][1] + curPoints[i + 1][1]) * 0.5;
        ctx.quadraticCurveTo(curPoints[i][0], curPoints[i][1], mx, my);
      }
      const lastPt = curPoints[curPoints.length - 1];
      ctx.lineTo(lastPt[0], lastPt[1]);
      ctx.stroke();

      // 4. Crisp emerald constellation nodes on top
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = 0.96;
      for (let i = 0; i < curNodes.length; i++) {
        const [cx, cy, nr, halo] = curNodes[i];
        const radius = halo ? nr * (1 + 0.04 * (pulseScale - 1)) : nr;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    };

    // Synchronous Frame 0 paint BEFORE first browser frame -> 0 ms visible delay
    renderFrameAt(performance.now());

    let disposed = false;
    let rafId = 0;
    let isInViewport = true;
    const isVisible = () => isInViewport && !document.hidden;
    let hiddenAtMs: number | null =
      typeof document !== 'undefined' && document.hidden ? performance.now() : null;

    const tick = (nowMs: number) => {
      rafId = 0;
      if (disposed || !isVisible()) {
        return;
      }
      renderFrameAt(nowMs);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed || rafId !== 0 || prefersReducedMotion || !isVisible()) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const handleVisibilityChange = () => {
      if (disposed || typeof document === 'undefined') return;
      if (!isVisible()) {
        stopLoop();
        if (hiddenAtMs === null) {
          hiddenAtMs = performance.now();
        }
        return;
      }

      const nowMs = performance.now();
      if (hiddenAtMs !== null) {
        const pausedMs = Math.max(0, nowMs - hiddenAtMs);
        loopEpochRef.current += pausedMs;
        const manual = manualTransitionRef.current;
        if (manual) {
          manual.startMs += pausedMs;
          if (
            Number.isFinite(manual.holdUntilMs) &&
            manual.holdUntilMs < Number.MAX_SAFE_INTEGER / 2
          ) {
            manual.holdUntilMs += pausedMs;
          }
        }
        hiddenAtMs = null;
      }

      sizeInfo = syncCanvasSize();
      renderFrameAt(nowMs);
      startLoop();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof document === 'undefined' || !document.hidden) {
      startLoop();
    }

    const intersectionObserver = typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(([entry]) => {
          if (!entry || isInViewport === entry.isIntersecting) return;
          isInViewport = entry.isIntersecting;
          handleVisibilityChange();
        });
    intersectionObserver?.observe(container);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        sizeInfo = syncCanvasSize();
        if (isVisible()) {
          renderFrameAt(performance.now());
        }
      });
      ro.observe(container);
    }

    return () => {
      disposed = true;
      stopLoop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      ro?.disconnect();
      intersectionObserver?.disconnect();
    };
  }, [resolvedIsDark, isHero, isCompactLocked, lockedSceneIdx, prefersReducedMotion, staticSceneIdx, updateDisplayedIdx]);

  const handleSelectIndex = (idx: number) => {
    triggerManualMorph(idx);
  };

  const handleCycleNext = () => {
    triggerManualMorph((displayIdxRef.current + 1) % PROFESSION_SCENES.length);
  };

  const displayedBadgeText = PROFESSION_SCENES[displaySceneIdx]?.label || PROFESSION_SCENES[0].label;
  const dotTotal = 6;
  const activeDotIndex = displaySceneIdx % dotTotal;

  return (
    <div className="flex flex-col items-center">
      <div
        ref={containerRef}
        className={`relative flex items-center justify-center ${
          isHero
            ? 'w-[208px] sm:w-[228px] h-[174px] sm:h-[190px] max-h-[24dvh]'
            : isCompactLocked
              ? 'w-[104px] h-[64px]'
              : 'w-[116px] h-[96px]'
        }`}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="w-full h-full block pointer-events-none select-none"
        />
      </div>

      {isHero && (
        <div className="mt-1 mb-4 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={handleCycleNext}
            aria-label="Alternar área ilustrada"
            className="min-h-[28px] px-3 py-1 rounded-full border text-[11.5px] font-semibold flex items-center gap-1.5 transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-hero)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent)',
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: 'var(--accent)' }}
              aria-hidden="true"
            />
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={displayedBadgeText}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={{ duration: prefersReducedMotion ? 0.08 : 0.18, ease: META_EASE }}
              >
                {displayedBadgeText}
              </motion.span>
            </AnimatePresence>
          </button>

          <div className="flex items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: dotTotal }).map((_, idx) => {
              const active = idx === activeDotIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  tabIndex={-1}
                  onClick={() => handleSelectIndex(idx)}
                  className="h-1.5 rounded-full transition-all duration-300"
                  style={{
                    width: active ? '18px' : '6px',
                    backgroundColor: active ? 'var(--accent)' : 'var(--border-strong)',
                  }}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
