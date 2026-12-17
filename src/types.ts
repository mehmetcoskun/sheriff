// `isToolError`: the tool itself broke (crashed, timed out, gave no report), apart from code that breaks a rule.
export type Finding = { file: string; line?: number; column?: number; text: string; isToolError?: true };

type StepStatus = 'pass' | 'fail' | 'na';

// `isToolError`: a fail because the tool itself broke, not because the code broke a rule; every report mode shows it apart.
export type StepResult = { status: StepStatus; count: number; items: Finding[]; seconds: number; reason?: string; notes?: Finding[]; isToolError?: boolean };

// A step that does not apply says why, so a skipped check never reads as a silent pass.
type NotApplicable = { reason: string };

// Notes are information shown beside the result, such as an app's own rule exceptions; they never turn a step red.
type WithNotes = { findings: Finding[]; notes: Finding[] };

export type StepOutcome = Finding[] | NotApplicable | WithNotes;

// An import prefix such as `@/` that points at a folder inside the app.
export type Alias = { prefix: string; target: string };

// sheriff.json's narrow lint exception: one non-core rule off in the named files only, with the reason the app needs it.
export type LintException = { rule: string; files: string[]; reason: string };

export type App = {
  name: string;
  dir: string;
  sourceDirs: string[];
  hasReact: boolean;
  dependencies: string[];
  // Every locales folder in the sources, relative to the app; translation files are read from all of them.
  localesDirs: string[];
  aliases: Alias[];
  ignore: string[];
  // Names sheriff.json says mirror an outside protocol, such as a JSON field another system defines.
  externalNames: string[];
  lintExceptions: LintException[];
  // Folders of other checked apps inside this one, relative to it; their files belong to them, not to this app.
  nestedApps: string[];
  scripts: Record<string, string>;
};

export type Step = {
  key: string;
  title: string;
  run: (app: App, root: string, apps?: App[]) => Promise<StepOutcome>;
  // Steps that run the app's own tools or read its installed types say nothing useful before `bun install`.
  isInstallNeeded?: boolean;
};

// The same shape the Karne panel reads, so the panel shows exactly what this check decides.
export type Report = {
  root: string;
  ranAt: string;
  projects: string[];
  paths: Record<string, string>;
  steps: Record<string, string>;
  results: Record<string, Record<string, StepResult>>;
};
