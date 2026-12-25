import { describe, expect, it } from 'vitest';
import { evaluateQuickMath } from '../quickMath';

describe('evaluateQuickMath', () => {
  it('evaluates arithmetic, parentheses, unary minus, and right-associative powers', () => {
    expect(evaluateQuickMath('2 + 3 * 4')).toBe('14');
    expect(evaluateQuickMath('(2 + 3) * 4')).toBe('20');
    expect(evaluateQuickMath('2^10')).toBe('1024');
    expect(evaluateQuickMath('2^3^2')).toBe('512');
    expect(evaluateQuickMath('= 100 / 8')).toBe('12.5');
    expect(evaluateQuickMath('-5 + 12')).toBe('7');
  });

  it('supports trig in degrees, constants, and math functions', () => {
    expect(evaluateQuickMath('sin(30) + 1.5')).toBe('2');
    expect(evaluateQuickMath('sqrt(144)')).toBe('12');
    expect(evaluateQuickMath('round(pi * 100) / 100')).toBe('3.14');
    expect(evaluateQuickMath('log(1000)')).toBe('3');
  });

  it('ignores plain numbers, search words, and invalid expressions', () => {
    expect(evaluateQuickMath('2026')).toBeNull();
    expect(evaluateQuickMath('hello world')).toBeNull();
    expect(evaluateQuickMath('1 / 0')).toBeNull();
    expect(evaluateQuickMath('2 +')).toBeNull();
    expect(evaluateQuickMath('foo(5)')).toBeNull();
  });
});
