export type CalcOp = '+' | '-' | '×' | '÷' | '^' | null;
export type AngleUnit = 'deg' | 'rad';

export function computeBinary(a: number, b: number, op: Exclude<CalcOp, null>): number {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '×':
      return a * b;
    case '÷':
      return b === 0 ? NaN : a / b;
    case '^':
      return Math.pow(a, b);
  }
}

export function formatCalcNum(val: number): string {
  if (!Number.isFinite(val)) return 'Error';
  // Clean floating-point artifacts like sin(180deg) = 1.22e-16
  if (Math.abs(val) < 1e-12) return '0';
  return String(Number(val.toPrecision(12)));
}

export function factorial(n: number): number {
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n) || n > 170) return NaN;
  let acc = 1;
  for (let i = 2; i <= n; i++) acc *= i;
  return acc;
}

export function applyUnary(
  fn: 'sin' | 'cos' | 'tan' | 'sqrt' | 'sq' | 'cube' | 'inv' | 'ln' | 'log' | 'fact' | 'abs',
  x: number,
  angleUnit: AngleUnit,
): number {
  const toRad = (v: number) => (angleUnit === 'deg' ? (v * Math.PI) / 180 : v);
  switch (fn) {
    case 'sin':
      return Math.sin(toRad(x));
    case 'cos':
      return Math.cos(toRad(x));
    case 'tan':
      if (angleUnit === 'deg' && Math.abs(((x % 180) + 180) % 180 - 90) < 1e-9) return NaN;
      return Math.tan(toRad(x));
    case 'sqrt':
      return x < 0 ? NaN : Math.sqrt(x);
    case 'sq':
      return x * x;
    case 'cube':
      return x * x * x;
    case 'inv':
      return x === 0 ? NaN : 1 / x;
    case 'ln':
      return x <= 0 ? NaN : Math.log(x);
    case 'log':
      return x <= 0 ? NaN : Math.log10(x);
    case 'fact':
      return factorial(x);
    case 'abs':
      return Math.abs(x);
  }
}
