import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { manifestBin, packageBin } from '#src/source/package-bin';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step } from '#src/types';
import { located, matches, tail } from './tool-output';

const CONFIG_FILE = '.oxlintrc.json';
const UNIX_LINT_LINE = /^(.+?):(\d+):\d+: (.*)$/;
const TSCONFIG_ERROR = 'typescript(tsconfig-error)';

// The type-aware engine embeds TypeScript 7, which rejects some older tsconfig options; that is a tool limit, not a code finding.
function withTsconfigErrorsMerged(findings: Finding[]): Finding[] {
  const tsconfigFiles = [...new Set(findings.filter((finding) => finding.text.includes(TSCONFIG_ERROR)).map((finding) => finding.file))];
  const merged = tsconfigFiles.map((file) => ({
    file,
    text: 'tip bilgili lint bu tsconfig dosyasını okuyamıyor (TypeScript 7 ile kalkan ayar, ör. baseUrl ya da ./ ile başlamayan paths); tip bilgili kurallar ölçülemedi',
  }));
  return [...merged, ...findings.filter((finding) => !finding.text.includes(TSCONFIG_ERROR))];
}

function lintArgv(app: App): string[] {
  const ignores = app.ignore.flatMap((pattern) => ['--ignore-pattern', pattern]);
  const config = join(app.dir, CONFIG_FILE);
  return [packageBin('oxlint', 'bin/oxlint'), '-c', config, '--type-aware', '--deny-warnings', '--format', 'unix', ...ignores, ...app.sourceDirs];
}

// Sheriff runs its own oxlint with type information, so an app's lint script can neither skip rules nor drop the type-aware ones.
export const lintStep: Step = {
  key: 'lint',
  title: 'oxlint (tip bilgili), 0 hata 0 uyarı',
  run: async (app) => {
    if (!existsSync(join(app.dir, CONFIG_FILE))) return [{ file: CONFIG_FILE, text: `${CONFIG_FILE} yok; lint çalıştırılamıyor` }];
    if (app.sourceDirs.length === 0) return [{ file: '', text: 'kaynak klasörü yok; lint çalıştırılamıyor' }];
    const env = { OXLINT_TSGOLINT_PATH: manifestBin('oxlint-tsgolint', 'tsgolint') };
    const { code, output } = await runCommand(lintArgv(app), app.dir, { env });
    if (code === 0) return [];
    const findings = matches(output, UNIX_LINT_LINE, located);
    return findings.length > 0 ? withTsconfigErrorsMerged(findings) : tail(output);
  },
};
