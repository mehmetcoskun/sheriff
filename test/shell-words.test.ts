import { describe, expect, it } from 'vitest';
import { shellCommands } from '#src/steps/structure/shell-words';

describe('shell words', () => {
  it('splits commands on separators outside quotes and words on blanks', () => {
    expect(shellCommands('a b && c;d | e\nf')).toEqual([['a', 'b'], ['c'], ['d'], ['e'], ['f']]);
  });

  it('keeps quoted text whole, undoes escapes, and joins quoted parts of one word', () => {
    expect(shellCommands(String.raw`echo "x; y" 'a && b' c\;d "q\"r" pre'fix'`)).toEqual([['echo', 'x; y', 'a && b', 'c;d', 'q"r', 'prefix']]);
  });

  it('reads an empty quoted word and an unclosed quote to the end', () => {
    expect(shellCommands(`a '' "b`)).toEqual([['a', '', 'b']]);
    expect(shellCommands('   ')).toEqual([]);
  });
});
