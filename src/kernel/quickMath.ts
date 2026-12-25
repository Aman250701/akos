import { formatCalcNum } from '../apps/calc/calcMath';

type Token =
  | { type: 'num'; value: number }
  | { type: 'op'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'paren'; value: '(' | ')' };

const FUNCTIONS: Record<string, (x: number) => number> = {
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  tan: (x) => (Math.abs((((x % 180) + 180) % 180) - 90) < 1e-9 ? NaN : Math.tan((x * Math.PI) / 180)),
  sqrt: (x) => (x < 0 ? NaN : Math.sqrt(x)),
  abs: (x) => Math.abs(x),
  ln: (x) => (x <= 0 ? NaN : Math.log(x)),
  log: (x) => (x <= 0 ? NaN : Math.log10(x)),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i += 1;
      continue;
    }
    if ('+-*/^%×÷'.includes(ch)) {
      const normalized = ch === '×' ? '*' : ch === '÷' ? '/' : ch;
      tokens.push({ type: 'op', value: normalized });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      let dotSeen = false;
      while (end < input.length && (/[0-9]/.test(input[end]) || (input[end] === '.' && !dotSeen))) {
        if (input[end] === '.') dotSeen = true;
        end += 1;
      }
      const num = Number(input.slice(i, end));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i = end;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let end = i;
      while (end < input.length && /[a-zA-Z]/.test(input[end])) end += 1;
      tokens.push({ type: 'ident', value: input.slice(i, end).toLowerCase() });
      i = end;
      continue;
    }
    return null;
  }
  return tokens;
}

/**
 * Safe recursive-descent math evaluator for Spotlight (no eval / new Function).
 * Returns formatted result string or null when input isn't a meaningful expression.
 */
export function evaluateQuickMath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasLeadingEquals = trimmed.startsWith('=');
  const expr = hasLeadingEquals ? trimmed.slice(1).trim() : trimmed;
  if (!expr) return null;

  const tokens = tokenize(expr);
  if (!tokens || tokens.length === 0) return null;

  // Require at least one operator, function call, or constant so plain numbers ("2026") stay searches
  const isInteresting =
    hasLeadingEquals ||
    tokens.some((t) => t.type === 'op' || (t.type === 'ident' && (t.value in FUNCTIONS || t.value in CONSTANTS)));
  if (!isInteresting) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek() as { value: string }).value.match(/^[*%/]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? NaN : left / right;
      else left = right === 0 ? NaN : left % right;
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parsePower(); // right-associative
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek()?.type === 'op') {
      const op = (peek() as { value: string }).value;
      if (op === '+' || op === '-') {
        consume();
        const val = parseUnary();
        return op === '-' ? -val : val;
      }
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) return NaN;
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'paren' && tok.value === '(') {
      consume();
      const val = parseExpr();
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') return NaN;
      return val;
    }
    if (tok.type === 'ident') {
      consume();
      if (tok.value in CONSTANTS) return CONSTANTS[tok.value];
      if (tok.value in FUNCTIONS) {
        const open = consume();
        if (!open || open.type !== 'paren' || open.value !== '(') return NaN;
        const arg = parseExpr();
        const close = consume();
        if (!close || close.type !== 'paren' || close.value !== ')') return NaN;
        return FUNCTIONS[tok.value](arg);
      }
      return NaN;
    }
    return NaN;
  };

  const value = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(value)) return null;
  const formatted = formatCalcNum(value);
  return formatted === 'Error' ? null : formatted;
}
