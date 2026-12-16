import { describe, expect, it } from 'vitest';
import { booleanNamesStep } from '#src/steps/names/boolean-names-step';
import type { StepOutcome } from '#src/types';
import { findingsOf, linkTools, makeApp, makeProject } from './fixture';

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, jsx: 'preserve', module: 'Preserve', moduleResolution: 'bundler', types: [] },
  include: ['src'],
});
const LIBRARY = [
  'export declare function Root(props: { checked: boolean; label?: string }): unknown;',
  'export declare function field(options?: { nullable?: boolean }): unknown;',
  'export interface Toggle { active: boolean }',
  'declare global { namespace JSX { interface Element {} interface IntrinsicElements { button: { disabled?: boolean } } } }',
].join('\n');

async function outcomeOf(files: Record<string, string>, externalNames: string[] = []): Promise<StepOutcome> {
  const dir = await makeProject({
    'tsconfig.json': TSCONFIG,
    'node_modules/ui-lib/package.json': '{"name":"ui-lib","types":"index.d.ts"}',
    'node_modules/ui-lib/index.d.ts': LIBRARY,
    ...files,
  });
  await linkTools(dir);
  return booleanNamesStep.run(makeApp(dir, { externalNames }), dir);
}

async function namesIn(files: Record<string, string>, externalNames: string[] = []): Promise<string[]> {
  return findingsOf(await outcomeOf(files, externalNames)).map(
    (finding) => `${finding.file}:${finding.line ?? 0} ${finding.text.split('ad: ')[1]?.split(';')[0] ?? finding.text}`,
  );
}

describe('booleanNamesStep', () => {
  it('fails yes/no variables, parameters, class fields and type members not named is/has/can', async () => {
    const lines = [
      'export const loading = false;',
      'export function run(active?: boolean): number { return active ? 1 : 0; }',
      'export class Store { ready = true; }',
      'export interface Filter { returning?: true; label: string }',
    ];
    expect(await namesIn({ 'src/a.ts': lines.join('\n') })).toEqual(['src/a.ts:1 loading', 'src/a.ts:2 active', 'src/a.ts:3 ready', 'src/a.ts:4 returning']);
  });

  it('passes is/has/can names, non-boolean values, shorthand destructuring and declaration files', async () => {
    const lines = [
      'export const isLoading = false;',
      'export const IS_DEV = true;',
      'export const total = 1;',
      'export function show({ hasMore }: { hasMore: boolean }, _unused?: boolean): boolean { return hasMore; }',
      'export type Mixed = { checked: boolean | "indeterminate" };',
    ];
    expect(await namesIn({ 'src/a.ts': lines.join('\n'), 'src/env.d.ts': 'declare const debug: boolean;' })).toEqual([]);
  });

  it('exempts a name handed to a library under the same name, also through a local component and from another file', async () => {
    const files = {
      'src/switch-props.ts': 'export type SwitchProps = { checked: boolean; disabled?: boolean };',
      'src/switch.tsx': [
        "import { Root } from 'ui-lib';",
        "import type { SwitchProps } from './switch-props';",
        'export function Switch({ checked, disabled }: SwitchProps) { return <button disabled={disabled}><Root checked={checked} /></button>; }',
      ].join('\n'),
      'src/outer.tsx': [
        "import { Switch } from './switch';",
        'type OuterProps = { checked: boolean };',
        'export function Outer({ checked }: OuterProps) { return <Switch checked={checked} />; }',
      ].join('\n'),
      'src/decorate.ts': ["import { field } from 'ui-lib';", 'export function decorate(nullable?: boolean) { return field({ nullable }); }'].join('\n'),
      'src/store.ts': ["import type { Toggle } from 'ui-lib';", 'export class Store implements Toggle { active = false; }'].join('\n'),
      'src/config.ts': 'export interface StorageConfig { nullable: boolean }',
      'src/storage.ts': [
        "import { field } from 'ui-lib';",
        "import type { StorageConfig } from './config';",
        'export const open = (config: StorageConfig) => field({ nullable: config.nullable });',
      ].join('\n'),
    };
    expect(await namesIn(files)).toEqual([]);
  });

  it('fails a name handed only to a local type of the same name', async () => {
    const lines = [
      'type Options = { visible: boolean };',
      'const apply = (options: Options): Options => options;',
      'export function toggle(visible: boolean) { return apply({ visible }); }',
    ];
    expect(await namesIn({ 'src/a.ts': lines.join('\n') })).toEqual(['src/a.ts:1 visible', 'src/a.ts:3 visible']);
  });

  it('does not apply without a TypeScript project', async () => {
    const dir = await makeProject({ 'src/a.js': 'export const loading = false;\n' });
    expect(await booleanNamesStep.run(makeApp(dir), dir)).toEqual({ reason: 'TypeScript projesi yok' });
  });
});

