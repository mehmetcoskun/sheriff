// A small POSIX shell reader for git hooks: enough structure to tell where a command runs and what its exit code reaches.
type Token = { text: string; isOperator: boolean; start: number; end: number };

export type Simple = { kind: 'simple'; words: string[]; text: string; start: number };
// `parts` of an if: conditions and bodies in turn (`if c1; then b1; elif c2; then b2; else b3; fi`); a loop's condition and body; a case's arms.
type Compound = { kind: 'if' | 'case' | 'loop' | 'function' | 'group'; parts: ShellList[] };
type ShellCommand = Simple | Compound;
export type AndOr = { pipelines: ShellCommand[][]; operators: string[]; text: string };
export type ShellList = AndOr[];

// Longer operators first, so `&&` is not read as two `&`.
const OPERATORS = ['&&', '||', ';;', ';', '|', '&', '(', ')', '\n'];
const SEPARATORS = new Set([';', '\n', '&']);
export const BLANK = /[ \t]/;
const REDIRECT = /[<>]/;
const NEXT = 1;
// `name ( )`: a function's name and its empty parentheses.
const FUNCTION_HEAD = 3;

// Where a quoted part or `$(…)` ends, so its spaces and operators stay inside the word.
function quotedEnd(script: string, start: number): number {
  const open = script[start];
  if (open === "'") return script.indexOf("'", start + NEXT) + NEXT || script.length;
  let depth = 0;
  for (let at = start + NEXT; at < script.length; at++) {
    const char = script[at];
    if (char === '\\') at++;
    else if (open === '"' && char === '"') return at + NEXT;
    else if (open === '(' && char === '(') depth++;
    else if (open === '(' && char === ')' && depth-- === 0) return at + NEXT;
  }
  return script.length;
}

function wordPartEnd(script: string, at: number): number {
  const char = script[at];
  if (char === '\\') return at + NEXT + NEXT;
  if (char === "'" || char === '"') return quotedEnd(script, at);
  if (char === '$' && script[at + NEXT] === '(') return quotedEnd(script, at + NEXT);
  // `2>&1` and `>&2` are one word, not a background `&`.
  if (REDIRECT.test(char ?? '') && script[at + NEXT] === '&') return at + NEXT + NEXT;
  return at + NEXT;
}

export function shellTokens(script: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let start = -1;
  const flush = (): void => {
    if (start >= 0) tokens.push({ text: script.slice(start, at), isOperator: false, start, end: at });
    start = -1;
  };
  while (at < script.length) {
    const char = script[at] ?? '';
    const operator = OPERATORS.find((candidate) => script.startsWith(candidate, at));
    if (script.startsWith('\\\n', at)) at += NEXT + NEXT;
    else if (char === '#' && start < 0) at = script.indexOf('\n', at) < 0 ? script.length : script.indexOf('\n', at);
    else if (BLANK.test(char)) {
      flush();
      at++;
    } else if (operator) {
      flush();
      tokens.push({ text: operator, isOperator: true, start: at, end: at + operator.length });
      at += operator.length;
    } else {
      if (start < 0) start = at;
      at = wordPartEnd(script, at);
    }
  }
  flush();
  return tokens;
}

export class ShellSyntaxError extends Error {}

