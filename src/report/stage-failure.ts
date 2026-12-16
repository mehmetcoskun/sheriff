import { REPO_PROJECT } from '#src/source/known-names';
import { ToolTimeout } from '#src/source/run-command';
import { TOOL_ERROR } from '#src/steps/tools/tool-output';
import type { Report } from '#src/types';

// A stage that broke before any step ran: the snapshot the hook checks, or the search for the apps.
type Stage = { key: string; title: string; lead: string };

export const SNAPSHOT_STAGE: Stage = {
  key: 'snapshot',
  title: 'Kanca kipi: commit edilecek dosyaların görüntüsü',
  lead: 'commit görüntüsü kurulamadı, hiçbir denetim çalışmadı',
};
export const DISCOVERY_STAGE: Stage = {
  key: 'discovery',
  title: 'Uygulamalar bulundu, sheriff.json geçerli',
  lead: 'uygulamalar aranamadı, hiçbir denetim çalışmadı',
};

// The cause a wrapper kept: a timed-out tool stays a timed-out tool however far up it was caught.
function rootCause(error: unknown): unknown {
  return error instanceof Error && error.cause !== undefined ? rootCause(error.cause) : error;
}

function causeText(error: unknown): string {
  const cause = rootCause(error);
  if (cause instanceof ToolTimeout) return `${TOOL_ERROR}${cause.message}`;
  return error instanceof Error ? error.message : String(error);
}

// A run that broke before its steps still reports in the usual shape, as a tool error, so `--json` readers and Karne always get a report and never an empty pass.
export function stageFailure(root: string, stage: Stage, error: unknown): Report {
  const text = `${stage.lead}: ${causeText(error)}`;
  return {
    root,
    ranAt: new Date().toISOString(),
    projects: [REPO_PROJECT],
    paths: { [REPO_PROJECT]: root },
    steps: { [stage.key]: stage.title },
    results: { [REPO_PROJECT]: { [stage.key]: { status: 'fail', count: 1, items: [{ file: '', text }], seconds: 0, isToolError: true } } },
  };
}
