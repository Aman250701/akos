import { useEffect, useRef, useState } from 'react';
import { Flag, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { kernel } from '../kernel/kernel';

type Mode = 'clock' | 'pomodoro' | 'timer' | 'stopwatch';
type PomoPhase = 'focus' | 'short' | 'long';

const POMO_SECONDS: Record<PomoPhase, number> = {
  focus: 25 * 60,
  short: 5 * 60,
  long: 15 * 60,
};

function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function playChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
  } catch {
    // Audio playback may be blocked
  }
}

export function ClockApp() {
  const [mode, setMode] = useState<Mode>('pomodoro');
  const [now, setNow] = useState(() => new Date());
  const [sound, setSound] = useState(true);

  // Pomodoro state
  const [pomoPhase, setPomoPhase] = useState<PomoPhase>('focus');
  const [pomoLeft, setPomoLeft] = useState(POMO_SECONDS.focus);
  const [pomoRunning, setPomoRunning] = useState(false);
  const [rounds, setRounds] = useState(0);

  // Timer state
  const [timerMin, setTimerMin] = useState(5);
  const [timerSec, setTimerSec] = useState(0);
  const [timerLeft, setTimerLeft] = useState(300);
  const [timerRunning, setTimerRunning] = useState(false);

  // Stopwatch state
  const [swMs, setSwMs] = useState(0);
  const [swRunning, setSwRunning] = useState(false);
  const [laps, setLaps] = useState<number[]>([]);
  const swStartRef = useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!pomoRunning) return;
    const id = window.setInterval(() => {
      setPomoLeft((prev) => {
        if (prev <= 1) {
          setPomoRunning(false);
          if (sound) playChime();
          const nextRound = pomoPhase === 'focus' ? rounds + 1 : rounds;
          if (pomoPhase === 'focus') setRounds(nextRound);
          const nextPhase: PomoPhase =
            pomoPhase === 'focus' ? (nextRound % 4 === 0 ? 'long' : 'short') : 'focus';
          kernel.notify(
            pomoPhase === 'focus' ? 'Focus session complete' : 'Break finished',
            pomoPhase === 'focus' ? 'Time for a short break.' : 'Ready for the next focus block?',
            'success',
            'clock',
          );
          setPomoPhase(nextPhase);
          return POMO_SECONDS[nextPhase];
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [pomoRunning, pomoPhase, rounds, sound]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          if (sound) playChime();
          kernel.notify('Timer finished', 'Your countdown reached 00:00.', 'success', 'clock');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, sound]);

  useEffect(() => {
    if (!swRunning) return;
    swStartRef.current = Date.now() - swMs;
    const id = window.setInterval(() => {
      setSwMs(Date.now() - swStartRef.current);
    }, 45);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swRunning]);

  const setPhase = (phase: PomoPhase) => {
    setPomoRunning(false);
    setPomoPhase(phase);
    setPomoLeft(POMO_SECONDS[phase]);
  };

  return (
    <div className="clock-app">
      <div className="subtabs" role="tablist" aria-label="Clock modes">
        {(['clock', 'pomodoro', 'timer', 'stopwatch'] as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={`subtabs__btn ${mode === m ? 'active' : ''}`}
            onClick={() => setMode(m)}
          >
            {m[0].toUpperCase() + m.slice(1)}
          </button>
        ))}
        <div className="explorer__spacer" />
        <button
          type="button"
          className="icon-btn"
          onClick={() => setSound((s) => !s)}
          title={sound ? 'Mute chime' : 'Enable chime'}
          aria-label={sound ? 'Mute chime' : 'Enable chime'}
        >
          {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
      </div>

      <div className="clock-app__body">
        {mode === 'clock' && (
          <>
            <div className="clock-app__big mono">{now.toLocaleTimeString()}</div>
            <div className="muted">
              {now.toLocaleDateString(undefined, {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </div>
            <div className="muted small">
              Timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </div>
          </>
        )}

        {mode === 'pomodoro' && (
          <>
            <div className="seg-toggle">
              {(['focus', 'short', 'long'] as PomoPhase[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={pomoPhase === p ? 'active' : ''}
                  onClick={() => setPhase(p)}
                >
                  {p === 'focus' ? 'Focus (25m)' : p === 'short' ? 'Short (5m)' : 'Long (15m)'}
                </button>
              ))}
            </div>
            <div className="clock-app__big mono">{formatDuration(pomoLeft)}</div>
            <div className="meter clock-app__meter" aria-hidden="true">
              <div
                className="meter__fill"
                style={{
                  width: `${Math.round(((POMO_SECONDS[pomoPhase] - pomoLeft) / POMO_SECONDS[pomoPhase]) * 100)}%`,
                }}
              />
            </div>
            <div className="muted small">Completed focus rounds: {rounds}</div>
            <div className="clock-app__controls">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setPomoRunning((r) => !r)}
              >
                {pomoRunning ? <Pause size={14} /> : <Play size={14} />}
                <span>{pomoRunning ? 'Pause' : 'Start'}</span>
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setPhase(pomoPhase)}>
                <RotateCcw size={14} />
                <span>Reset</span>
              </button>
            </div>
          </>
        )}

        {mode === 'timer' && (
          <>
            <div className="clock-app__inputs">
              <label>
                <span>Min</span>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={timerMin}
                  disabled={timerRunning}
                  onChange={(e) => {
                    const m = Math.max(0, Math.min(180, Number(e.target.value) || 0));
                    setTimerMin(m);
                    setTimerLeft(m * 60 + timerSec);
                  }}
                />
              </label>
              <label>
                <span>Sec</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={timerSec}
                  disabled={timerRunning}
                  onChange={(e) => {
                    const s = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                    setTimerSec(s);
                    setTimerLeft(timerMin * 60 + s);
                  }}
                />
              </label>
            </div>
            <div className="clock-app__presets" role="group" aria-label="Quick timer presets">
              {[1, 3, 5, 10, 15, 30].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`tool-btn mono small ${timerMin === m && timerSec === 0 ? 'tool-btn--active' : ''}`}
                  disabled={timerRunning}
                  onClick={() => {
                    setTimerMin(m);
                    setTimerSec(0);
                    setTimerLeft(m * 60);
                  }}
                >
                  {m}m
                </button>
              ))}
            </div>
            <div className="clock-app__big mono">{formatDuration(timerLeft)}</div>
            <div className="meter clock-app__meter" aria-hidden="true">
              <div
                className="meter__fill"
                style={{
                  width: `${
                    timerMin * 60 + timerSec > 0
                      ? Math.round(
                          ((timerMin * 60 + timerSec - timerLeft) / (timerMin * 60 + timerSec)) *
                            100,
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="clock-app__controls">
              <button
                type="button"
                className="btn btn--primary"
                disabled={timerLeft === 0 && !timerRunning}
                onClick={() => setTimerRunning((r) => !r)}
              >
                {timerRunning ? <Pause size={14} /> : <Play size={14} />}
                <span>{timerRunning ? 'Pause' : 'Start'}</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setTimerRunning(false);
                  setTimerLeft(timerMin * 60 + timerSec);
                }}
              >
                <RotateCcw size={14} />
                <span>Reset</span>
              </button>
            </div>
          </>
        )}

        {mode === 'stopwatch' && (
          <>
            <div className="clock-app__big mono">
              {formatDuration(swMs / 1000)}.{String(Math.floor((swMs % 1000) / 10)).padStart(2, '0')}
            </div>
            <div className="clock-app__controls">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setSwRunning((r) => !r)}
              >
                {swRunning ? <Pause size={14} /> : <Play size={14} />}
                <span>{swRunning ? 'Pause' : 'Start'}</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={!swRunning}
                onClick={() => setLaps((prev) => [swMs, ...prev].slice(0, 20))}
              >
                <Flag size={14} />
                <span>Lap</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setSwRunning(false);
                  setSwMs(0);
                  setLaps([]);
                }}
              >
                <RotateCcw size={14} />
                <span>Reset</span>
              </button>
            </div>
            {laps.length > 0 && (
              <div className="clock-app__laps mono">
                {laps.map((ms, idx) => (
                  <div key={`${idx}-${ms}`} className="clock-app__lap">
                    <span>Lap {laps.length - idx}</span>
                    <span>
                      {formatDuration(ms / 1000)}.{String(Math.floor((ms % 1000) / 10)).padStart(2, '0')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
