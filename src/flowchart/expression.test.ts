import { describe, expect, test } from 'vitest';
import { parseExpression, type Expression } from './expression';

/** Writes an expression back with full parentheses, to check how it was grouped. */
function grouped(text: string): string {
  const result = parseExpression(text);
  if (!result.ok) throw new Error(result.error);
  const show = (e: Expression): string => {
    switch (e.kind) {
      case 'number':
        return e.text;
      case 'boolean':
        return String(e.value);
      case 'text':
        return e.text;
      case 'name':
        return e.name;
      case 'call':
        return `${e.name}(${e.args.map(show).join(', ')})`;
      case 'unary':
        return `${e.operator}${show(e.operand)}`;
      case 'binary':
        return `(${show(e.left)} ${e.operator} ${show(e.right)})`;
    }
  };
  return show(result.expression);
}

function error(text: string): string {
  const result = parseExpression(text);
  if (result.ok) throw new Error(`“${text}” parsed`);
  return result.error;
}

describe('parseExpression', () => {
  test('groups operators the way C does', () => {
    expect(grouped('1 + 2 * 3')).toBe('(1 + (2 * 3))');
    expect(grouped('count < 10 && ready || done')).toBe('(((count < 10) && ready) || done)');
    expect(grouped('10 - 4 - 3')).toBe('((10 - 4) - 3)');
    expect(grouped('(1 + 2) * 3')).toBe('((1 + 2) * 3)');
    expect(grouped('!ready && -x < 0.5')).toBe('(!ready && (-x < 0.5))');
  });

  test('reads and, or, not, true, false and function calls', () => {
    expect(grouped('not done and count >= 3 or false')).toBe('((!done && (count >= 3)) || false)');
    expect(grouped('analogRead(A0) > 512')).toBe('(analogRead(A0) > 512)');
    expect(grouped('random(1, 7)')).toBe('random(1, 7)');
    expect(grouped('millis()')).toBe('millis()');
  });

  test('reads text in quotes, spaces and all', () => {
    expect(grouped('typed == "turn on" or typed != ""')).toBe('((typed == "turn on") || (typed != ""))');
    expect(error('typed == "on')).toBe('Text in quotes needs a " at its end too');
  });

  test('explains mistakes in plain words', () => {
    expect(error('')).toBe('Empty: type a value');
    expect(error('count = 5')).toBe('Use == to compare two values');
    expect(error('a & b')).toBe('Use && (or “and”)');
    expect(error('3 +')).toBe('Expected a value after “+”, not the end');
    expect(error('(1 + 2')).toBe('A ( is missing its )');
    expect(error('1 + 2)')).toBe('There’s a ) without a matching (');
    expect(error('* 2')).toBe('Can’t start with “*”');
    expect(error('count 5')).toBe('Unexpected “5”');
    expect(error('2x')).toBe('“2x” isn’t a number or a name');
    expect(error('price $')).toBe('“$” can’t be used here');
  });
});
