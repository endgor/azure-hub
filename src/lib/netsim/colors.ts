import type { ColorId } from './types';

export interface ColorToken {
  id: ColorId;
  label: string;
  /** Solid accent (borders, dots). */
  accent: string;
  /** Soft fill for containers. */
  fill: string;
  /** Slightly stronger fill for headers. */
  tint: string;
}

export const COLORS: ColorToken[] = [
  { id: 'none', label: 'Default', accent: '#94a3b8', fill: '#ffffff', tint: '#f8fafc' },
  { id: 'sky', label: 'Sky', accent: '#0ea5e9', fill: '#f0f9ff', tint: '#e0f2fe' },
  { id: 'violet', label: 'Violet', accent: '#8b5cf6', fill: '#f5f3ff', tint: '#ede9fe' },
  { id: 'emerald', label: 'Emerald', accent: '#10b981', fill: '#ecfdf5', tint: '#d1fae5' },
  { id: 'teal', label: 'Teal', accent: '#14b8a6', fill: '#f0fdfa', tint: '#ccfbf1' },
  { id: 'amber', label: 'Amber', accent: '#f59e0b', fill: '#fffbeb', tint: '#fef3c7' },
  { id: 'orange', label: 'Orange', accent: '#f97316', fill: '#fff7ed', tint: '#ffedd5' },
  { id: 'rose', label: 'Rose', accent: '#f43f5e', fill: '#fff1f2', tint: '#ffe4e6' },
  { id: 'slate', label: 'Slate', accent: '#64748b', fill: '#f8fafc', tint: '#f1f5f9' },
];

const BY_ID = new Map(COLORS.map((color) => [color.id, color]));

export function colorOf(id: ColorId | undefined): ColorToken {
  return BY_ID.get(id ?? 'none') ?? COLORS[0];
}
