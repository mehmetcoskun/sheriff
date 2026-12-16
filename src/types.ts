export type Finding = { file: string; line?: number; text: string };

type StepStatus = 'pass' | 'fail' | 'na';

export type StepResult = { status: StepStatus; count: number; items: Finding[]; seconds: number; reason?: string };

// A step that does not apply says why, so a skipped check never reads as a silent pass.
type NotApplicable = { reason: string };

export type StepOutcome = Finding[] | NotApplicable;

// An import prefix such as `@/` that points at a folder inside the app.
export type Alias = { prefix: string; target: string };

export type App = {
  name: string;
  dir: string;
  sourceDirs: string[];
  hasReact: boolean;
  dependencies: string[];
  localesDir: string | null;
  aliases: Alias[];
  ignore: string[];
  scripts: Record<string, string>;
};

export type Step = {
  key: string;
  title: string;
  run: (app: App, root: string) => Promise<StepOutcome>;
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
