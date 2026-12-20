import { useCallback, useEffect, useState } from 'react';
import { Delete, History } from 'lucide-react';

type Op = '+' | '-' | '×' | '÷' | null;

function compute(a: number, b: number, op: Exclude<Op, null>): number {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '×':
      return a * b;
    case '÷':
      return b === 0 ? NaN : a / b;
  }
}

function formatNum(val: number): string {
  if (!Number.isFinite(val)) return 'Error';
  return String(Number(val.toPrecision(12)));
}

export function Calculator() {
  const [display, setDisplay] = useState('0');
  const [acc, setAcc] = useState<number | null>(null);
  const [op, setOp] = useState<Op>(null);
  const [fresh, setFresh] = useState(true);
  const [tape, setTape] = useState<string[]>([]);
  const [showTape, setShowTape] = useState(false);

  const inputDigit = useCallback(
    (digit: string) => {
      if (display === 'Error' || fresh) {
        setDisplay(digit === '.' ? '0.' : digit);
        setFresh(false);
      } else {
        if (digit === '.' && display.includes('.')) return;
        setDisplay(display === '0' && digit !== '.' ? digit : display + digit);
      }
    },
    [display, fresh],
  );

  const applyOp = useCallback(
    (nextOp: Exclude<Op, null>) => {
      const cur = Number.parseFloat(display);
      if (Number.isNaN(cur)) return;
      if (acc !== null && op && !fresh) {
        const res = compute(acc, cur, op);
        const formatted = formatNum(res);
        setDisplay(formatted);
        setAcc(Number.isFinite(res) ? res : null);
      } else {
        setAcc(cur);
      }
      setOp(nextOp);
      setFresh(true);
    },
    [acc, display, fresh, op],
  );

  const equals = useCallback(() => {
    if (acc === null || !op) return;
    const cur = Number.parseFloat(display);
    const res = compute(acc, cur, op);
    const formatted = formatNum(res);
    setTape((prev) => [`${formatNum(acc)} ${op} ${formatNum(cur)} = ${formatted}`, ...prev].slice(0, 12));
    setDisplay(formatted);
    setAcc(null);
    setOp(null);
    setFresh(true);
  }, [acc, display, op]);

  const clear = useCallback(() => {
    setDisplay('0');
    setAcc(null);
    setOp(null);
    setFresh(true);
  }, []);

  const backspace = useCallback(() => {
    if (fresh || display === 'Error') return;
    setDisplay(display.length <= 1 ? '0' : display.slice(0, -1));
  }, [display, fresh]);

  const toggleSign = () => {
    const val = Number.parseFloat(display);
    if (!Number.isFinite(val) || val === 0) return;
    setDisplay(formatNum(-val));
  };

  const percent = () => {
    const val = Number.parseFloat(display);
    if (!Number.isFinite(val)) return;
    setDisplay(formatNum(val / 100));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') {
        return;
      }
      if (/^[0-9.]$/.test(e.key)) inputDigit(e.key);
      else if (e.key === '+') applyOp('+');
      else if (e.key === '-') applyOp('-');
      else if (e.key === '*') applyOp('×');
      else if (e.key === '/') {
        e.preventDefault();
        applyOp('÷');
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        equals();
      } else if (e.key === 'Backspace') backspace();
      else if (e.key === 'Escape') clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyOp, backspace, clear, equals, inputDigit]);

  return (
    <div className="calc">
      <div className="calc__head">
        <span className="calc__expr">{acc !== null && op ? `${formatNum(acc)} ${op}` : '\u00a0'}</span>
        <button
          type="button"
          className={`icon-btn ${showTape ? 'icon-btn--active' : ''}`}
          onClick={() => setShowTape((v) => !v)}
          title="History tape"
        >
          <History size={14} />
        </button>
      </div>
      <div className="calc__display">{display}</div>

      {showTape ? (
        <div className="calc__tape">
          {tape.length === 0 ? (
            <div className="muted">No calculations yet.</div>
          ) : (
            tape.map((line, i) => (
              <div key={i} className="calc__tape-row mono">
                {line}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="calc__grid">
          <button type="button" className="calc-btn calc-btn--fn" onClick={clear}>
            AC
          </button>
          <button type="button" className="calc-btn calc-btn--fn" onClick={toggleSign}>
            ±
          </button>
          <button type="button" className="calc-btn calc-btn--fn" onClick={percent}>
            %
          </button>
          <button
            type="button"
            className={`calc-btn calc-btn--op ${op === '÷' && fresh ? 'active' : ''}`}
            onClick={() => applyOp('÷')}
          >
            ÷
          </button>

          {['7', '8', '9'].map((d) => (
            <button key={d} type="button" className="calc-btn" onClick={() => inputDigit(d)}>
              {d}
            </button>
          ))}
          <button
            type="button"
            className={`calc-btn calc-btn--op ${op === '×' && fresh ? 'active' : ''}`}
            onClick={() => applyOp('×')}
          >
            ×
          </button>

          {['4', '5', '6'].map((d) => (
            <button key={d} type="button" className="calc-btn" onClick={() => inputDigit(d)}>
              {d}
            </button>
          ))}
          <button
            type="button"
            className={`calc-btn calc-btn--op ${op === '-' && fresh ? 'active' : ''}`}
            onClick={() => applyOp('-')}
          >
            −
          </button>

          {['1', '2', '3'].map((d) => (
            <button key={d} type="button" className="calc-btn" onClick={() => inputDigit(d)}>
              {d}
            </button>
          ))}
          <button
            type="button"
            className={`calc-btn calc-btn--op ${op === '+' && fresh ? 'active' : ''}`}
            onClick={() => applyOp('+')}
          >
            +
          </button>

          <button type="button" className="calc-btn" onClick={() => inputDigit('0')}>
            0
          </button>
          <button type="button" className="calc-btn" onClick={() => inputDigit('.')}>
            .
          </button>
          <button type="button" className="calc-btn" onClick={backspace} aria-label="Backspace">
            <Delete size={16} />
          </button>
          <button type="button" className="calc-btn calc-btn--eq" onClick={equals}>
            =
          </button>
        </div>
      )}
    </div>
  );
}
