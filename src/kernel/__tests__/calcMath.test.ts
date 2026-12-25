import { describe, expect, it } from 'vitest';
import { applyUnary, computeBinary, factorial, formatCalcNum } from '../../apps/calc/calcMath';

describe('calcMath helpers', () => {
  it('computes basic and power binary ops', () => {
    expect(computeBinary(2, 10, '^')).toBe(1024);
    expect(computeBinary(8, 0, '÷')).toBeNaN();
    expect(computeBinary(6, 7, '×')).toBe(42);
  });

  it('handles trig in degrees and radians cleanly', () => {
    expect(formatCalcNum(applyUnary('sin', 30, 'deg'))).toBe('0.5');
    expect(formatCalcNum(applyUnary('sin', 180, 'deg'))).toBe('0');
    expect(formatCalcNum(applyUnary('cos', 0, 'rad'))).toBe('1');
    expect(applyUnary('tan', 90, 'deg')).toBeNaN();
  });

  it('handles sqrt, logs, factorial, and edge cases', () => {
    expect(formatCalcNum(applyUnary('sqrt', 81, 'deg'))).toBe('9');
    expect(applyUnary('sqrt', -4, 'deg')).toBeNaN();
    expect(formatCalcNum(applyUnary('log', 1000, 'deg'))).toBe('3');
    expect(factorial(5)).toBe(120);
    expect(factorial(-1)).toBeNaN();
  });
});
