import type { DisplayState, MontageSpec } from './types';

export function encodeShare(montage: MontageSpec, display: DisplayState): string {
  const json = JSON.stringify({ montage, display });
  return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
export function decodeShare(text: string): { montage: MontageSpec; display: DisplayState } | null {
  try {
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
    const x = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (!x?.montage?.electrodes || !x?.display) return null;
    return x;
  } catch { return null; }
}
export function applyHash(): boolean {
  const m = location.hash.match(/#m=([A-Za-z0-9_-]+)/);
  if (!m) return false;
  const x = decodeShare(m[1]);
  if (!x) return false;
  return true;
}
