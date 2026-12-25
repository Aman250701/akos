import { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, History, Trash2 } from 'lucide-react';
import {
  applyUnary,
  computeBinary,
  formatCalcNum,
  type AngleUnit,
  type CalcOp,
} from './calc/calcMath';

export function Calculator() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [display, setDisplay] = useState('0');
  const [acc, setAcc] = useState<number | null>(null);
  const [op, setOp] = useState<CalcOp>(null);
  const [fresh, setFresh] = useState(true);
  const [tape, setTape] = useState<Array<{ expr: string; result: string }>>([]);
  const [showTape, setShowTape] = useState(false);
  const [scientific, setScientific] = useState(false);
  const [angleUnit, setAngleUnit] = useState<AngleUnit>('deg');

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
    (nextOp: Exclude<CalcOp, null>) => {
      const cur = Number.parseFloat(display);
      if (Number.isNaN(cur)) return;
      if (acc !== null && op && !fresh) {
        const res = computeBinary(acc, cur, op);
        const formatted = formatCalcNum(res);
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
    const res = computeBinary(acc, cur, op);
    const formatted = formatCalcNum(res);
    setTape((prev) =>
      [{ expr: `${formatCalcNum(acc)} ${op} ${formatCalcNum(cur)}`, result: formatted }, ...prev].slice(
        0,
        20,
      ),
    );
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
    setDisplay(formatCalcNum(-val));
  };

  const percent = () => {
    const val = Number.parseFloat(display);
    if (!Number.isFinite(val)) return;
    setDisplay(formatCalcNum(val / 100));
  };

  const runUnary = (
    fn: Parameters<typeof applyUnary>[0],
    label: string,
  ) => {
    const cur = Number.parseFloat(display);
    if (Number.isNaN(cur)) return;
    const res = applyUnary(fn, cur, angleUnit);
    const formatted = formatCalcNum(res);
    setTape((prev) =>
      [{ expr: `${label}(${formatCalcNum(cur)})`, result: formatted }, ...prev].slice(0, 20),
    );
    setDisplay(formatted);
    setFresh(true);
  };

  const insertConst = (val: number) => {
    setDisplay(formatCalcNum(val));
    setFresh(false);
  };

  // Scope keyboard capture strictly to the active Calculator window
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || !root.closest('.window--active')) return;
      if (
        (e.target as HTMLElement)?.tagName === 'INPUT' ||
        (e.target as HTMLElement)?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      if (/^[0-9.]$/.test(e.key)) inputDigit(e.key);
      else if (e.key === '+') applyOp('+');
      else if (e.key === '-') applyOp('-');
      else if (e.key === '*') applyOp('×');
      else if (e.key === '^') applyOp('^');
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
    <div ref={rootRef} className={`calc ${scientific ? 'calc--sci' : ''}`}>
      <div className="calc__head">
        <div className="seg-toggle calc__mode-toggle">
          <button
            type="button"
            className={!scientific ? 'active' : ''}
            onClick={() => setScientific(false)}
          >
            Basic
          </button>
          <button
            type="button"
            className={scientific ? 'active' : ''}
            onClick={() => setScientific(true)}
          >
            Sci
          </button>
        </div>
        <span className="calc__expr">{acc !== null && op ? `${formatCalcNum(acc)} ${op}` : '\u00a0'}</span>
        <button
          type="button"
          className={`icon-btn ${showTape ? 'icon-btn--active' : ''}`}
          onClick={() => setShowTape((v) => !v)}
          title="History tape"
          aria-label="History tape"
        >
          <History size={14} />
        </button>
      </div>
      <div className="calc__display">{display}</div>

      {showTape ? (
        <div className="calc__tape">
          {tape.length > 0 && (
            <div className="calc__tape-head">
              <span className="muted small">Click a row to reuse result</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setTape([])}
                title="Clear history"
                aria-label="Clear history"
              >
                <Trash2 size={12} />
              </button>
            </div>
          )}
          {tape.length === 0 ? (
            <div className="muted">No calculations yet.</div>
          ) : (
            tape.map((entry, i) => (
              <button
                key={i}
                type="button"
                className="calc__tape-row mono"
                onClick={() => {
                  if (entry.result !== 'Error') {
                    setDisplay(entry.result);
                    setFresh(true);
                    setShowTape(false);
                  }
                }}
              >
                <span className="muted">{entry.expr} =</span> <strong>{entry.result}</strong>
              </button>
            ))
          )}
        </div>
      ) : (
        <>
          {scientific && (
            <div className="calc__sci-grid" role="group" aria-label="Scientific functions">
              <button
                type="button"
                className="calc-btn calc-btn--sci calc-btn--unit"
                onClick={() => setAngleUnit((u) => (u === 'deg' ? 'rad' : 'deg'))}
                title="Toggle degrees / radians"
              >
                {angleUnit.toUpperCase()}
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('sin', 'sin')}>
                sin
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('cos', 'cos')}>
                cos
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('tan', 'tan')}>
                tan
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => insertConst(Math.PI)}>
                π
              </button>

              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('sq', 'sqr')}>
                x²
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('cube', 'cube')}>
                x³
              </button>
              <button
                type="button"
                className={`calc-btn calc-btn--sci ${op === '^' && fresh ? 'active' : ''}`}
                onClick={() => applyOp('^')}
              >
                xʸ
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('sqrt', '√')}>
                √x
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => insertConst(Math.E)}>
                e
              </button>

              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('ln', 'ln')}>
                ln
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('log', 'log')}>
                log
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('inv', '1/')}>
                1/x
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('fact', 'fact')}>
                n!
              </button>
              <button type="button" className="calc-btn calc-btn--sci" onClick={() => runUnary('abs', 'abs')}>
                |x|
              </button>
            </div>
          )}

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
        </>
      )}
    </div>
  );
}
