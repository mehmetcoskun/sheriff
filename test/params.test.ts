import { describe, expect, it } from 'vitest';
import { paramFindings } from '#src/steps/structure/params';
import { parse } from './fixture';

const TOO_MANY = 'fonksiyon 5 parametre alıyor (en çok 4); parametreleri bir nesnede topla';

describe('paramFindings', () => {
  it('passes four parameters and fails five in functions, arrows and methods', () => {
    const source = parse('src/a.ts', [
      'export function four(a1: number, a2: number, a3: number, a4: number) { return a1 + a2 + a3 + a4; }',
      'export function five(a1: number, a2: number, a3: number, a4: number, a5: number) { return a1 + a5; }',
      'export const arrow = (a1: number, a2: number, a3: number, a4: number, a5: number) => a1 + a5;',
      'export class Cart { add(a1: number, a2: number, a3: number, a4: number, a5: number) { return a1 + a5; } }',
    ]);
    expect(paramFindings(source)).toEqual([
      { file: 'src/a.ts', line: 2, column: 8, text: TOO_MANY },
      { file: 'src/a.ts', line: 3, column: 22, text: TOO_MANY },
      { file: 'src/a.ts', line: 4, column: 24, text: TOO_MANY },
    ]);
  });

  it('does not count a TypeScript this parameter', () => {
    const source = parse('src/a.ts', ['export function bound(this: Window, a1: number, a2: number, a3: number, a4: number) { return a1 + a4; }']);
    expect(paramFindings(source)).toEqual([]);
  });

  it('exempts only the constructor of a class decorated from @nestjs/*', () => {
    const source = parse('src/orders.service.ts', [
      "import { Injectable as Service } from '@nestjs/common';",
      '@Service()',
      'export class OrdersService {',
      '  constructor(a1: string, a2: string, a3: string, a4: string, a5: string) {}',
      '  place(a1: string, a2: string, a3: string, a4: string, a5: string) { return a1 + a5; }',
      '}',
    ]);
    expect(paramFindings(source)).toEqual([{ file: 'src/orders.service.ts', line: 5, column: 8, text: TOO_MANY }]);
  });

  it('exempts a Nest class decorated through a namespace import', () => {
    const lines = [
      "import * as nest from '@nestjs/common';",
      '@nest.Injectable()',
      'export class OrdersService {',
      '  constructor(a1: string, a2: string, a3: string, a4: string, a5: string) {}',
      '}',
    ];
    expect(paramFindings(parse('src/orders.service.ts', lines))).toEqual([]);
    const other = [
      "import * as other from './decorators';",
      '@other.Injectable()',
      'export class Plain {',
      '  constructor(a1: string, a2: string, a3: string, a4: string, a5: string) {}',
      '}',
    ];
    expect(paramFindings(parse('src/plain.ts', other)).map((finding) => finding.line)).toEqual([4]);
  });

  it('does not exempt constructors of plain classes or of classes with a same-named decorator from elsewhere', () => {
    const source = parse('src/a.ts', [
      "import { Injectable } from './fake-nest';",
      '@Injectable()',
      'export class Fake { constructor(a1: string, a2: string, a3: string, a4: string, a5: string) {} }',
      'export class Plain { constructor(a1: string, a2: string, a3: string, a4: string, a5: string) {} }',
    ]);
    expect(paramFindings(source).map((finding) => finding.line)).toEqual([3, 4]);
  });
});
