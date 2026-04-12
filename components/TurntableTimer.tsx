import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';

// ── 타입 ───────────────────────────────────────────────────
export interface TurntableSessionResult {
  duration: number;
}

interface TurntableTimerProps {
  isTaskActive: boolean;
  onSessionComplete: (result: TurntableSessionResult) => void;
}

// ── 프리셋 ─────────────────────────────────────────────────
const TIME_PRESETS = [
  { label: '15', minutes: 15 },
  { label: '25', minutes: 25 },
  { label: '50', minutes: 50 },
];

// ── 레이아웃 상수 ──────────────────────────────────────────
const SIZE = 220;
const CX = SIZE / 2;
const CY = SIZE / 2;
const FACE_R = 94;       // 시계 면 반지름
const RIM_R = 104;       // 외곽 림 반지름
const DOT_R = 7;         // 12시 도트 반지름
const DOT_DIST = 70;     // 중심에서 도트까지 거리
const HAND_FROM = 12;    // 시침 시작 (중심에서)
const HAND_TO = 64;      // 시침 끝 (중심에서)
const HAND_W = 8;        // 시침 두께

// ── 메인 컴포넌트 ──────────────────────────────────────────
export const TurntableTimer: React.FC<TurntableTimerProps> = ({
  isTaskActive,
  onSessionComplete,
}) => {
  const [selectedMinutes, setSelectedMinutes] = useState(25);
  const [timeLeft, setTimeLeft] = useState(25 * 60);
  const [isRunning, setIsRunning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [tickPulse, setTickPulse] = useState(false);
  const [transMode, setTransMode] = useState<'tick' | 'reset' | 'none'>('tick');
  const [isDotHovered, setIsDotHovered] = useState(false);

  // Refs
  const onCompleteRef = useRef(onSessionComplete);
  onCompleteRef.current = onSessionComplete;
  const selMinRef = useRef(selectedMinutes);
  selMinRef.current = selectedMinutes;
  const timeLeftRef = useRef(timeLeft);
  timeLeftRef.current = timeLeft;
  const svgRef = useRef<SVGSVGElement>(null);
  const lastSnap = useRef(-1);
  const pulseTimer = useRef<ReturnType<typeof setTimeout>>();

  const totalSec = selectedMinutes * 60;
  const elapsed = totalSec - timeLeft;
  const handAngle = totalSec > 0 ? (elapsed / totalSec) * 360 : 0;

  // ── ON → 자동 시작 / OFF → 정지 ────────────────────────
  useEffect(() => {
    if (isTaskActive) {
      setTransMode('reset');
      setTimeLeft(selMinRef.current * 60);
      setIsRunning(true);
      const id = setTimeout(() => setTransMode('tick'), 500);
      return () => clearTimeout(id);
    } else {
      setIsRunning(false);
    }
  }, [isTaskActive]);

  // ── 1초 카운트다운 ──────────────────────────────────────
  useEffect(() => {
    if (!isRunning || isDragging) return;
    const id = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(id);
          setIsRunning(false);
          onCompleteRef.current({ duration: selMinRef.current * 60 });
          if (window.electronAPI?.syncCountdown) {
            window.electronAPI.syncCountdown(''); 
          }
          return selMinRef.current * 60;
        }
        const next = prev - 1;
        
        // Electron 트레이 동기화
        if (window.electronAPI?.syncCountdown) {
          const m = String(Math.floor(next / 60)).padStart(2, '0');
          const s = String(next % 60).padStart(2, '0');
          window.electronAPI.syncCountdown(`${m}:${s}`);
        }

        return next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [isRunning, isDragging]);

  // ── 프리셋 선택 ─────────────────────────────────────────
  const handlePreset = useCallback((min: number) => {
    if (isRunning) return;
    setSelectedMinutes(min);
    setTimeLeft(min * 60);
  }, [isRunning]);

  // ── 12시 도트 = 재시작 ──────────────────────────────────
  const handleRestart = useCallback(() => {
    // isRunning이 이미 true여도 반드시 false → true 전환이 일어나야
    // countdown useEffect가 재실행됨. false 먼저 설정 후 재시작.
    setIsRunning(false);
    setTransMode('reset');
    setTimeLeft(selMinRef.current * 60);

    if (isTaskActive) {
      // 50ms 후 재시작: false→true가 별도 React 배치에서 처리되도록
      setTimeout(() => setIsRunning(true), 50);
    }
    setTimeout(() => setTransMode('tick'), 600);
  }, [isTaskActive]);

  // ── 각도 계산 (마우스/터치 → 12시 기준 시계방향 도) ─────
  const getAngle = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return 0;
    const r = svg.getBoundingClientRect();
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    let a = Math.atan2(dx, -dy) * (180 / Math.PI);
    if (a < 0) a += 360;
    return a;
  }, []);

  // ── 드래그 시작 ─────────────────────────────────────────
  const onDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setIsDragging(true);
    setTransMode('none');
    lastSnap.current = -1;
  }, []);

  // ── 드래그 이동 (분 단위 스냅 + 햅틱) ──────────────────
  const onMove = useCallback((e: React.PointerEvent) => {
    if (!isDragging) return;
    const angle = getAngle(e.clientX, e.clientY);
    const totalMin = selMinRef.current;
    const minuteAngle = 360 / totalMin;
    const snap = Math.round(angle / minuteAngle);
    const clamped = Math.max(0, Math.min(totalMin, snap));

    // 분 경계 넘을 때 → 걸림/햅틱 피드백
    if (lastSnap.current !== clamped) {
      lastSnap.current = clamped;
      setTickPulse(true);
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
      pulseTimer.current = setTimeout(() => setTickPulse(false), 80);
      try { navigator.vibrate?.(4); } catch { /* unsupported */ }
    }

    setTimeLeft(Math.max(0, (totalMin - clamped) * 60));
  }, [isDragging, getAngle]);

  // ── 드래그 끝 ──────────────────────────────────────────
  const onUp = useCallback((e: React.PointerEvent) => {
    (e.target as Element).releasePointerCapture(e.pointerId);
    setIsDragging(false);
    setTransMode('tick');
    // 타이머 재개
    if (isTaskActive && timeLeftRef.current > 0) setIsRunning(true);
  }, [isTaskActive]);

  // ── 시간 포맷 ──────────────────────────────────────────
  const mm = String(Math.floor(timeLeft / 60)).padStart(2, '0');
  const ss = String(timeLeft % 60).padStart(2, '0');

  // ── 시침 CSS 트랜지션 ──────────────────────────────────
  const transition =
    transMode === 'none'  ? 'none' :
    transMode === 'reset' ? 'transform 0.55s cubic-bezier(0.22, 1.15, 0.36, 1)' :
                            'transform 0.9s linear';

  return (
    <div className="flex flex-col items-center gap-3 w-full py-2">

      {/* ── 미니멀 시계 (반응형: 카드 폭에 맞춰 축소, 최대 220px) ── */}
      <div
        style={{ width: 'min(100%, 220px)', position: 'relative' }}
        className={`transition-transform duration-75 ${tickPulse ? 'scale-[0.985]' : ''}`}
      >
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          style={{ aspectRatio: '1', filter: 'drop-shadow(0 4px 12px rgba(0,0,0,0.08))', display: 'block' }}
          className="select-none touch-none"
        >
          {/* ── 외곽 림 ── */}
          <circle cx={CX} cy={CY} r={RIM_R}
            className="fill-[#d6d1cc] dark:fill-[#3a3a3a]"
          />
          {/* 림 안쪽 하이라이트 */}
          <circle cx={CX} cy={CY} r={RIM_R - 0.5}
            fill="none" strokeWidth="1"
            className="stroke-white/30 dark:stroke-white/[0.06]"
          />

          {/* ── 시계 면 ── */}
          <circle cx={CX} cy={CY} r={FACE_R}
            className="fill-[#eae6e1] dark:fill-[#272727]"
          />
          {/* 면 안쪽 미세 그림자 */}
          <circle cx={CX} cy={CY} r={FACE_R - 0.5}
            fill="none" strokeWidth="0.8"
            className="stroke-black/[0.04] dark:stroke-black/[0.15]"
          />

          {/* ── 시침 비주얼 (pointer-events: none — 히트 영역과 분리) ── */}
          <g style={{
            transform: `rotate(${handAngle}deg)`,
            transformOrigin: `${CX}px ${CY}px`,
            transition,
            pointerEvents: 'none',
          }}>
            <line
              x1={CX} y1={CY - HAND_FROM}
              x2={CX} y2={CY - HAND_TO}
              strokeWidth={HAND_W}
              strokeLinecap="round"
              className="stroke-orange-500"
              style={{ filter: 'drop-shadow(0 1px 3px rgba(249,115,22,0.25))' }}
            />
          </g>

          {/* ── 드래그 히트 영역 (시침과 별도 레이어, 트랜지션 없음) ── */}
          <line
            x1={CX} y1={CY + 10}
            x2={CX} y2={CY - HAND_TO - 12}
            stroke="transparent"
            strokeWidth="30"
            style={{
              transform: `rotate(${handAngle}deg)`,
              transformOrigin: `${CX}px ${CY}px`,
              cursor: isDragging ? 'grabbing' : 'grab',
            }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
          />

          {/* ── 12시 도트 비주얼 (pointer-events: none — 클릭은 아래 HTML 버튼 처리) ── */}
          <circle
            cx={CX}
            cy={CY - DOT_DIST}
            r={DOT_R}
            fill={isDotHovered ? '#fb923c' : '#f97316'}
            style={{
              filter: 'drop-shadow(0 1px 3px rgba(249,115,22,0.35))',
              pointerEvents: 'none',
              transition: 'fill 0.15s ease',
            }}
          />
        </svg>

        {/* ── 12시 도트 클릭 버튼 — SVG 위에 HTML로 올려 stacking context 간섭 원천 차단 ── */}
        <button
          onClick={(e) => { e.stopPropagation(); handleRestart(); }}
          onMouseEnter={() => setIsDotHovered(true)}
          onMouseLeave={() => setIsDotHovered(false)}
          style={{
            position: 'absolute',
            left: '50%',
            top: `${(CY - DOT_DIST) / SIZE * 100}%`,
            transform: 'translate(-50%, -50%)',
            width: `${(DOT_R * 3.5) / SIZE * 100}%`,
            aspectRatio: '1',
            borderRadius: '50%',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            zIndex: 10,
          }}
          aria-label="타이머 재시작"
        />
      </div>

      {/* ── 타이머 디스플레이 ── */}
      <div className="text-center">
        <span className={`font-mono text-3xl md:text-5xl font-black tabular-nums tracking-tight transition-colors duration-300 ${
          isRunning
            ? 'text-zinc-900 dark:text-white'
            : 'text-zinc-400 dark:text-zinc-500'
        }`}>
          {mm}<span className={isRunning ? 'animate-pulse' : ''}>:</span>{ss}
        </span>
      </div>

      {/* ── 시간 프리셋 ── */}
      <div className="flex gap-1 md:gap-1.5 w-full justify-center">
        {TIME_PRESETS.map(p => (
          <button
            key={p.minutes}
            onClick={() => handlePreset(p.minutes)}
            disabled={isRunning}
            className={`flex-1 min-w-0 px-1 py-1 md:px-4 md:py-1.5 rounded-full text-[10px] md:text-xs font-bold transition-all duration-200 ${
              selectedMinutes === p.minutes
                ? 'bg-orange-500 text-white shadow-[0_2px_10px_rgba(249,115,22,0.4)]'
                : isRunning
                  ? 'bg-zinc-100 dark:bg-zinc-800/50 text-zinc-300 dark:text-zinc-600 cursor-not-allowed'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700 active:scale-95'
            }`}
          >
            {p.label}min
          </button>
        ))}
      </div>
    </div>
  );
};
