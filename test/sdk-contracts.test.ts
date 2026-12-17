import { describe, expect, it } from 'vitest';
import { structureStep } from '#src/steps/structure/structure-step';
import { findingsOf, linkTools, makeApp, makeProject } from './fixture';

const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['src'] });
const SDK = {
  'node_modules/auth-sdk/package.json': JSON.stringify({ name: 'auth-sdk', types: 'index.d.ts' }),
  'node_modules/auth-sdk/index.d.ts': [
    'export interface Provider {',
    '  exchange(client: string, code: string, verifier?: string, redirect?: string, resource?: URL): Promise<string>;',
    '  revoke(token: string): Promise<void>;',
    '}',
    '',
  ].join('\n'),
};
const LOCAL = 'export interface LocalProvider {\n  exchange(a1: string, a2: string, a3?: string, a4?: string, a5?: URL): Promise<string>;\n}\n';
const TOO_MANY = (count: number): string => `fonksiyon ${count} parametre alıyor (en çok 4); parametreleri bir nesnede topla`;

async function run(service: string[]): Promise<{ texts: string[]; notes: string[] }> {
  const dir = await makeProject({ ...SDK, 'tsconfig.json': TSCONFIG, 'src/local-provider.ts': LOCAL, 'src/oauth.ts': `${service.join('\n')}\n` });
  await linkTools(dir);
  const outcome = await structureStep.run(makeApp(dir, { hasReact: false }), dir);
  const notes = !Array.isArray(outcome) && 'notes' in outcome ? outcome.notes.map((note) => note.text) : [];
  return { texts: findingsOf(outcome).map((finding) => finding.text), notes };
}

describe('structureStep package interface parameters (KK 10)', () => {
  it('lets a method keep the positional signature a package interface fixes, proven by the type checker, and notes it', async () => {
    const service = [
      "import type { Provider } from 'auth-sdk';",
      'export class OAuth implements Provider {',
      '  async exchange(client: string, code: string, verifier?: string, redirect?: string, resource?: URL): Promise<string> {',
      '    return `${client}${code}${verifier ?? ""}${redirect ?? ""}${resource?.href ?? ""}`;',
      '  }',
      '  async revoke(_token: string): Promise<void> {}',
      '}',
    ];
    expect(await run(service)).toEqual({ texts: [], notes: ['istisna: exchange 5 parametre; imzayı auth-sdk arayüzü belirliyor'] });
  });

  it('fails a local interface, an extra parameter, a signature that does not fit and a rest parameter', async () => {
    const body = '{ return `${a1}${a2}`; }';
    const service = [
      "import type { Provider } from 'auth-sdk';",
      "import type { LocalProvider } from './local-provider';",
      'export class Local implements LocalProvider {',
      `  async exchange(a1: string, a2: string, a3?: string, a4?: string, a5?: URL): Promise<string> ${body}`,
      '}',
      'export class Extra implements Provider {',
      `  async exchange(a1: string, a2: string, a3?: string, a4?: string, a5?: URL, a6?: number): Promise<string> ${body}`,
      '  async revoke(): Promise<void> {}',
      '}',
      'export class Wrong implements Provider {',
      `  async exchange(a1: string, a2: string, a3?: string, a4?: string, a5?: number): Promise<string> ${body}`,
      '  async revoke(): Promise<void> {}',
      '}',
      'export class Rest implements Provider {',
      '  async exchange(a1: string, a2: string, a3?: string, a4?: string, ...rest: URL[]): Promise<string> { return `${a1}${a2}${rest.length}`; }',
      '  async revoke(): Promise<void> {}',
      '}',
    ];
    const { texts, notes } = await run(service);
    expect(texts).toEqual([TOO_MANY(5), TOO_MANY(6), TOO_MANY(5), TOO_MANY(5)]);
    expect(notes).toEqual([]);
  });
});
