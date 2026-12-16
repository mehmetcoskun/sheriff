import { describe, expect, it } from 'vitest';
import { componentFindings } from '#src/steps/structure/components';
import { parse } from './fixture';

describe('componentFindings', () => {
  it('fails when one file exports two components', () => {
    const source = parse('src/user-card.tsx', ['export function UserCard() { return <div />; }', 'export const UserAvatar = () => <img />;']);
    expect(componentFindings(source)).toEqual([{ file: 'src/user-card.tsx', text: 'bir dosyada birden çok dışa açık bileşen: UserCard, UserAvatar' }]);
  });

  it('fails when the file name is not the kebab form of the component name', () => {
    const source = parse('src/card.tsx', ['export function UserCard() { return <div />; }']);
    expect(componentFindings(source)).toEqual([{ file: 'src/card.tsx', text: 'UserCard bileşeni user-card.tsx dosyasında durmalı' }]);
  });

  it('passes a single component in its kebab-named file, exported through a specifier', () => {
    const source = parse('src/user-card.tsx', ['const UserCard = memo(() => <div />);', 'export { UserCard };']);
    expect(componentFindings(source)).toEqual([]);
  });

  it('exempts route files from the name rule', () => {
    const source = parse('src/routes/users/$id.tsx', ['export const Route = createFileRoute("/users/$id")({});', 'function UserPage() { return <div />; }']);
    expect(componentFindings(source)).toEqual([]);
  });

  it('exempts Expo Router layouts, whose default export keeps its own name', () => {
    const source = parse('src/app/(app)/_layout.tsx', ['export default function AppLayout() { return <div />; }']);
    expect(componentFindings(source)).toEqual([]);
  });

  it('ignores PascalCase values that are not components', () => {
    const source = parse('src/schema.tsx', ['export const Schema = z.object({});', 'export const Limits = { max: 3 };']);
    expect(componentFindings(source)).toEqual([]);
  });

  it('counts memo and forwardRef defaults, component classes and an anonymous default beside a named component', () => {
    const texts = (path: string, lines: string[]): string[] => componentFindings(parse(path, lines)).map((finding) => finding.text);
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
    const texts = (path: string, lines: string[]): string[] => componentFindings(parse(path, lines)).map((finding) => finding.text);
    expect(texts('src/page.tsx', ['export default forwardRef((props, ref) => <div ref={ref} />);'])).toEqual([]);
    expect(texts('src/store.tsx', ['export class Store extends Base {}', 'export const View = () => <div />;'])).toEqual([
      'View bileşeni view.tsx dosyasında durmalı',
    ]);
    expect(texts('src/user-card.tsx', ['export const UserCard = () => <div />;', 'export default function () { return 1; }'])).toEqual([]);
  });

  it('writes acronyms as one word in the file name', () => {
    expect(componentFindings(parse('src/oauth-button.tsx', ['export function OAuthButton() { return <div />; }']))).toEqual([]);
    expect(componentFindings(parse('src/xml-panel.tsx', ['export function XMLPanel() { return <div />; }']))).toEqual([]);
    expect(componentFindings(parse('src/x-m-l-panel.tsx', ['export function XMLPanel() { return <div />; }']))[0]?.text).toBe(
      'XMLPanel bileşeni xml-panel.tsx dosyasında durmalı',
    );
  });
});
