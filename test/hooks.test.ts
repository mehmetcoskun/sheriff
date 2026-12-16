import { describe, expect, it } from 'vitest';
import { hookFindings } from '#src/steps/structure/hooks';
import { parse } from './fixture';

describe('hookFindings', () => {
  it('passes one exported hook in its kebab-named file, with private helper hooks beside it', () => {
    const source = parse('src/use-cart-total.ts', ['function useLines() { return []; }', 'export function useCartTotal() { return useLines().length; }']);
    expect(hookFindings(source)).toEqual([]);
    const constant = parse('src/use-cart.tsx', ['const useCart = () => 1;', 'export { useCart };']);
    expect(hookFindings(constant)).toEqual([]);
  });

  it('fails two exported hooks in one file', () => {
    const source = parse('src/use-cart.ts', ['export const useCart = () => 1;', 'export function useCartTotal() { return 2; }']);
    expect(hookFindings(source)).toEqual([{ file: 'src/use-cart.ts', text: 'bir dosyada birden çok dışa açık hook: useCart, useCartTotal' }]);
  });

  it('fails a hook whose file is not named after it', () => {
    const source = parse('src/cart-hooks.ts', ['export default function useCart() { return 1; }']);
    expect(hookFindings(source)).toEqual([{ file: 'src/cart-hooks.ts', text: "useCart hook'u use-cart.ts dosyasında durmalı" }]);
  });

  it('does not count re-exports or names that only start with use', () => {
    const source = parse('src/index.ts', [
      "export { useCart } from './use-cart';",
      "export { useTotal as useSum } from './use-total';",
      'export const user = 1;',
      'export const useless = 2;',
    ]);
    expect(hookFindings(source)).toEqual([]);
  });

  it('fails a component and a hook exported from the same file', () => {
    const source = parse('src/cart-view.tsx', ['export function CartView() { return null; }', 'export const useCartView = () => 1;']);
    expect(hookFindings(source)).toEqual([{ file: 'src/cart-view.tsx', text: 'bileşen ve hook aynı dosyadan dışa açılmaz: CartView, useCartView' }]);
  });
});
