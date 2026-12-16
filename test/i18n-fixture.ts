import { i18nStep } from '#src/steps/i18n/i18n-step';
import { makeApp, makeProject } from './fixture';

// Runs the i18n step on a project whose translations sit in src/locales.
export async function runI18n(files: Record<string, string>): Promise<unknown> {
  const dir = await makeProject(files);
  return i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir);
}
