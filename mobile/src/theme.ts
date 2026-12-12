import { useApp } from './store/app';
import type { Priority } from './core/types';

const base = {
  bg: '#F2F5F9',
  card: '#FFFFFF',
  ink: '#0B1324',
  muted: '#5B6678',
  line: '#E3E8EF',
  brand: '#0F766E',
  brandSoft: '#D5F5EE',
  danger: '#DC2626',
  dangerSoft: '#FDE4E6',
  warn: '#B45309',
  warnSoft: '#FEF3C7',
  ok: '#15803D',
  okSoft: '#DCFCE7',
  onDanger: '#FFFFFF',
  onBrand: '#FFFFFF',
  // gradients (start → end) and accent tints for tiles
  // every stop keeps white text at >= 4.5:1 (WCAG AA for normal text)
  brandGrad: ['#0F766E', '#0B4F4A'] as [string, string],
  dangerGrad: ['#DC2626', '#991B1B'] as [string, string],
  okGrad: ['#15803D', '#14532D'] as [string, string],
  blue: '#2563EB',
  blueSoft: '#E0EAFF',
  violet: '#7C3AED',
  violetSoft: '#EEE7FF',
  amber: '#D97706',
  amberSoft: '#FFF1D6',
};

const contrast: typeof base = {
  bg: '#FFFFFF',
  card: '#FFFFFF',
  ink: '#000000',
  muted: '#1F2937',
  line: '#000000',
  brand: '#0B4F49',
  brandSoft: '#E6FFFA',
  danger: '#B91C1C',
  dangerSoft: '#FFE4E4',
  warn: '#7C2D12',
  warnSoft: '#FFF7D6',
  ok: '#14532D',
  okSoft: '#E7FBEA',
  onDanger: '#FFFFFF',
  onBrand: '#FFFFFF',
  brandGrad: ['#0B4F49', '#0B4F49'],
  dangerGrad: ['#B91C1C', '#B91C1C'],
  okGrad: ['#14532D', '#14532D'],
  blue: '#1E3A8A',
  blueSoft: '#EEF3FF',
  violet: '#4C1D95',
  violetSoft: '#F3EEFF',
  amber: '#7C2D12',
  amberSoft: '#FFF7D6',
};

export type Colors = typeof base;

export function useTheme() {
  const hc = useApp((s) => s.settings.highContrast);
  const c = hc ? contrast : base;
  const scale = hc ? 1.25 : 1;
  const fs = (n: number) => Math.round(n * scale);
  return { c, fs, hc, borderWidth: hc ? 2 : 1 };
}

export function priorityColors(c: Colors, p: Priority) {
  if (p === 'P1') return { bg: c.danger, fg: c.onDanger, soft: c.dangerSoft };
  if (p === 'P2') return { bg: c.warn, fg: '#FFFFFF', soft: c.warnSoft };
  return { bg: c.ok, fg: '#FFFFFF', soft: c.okSoft };
}
