import { describe, expect, it } from 'vitest';
import { parseJsonc, parseJsoncChecked } from '#src/source/parse-jsonc';

describe('parseJsonc (2.18)', () => {
  it('reads negative and explicitly positive numbers, nested too', () => {
    expect(parseJsonc('{ "a": -1, "b": [-2.5, +3], "c": { "d": -0.5e3 } }')).toEqual({ a: -1, b: [-2.5, 3], c: { d: -500 } });
  });

  it('reads comments and trailing commas, as tsconfig allows', () => {
    expect(parseJsoncChecked('{\n  // why\n  "a": 1,\n}')).toEqual({ value: { a: 1 }, error: null, offset: 0 });
  });

  it('gives no number for a minus on something else', () => {
    expect(parseJsonc('{ "a": -"x" }')).toEqual({ a: null });
  });
});
