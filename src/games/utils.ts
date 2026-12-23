export const ARENA_SIZE = 400;
export const ARENA_HALF = 200;

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleTo(ax: number, ay: number, bx: number, by: number): number {
  return Math.atan2(by - ay, bx - ax);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function circleIntersectsRect(
  cx: number,
  cy: number,
  r: number,
  rect: Rect
): boolean {
  const nearestX = clamp(cx, rect.x, rect.x + rect.w);
  const nearestY = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < r * r;
}

export function resolveCircleRect(
  cx: number,
  cy: number,
  r: number,
  rect: Rect
): { x: number; y: number; nx: number; ny: number; hit: boolean } {
  const nearestX = clamp(cx, rect.x, rect.x + rect.w);
  const nearestY = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) {
    return { x: cx, y: cy, nx: 0, ny: 0, hit: false };
  }
  const d = Math.sqrt(d2);
  if (d > 0.0001) {
    const push = r - d;
    const nx = dx / d;
    const ny = dy / d;
    return { x: cx + nx * push, y: cy + ny * push, nx, ny, hit: true };
  }
  // Inside rect center fallback
  const left = cx - rect.x;
  const right = rect.x + rect.w - cx;
  const top = cy - rect.y;
  const bottom = rect.y + rect.h - cy;
  const min = Math.min(left, right, top, bottom);
  if (min === left) return { x: rect.x - r, y: cy, nx: -1, ny: 0, hit: true };
  if (min === right) return { x: rect.x + rect.w + r, y: cy, nx: 1, ny: 0, hit: true };
  if (min === top) return { x: cx, y: rect.y - r, nx: 0, ny: -1, hit: true };
  return { x: cx, y: rect.y + rect.h + r, nx: 0, ny: 1, hit: true };
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}:${rem < 10 ? '0' : ''}${rem}` : `${s}s`;
}
