import { expect, test } from 'vitest';
import { pythonCodeLines } from './codeLines';

test('a MicroPython program’s lines with code: statements, elif and except, not else, pass, global or comments', () => {
  const source = [
    'from machine import Pin', // 1
    '# a comment', // 2
    'count = 0', // 3
    '', // 4
    'def blink(times):', // 5
    '    global count', // 6
    '    for i in range(times):', // 7
    '        count += [1,', // 8
    '                  2][0]', // 9
    '    return count', // 10
    'while True:', // 11
    '    if count > 3:', // 12
    '        pass', // 13
    '    elif count < 0:', // 14
    '        blink(1)', // 15
    '    else:', // 16
    '        blink(2)', // 17
    '    try:', // 18
    '        print(count)', // 19
    '    except ValueError:', // 20
    '        pass', // 21
    '    finally:', // 22
    '        count = 0', // 23
  ].join('\n');
  expect(pythonCodeLines(source)).toEqual([1, 3, 5, 7, 8, 10, 11, 12, 14, 15, 17, 18, 19, 20, 23]);
});