// Recursive descent over the tokens; reserved words count only where a command starts.
class Reader {
  private at = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly script: string,
  ) {}

  private peek(): Token | undefined {
    return this.tokens[this.at];
  }

  private isWord(text: string): boolean {
    const token = this.peek();
    return token !== undefined && !token.isOperator && token.text === text;
  }

  private isOperator(text: string): boolean {
    const token = this.peek();
    return token !== undefined && token.isOperator && token.text === text;
  }

  private expect(text: string): void {
    if (!this.isWord(text) && !this.isOperator(text)) throw new ShellSyntaxError(`${text} bekleniyordu`);
    this.at++;
  }

  // Past a case's subject or patterns and a for's list, to the word or operator that ends them.
  private skipTo(text: string): void {
    while (!this.isWord(text) && !this.isOperator(text)) {
      if (!this.peek()) throw new ShellSyntaxError(`${text} bekleniyordu`);
      this.at++;
    }
  }

  private skipNewlines(): void {
    while (this.isOperator('\n')) this.at++;
  }

  list(stopWords: string[], stopOperators: string[] = []): ShellList {
    const list: ShellList = [];
    for (;;) {
      while (this.peek()?.isOperator && SEPARATORS.has(this.peek()?.text ?? '')) this.at++;
      const token = this.peek();
      if (!token || stopOperators.some((text) => this.isOperator(text)) || stopWords.some((text) => this.isWord(text))) return list;
      list.push(this.andOr());
    }
  }

  private andOr(): AndOr {
    const start = this.peek()?.start ?? 0;
    const pipelines = [this.pipeline()];
    const operators: string[] = [];
    while (this.isOperator('&&') || this.isOperator('||')) {
      operators.push(this.peek()?.text ?? '');
      this.at++;
      this.skipNewlines();
      pipelines.push(this.pipeline());
    }
    return { pipelines, operators, text: this.script.slice(start, this.tokens[this.at - NEXT]?.end ?? start).trim() };
  }

  private pipeline(): ShellCommand[] {
    const commands = [this.command()];
    while (this.isOperator('|')) {
      this.at++;
      this.skipNewlines();
      commands.push(this.command());
    }
    return commands;
  }

  private ifClause(): Compound {
    const parts: ShellList[] = [];
    do {
      this.at++;
      parts.push(this.list(['then']));
      this.expect('then');
      parts.push(this.list(['elif', 'else', 'fi']));
    } while (this.isWord('elif'));
    if (this.isWord('else')) {
      this.at++;
      parts.push(this.list(['fi']));
    }
    this.expect('fi');
    return { kind: 'if', parts };
  }

  private caseClause(): Compound {
    this.skipTo('in');
    this.at++;
    const parts: ShellList[] = [];
    for (this.skipNewlines(); !this.isWord('esac'); this.skipNewlines()) {
      this.skipTo(')');
      this.at++;
      parts.push(this.list(['esac'], [';;']));
      if (this.isOperator(';;')) this.at++;
    }
    this.at++;
    return { kind: 'case', parts };
  }

  private loop(): Compound {
    const isFor = this.isWord('for');
    this.at++;
    const condition = isFor ? [] : this.list(['do']);
    this.skipTo('do');
    this.at++;
    const body = this.list(['done']);
    this.expect('done');
    return { kind: 'loop', parts: [condition, body] };
  }

  private group(close: string): Compound {
    this.at++;
    const body = close === ')' ? this.list([], [')']) : this.list([close]);
    this.expect(close);
    return { kind: 'group', parts: [body] };
  }

  private isFunction(): boolean {
    const [name, open, close] = this.tokens.slice(this.at, this.at + FUNCTION_HEAD);
    return name?.text === 'function' || (name?.isOperator === false && open?.text === '(' && close?.text === ')');
  }

  private compound(): Compound | null {
    if (this.isWord('if')) return this.ifClause();
    if (this.isWord('case')) return this.caseClause();
    if (this.isWord('while') || this.isWord('until') || this.isWord('for')) return this.loop();
    if (this.isWord('{')) return this.group('}');
    if (this.isOperator('(')) return this.group(')');
    if (!this.isFunction()) return null;
    this.skipTo(')');
    this.at++;
    this.skipNewlines();
    return { kind: 'function', parts: [[{ pipelines: [[this.command()]], operators: [], text: '' }]] };
  }

  private command(): ShellCommand {
    const token = this.peek();
    if (!token) throw new ShellSyntaxError('komut bekleniyordu');
    const compound = this.compound();
    if (compound) return compound;
    const words: string[] = [];
    while (this.peek() && !this.peek()?.isOperator) words.push(this.tokens[this.at++]?.text ?? '');
    if (words.length === 0) throw new ShellSyntaxError(`beklenmeyen ${token.text}`);
    return { kind: 'simple', words, text: words.join(' '), start: token.start };
  }

  isDone(): boolean {
    return this.peek() === undefined;
  }
}

// The hook's statements; a construct the reader does not know is a syntax error rather than a silent guess.
export function parseShell(script: string): ShellList {
  const reader = new Reader(shellTokens(script), script);
  const list = reader.list([]);
  if (!reader.isDone()) throw new ShellSyntaxError('kapanmamış yapı');
  return list;
}
