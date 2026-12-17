import { describe, expect, it } from 'vitest';
import { contractCandidates, paramFindings } from '#src/steps/structure/params';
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

describe('paramFindings GraphQL query arguments (KK 10)', () => {
  const resolver = (imports: string, method: string): string[] => [
    imports,
    '@Resolver()',
    'export class CustomersResolver {',
    '  @Query(() => String)',
    `  ${method} { return a1; }`,
    '}',
  ];
  const named = "customers(@Args('a1') a1: string, @Args('a2') a2: string, @Args('a3') a3: string, @Args('a4') a4: string, @Args('a5') a5: string)";

  it('exempts a @Query method of a @Resolver class from @nestjs/graphql whose every parameter is a named @Args, under any alias', () => {
    expect(paramFindings(parse('src/a.resolver.ts', resolver("import { Args, Query, Resolver } from '@nestjs/graphql';", named)))).toEqual([]);
    const aliased = resolver("import { Args as Arg, Query as Read, Resolver as Gql } from '@nestjs/graphql';", named.replaceAll('@Args', '@Arg'))
      .join('\n')
      .replace('@Resolver', '@Gql')
      .replace('@Query', '@Read');
    expect(paramFindings(parse('src/b.resolver.ts', [aliased]))).toEqual([]);
    const spaced = resolver("import * as gql from '@nestjs/graphql';", named.replaceAll('@Args', '@gql.Args'))
      .join('\n')
      .replace('@Resolver', '@gql.Resolver')
      .replace('@Query', '@gql.Query');
    expect(paramFindings(parse('src/c.resolver.ts', [spaced]))).toEqual([]);
  });

  it('fails a mixed signature, an unnamed @Args, local decorators, a mutation and a controller', () => {
    const graphql = "import { Args, Query, Resolver, Mutation } from '@nestjs/graphql';";
    const lines = (source: string[]): number => paramFindings(parse('src/a.resolver.ts', source)).length;
    expect(lines(resolver(graphql, named.replace("@Args('a5') a5: string", 'a5: string')))).toBe(1);
    expect(lines(resolver(graphql, named.replace("@Args('a5')", '@Args()')))).toBe(1);
    expect(lines(resolver("import { Args, Query, Resolver } from './decorators';", named))).toBe(1);
    expect(lines(resolver(graphql, named).map((line) => line.replace('@Query', '@Mutation')))).toBe(1);
    const controller = [
      "import { Controller, Get, Query } from '@nestjs/common';",
      '@Controller()',
      'export class Api {',
      '  @Get()',
      `  ${named.replaceAll('@Args', '@Query')} { return a1; }`,
      '}',
    ];
    expect(lines(controller)).toBe(1);
  });
});

describe('paramFindings GraphQL decorators by scope (S1)', () => {
  const named = "customers(@Args('a1') a1: string, @Args('a2') a2: string, @Args('a3') a3: string, @Args('a4') a4: string, @Args('a5') a5: string)";
  const imports = "import { Args, Query, Resolver, ResolveField, Subscription, Context } from '@nestjs/graphql';";
  const resolverClass = (method: string, decorator = '@Query(() => String)'): string[] => [
    '@Resolver()',
    'export class CustomersResolver {',
    `  ${decorator}`,
    `  ${method} { return a1; }`,
    '}',
  ];
  const count = (lines: string[]): number => paramFindings(parse('src/a.resolver.ts', lines)).length;

  it('fails an empty @Args name, a second decorator on the parameter, @ResolveField and @Subscription', () => {
    expect(count([imports, ...resolverClass(named)])).toBe(0);
    expect(count([imports, ...resolverClass(named.replace("@Args('a5')", "@Args('')"))])).toBe(1);
    expect(count([imports, ...resolverClass(named.replace("@Args('a5')", "@Args('a5') @Context()"))])).toBe(1);
    expect(count([imports, ...resolverClass(named, '@ResolveField(() => String)')])).toBe(1);
    expect(count([imports, ...resolverClass(named, '@Subscription(() => String)')])).toBe(1);
  });

  it('fails decorators a local name hides, by namespace or by name, though the module imports the real ones', () => {
    const inner = (prefix: string): string[] => [
      `  return @${prefix}Resolver() class CustomersResolver {`,
      `    @${prefix}Query(() => String)`,
      `    ${named.replaceAll('@Args', `@${prefix}Args`)} { return a1; }`,
      '  };',
    ];
    const spaced = ["import * as gql from '@nestjs/graphql';", 'export function make(gql: Record<string, () => () => void>) {', ...inner('gql.'), '}'];
    expect(count(spaced)).toBe(1);
    expect(count(spaced.toSpliced(1, 1, 'export function make() {'))).toBe(0);
    const local = ['  const Resolver = () => () => undefined;', '  const Query = Resolver;', '  const Args = (_name: string) => () => undefined;'];
    expect(count([imports, 'export function build() {', ...local, ...inner(''), '}'])).toBe(1);
    expect(count([imports, 'export function build() {', ...inner(''), '}'])).toBe(0);
  });
});

describe('parameter reads and bodyless methods (S2)', () => {
  const PARAMS = 'a1: string, a2: string, a3?: string, a4?: string, a5?: string';
  const candidatesOf = (body: string[]): number =>
    contractCandidates(
      parse('src/a.ts', [
        "import type { Provider } from 'auth-sdk';",
        'export class OAuth implements Provider {',
        `  exchange(${PARAMS}) {`,
        ...body,
        '    return a1 + a2;',
        '  }',
        '}',
      ]),
    ).length;

  it('counts only a runtime read of the fifth parameter as using it', () => {
    expect(candidatesOf(['    console.log(a5);'])).toBe(1);
    expect(candidatesOf(['    const copy = [a5];', '    console.log(copy);'])).toBe(1);
    expect(candidatesOf(['    a5 += "x";'])).toBe(1);
    expect(candidatesOf([])).toBe(0);
    expect(candidatesOf(['    a5 = undefined;'])).toBe(0);
    expect(candidatesOf(['    [a5] = ["x"];'])).toBe(0);
    expect(candidatesOf(['    ({ value: a5 } = { value: "x" });'])).toBe(0);
    expect(candidatesOf(['    for (a5 of ["x"]) break;'])).toBe(0);
    expect(candidatesOf(['    type Resource = typeof a5;', '    const typed: Resource | undefined = undefined;', '    console.log(typed);'])).toBe(0);
    expect(candidatesOf(['    a5: for (;;) break a5;'])).toBe(0);
  });

  it('counts `arguments` as reading every position, unless a nested function owns it', () => {
    expect(candidatesOf(['    console.log(arguments[4]);'])).toBe(1);
    expect(candidatesOf(['    const later = function () { return arguments.length; };', '    console.log(later);'])).toBe(0);
  });

  it('fails five parameters on an overload signature, an abstract method and a declared class method', () => {
    const source = parse('src/b.ts', [
      'export class Overloaded {',
      `  run(${PARAMS}): void;`,
      '  run(...values: string[]) { return values; }',
      '}',
      `export abstract class Shape { abstract area(${PARAMS}): number; }`,
      `declare class Native { call(${PARAMS}): void; }`,
      'export const native = Native;',
    ]);
    expect(paramFindings(source).map((finding) => finding.line)).toEqual([2, 5, 6]);
  });
});
