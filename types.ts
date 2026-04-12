
export interface WorkLog {
  startedAt: number; // Timestamp
  duration: number; // Seconds
}

export interface Task {
  id: string;
  userId?: string;
  title: string;
  category: string;
  dueDate: string; // ISO Date string YYYY-MM-DD
  impact: number; // 1-10
  urgency: number; // 1-10
  effort: number; // 1-10
  isDomino: boolean; // "My Core" in UI
  isBlocked: boolean;
  isCompleted: boolean;
  isActive: boolean; // 현재 포커스 중인지 (턴테이블 연결 상태)
  createdAt: string;
  completedAt?: string;
  totalTime: number; // 누적 집중 시간 (초) — 기록용, 에너지 계산에는 미사용
  lastStartTime: number | null;
  workLogs?: WorkLog[];
}

// ── 월별 이벤트 보상 (월이 바뀌면 리셋) ──────────────────────
export interface MonthlyEnergy {
  month: string;       // YYYY-MM
  totalEnergy: number; // 해당 월 이벤트 보상 합계 (₩)
}

// ── 에너지 보상 시스템 ────────────────────────────────────────
// 시간 비례 대신 이벤트 기반 고정 지급
export const ENERGY_REWARDS = {
  SESSION_COMPLETE: 1_000,   // 턴테이블 1회 완수 (카운트다운 00:00 도달)
  TASK_COMPLETE:    10_000,  // 할 일 완료 처리
} as const;

// 오늘 하루 에너지 상태 (localStorage persist)
export interface TodayEnergy {
  date: string;              // YYYY-MM-DD (날짜 바뀌면 리셋)
  totalEnergy: number;       // 오늘 획득한 총 에너지 (₩)
  completedSessions: number; // 오늘 완료한 뽀모도로 세션 수 (💿)
}

export interface TaskFormData {
  title: string;
  category: string;
  dueDate: string;
  impact: number;
  urgency: number;
  effort: number;
  isDomino: boolean;
  isBlocked: boolean;
}

export const DEFAULT_CATEGORIES = ['업무', '개인', '성장', '건강', '금융'];

// Color Palette Constants - Light Theme High Contrast
export const COLORS = {
  bg: '#F4F4F5', // Zinc 100
  card: 'rgba(255, 255, 255, 0.8)', // White Glass
  textMain: '#18181B', // Zinc 900
  textSub: '#52525B', // Zinc 600
  accent: '#F67121', // Orange
  border: 'rgba(24, 24, 27, 0.1)', // Subtle dark border
  switchOff: '#D4D4D8', // Zinc 300
};

// ── Electron 전역 API 정의 ─────────────────────────────────────
declare global {
  interface Window {
    electronAPI?: {
      callOpenAI: (requestBody: any) => Promise<any>;
      syncTaskState: (activeTask: any) => void;
      onTurnOffTask: (callback: (id: string) => void) => void;
      openNotificationSettings: () => void;
      syncPomodoroState: (data: any) => void;
      syncCountdown: (timeStr: string) => void;
      onSetCompactMode: (callback: (isCompact: boolean) => void) => void;
      isElectron: boolean;
      getVersion: () => Promise<string>;
    };
  }
}