describe('booleanNamesStep exemptions (review 4)', () => {
  it('follows the symbol, so a same-named unrelated binding in the file is not exempted', async () => {
    const lines = [
      "import { Root } from 'ui-lib';",
      'export function Pick({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {',
      '  return <Root checked={checked} label={String(((checked: boolean) => checked)(true))} />;',
      '}',
    ];
    expect(await namesIn({ 'src/pick.tsx': lines.join('\n') })).toEqual(['src/pick.tsx:3 checked']);
    const renamed = ["import { Root } from 'ui-lib';", 'export function Pick({ chosen }: { chosen: boolean }) { return <Root checked={chosen} />; }'];
    expect(await namesIn({ 'src/pick.tsx': renamed.join('\n') })).toEqual(['src/pick.tsx:2 chosen']);
  });

  it('checks each class member against what the class implements, and judges _fields and quoted keys too', async () => {
    const lines = [
      "import type { Toggle } from 'ui-lib';",
      'export class Store implements Toggle { active = false; ready = true; _open = true; }',
      "export interface Props { 'visible': boolean }",
    ];
    expect(await namesIn({ 'src/a.ts': lines.join('\n') })).toEqual(['src/a.ts:2 ready', 'src/a.ts:2 _open', 'src/a.ts:3 visible']);
  });

  it('keeps HTML boolean attribute names and asChild for component props, and names listed in externalNames', async () => {
    const files = {
      'src/button-props.ts': 'export interface ButtonProps { disabled?: boolean; asChild?: boolean; fromMe: boolean }',
      'src/button.tsx': [
        "import type { ButtonProps } from './button-props';",
        'export function Button(props: ButtonProps) { return <button disabled={props.disabled} />; }',
        'export type RecordDto = { disabled: boolean };',
        'export const Inline = ({ open }: { open?: boolean }) => <dialog open={open} />;',
        'type PanelProps = { hidden: boolean; loud: boolean };',
        'export const Panel: FC<PanelProps> = () => <div />;',
        'type FC<P> = (props: P) => null | JSX.Element;',
      ].join('\n'),
    };
    expect(await namesIn(files, ['fromMe'])).toEqual(['src/button.tsx:3 disabled', 'src/button.tsx:5 loud']);
    const outcome = await outcomeOf({ 'src/a.ts': 'export class Message { fromMe = true; }' }, ['fromMe']);
    expect(outcome).toEqual({ findings: [], notes: [{ file: 'sheriff.json', text: 'externalNames ile muaf (dış protokol adı): fromMe' }] });
  });

  it('frees only fields and members under an external name, not a local variable or parameter of that name (R11.7)', async () => {
    const source = [
      'export type Message = { fromMe: boolean };',
      'export const fromMe = true;',
      'export function show(fromMe: boolean) { return fromMe; }',
      'export const read = ({ fromMe }: Message) => fromMe;',
    ].join('\n');
    expect(await namesIn({ 'src/a.ts': source }, ['fromMe'])).toEqual(['src/a.ts:2 fromMe', 'src/a.ts:3 fromMe']);
  });

  it('treats a _ parameter the function reads like any other name', async () => {
    const lines = [
      'export function choose(_active: boolean) { return _active; }',
      'export function skip(_flag: boolean) { return 1; }',
      'export function outer(_open: boolean) { return (_open: number) => _open; }',
    ];
    expect(await namesIn({ 'src/a.ts': lines.join('\n') })).toEqual(['src/a.ts:1 _active']);
  });

  it('names the files no tsconfig project holds instead of passing them silently', async () => {
    const tsconfig = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ['src'], exclude: ['src/legacy'] });
    const outcome = await outcomeOf({ 'tsconfig.json': tsconfig, 'src/legacy/a.ts': 'export const loading = false;' });
    expect(outcome).toEqual({ findings: [], notes: [{ file: 'src/legacy/a.ts', text: 'hiçbir tsconfig projesinde değil; evet/hayır adları denetlenemedi' }] });
  });

  it('finds a decorated parameter by its name and follows a value handed on with a ?? fallback', async () => {
    const lines = [
      "import { field } from 'ui-lib';",
      'declare function Arg(): (target: object, key: string, index: number) => void;',
      'export class Resolver { run(@Arg() active: boolean) { return active; } }',
      'export const open = (options: { nullable?: boolean }) => field({ nullable: options.nullable ?? false });',
    ];
    const outcome = await outcomeOf({ 'src/a.ts': lines.join('\n') });
    expect(outcome).toEqual({ findings: [expect.objectContaining({ file: 'src/a.ts', line: 3, column: 36 })], notes: [] });
  });
});

describe('booleanNamesStep: props by identity', () => {
  it('frees a prop only in the type a component really takes, through import aliases and createElement', async () => {
    const files = {
      'src/foo.ts': 'export type Props = { disabled: boolean };',
      'src/data.ts': 'export type Props = { open: boolean; hidden: boolean };',
      'src/button.tsx': ['type Props = { title: string };', 'export function Button(props: Props) { return <div>{props.title}</div>; }'].join('\n'),
      'src/dialog.tsx': ["import type { Props as Data } from './data';", 'export function Dialog({ open }: Data) { return <dialog open={open} />; }'].join(
        '\n',
      ),
      'src/made.ts': [
        "import { createElement as h } from 'react';",
        'type MadeProps = { selected: boolean; muted: boolean };',
        "export function Made({ selected }: MadeProps) { return h('option', { selected }); }",
        "export function Plain({ muted }: { muted: boolean }) { return document.createElement('audio').muted === muted; }",
      ].join('\n'),
      'node_modules/react/package.json': '{"name":"react","types":"index.d.ts"}',
      'node_modules/react/index.d.ts': 'export declare function createElement(type: string, props?: object): unknown;',
    };
    expect(await namesIn(files)).toEqual(['src/foo.ts:1 disabled', 'src/made.ts:4 muted']);
  });
});
