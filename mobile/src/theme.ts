import { useApp } from './store/app';
import type { Priority } from './core/types';

const base = {
  bg: '#F8FAFC',
  card: '#FFFFFF',
  ink: '#0F172A',
  muted: '#475569',
  line: '#E2E8F0',
  brand: '#0F766E',
  brandSoft: '#CCFBF1',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warn: '#B45309',
  warnSoft: '#FEF3C7',
  ok: '#15803D',
  okSoft: '#DCFCE7',
  onDanger: '#FFFFFF',
  onBrand: '#FFFFFF',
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
