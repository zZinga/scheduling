
import { Task, TaskFormData } from './types';

export const generateId = (): string => {
  return Math.random().toString(36).substr(2, 9);
};

// Helper to parse "YYYY-MM-DD" as local date at midnight to avoid timezone issues
export const parseLocalDate = (dateStr: string): Date => {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
};

export const getDueWeight = (dueDateStr: string): number => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = parseLocalDate(dueDateStr);

  const diffTime = due.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return 5; // Today or Overdue
  if (diffDays <= 7) return 3; // This Week
  return 0;
};

// The Core Algorithm
export const calculatePriorityScore = (
  impact: number,
  urgency: number,
  effort: number,
  dueDate: string,
  isDomino: boolean,
  isBlocked: boolean
): number => {
  if (isBlocked) return -999; // Block penalty

  const dueWeight = getDueWeight(dueDate);
  const dominoBonus = isDomino ? 3 : 0;

  // Score = (Impact×3) + (Urgency×2) + (DueWeight×2) - (Effort×1) + (DominoBonus)
  const score = (impact * 3) + (urgency * 2) + (dueWeight * 2) - (effort * 1) + dominoBonus;
  
  return Math.round(score * 10) / 10;
};

export const getFormattedDate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const addDays = (date: Date, days: number): Date => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

// Convert seconds to HH:MM:SS format always
export const formatTime = (totalSeconds: number): string => {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);

  const h = String(hours).padStart(2, '0');
  const m = String(minutes).padStart(2, '0');
  const s = String(seconds).padStart(2, '0');

  return `${h}:${m}:${s}`;
};

// Event Tracking (GA 제거 후에도 인터페이스 유지 — 추후 자체 분석용)
export const trackEvent = (eventName: string, params?: Record<string, any>) => {
  if (typeof window !== 'undefined' && (window as any).gtag) {
    (window as any).gtag('event', eventName, params);
  }
};

// ── 에너지 시스템 (이벤트 기반 고정 지급) ─────────────────────
import { TodayEnergy } from './types';

const ENERGY_STORAGE_KEY = 'core_tab_today_energy';

/** 오늘 날짜 문자열 (YYYY-MM-DD) */
const getTodayStr = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** localStorage에서 오늘 에너지 로드 (날짜가 다르면 자동 리셋) */
export const loadTodayEnergy = (): TodayEnergy => {
  try {
    const saved = JSON.parse(localStorage.getItem(ENERGY_STORAGE_KEY) || 'null');
    if (saved && saved.date === getTodayStr()) return saved;
  } catch {}
  return { date: getTodayStr(), totalEnergy: 0, completedSessions: 0 };
};

/** 에너지 저장 */
export const saveTodayEnergy = (energy: TodayEnergy): void => {
  localStorage.setItem(ENERGY_STORAGE_KEY, JSON.stringify(energy));
};

/** 에너지 추가 (자동 persist + 날짜 자동 리셋) */
export const addEnergy = (amount: number, isSession: boolean): TodayEnergy => {
  let current = loadTodayEnergy();
  // 날짜가 바뀌었으면 리셋
  if (current.date !== getTodayStr()) {
    current = { date: getTodayStr(), totalEnergy: 0, completedSessions: 0 };
  }
  current.totalEnergy += amount;
  if (isSession) current.completedSessions += 1;
  saveTodayEnergy(current);
  return current;
};

/** 에너지를 1,000W 형태로 포맷 */
export const formatEnergy = (energy: number): string => {
  if (energy >= 1_000_000) return `${(energy / 1_000_000).toFixed(1)}MW`;
  return `${energy.toLocaleString()}W`;
};

/** 레거시 호환 — 기존 calculateTodayEnergy를 새 시스템으로 연결 */
export const calculateTodayEnergy = (tasks: Task[]): number => {
  return loadTodayEnergy().totalEnergy;
};

// ── 월별 이벤트 보상 ──────────────────────────────────────────
import { MonthlyEnergy } from './types';

const MONTHLY_ENERGY_KEY = 'core_tab_monthly_energy';

const getMonthStr = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const loadMonthlyEnergy = (): MonthlyEnergy => {
  try {
    const saved = JSON.parse(localStorage.getItem(MONTHLY_ENERGY_KEY) || 'null');
    if (saved && saved.month === getMonthStr()) {
      // 오늘 이벤트는 반드시 이번 달에 포함되어야 함 → floor로 보정 (데이터 불일치 자동 교정)
      const today = loadTodayEnergy();
      if (today.totalEnergy > (saved.totalEnergy ?? 0)) {
        saved.totalEnergy = today.totalEnergy;
        localStorage.setItem(MONTHLY_ENERGY_KEY, JSON.stringify(saved));
      }
      return saved;
    }
  } catch {}
  // 새 달: 오늘 데이터로 초기화
  const today = loadTodayEnergy();
  const initial: MonthlyEnergy = { month: getMonthStr(), totalEnergy: today.totalEnergy };
  localStorage.setItem(MONTHLY_ENERGY_KEY, JSON.stringify(initial));
  return initial;
};

export const addMonthlyEnergy = (amount: number): MonthlyEnergy => {
  let current = loadMonthlyEnergy();
  if (current.month !== getMonthStr()) {
    current = { month: getMonthStr(), totalEnergy: 0 };
  }
  current.totalEnergy += amount;
  localStorage.setItem(MONTHLY_ENERGY_KEY, JSON.stringify(current));
  return current;
};

/** 오늘 시간 기반 생산 가치 (₩) — workLogs 기반 (1시간=1,000원) */
export const calculateTodayTimeMoney = (tasks: Task[], archivedWorkLogs: import('./types').WorkLog[]): number => {
  const today = new Date();
  const cy = today.getFullYear();
  const cm = today.getMonth();
  const cd = today.getDate();
  let totalSeconds = 0;
  const allLogs: import('./types').WorkLog[] = [
    ...tasks.flatMap(t => t.workLogs ?? []),
    ...archivedWorkLogs,
  ];
  allLogs.forEach(log => {
    const d = new Date(log.startedAt);
    if (d.getFullYear() === cy && d.getMonth() === cm && d.getDate() === cd) {
      totalSeconds += log.duration;
    }
  });
  return Math.floor((totalSeconds / 3600) * 1000);
};
