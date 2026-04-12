/**
 * firebaseSync.ts — Firebase Firestore 비용 효율적 동기화 모듈
 *
 * 전략:
 *  1. localStorage = 1차 캐시 (오프라인 / 즉시 반영)
 *  2. Firestore  = 클라우드 백업 (기기간 동기화)
 *  3. 사용자당 단일 문서 → 읽기·쓰기 횟수 최소화
 *  4. 5초 디바운스 → 연속 변경을 1회 쓰기로 병합
 *  5. 실시간 리스너 사용 안 함 → 불필요한 과금 방지
 */

import { useEffect, useRef, useCallback } from 'react';
import { db } from './firebase';
import { doc, getDoc, setDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { Task, TodayEnergy, MonthlyEnergy, WorkLog } from './types';

// ── Firestore 문서 구조 ──────────────────────────────────────
export interface CloudUserData {
  tasks: Task[];
  categories: string[];
  todayEnergy: TodayEnergy;
  monthlyEnergy: MonthlyEnergy;
  archivedWorkLogs: WorkLog[];
  tabBoard: any | null; // ReactFlow toObject() 결과
  lastModified: Timestamp | null;
}

// localStorage에 저장하는 마지막 동기화 타임스탬프 키
const LAST_SYNC_KEY = 'core_tab_last_cloud_sync';

// ── 클라우드에서 데이터 로드 (로그인 시 1회) ────────────────
export async function loadFromCloud(uid: string): Promise<CloudUserData | null> {
  try {
    const docRef = doc(db, 'userData', uid);
    const snapshot = await getDoc(docRef);

    if (!snapshot.exists()) {
      return null; // 첫 사용자 — 클라우드에 데이터 없음
    }

    return snapshot.data() as CloudUserData;
  } catch (error) {
    console.error('[Sync] loadFromCloud error:', error);
    return null;
  }
}

// ── 클라우드에 데이터 저장 ──────────────────────────────────
export async function saveToCloud(uid: string, data: Omit<CloudUserData, 'lastModified'>): Promise<boolean> {
  try {
    const docRef = doc(db, 'userData', uid);
    await setDoc(docRef, {
      ...data,
      lastModified: serverTimestamp(),
    }, { merge: true });

    // 로컬에 동기화 타임스탬프 기록
    localStorage.setItem(LAST_SYNC_KEY, Date.now().toString());
    return true;
  } catch (error) {
    console.error('[Sync] saveToCloud error:', error);
    return false;
  }
}

// ── 로컬 vs 클라우드 데이터 비교 ────────────────────────────
export function shouldUseCloudData(cloudData: CloudUserData | null): boolean {
  if (!cloudData || !cloudData.lastModified) return false;

  const lastLocalSync = localStorage.getItem(LAST_SYNC_KEY);
  if (!lastLocalSync) return true; // 로컬에 동기화 기록 없음 → 클라우드 우선

  const cloudTime = cloudData.lastModified.toMillis();
  const localTime = parseInt(lastLocalSync, 10);

  // 클라우드가 로컬보다 최신이면 클라우드 데이터 사용
  return cloudTime > localTime;
}

// ── TabBoard 로컬 스토리지 헬퍼 ─────────────────────────────
const TAB_BOARD_KEY = 'core_tab_board_v1';

export function getTabBoardFromLocal(): any | null {
  try {
    const saved = localStorage.getItem(TAB_BOARD_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export function setTabBoardToLocal(data: any): void {
  if (data) {
    localStorage.setItem(TAB_BOARD_KEY, JSON.stringify(data));
  }
}

// ── React 훅: 자동 클라우드 동기화 (5초 디바운스) ───────────
interface SyncData {
  tasks: Task[];
  categories: string[];
  todayEnergy: TodayEnergy;
  monthlyEnergy: MonthlyEnergy;
  archivedWorkLogs: WorkLog[];
}

export function useSyncToCloud(uid: string | null, data: SyncData) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  // TabBoard 변경 이벤트 리스너
  const tabBoardChangedRef = useRef(false);

  useEffect(() => {
    const handler = () => {
      tabBoardChangedRef.current = true;
    };
    window.addEventListener('tabboard-changed', handler);
    return () => window.removeEventListener('tabboard-changed', handler);
  }, []);

  // 데이터 변경 감지 → 5초 디바운스 → Firestore 쓰기
  useEffect(() => {
    if (!uid) return;

    if (timerRef.current) clearTimeout(timerRef.current);

    timerRef.current = setTimeout(() => {
      const currentData = dataRef.current;
      const tabBoard = getTabBoardFromLocal();

      saveToCloud(uid, {
        tasks: currentData.tasks,
        categories: currentData.categories,
        todayEnergy: currentData.todayEnergy,
        monthlyEnergy: currentData.monthlyEnergy,
        archivedWorkLogs: currentData.archivedWorkLogs,
        tabBoard,
      });

      tabBoardChangedRef.current = false;
    }, 5000);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [uid, data.tasks, data.categories, data.todayEnergy, data.monthlyEnergy, data.archivedWorkLogs]);

  // TabBoard 변경 이벤트 발생 시에도 동기화 트리거
  useEffect(() => {
    if (!uid) return;

    const handler = () => {
      if (timerRef.current) clearTimeout(timerRef.current);

      timerRef.current = setTimeout(() => {
        const currentData = dataRef.current;
        const tabBoard = getTabBoardFromLocal();

        saveToCloud(uid, {
          tasks: currentData.tasks,
          categories: currentData.categories,
          todayEnergy: currentData.todayEnergy,
          monthlyEnergy: currentData.monthlyEnergy,
          archivedWorkLogs: currentData.archivedWorkLogs,
          tabBoard,
        });
      }, 5000);
    };

    window.addEventListener('tabboard-changed', handler);
    return () => {
      window.removeEventListener('tabboard-changed', handler);
    };
  }, [uid]);
}

// ── 로그인 시 클라우드 데이터 복원 ──────────────────────────
export interface RestoredData {
  tasks: Task[];
  categories: string[];
  todayEnergy: TodayEnergy;
  monthlyEnergy: MonthlyEnergy;
  archivedWorkLogs: WorkLog[];
  tabBoard: any | null;
}

export async function restoreFromCloud(uid: string): Promise<RestoredData | null> {
  const cloudData = await loadFromCloud(uid);

  if (!shouldUseCloudData(cloudData)) {
    // 로컬이 더 최신 → 클라우드에 로컬 데이터 업로드
    return null;
  }

  // 클라우드가 더 최신 → 로컬에 복원
  if (cloudData) {
    // localStorage에도 캐싱
    if (cloudData.tasks) {
      localStorage.setItem('core_tab_tasks', JSON.stringify(cloudData.tasks));
    }
    if (cloudData.categories) {
      localStorage.setItem('core_tab_categories', JSON.stringify(cloudData.categories));
    }
    if (cloudData.todayEnergy) {
      localStorage.setItem('core_tab_today_energy', JSON.stringify(cloudData.todayEnergy));
    }
    if (cloudData.monthlyEnergy) {
      localStorage.setItem('core_tab_monthly_energy', JSON.stringify(cloudData.monthlyEnergy));
    }
    if (cloudData.archivedWorkLogs) {
      localStorage.setItem('core_tab_archived_logs', JSON.stringify(cloudData.archivedWorkLogs));
    }
    if (cloudData.tabBoard) {
      setTabBoardToLocal(cloudData.tabBoard);
    }

    localStorage.setItem(LAST_SYNC_KEY, Date.now().toString());

    return {
      tasks: cloudData.tasks || [],
      categories: cloudData.categories || [],
      todayEnergy: cloudData.todayEnergy || { date: '', totalEnergy: 0, completedSessions: 0 },
      monthlyEnergy: cloudData.monthlyEnergy || { month: '', totalEnergy: 0 },
      archivedWorkLogs: cloudData.archivedWorkLogs || [],
      tabBoard: cloudData.tabBoard || null,
    };
  }

  return null;
}

// ── 초기 동기화: 로그인 시 로컬 → 클라우드 업로드 ───────────
export async function uploadLocalToCloud(uid: string, data: SyncData): Promise<void> {
  const tabBoard = getTabBoardFromLocal();
  await saveToCloud(uid, {
    ...data,
    tabBoard,
  });
}
