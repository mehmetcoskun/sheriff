import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { detectRouter, type Router } from '#src/apps/router';
import { OXLINT_CONFIG } from '#src/source/known-names';
import { manifestBin, packageBin } from '#src/source/package-bin';
import { isRecord, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import { isRouteFile } from '#src/steps/structure/naming';
import type { App, Finding, Step } from '#src/types';
import { inChunks, tail, unique } from './tool-output';

const OXLINT_FORMAT = 'json';

const LINTED_FILE = /\.[cm]?[jt]sx?$/;
const TSCONFIG_ERROR = 'typescript(tsconfig-error)';
// TypeScript 7 dropped `baseUrl`, and `paths` written against it are refused with it; both go away the same way.
const BASE_URL_HELP = /baseUrl|Non-relative paths/;
const BASE_URL_FIX = "baseUrl TS 7'de kaldırıldı; paths girdilerini ./ ile yaz ve baseUrl'i kaldır";
const FILENAME_RULE = '(filename-case)';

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

function diagnosticFindings(stdout: string): Finding[] | null {
  const { value, error } = parseJsoncChecked(stdout);
  if (error !== null || !isRecord(value) || !Array.isArray(value['diagnostics'])) return null;
  return value['diagnostics']
    .filter(isRecord)
    .map((diagnostic) => ({ file: textOf(diagnostic['filename']), ...positionOf(diagnostic), text: diagnosticText(diagnostic) }));
}

// Route files follow the router's own grammar, which the structure step checks; only the detected router's folder is let off filename-case.
function isRouteFileName(finding: Finding, router: Router | null): boolean {
  return router !== null && finding.text.includes(FILENAME_RULE) && isRouteFile(finding.file, router);
}

async function lintChunk(app: App, files: string[]): Promise<Finding[]> {
  const argv = [packageBin('oxlint', 'bin/oxlint'), '-c', join(app.dir, OXLINT_CONFIG), '--type-aware', '--deny-warnings', '--format', OXLINT_FORMAT, ...files];
  const env = { OXLINT_TSGOLINT_PATH: manifestBin('oxlint-tsgolint', 'tsgolint') };
  const { code, stdout, output } = await runCommand(argv, app.dir, { env });
  const findings = diagnosticFindings(stdout);
  // A run that fails without a readable report is a tool error, never a pass.
  if (findings === null || (code !== 0 && findings.length === 0)) return tail(output);
  return findings;
}

// Sheriff runs its own oxlint with type information over the shared file list, so an app's lint script can neither skip rules nor files.
export const lintStep: Step = {
  key: 'lint',
  isInstallNeeded: true,
  title: 'oxlint (tip bilgili), 0 hata 0 uyarı',
  run: async (app) => {
    // The config step already reports the missing file; linting with defaults would measure the wrong rules.
    if (!existsSync(join(app.dir, OXLINT_CONFIG))) return { reason: `${OXLINT_CONFIG} yok (config adımında kırmızı)` };
    const files = (await projectFiles(app)).filter((path) => LINTED_FILE.test(path) && app.sourceDirs.some((dir) => path.startsWith(`${dir}/`)));
    if (files.length === 0) return [{ file: '', text: 'lint edilecek kaynak dosyası yok' }];
    const results: Finding[] = [];
    for (const chunk of inChunks(files)) results.push(...(await lintChunk(app, chunk)));
    const router = await detectRouter(app.dir, app.dependencies);
    // Project-wide diagnostics such as tsconfig errors repeat in every chunk.
    return unique(results).filter((finding) => !isRouteFileName(finding, router));
  },
};
