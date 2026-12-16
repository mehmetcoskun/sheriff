// Where strict JSON (RFC 8259) first goes wrong and why; JSON.parse alone says neither the same way in every runtime.
export type JsonProblem = { offset: number; reason: string };

const WHITESPACE = /[ \t\n\r]*/y;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const HEX = /^[\dA-Fa-f]{4}$/;
const ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);
const UNICODE_ESCAPE = 'u';
const HEX_LENGTH = 4;
const WORDS = ['true', 'false', 'null'];
const FIRST_CONTROL = 0x20;
const COMMENT = /^\/[/*]/;

class Broken extends Error {
  constructor(
    readonly offset: number,
    readonly reason: string,
  ) {
    super(reason);
  }
}

class Scanner {
  at = 0;

  constructor(private readonly text: string) {}

  fail(reason: string): never {
    throw new Broken(this.at, reason);
  }

  unexpected(): never {
    if (this.at >= this.text.length) this.fail('beklenmeden bitiyor');
    if (COMMENT.test(this.text.slice(this.at))) this.fail("yorum JSON'da olmaz");
    this.fail(`beklenmeyen '${this.text[this.at] ?? ''}'`);
  }

  space(): void {
    WHITESPACE.lastIndex = this.at;
    WHITESPACE.exec(this.text);
    this.at = WHITESPACE.lastIndex;
  }

  value(): void {
    this.space();
    const character = this.text[this.at];
    if (character === '{') this.list('}', () => this.member());
    else if (character === '[') this.list(']', () => this.value());
    else if (character === '"') this.string();
    else this.scalar();
  }

  // `{…}` or `[…]`: items split by commas, none after the last.
  list(close: string, item: () => void): void {
    this.at += 1;
    this.space();
    if (this.text[this.at] === close) {
      this.at += 1;
      return;
    }
    for (;;) {
      item();
      this.space();
      const next = this.text[this.at];
      this.at += 1;
      if (next === close) return;
      if (next !== ',') {
        this.at -= 1;
        this.unexpected();
      }
      const comma = this.at - 1;
      this.space();
      if (this.text[this.at] === close) throw new Broken(comma, 'sondaki virgül');
    }
  }

  member(): void {
    this.space();
    if (this.text[this.at] !== '"') this.unexpected();
    this.string();
    this.space();
    if (this.text[this.at] !== ':') this.unexpected();
    this.at += 1;
    this.value();
  }

  string(): void {
    const start = this.at;
    this.at += 1;
    for (;;) {
      const character = this.text[this.at];
      if (character === undefined) throw new Broken(start, 'kapanmamış string');
      if (character === '"') break;
      if (character.charCodeAt(0) < FIRST_CONTROL) this.fail('string içinde denetim karakteri');
      this.at += character === '\\' ? this.escape() : 1;
    }
    this.at += 1;
  }

  // The length of an escape: `\n`, `ç`.
  escape(): number {
    const kind = this.text[this.at + 1] ?? '';
    if (ESCAPES.has(kind)) return 2;
    const isUnicode = kind === UNICODE_ESCAPE && HEX.test(this.text.slice(this.at + 2, this.at + 2 + HEX_LENGTH));
    if (!isUnicode) this.fail('geçersiz kaçış');
    return 2 + HEX_LENGTH;
  }

  scalar(): void {
    const word = WORDS.find((candidate) => this.text.startsWith(candidate, this.at));
    if (word !== undefined) {
      this.at += word.length;
      return;
    }
    NUMBER.lastIndex = this.at;
    if (NUMBER.exec(this.text) === null) this.unexpected();
    this.at = NUMBER.lastIndex;
  }
}

// null when the text is strict JSON; a leading byte order mark is read past, as npm and editors do.
export function jsonProblem(text: string): JsonProblem | null {
  const body = text.replace(/^﻿/, '');
  const shift = text.length - body.length;
  if (body.trim() === '') return { offset: shift, reason: 'boş dosya' };
  const scanner = new Scanner(body);
  try {
    scanner.value();
    scanner.space();
    if (scanner.at < body.length) scanner.fail('değerden sonra fazla içerik');
    return null;
  } catch (error) {
    if (error instanceof Broken) return { offset: error.offset + shift, reason: error.reason };
    throw error;
  }
}
