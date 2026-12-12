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
});
