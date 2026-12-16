import { describe, expect, it } from 'vitest';
import { structureStep } from '#src/steps/structure/structure-step';
import { findingsOf, makeApp, makeProject } from './fixture';

describe('structureStep', () => {
  it('collects path, component, hook, import and comment findings and skips generated code', async () => {
    const dir = await makeProject({
      'src/UserCard.tsx': "import { api } from '../api';\nexport function Card() { return <div />; }\n",
      'src/gql/graphql.ts': '/*\n generated\n*/\nexport const a = 1;\n',
    });
    expect(findingsOf(await structureStep.run(makeApp(dir), dir)).map((finding) => finding.text)).toEqual([
      'dosya adı küçük harf ve tireli olmalı',
      'Card bileşeni card.tsx dosyasında durmalı',
      'üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı: ../api',
    ]);
  });

  it('leaves component rules out of apps without React', async () => {
    const dir = await makeProject({ 'src/server.tsx': 'export function Server() { return null; }\nexport function Other() { return null; }\n' });
    expect(await structureStep.run(makeApp(dir, { hasReact: false }), dir)).toEqual([]);
  });
});
