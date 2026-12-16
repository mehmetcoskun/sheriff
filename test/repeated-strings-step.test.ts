import { describe, expect, it } from 'vitest';
import { repeatedStringsStep } from '#src/steps/strings/repeated-strings-step';
import type { StepOutcome } from '#src/types';
import { findingsOf, linkTools, makeApp, makeProject } from './fixture';

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, jsx: 'preserve', module: 'Preserve', moduleResolution: 'bundler', types: [] },
  include: ['src'],
});
const JSX_TYPES =
  'declare global { namespace JSX { interface Element {} interface IntrinsicElements { div: { className?: string; title?: string; style?: Record<string, string> } } } }\nexport {};';

async function outcomeOf(files: Record<string, string>): Promise<StepOutcome> {
  const dir = await makeProject({ 'tsconfig.json': TSCONFIG, 'src/jsx.d.ts': JSX_TYPES, ...files });
  await linkTools(dir);
  return repeatedStringsStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir);
}

async function textsOf(files: Record<string, string>): Promise<string[]> {
  return findingsOf(await outcomeOf(files)).map((finding) => `${finding.file}:${String(finding.line ?? 0)} ${finding.text}`);
}

describe('repeatedStringsStep (R11.6)', () => {
  it('fails the same text written as a value twice in the app, once per text at its first place', async () => {
    const files = {
      'src/a.ts': "export const save = () => localStorage.setItem('authToken', 'x');\nexport const read = () => localStorage.getItem('authToken');",
      'src/b.ts': "export const clear = () => localStorage.removeItem('authToken');",
    };
    expect(await textsOf(files)).toEqual(["src/a.ts:1 tekrar eden yazı 'authToken' 3 yerde (ayrıca src/a.ts:2, src/b.ts:1); adlı bir sabite taşınmalı"]);
  });

  it('leaves alone a text whose type is a union of strings that names it, in a value, a comparison and a case', async () => {
    const source = [
      "type Mode = 'light' | 'dark';",
      'declare function paint(mode: Mode): void;',
      "export const first = () => paint('dark');",
      "export const second: Mode = 'dark';",
      "export const isDark = (mode: Mode) => mode === 'dark';",
      "export const label = (mode: Mode) => { switch (mode) { case 'dark': return 1; default: return 2; } };",
      "export const kind = (value: unknown) => typeof value === 'string' || typeof value === 'string';",
    ].join('\n');
    expect(await textsOf({ 'src/a.ts': source })).toEqual([]);
  });

  it('leaves alone module names, keys, types, directives, translations, JSX text, test code and an UPPER_SNAKE constant', async () => {
    const source = [
      "'use client';",
      "import { a } from './shared';",
      "export { a } from './shared';",
      "export const KEYS = { title: 'title', other: 'title' };",
      "export const record = { 'title': 1, other: { title: 2 } };",
      "export const pick = (value: Record<string, number>) => value['title'] ?? value['title'];",
      "export type Name = 'title' | 'other';",
      "export const shown = [t('page.title'), t('page.title')];",
      "export const view = <div>{'title text'}{'title text'}</div>;",
      'declare function t(key: string): string;',
    ].join('\n');
    const files = {
      'src/shared.ts': "'use client';\nexport const a = 1;",
      'src/a.tsx': source,
      'src/a.test.ts': "export const one = 'repeated';\nexport const two = 'repeated';",
    };
    expect(await textsOf(files)).toEqual([]);
  });
});

describe('repeatedStringsStep exemptions (R11.6)', () => {
  it('counts only texts of three or more characters with a letter, and one written once', async () => {
    const files = { 'src/a.ts': "export const a = ['px', 'px', '123', '123', '---', '---', 'once'];" };
    expect(await textsOf(files)).toEqual([]);
  });

  it('counts a JSX attribute value of plain string type, but not class lists and styles, which KK 44 names as components', async () => {
    const files = {
      'src/a.tsx': [
        'declare function cn(...parts: unknown[]): string;',
        'export const one = <div title="kart başlığı" className="card shadow" style={{ padding: "10px 12px" }} />;',
        'export const two = <div title="kart başlığı" className={cn("card shadow", false && "opacity-50")} style={{ padding: "10px 12px" }} />;',
        "export const three = cn('opacity-50');",
      ].join('\n'),
    };
    expect(await textsOf(files)).toEqual(["src/a.tsx:2 tekrar eden yazı 'kart başlığı' 2 yerde (ayrıca src/a.tsx:3); adlı bir sabite taşınmalı"]);
  });

  it('leaves alone translation files and the names decorators give: arguments, columns, members', async () => {
    const source = [
      'declare function Args(name: string): ParameterDecorator;',
      'declare function Index(fields: string[]): ClassDecorator;',
      "@Index(['organizationId'])",
      "@Index(['organizationId', 'date'])",
      'export class Spend {',
      '  organizationId = 1;',
      '  date = 2;',
      "  find(@Args('input') input: string, @Args('input') first: string, @Args('input') second: string) { return [input, first, second]; }",
      '}',
    ].join('\n');
    const files = {
      'src/spend.ts': source,
      'src/locales/tr.ts': "export default { status: 'Durum', filter: 'Durum' };",
    };
    expect(await textsOf(files)).toEqual([]);
  });

  it('counts wording with spaces inside a decorator, such as a repeated description', async () => {
    const source = [
      'declare function Args(name: string): ParameterDecorator;',
      'declare function Index(fields: string[]): ClassDecorator;',
      'declare class Tenant {}',
      "@Index(['organizationId'])",
      'export class Spend extends Tenant {',
      "  list(@Args('pagination') pagination = 1) { return pagination; }",
      '}',
      "@Index(['organizationId', 'created at'])",
      'export class Lead extends Tenant {',
      "  list(@Args('pagination') pagination = 2) { return pagination; }",
      "  name() { return 'created at'; }",
      '}',
    ].join('\n');
    expect(await textsOf({ 'src/spend.ts': source })).toEqual([
      "src/spend.ts:8 tekrar eden yazı 'created at' 2 yerde (ayrıca src/spend.ts:11); adlı bir sabite taşınmalı",
    ]);
  });
});
