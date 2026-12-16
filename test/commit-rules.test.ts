import { describe, expect, it } from 'vitest';
import { commitFindings } from '#src/steps/commit-rules';

const textsOf = (message: string): string[] => commitFindings([{ hash: 'a1', message }]).map((finding) => finding.text);

describe('commitFindings', () => {
  it('accepts a Turkish [FEAT]/[UPDATE]/[FIX] subject without attribution', () => {
    expect(textsOf('[FIX]: Sepet toplamı düzeldi\n\nİndirim iki kez düşülüyordu.')).toEqual([]);
    expect(textsOf('[UPDATE]: Rapor sadeleşti')).toEqual([]);
  });

  it('rejects subjects without the prefix, including revert and merge subjects', () => {
    expect(textsOf('fix cart')).toEqual(['commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: fix cart']);
    expect(textsOf('Revert "[FIX]: Sepet toplamı düzeldi"')).toHaveLength(1);
    expect(textsOf("Merge branch 'main' into feature")).toHaveLength(1);
    expect(textsOf('[FIX] Sepet')).toHaveLength(1);
  });

  it('rejects a plainly English subject but not Turkish with code names or a single English word', () => {
    expect(textsOf('[FIX]: Fix the cart total for the checkout')).toEqual(['commit başlığı Türkçe olmalı: [FIX]: Fix the cart total for the checkout']);
    expect(textsOf('[UPDATE]: useCart hook sadeleşti')).toEqual([]);
    expect(textsOf('[FEAT]: Checkout')).toEqual([]);
  });

  it('reports every attribution line, whoever the author, and lets plain prose through', () => {
    const message = [
      '[FEAT]: Yeni ekran',
      '',
      'Co-Authored-By: Ayşe <a@b.c>',
      'Claude-Session: abc',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
    ].join('\n');
    expect(textsOf(message)).toEqual([
      'commit mesajında yasak satır: Co-Authored-By: Ayşe <a@b.c>',
      'commit mesajında yasak satır: Claude-Session: abc',
      'commit mesajında yasak satır: 🤖 Generated with [Claude Code](https://claude.com/claude-code)',
    ]);
    expect(textsOf('[UPDATE]: Tipler yenilendi\n\nTipler generated with codegen, elle değil.')).toEqual([]);
    expect(textsOf('[UPDATE]: Generated with Claude satırı artık yasak')).toEqual([]);
    expect(textsOf('[UPDATE]: Rapor\n\n  Generated with Claude')).toEqual(['commit mesajında yasak satır: Generated with Claude']);
  });

  it('reports a wrong subject and an attribution line of the same commit together', () => {
    expect(textsOf('add screen\n\nCo-Authored-By: X <x@y.z>')).toHaveLength(2);
  });

  it('keeps leading spaces of the subject, as git does, and finds attribution right under the subject', () => {
    expect(textsOf('\n\n  [FIX]: Düzelt')).toEqual(['commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı:   [FIX]: Düzelt']);
    expect(textsOf('\n[FIX]: Düzelt\n')).toEqual([]);
    expect(textsOf('[FIX]: Düzelt\nCo-Authored-By:X')).toEqual(['commit mesajında yasak satır: Co-Authored-By:X']);
    expect(textsOf('[FIX]: add the item to the list')).toEqual(['commit başlığı Türkçe olmalı: [FIX]: add the item to the list']);
  });
});
