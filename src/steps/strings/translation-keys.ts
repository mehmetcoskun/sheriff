import { sourceModeOf } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { appSources, keyUsagesOf } from '#src/steps/i18n/app-usages';
import { localeKeys } from '#src/steps/i18n/locale-keys';
import { baseKey } from '#src/steps/i18n/plurals';
import type { App } from '#src/types';

const KEY_SEPARATOR = '.';

// `errors.campaigns.noPhones` also answers for `campaigns.noPhones`: code often adds the leading part itself, as in `t(`errors.${messageKey}`)`.
function tails(key: string): string[] {
  const parts = key.split(KEY_SEPARATOR);
  return parts.map((_part, index) => parts.slice(index).join(KEY_SEPARATOR));
}

async function localeKeysOf(app: App): Promise<string[]> {
  if (app.localesDirs.length === 0) return [];
  const inventory = await projectFiles(app);
  const folders = await Promise.all(app.localesDirs.map((folder) => localeKeys(app.dir, folder, inventory, sourceModeOf(app))));
  return folders.flatMap((folder) => [...folder.languages.values()].flatMap(({ keys }) => [...keys.keys()]));
}

// R12.1: a text any app's translations hold as a key, or this app's own calls read as one, is a key and no repeated wording; another app counts, since a backend sends the keys its frontend translates.
export async function translationKeys(app: App, apps: App[]): Promise<Set<string>> {
  const all = [app, ...apps.filter((other) => other.dir !== app.dir)];
  const written = (await Promise.all(all.map(localeKeysOf))).flat();
  const usages = keyUsagesOf(app, await appSources(app));
  const read = Object.values(usages.byMode).flatMap((keys) => [...keys.keys()]);
  return new Set([...written, ...written.map(baseKey), ...read].flatMap(tails));
}
