import { rm } from 'node:fs/promises';
import { missingAstroTypes } from '#src/apps/astro-types';
import { appProfile, type AppProfile } from '#src/profile/app-profile';
import { diagnosticRule } from '#src/profile/lint-exceptions';
import { refereeOxlint, writeSetting } from '#src/profile/referee-settings';
import { END_OF_OPTIONS } from '#src/profile/setting-keys';
import { FORMAT_OPTION, LINTED_FILE, OXLINT_BIN, OXLINT_CONFIG, PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { manifestBin, packageBin } from '#src/source/package-bin';
import { isRecord, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import { scratchDir } from '#src/source/scratch-dir';
import type { App, Finding, Step } from '#src/types';
import { inChunks, tail, unique } from './tool-output';

const OXLINT_FORMAT = 'json';

// oxlint reads the frontmatter and script blocks of an .astro file itself; the generated setting leaves the other kinds it reads (Vue, Svelte) out, so the app's own lint reads the same files.
const TSCONFIG_ERROR = 'typescript(tsconfig-error)';
// TypeScript 7 dropped `baseUrl`, and `paths` written against it are refused with it; both go away the same way.
const BASE_URL_HELP = /baseUrl|Non-relative paths/;
const BASE_URL_FIX = "baseUrl TS 7'de kaldırıldı; paths girdilerini ./ ile yaz ve baseUrl'i kaldır";

function textOf(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function positionOf(diagnostic: Record<string, JsonValue>): { line?: number; column?: number } {
  const [label] = Array.isArray(diagnostic['labels']) ? diagnostic['labels'] : [];
  const span = isRecord(label) ? label['span'] : undefined;
  if (!isRecord(span) || typeof span['line'] !== 'number') return {};
  return typeof span['column'] === 'number' ? { line: span['line'], column: span['column'] } : { line: span['line'] };
}

// The type-aware engine embeds TypeScript 7 and rejects some older tsconfig options; its help line names the option to change.
function diagnosticText(diagnostic: Record<string, JsonValue>): string {
  const code = textOf(diagnostic['code']);
  const [help = ''] = textOf(diagnostic['help']).split('\n');
  if (code === TSCONFIG_ERROR && BASE_URL_HELP.test(help)) return `tsconfig okunamıyor, tip bilgili kurallar ölçülemedi: ${BASE_URL_FIX} (${help})`;
  if (code === TSCONFIG_ERROR) return `tip bilgili lint bu tsconfig ayarını okuyamıyor, tip bilgili kurallar ölçülemedi: ${help}`;
  return `${textOf(diagnostic['message'])} [${code}]`;
}

// A finding with the rule it breaks, so an exception can be matched to it.
type RuleFinding = Finding & { rule: string | null };

function diagnosticFindings(stdout: string): RuleFinding[] | null {
  const { value, error } = parseJsoncChecked(stdout);
  if (error !== null || !isRecord(value) || !Array.isArray(value['diagnostics'])) return null;
  return value['diagnostics'].filter(isRecord).map((diagnostic) => ({
    file: textOf(diagnostic['filename']),
    ...positionOf(diagnostic),
    text: diagnosticText(diagnostic),
    rule: diagnosticRule(textOf(diagnostic['url'])),
  }));
}

async function lintChunk(app: App, config: string, files: string[]): Promise<RuleFinding[]> {
  // `--no-ignore`: the file list is sheriff's, so an .eslintignore or .oxlintignore in the app cannot take a file out of it.
  const argv = [
    packageBin('oxlint', OXLINT_BIN),
    '-c',
    config,
    '--no-ignore',
    '--type-aware',
    '--deny-warnings',
    FORMAT_OPTION,
    OXLINT_FORMAT,
    END_OF_OPTIONS,
    ...files,
  ];
  const env = { OXLINT_TSGOLINT_PATH: manifestBin('oxlint-tsgolint', 'tsgolint') };
  const { code, stdout, output } = await runCommand(argv, app.dir, { env });
  const findings = diagnosticFindings(stdout);
  // A run that fails without a readable report is a tool error, never a pass.
  if (findings === null || (code !== 0 && findings.length === 0)) return tail(output).map((finding) => ({ ...finding, rule: null }));
  return findings;
}

// sheriff.json's exceptions let off their rule in their files only; a named file where the rule does not fire is red, so an exception never outlives its reason.
function withExceptions(findings: RuleFinding[], profile: AppProfile): Finding[] {
  const key = (rule: string | null, file: string): string => `${rule ?? ''}\u0000${file}`;
  const exempt = new Set(profile.exceptions.flatMap((exception) => exception.files.map((file) => key(exception.rule, file))));
  const used = new Set(findings.map((finding) => key(finding.rule, finding.file)).filter((name) => exempt.has(name)));
  const kept = findings.filter((finding) => !exempt.has(key(finding.rule, finding.file))).map(({ rule: _rule, ...finding }) => finding);
  // A broken run proves nothing about where a rule fires.
  const exceptions = findings.some((finding) => finding.isToolError) ? [] : profile.exceptions;
  const unneeded = exceptions.flatMap((exception) =>
    exception.files
      .filter((file) => !used.has(key(exception.rule, file)))
      .map((file) => ({ file: PROJECT_CONFIG_FILE, text: `gereksiz istisna: ${exception.rule} ${file} dosyasında çıkmıyor; listeden çıkar` })),
  );
  return [...kept, ...unneeded];
}

// Sheriff runs its own oxlint with type information, with its own profile over its own file list, so neither the app's setting nor its script can narrow the check.
export const lintStep: Step = {
  key: 'lint',
  isInstallNeeded: true,
  title: 'oxlint (tip bilgili, sheriff profili), 0 hata 0 uyarı',
  run: async (app) => {
    const unsynced = missingAstroTypes(app);
    if (unsynced.length > 0) return unsynced;
    const files = (await projectFiles(app)).filter((path) => LINTED_FILE.test(path));
    if (files.length === 0) return [{ file: '', text: 'lint edilecek dosya yok' }];
    const scratch = await scratchDir('sheriff-lint-');
    try {
      const profile = await appProfile(app);
      const config = await writeSetting(scratch, OXLINT_CONFIG, refereeOxlint(app, profile));
      const results: RuleFinding[] = [];
      for (const chunk of inChunks(files)) results.push(...(await lintChunk(app, config, chunk)));
      // Project-wide diagnostics such as tsconfig errors repeat in every chunk.
      return unique(withExceptions(results, profile));
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
};
