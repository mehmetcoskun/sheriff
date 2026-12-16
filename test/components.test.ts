import { describe, expect, it } from 'vitest';
import type { ParsedSource } from '#src/source/parse-source';
import { componentFindings } from '#src/steps/structure/components';
import { parse } from './fixture';

// The structure step decides which files are routes; here a path under routes/ or src/app/ stands for one.
const ROUTE_PATH = /\/routes\/|^src\/app\//;
const findings = (source: ParsedSource): ReturnType<typeof componentFindings> => componentFindings(source, ROUTE_PATH.test(source.path));

describe('componentFindings', () => {
  it('fails when one file exports two components', () => {
    const source = parse('src/user-card.tsx', ['export function UserCard() { return <div />; }', 'export const UserAvatar = () => <img />;']);
    expect(findings(source)).toEqual([{ file: 'src/user-card.tsx', text: 'bir dosyada birden çok dışa açık bileşen: UserCard, UserAvatar' }]);
  });

  it('fails when the file name is not the kebab form of the component name', () => {
    const source = parse('src/card.tsx', ['export function UserCard() { return <div />; }']);
    expect(findings(source)).toEqual([{ file: 'src/card.tsx', text: 'UserCard bileşeni user-card.tsx dosyasında durmalı' }]);
  });

  it('passes a single component in its kebab-named file, exported through a specifier', () => {
    const source = parse('src/user-card.tsx', ['const UserCard = memo(() => <div />);', 'export { UserCard };']);
    expect(findings(source)).toEqual([]);
  });

  it('exempts route files from the name rule', () => {
    const source = parse('src/routes/users/$id.tsx', ['export const Route = createFileRoute("/users/$id")({});', 'function UserPage() { return <div />; }']);
    expect(findings(source)).toEqual([]);
  });

  it('exempts Expo Router layouts, whose default export keeps its own name', () => {
    const source = parse('src/app/(app)/_layout.tsx', ['export default function AppLayout() { return <div />; }']);
    expect(findings(source)).toEqual([]);
  });

  it('ignores PascalCase values that are not components', () => {
    const source = parse('src/schema.tsx', ['export const Schema = z.object({});', 'export const Limits = { max: 3 };']);
    expect(findings(source)).toEqual([]);
  });

  it('counts memo and forwardRef defaults, component classes and an anonymous default beside a named component', () => {
    const texts = (path: string, lines: string[]): string[] => findings(parse(path, lines)).map((finding) => finding.text);
    expect(texts('src/user-card.tsx', ['function UserCard() { return <div />; }', 'export default memo(UserCard);'])).toEqual([]);
    expect(texts('src/card.tsx', ['export default memo(forwardRef(function UserCard() { return <div />; }));'])).toEqual([
      'UserCard bileşeni user-card.tsx dosyasında durmalı',
    ]);
    expect(texts('src/card.jsx', ['export class UserCard extends React.Component { render() { return <div />; } }'])).toEqual([
      'UserCard bileşeni user-card.jsx dosyasında durmalı',
    ]);
    expect(texts('src/user-card.tsx', ['export const UserCard = () => <div />;', 'export default () => <span />;'])).toEqual([
      'bir dosyada birden çok dışa açık bileşen: UserCard, adsız default bileşen',
    ]);
  });

  it('passes an anonymous default alone, a plain class and a default function without JSX', () => {
    const texts = (path: string, lines: string[]): string[] => findings(parse(path, lines)).map((finding) => finding.text);
    expect(texts('src/page.tsx', ['export default forwardRef((props, ref) => <div ref={ref} />);'])).toEqual([]);
    expect(texts('src/store.tsx', ['export class Store extends Base {}', 'export const View = () => <div />;'])).toEqual([
      'View bileşeni view.tsx dosyasında durmalı',
    ]);
    expect(texts('src/user-card.tsx', ['export const UserCard = () => <div />;', 'export default function () { return 1; }'])).toEqual([]);
  });

  it('writes acronyms as one word in the file name', () => {
    expect(findings(parse('src/oauth-button.tsx', ['export function OAuthButton() { return <div />; }']))).toEqual([]);
    expect(findings(parse('src/xml-panel.tsx', ['export function XMLPanel() { return <div />; }']))).toEqual([]);
    expect(findings(parse('src/x-m-l-panel.tsx', ['export function XMLPanel() { return <div />; }']))[0]?.text).toBe(
      'XMLPanel bileşeni xml-panel.tsx dosyasında durmalı',
    );
  });
});

