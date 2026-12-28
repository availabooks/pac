import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deviceMode, textSize } from '../src/storage.js';

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
beforeEach(() => { vi.stubGlobal('localStorage', store()); vi.stubGlobal('sessionStorage', store()); });
afterEach(() => vi.unstubAllGlobals());

it('keeps the text size on the student’s own device', () => {
  deviceMode.set('own');
  expect(textSize.get()).toBe(100);
  textSize.set(150);
  expect(textSize.get()).toBe(150);
  expect(localStorage.getItem('pac.textSize')).toBe('150');
});

it('keeps it only for the session on a shared device', () => {
  deviceMode.set('shared');
  textSize.set(130);
  expect(textSize.get()).toBe(130);
  expect(localStorage.getItem('pac.textSize')).toBe(null);
});

it('falls back to 100% when the stored value is not one of the choices', () => {
  deviceMode.set('own');
  for (const bad of ['0', '-1', '5000', 'x', '']) { localStorage.setItem('pac.textSize', bad); expect(textSize.get()).toBe(100); }
});
