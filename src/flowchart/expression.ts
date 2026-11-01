// Expressions in flowchart blocks use C-style syntax, so they read the same in the generated code:
// numbers, true/false, names, function calls, ( ), and the operators below. "and", "or" and "not" also work.
// "Text in quotes" is for comparing with what was typed in the serial monitor (typed == "on"; see validate.ts).

export type BinaryOperator = '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | '%';

export type Expression =
  | { kind: 'number'; text: string }
  | { kind: 'boolean'; value: boolean }
  /** "Text in quotes", quotes included. */
  | { kind: 'text'; text: string }
  | { kind: 'name'; name: string }
  | { kind: 'call'; name: string; args: Expression[] }
  | { kind: 'unary'; operator: '!' | '-'; operand: Expression }
  | { kind: 'binary'; operator: BinaryOperator; left: Expression; right: Expression };

export type ParseResult = { ok: true; expression: Expression } | { ok: false; error: string };

// Higher binds tighter, as in C.
const PRECEDENCE: Record<BinaryOperator, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};

const WORD_OPERATORS: Record<string, string> = { and: '&&', or: '||', not: '!' };

type Token = { kind: 'number' | 'name' | 'text' | 'operator' | 'end'; text: string };

class SyntaxError extends Error {}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    const number = /^(\d+\.?\d*|\.\d+)/.exec(rest);
    // A name may have one dot, for a part's reading such as knob1.position.
    const name = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)?/.exec(rest);
    const operator = /^(==|!=|<=|>=|&&|\|\||[-+*/%<>!(),])/.exec(rest);
    const quoted = /^"[^"]*"/.exec(rest);
    if (space) {
      i += space[0].length;
    } else if (number) {
      if (/^[A-Za-z_]/.test(rest.slice(number[0].length))) throw new SyntaxError(`“${rest.match(/^\w+/)![0]}” isn’t a number or a name`);
      tokens.push({ kind: 'number', text: number[0] });
      i += number[0].length;
    } else if (name) {
      const word = WORD_OPERATORS[name[0]];
      tokens.push(word ? { kind: 'operator', text: word } : { kind: 'name', text: name[0] });
      i += name[0].length;
    } else if (operator) {
      tokens.push({ kind: 'operator', text: operator[0] });
      i += operator[0].length;
    } else if (quoted) {
      tokens.push({ kind: 'text', text: quoted[0] });
      i += quoted[0].length;
    } else if (rest[0] === '"') {
      throw new SyntaxError('Text in quotes needs a " at its end too');
    } else if (rest[0] === '=') {
      throw new SyntaxError('Use == to compare two values');
    } else if (rest[0] === '&' || rest[0] === '|') {
      throw new SyntaxError(`Use ${rest[0]}${rest[0]} (or “${rest[0] === '&' ? 'and' : 'or'}”)`);
    } else {
      throw new SyntaxError(`“${rest[0]}” can’t be used here`);
    }
  }
  tokens.push({ kind: 'end', text: '' });
  return tokens;
}

/** Parses an expression typed in a block. Errors are written for beginners. */
export function parseExpression(text: string): ParseResult {
  if (!text.trim()) return { ok: false, error: 'Empty: type a value' };
  try {
    const tokens = tokenize(text);
    let position = 0;
    const peek = () => tokens[position];
    const next = () => tokens[position++];
    const describe = (token: Token) => (token.kind === 'end' ? 'the end' : `“${token.text}”`);

    const parseBinary = (minPrecedence: number): Expression => {
      let left = parseUnary();
      for (;;) {
        const token = peek();
        const precedence = token.kind === 'operator' ? PRECEDENCE[token.text as BinaryOperator] : undefined;
        if (precedence === undefined || precedence < minPrecedence) return left;
        next();
        const right = parseBinary(precedence + 1);
        left = { kind: 'binary', operator: token.text as BinaryOperator, left, right };
      }
    };

    const parseUnary = (): Expression => {
      const token = peek();
      if (token.kind === 'operator' && (token.text === '!' || token.text === '-')) {
        next();
        return { kind: 'unary', operator: token.text, operand: parseUnary() };
      }
      return parsePrimary();
    };

    const parsePrimary = (): Expression => {
      const token = next();
      if (token.kind === 'number') return { kind: 'number', text: token.text };
      if (token.kind === 'text') return { kind: 'text', text: token.text };
      if (token.kind === 'name') {
        if (token.text === 'true' || token.text === 'false') return { kind: 'boolean', value: token.text === 'true' };
        if (peek().text !== '(') return { kind: 'name', name: token.text };
        if (token.text.includes('.')) throw new SyntaxError(`Readings don’t take ( ): write ${token.text}`);
        next();
        const args: Expression[] = [];
        if (peek().text !== ')') {
          do args.push(parseBinary(1));
          while (peek().text === ',' && next());
        }
        if (next().text !== ')') throw new SyntaxError(`${token.text}(…) is missing its )`);
        return { kind: 'call', name: token.text, args };
      }
      if (token.text === '(') {
        const inner = parseBinary(1);
        if (next().text !== ')') throw new SyntaxError('A ( is missing its )');
        return inner;
      }
      if (position === 1) throw new SyntaxError(`Can’t start with ${describe(token)}`);
      throw new SyntaxError(`Expected a value after “${tokens[position - 2].text}”, not ${describe(token)}`);
    };

    const expression = parseBinary(1);
    const extra = peek();
    if (extra.kind !== 'end') {
      throw new SyntaxError(extra.text === ')' ? 'There’s a ) without a matching (' : `Unexpected ${describe(extra)}`);
    }
    return { ok: true, expression };
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Every name and function the expression uses. */
export function namesIn(expression: Expression): { names: string[]; calls: { name: string; args: number }[] } {
  const names: string[] = [];
  const calls: { name: string; args: number }[] = [];
  const visit = (e: Expression) => {
    if (e.kind === 'name') names.push(e.name);
    if (e.kind === 'call') {
      calls.push({ name: e.name, args: e.args.length });
      e.args.forEach(visit);
    }
    if (e.kind === 'unary') visit(e.operand);
    if (e.kind === 'binary') {
      visit(e.left);
      visit(e.right);
    }
  };
  visit(expression);
  return { names, calls };
}