describe('componentFindings evidence and React aliases (review 5)', () => {
  const textsOf = (path: string, lines: string[]): string[] => findings(parse(path, lines)).map((finding) => finding.text);

  it('needs rendering evidence before a PascalCase function counts as a component', () => {
    expect(textsOf('src/price.tsx', ['export function Price(amount: number) { return amount * 2; }', 'export const Total = () => <b />;'])).toEqual([
      'Total bileşeni total.tsx dosyasında durmalı',
    ]);
    const typed = ["import type { ReactNode } from 'react';", 'export function Slot(): ReactNode { return null; }'];
    expect(textsOf('src/other.tsx', typed)).toEqual(['Slot bileşeni slot.tsx dosyasında durmalı']);
    expect(textsOf('src/built.tsx', ["import { createElement } from 'react';", "export const Made = () => createElement('div');"])).toEqual([
      'Made bileşeni made.tsx dosyasında durmalı',
    ]);
  });

  it('does not take the JSX of a helper a function only keeps as its own, but does a callback it hands on (review 7)', () => {
    expect(textsOf('src/price.tsx', ['export function Price() { const label = () => <div />; return 10; }'])).toEqual([]);
    const memo = ["import { useMemo } from 'react';", 'export function Panel() { const body = useMemo(() => <div />, []); return body; }'];
    expect(textsOf('src/other.tsx', memo)).toEqual(['Panel bileşeni panel.tsx dosyasında durmalı']);
  });

  it('follows React names imported under another name', () => {
    const based = ["import { Component as Base } from 'react';", 'export class Panel extends Base {}'];
    expect(textsOf('src/x.tsx', based)).toEqual(['Panel bileşeni panel.tsx dosyasında durmalı']);
    const cached = ["import { memo as cache } from 'react';", 'export default cache(function Panel() { return null; });'];
    expect(textsOf('src/x.tsx', cached)).toEqual(['Panel bileşeni panel.tsx dosyasında durmalı']);
  });

  it('counts an unnamed default beside a named component as two, through parentheses', () => {
    expect(textsOf('src/page.tsx', ['export const Page = () => <div />;', 'export default (() => <div />);'])).toEqual([
      'bir dosyada birden çok dışa açık bileşen: Page, adsız default bileşen',
    ]);
  });
});

describe('componentFindings: createElement evidence (review 6)', () => {
  const textsOf = (path: string, lines: string[]): string[] => findings(parse(path, lines)).map((finding) => finding.text);

  it('takes only React’s createElement, aliased or through the namespace, as rendering', () => {
    const aliased = ["import { createElement as h } from 'react';", "export const Made = () => h('div');"];
    expect(textsOf('src/built.tsx', aliased)).toEqual(['Made bileşeni made.tsx dosyasında durmalı']);
    const spaced = ["import * as React from 'react';", "export function Card() { return React.createElement('div'); }"];
    expect(textsOf('src/built.tsx', spaced)).toEqual(['Card bileşeni card.tsx dosyasında durmalı']);
  });

  it('does not take the DOM’s createElement or a parameter of that name as rendering', () => {
    const dom = ["export function Frame() { return document.createElement('iframe'); }"];
    expect(textsOf('src/built.tsx', dom)).toEqual([]);
    const shadowed = ["import { createElement } from 'react';", 'export function Price(createElement: (n: number) => number) { return createElement(2); }'];
    expect(textsOf('src/built.tsx', shadowed)).toEqual([]);
  });
});
