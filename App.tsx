
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Plus, Moon, Sun, Menu as MenuIcon, Sparkles } from 'lucide-react';
import { Task, TaskFormData, DEFAULT_CATEGORIES, ENERGY_REWARDS, TodayEnergy, MonthlyEnergy, WorkLog } from './types';
import { generateId, calculatePriorityScore, trackEvent, addEnergy, loadTodayEnergy, formatEnergy, loadMonthlyEnergy, addMonthlyEnergy, calculateTodayTimeMoney } from './utils';
import { MultitapCard } from './components/MultitapCard';
import { TaskDashboard } from './components/TaskDashboard';
import { AddTaskModal } from './components/AddTaskModal';
import { EnergyStats } from './components/EnergyStats';
import { EnergyBillModal } from './components/EnergyBillModal';
import { InstallPrompt } from './components/InstallPrompt';
import { AIBrainDumpModal } from './components/AIBrainDumpModal';
import { Sidebar } from './components/Sidebar';
import { auth, db } from './firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { restoreFromCloud, uploadLocalToCloud, useSyncToCloud } from './firebaseSync';
import { CrewLeaderboard } from './components/CrewLeaderboard';
import { TabBoard } from './components/TabBoard/TabBoard';
import { TurntableSessionResult } from './components/TurntableTimer';

// Electron 환경 감지
const isElectronApp = !!(window as any).electronAPI?.isElectron;

const App: React.FC = () => {
  // Data State - Initialize from LocalStorage
  const [tasks, setTasks] = useState<Task[]>(() => {
    const saved = localStorage.getItem('core_tab_tasks');
    return saved ? JSON.parse(saved) : [];
  });
  
  const [categories, setCategories] = useState<string[]>(() => {
    const saved = localStorage.getItem('core_tab_categories');
    return saved ? JSON.parse(saved) : DEFAULT_CATEGORIES;
  });
  
  // UI State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isAIBrainDumpOpen, setIsAIBrainDumpOpen] = useState(false);
  const [isBillModalOpen, setIsBillModalOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [reminderInterval, setReminderInterval] = useState<number>(() => {
    const saved = localStorage.getItem('core_tab_reminder_interval');
    return saved ? parseInt(saved, 10) : 0; 
  });
  const [isCompactMode, setIsCompactMode] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'done' | 'error'>('idle');
  
  const lastNotifiedIndexRef = useRef<number>(0);
  const lastSyncRef = useRef<number>(0);

  // ── 에너지 시스템 상태 (이벤트 기반 고정 지급) ──────────
  const [todayEnergy, setTodayEnergy] = useState<TodayEnergy>(loadTodayEnergy);
  const [monthlyEnergy, setMonthlyEnergy] = useState<MonthlyEnergy>(loadMonthlyEnergy);

  // ── 삭제된 태스크의 workLogs 보존 (생산가치 유지) ────────
  const [archivedWorkLogs, setArchivedWorkLogs] = useState<WorkLog[]>(() => {
    try {
      const saved = localStorage.getItem('core_tab_archived_logs');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const [currentView, setCurrentView] = useState<'home' | 'tabboard' | 'crew'>('home');

  // Firebase Auth AuthState Listener + 클라우드 데이터 복원
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);

      if (currentUser) {
        // 로그인 시 클라우드에서 데이터 복원 시도
        setIsSyncing(true);
        setSyncStatus('syncing');
        try {
          const restored = await restoreFromCloud(currentUser.uid);
          if (restored) {
            // 클라우드가 더 최신 → 로컬 상태 교체
            if (restored.tasks.length > 0) setTasks(restored.tasks);
            if (restored.categories.length > 0) setCategories(restored.categories);
            if (restored.todayEnergy.date) setTodayEnergy(restored.todayEnergy);
            if (restored.monthlyEnergy.month) setMonthlyEnergy(restored.monthlyEnergy);
            if (restored.archivedWorkLogs.length > 0) setArchivedWorkLogs(restored.archivedWorkLogs);
            // TabBoard는 localStorage에 이미 복원됨 → 페이지 새로고침 시 적용
            console.log('[Sync] 클라우드 데이터 복원 완료');
          } else {
            // 로컬이 더 최신이거나 클라우드 데이터 없음 → 로컬 데이터를 클라우드에 업로드
            await uploadLocalToCloud(currentUser.uid, {
              tasks,
              categories,
              todayEnergy,
              monthlyEnergy,
              archivedWorkLogs,
            });
            console.log('[Sync] 로컬 데이터 → 클라우드 업로드 완료');
          }
          setSyncStatus('done');
        } catch (err) {
          console.error('[Sync] 복원 실패:', err);
          setSyncStatus('error');
        } finally {
          setIsSyncing(false);
          // 3초 후 상태 표시 숨기기
          setTimeout(() => setSyncStatus('idle'), 3000);
        }
      }
    });
    return () => unsubscribe();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 클라우드 자동 동기화 (5초 디바운스) ──────────────────────
  useSyncToCloud(
    user?.uid ?? null,
    { tasks, categories, todayEnergy, monthlyEnergy, archivedWorkLogs }
  );

  // Dark Mode
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
      return localStorage.getItem('core_tab_theme') === 'dark';
  });

  // 활성 태스크 메모이제이션 (매 렌더마다 재계산 방지)
  const activeTask = useMemo(() => tasks.find(t => t.isActive) ?? null, [tasks]);

  // Persist Tasks to LocalStorage (300ms 디바운스 - 빠른 연속 변경 시 과도한 I/O 방지)
  const taskSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (taskSaveTimerRef.current) clearTimeout(taskSaveTimerRef.current);
    taskSaveTimerRef.current = setTimeout(() => {
      localStorage.setItem('core_tab_tasks', JSON.stringify(tasks));
    }, 300);
  }, [tasks]);

  // Persist ArchivedWorkLogs to LocalStorage
  useEffect(() => {
    localStorage.setItem('core_tab_archived_logs', JSON.stringify(archivedWorkLogs));
  }, [archivedWorkLogs]);

  // 포커스 ID 동기화 & 트레이 업데이트 (activeTask 변경 시만)
  useEffect(() => {
    const newFocusId = activeTask?.id ?? null;

    if (activeTask && activeTask.id !== focusId) {
        lastNotifiedIndexRef.current = 0;
    } else if (!activeTask) {
        lastNotifiedIndexRef.current = 0;
    }

    setFocusId(newFocusId);

    if ((window as any).electronAPI?.syncTaskState) {
        (window as any).electronAPI.syncTaskState(
            activeTask ? { id: activeTask.id, title: activeTask.title } : null
        );
    }
  }, [activeTask]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    localStorage.setItem('core_tab_reminder_interval', reminderInterval.toString());
  }, [reminderInterval]);

  // Firebase 리더보드 동기화 — 오늘 총 생산 가치 (시간 기반 + 이벤트 합산)
  // tasks / archivedWorkLogs / todayEnergy 변경 시 재계산
  useEffect(() => {
    if (!user) return;
    const todayTimeMoney = calculateTodayTimeMoney(tasks, archivedWorkLogs);
    const totalValue = todayTimeMoney + todayEnergy.totalEnergy;
    if (totalValue === 0) return;
    setDoc(doc(db, 'leaderboard', user.uid), {
      uid: user.uid,
      displayName: user.displayName || '익명 크루',
      photoURL: user.photoURL || '',
      todayEnergy: totalValue,
      completedSessions: todayEnergy.completedSessions,
      lastUpdated: serverTimestamp()
    }, { merge: true }).catch(() => {});
  }, [todayEnergy, tasks, archivedWorkLogs, user]);

  // Listen for Tray "Turn Off" commands
  useEffect(() => {
    if ((window as any).electronAPI?.onTurnOffTask) {
        (window as any).electronAPI.onTurnOffTask((taskIdToTurnOff: string) => {
            const now = Date.now();
            setTasks(prev => prev.map(t => {
                if (t.id === taskIdToTurnOff && t.isActive) {
                    const startTime = t.lastStartTime || now;
                    const addedTime = (now - startTime) / 1000;
                    const newLog = { startedAt: startTime, duration: addedTime };
                    return {
                        ...t,
                        isActive: false,
                        lastStartTime: null,
                        totalTime: t.totalTime + addedTime,
                        workLogs: [...(t.workLogs || []), newLog]
                    };
                }
                return t;
            }));
            
            // Notification
            if (reminderInterval > 0 && Notification.permission === 'granted') {
                new Notification("Core Tab", {
                    body: "트레이 메뉴에서 코어를 무사히 껐습니다.",
                    icon: "/logo.png"
                });
            }
        });
    }
  }, []);

  // Listen for Compact Mode toggle from Tray
  useEffect(() => {
    if ((window as any).electronAPI?.onSetCompactMode) {
      (window as any).electronAPI.onSetCompactMode((isCompact: boolean) => {
        setIsCompactMode(isCompact);
      });
    }
  }, []);

  // Persist Categories to LocalStorage
  useEffect(() => {
    localStorage.setItem('core_tab_categories', JSON.stringify(categories));
  }, [categories]);

  // 알림 인터벌 체크 (activeTask/reminderInterval 변경 시만)
  useEffect(() => {
    if (reminderInterval === 0 || !activeTask) return;

    const checkInterval = setInterval(() => {
        if (!activeTask.lastStartTime) return;
        const currentDurationSeconds = activeTask.totalTime + ((Date.now() - activeTask.lastStartTime) / 1000);
        const intervalSeconds = reminderInterval * 60;
        const currentIntervalIndex = Math.floor(currentDurationSeconds / intervalSeconds);

        if (currentIntervalIndex > 0 && currentIntervalIndex > lastNotifiedIndexRef.current) {
            if (Notification.permission === 'granted') {
                new Notification('Core Tab: 리마인더', {
                    body: `"${activeTask.title}" 작업에 ${currentIntervalIndex * reminderInterval}분째 집중 중이시네요!`,
                    icon: '/logo.png'
                });
            }
            lastNotifiedIndexRef.current = currentIntervalIndex;
        }
    }, 10000);

    return () => clearInterval(checkInterval);
  }, [activeTask, reminderInterval]);

  // Dark Mode Effect
  useEffect(() => {
      localStorage.setItem('core_tab_theme', isDarkMode ? 'dark' : 'light');
      if (isDarkMode) {
          document.documentElement.classList.add('dark');
      } else {
          document.documentElement.classList.remove('dark');
      }
  }, [isDarkMode]);

  // Modals Scroll Lock (배경 스크롤 방지)
  useEffect(() => {
    if (isModalOpen || isAIBrainDumpOpen || isBillModalOpen || isSidebarOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => { document.body.style.overflow = 'unset'; };
  }, [isModalOpen, isAIBrainDumpOpen, isBillModalOpen, isSidebarOpen]);

  // --- Task Handlers ---

  const addTask = useCallback((data: TaskFormData) => {
    const newId = generateId();
    const newTask: Task = {
      id: newId,
      ...data,
      isCompleted: false,
      isActive: false,
      createdAt: new Date().toISOString(),
      totalTime: 0,
      lastStartTime: null,
      workLogs: [],
    };

    setTasks(prev => [...prev, newTask]);
    trackEvent('create_task', { category: newTask.category });
  }, []);

  const updateTask = useCallback((data: TaskFormData) => {
    if (!editingTask) return;
    
    setTasks(prev => prev.map(t => t.id === editingTask.id ? { ...t, ...data } : t));
    setEditingTask(null);
    trackEvent('update_task', { id: editingTask.id });
  }, [editingTask]);

  const toggleFocus = useCallback((id: string) => {
    const now = Date.now();
    lastNotifiedIndexRef.current = 0;

    setTasks(prev => {
        const currentTask = prev.find(t => t.id === id);
        if (!currentTask) return prev;

        if (currentTask.isActive) {
            // Turning OFF
            const startTime = currentTask.lastStartTime || now;
            const addedTime = (now - startTime) / 1000;
            const newLog = { startedAt: startTime, duration: addedTime };
            
            trackEvent('end_focus', { taskId: id });
            return prev.map(t => t.id === id ? {
                ...t,
                isActive: false,
                lastStartTime: null,
                totalTime: t.totalTime + addedTime,
                workLogs: [...(t.workLogs || []), newLog]
            } : t);
        } else {
            // Turning ON: Turn off others first
            trackEvent('start_focus', { taskId: id });
            return prev.map(t => {
                if (t.id === id) {
                    return { ...t, isActive: true, lastStartTime: now };
                }
                if (t.isActive) {
                    const startTime = t.lastStartTime || now;
                    const addedTime = (now - startTime) / 1000;
                    const newLog = { startedAt: startTime, duration: addedTime };
                    return {
                        ...t,
                        isActive: false,
                        lastStartTime: null,
                        totalTime: t.totalTime + addedTime,
                        workLogs: [...(t.workLogs || []), newLog]
                    };
                }
                return t;
            });
        }
    });
  }, []);

  const completeTask = useCallback((id: string) => {
    const now = Date.now();
    
    setTasks(prev => prev.map(task => {
        if (task.id !== id) return task;

        const startTime = task.lastStartTime || now;
        const addedTime = (task.isActive && task.lastStartTime) ? (now - startTime) / 1000 : 0;
        
        let newLogs = task.workLogs || [];
        if (task.isActive && addedTime > 0) {
            newLogs = [...newLogs, { startedAt: startTime, duration: addedTime }];
        }

        return {
            ...task,
            isCompleted: true,
            isActive: false,
            lastStartTime: null,
            completedAt: new Date().toISOString(),
            totalTime: task.totalTime + addedTime,
            workLogs: newLogs
        };
    }));

    // 규칙 B: 할 일 완료 → +10,000W
    const updated = addEnergy(ENERGY_REWARDS.TASK_COMPLETE, false);
    setTodayEnergy(updated);
    const updatedMonthly = addMonthlyEnergy(ENERGY_REWARDS.TASK_COMPLETE);
    setMonthlyEnergy(updatedMonthly);

    // Firebase Crew 리더보드 동기화 — 오늘 총 생산 가치 (시간 기반 + 이벤트)
    if (user) {
      const todayTimeMoney = calculateTodayTimeMoney(
        tasks.map(t => t.id === id ? { ...t, isCompleted: true, isActive: false } : t),
        archivedWorkLogs
      );
      setDoc(doc(db, 'leaderboard', user.uid), {
        uid: user.uid,
        displayName: user.displayName || '익명 크루',
        photoURL: user.photoURL || '',
        todayEnergy: todayTimeMoney + updated.totalEnergy,
        completedSessions: updated.completedSessions,
        lastUpdated: serverTimestamp(),
      }, { merge: true }).catch(() => {});
    }

    // 알림
    if (reminderInterval > 0 && Notification.permission === 'granted') {
      try {
        new Notification('Core Tab 할 일 완료!', {
          body: `+${ENERGY_REWARDS.TASK_COMPLETE.toLocaleString()}W 획득!`,
          icon: '/logo.png',
        });
      } catch {}
    }

    trackEvent('complete_task', { taskId: id, energy: ENERGY_REWARDS.TASK_COMPLETE });
  }, [user]);

  const deleteTask = useCallback((id: string) => {
    if (confirm('정말 삭제하시겠습니까?')) {
        // 삭제 전 workLogs를 보존 → 생산가치에 영향 없음
        setTasks(prev => {
            const target = prev.find(t => t.id === id);
            if (target?.workLogs && target.workLogs.length > 0) {
                setArchivedWorkLogs(logs => [...logs, ...target.workLogs!]);
            }
            return prev.filter(t => t.id !== id);
        });
        trackEvent('delete_task', { taskId: id });
    }
  }, []);

  const openAddModal = useCallback(() => {
    setEditingTask(null);
    setIsModalOpen(true);
  }, []);

  const openEditModal = useCallback((task: Task) => {
    setEditingTask(task);
    setIsModalOpen(true);
  }, []);

  const addCategory = useCallback((newCat: string) => {
      setCategories(prev => prev.includes(newCat) ? prev : [...prev, newCat]);
  }, []);

  const deleteCategory = useCallback((catToDelete: string) => {
      setCategories(prev => {
          if (prev.length <= 1) { alert('최소 하나의 카테고리는 필요합니다.'); return prev; }
          return prev.filter(c => c !== catToDelete);
      });
  }, []);

  // [TabBoard → Dashboard] 메모를 할 일로 전송
  const handleSendToDashboard = useCallback((text: string) => {
    const today = new Date();
    const dueDate = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000) // 일주일 뒤
      .toISOString().split('T')[0];

    const newTask: Task = {
      id: generateId(),
      title: text,
      category: categories[0] || '업무',
      dueDate,
      impact: 5,
      urgency: 5,
      effort: 5,
      isDomino: false,
      isBlocked: false,
      isCompleted: false,
      isActive: false,
      createdAt: new Date().toISOString(),
      totalTime: 0,
      lastStartTime: null,
      workLogs: [],
    };

    setTasks(prev => [...prev, newTask]);
    setCurrentView('dashboard');
    trackEvent('send_idea_to_dashboard', { from: 'tabboard' });
  }, [categories]);

  // ── 턴테이블 세션 완료 핸들러 (규칙 A: +1,000₩) ─────────
  const handleSessionComplete = useCallback((result: TurntableSessionResult) => {
    const { duration } = result;

    // 1) 에너지 지급: 세션 완수 +1,000₩
    const updated = addEnergy(ENERGY_REWARDS.SESSION_COMPLETE, true);
    setTodayEnergy(updated);
    const updatedMonthly = addMonthlyEnergy(ENERGY_REWARDS.SESSION_COMPLETE);
    setMonthlyEnergy(updatedMonthly);

    // 2) 활성 태스크에 작업 시간 기록 (기록용)
    const now = Date.now();
    setTasks(prev => prev.map(t => {
      if (!t.isActive) return t;
      const newLog = { startedAt: now - duration * 1000, duration };
      return {
        ...t,
        totalTime: t.totalTime + duration,
        workLogs: [...(t.workLogs || []), newLog],
      };
    }));

    // 3) 네이티브 알림
    if (reminderInterval > 0 && Notification.permission === 'granted') {
      try {
        new Notification('Core Tab 세션 완료!', {
          body: `${Math.round(duration / 60)}분 집중 완료! +${ENERGY_REWARDS.SESSION_COMPLETE.toLocaleString()}W 획득`,
          icon: '/logo.png',
        });
      } catch {}
    }

    // 4) Firebase Crew 리더보드 즉시 동기화 — 오늘 총 생산 가치 (시간 기반 + 이벤트)
    if (user) {
      const todayTimeMoney = calculateTodayTimeMoney(tasks, archivedWorkLogs);
      setDoc(doc(db, 'leaderboard', user.uid), {
        uid: user.uid,
        displayName: user.displayName || '익명 크루',
        photoURL: user.photoURL || '',
        todayEnergy: todayTimeMoney + updated.totalEnergy,
        completedSessions: updated.completedSessions,
        lastUpdated: serverTimestamp(),
      }, { merge: true }).catch(() => {});
    }

    // 5) 트레이 상태 초기화
    if ((window as any).electronAPI?.syncPomodoroState) {
      (window as any).electronAPI.syncPomodoroState(null);
    }

    trackEvent('session_complete', { duration, energy: ENERGY_REWARDS.SESSION_COMPLETE });
  }, [user]);

  // 상위 태스크 메모이제이션 (tasks가 실제로 바뀔 때만 재계산)
  const topTasks = useMemo(() => {
    const active = tasks
      .filter(t => !t.isCompleted && !t.isBlocked)
      .sort((a, b) => {
        const sA = calculatePriorityScore(a.impact, a.urgency, a.effort, a.dueDate, a.isDomino, a.isBlocked);
        const sB = calculatePriorityScore(b.impact, b.urgency, b.effort, b.dueDate, b.isDomino, b.isBlocked);
        return sB - sA;
      })
      .slice(0, 3);
    while (active.length < 3) active.push(null as any);
    return active;
  }, [tasks]);

  // 월별 이벤트 보상 = monthlyEnergy 직접 사용 (today >= monthly 는 loadMonthlyEnergy에서 보장)
  const monthlyEventRewards = monthlyEnergy.totalEnergy;

  const isEmptyState = tasks.length === 0;

  return (
    <div className={isDarkMode ? 'dark' : ''}>
      {currentView === 'crew' ? (
        <div className="w-screen h-screen absolute inset-0 z-50 bg-[#F4F4F5] dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100 overflow-y-auto">
            <button
                onClick={() => setIsSidebarOpen(true)}
                className="fixed top-4 left-4 z-[60] p-3 rounded-xl bg-white/70 dark:bg-zinc-800/70 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-white shadow-xl hover:bg-white dark:hover:bg-zinc-700 transition-colors backdrop-blur-md"
                title="메뉴"
            >
                <MenuIcon size={24} />
            </button>
            <div className="max-w-2xl mx-auto px-4 pt-20 pb-10">
                <CrewLeaderboard user={user} />
            </div>
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                reminderInterval={reminderInterval}
                setReminderInterval={setReminderInterval}
                user={user}
                currentView={currentView}
                setCurrentView={setCurrentView}
            />
        </div>
      ) : currentView === 'tabboard' ? (
        <div className="w-screen h-screen absolute inset-0 z-50 bg-[#F4F4F5] dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100 overflow-hidden">
            <button 
                onClick={() => setIsSidebarOpen(true)}
                className="absolute top-4 left-4 z-[60] p-3 rounded-xl bg-white/70 dark:bg-zinc-800/70 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-white shadow-xl hover:bg-white dark:hover:bg-zinc-700 transition-colors backdrop-blur-md"
                title="메뉴"
            >
                <MenuIcon size={24} />
            </button>
            <TabBoard onSendToDashboard={handleSendToDashboard} />
            <Sidebar
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                reminderInterval={reminderInterval}
                setReminderInterval={setReminderInterval}
                user={user}
                currentView={currentView}
                setCurrentView={setCurrentView}
            />
        </div>
      ) : (
        <div className={`
            bg-[#F4F4F5] dark:bg-[#18181B] 
            p-3 md:p-10 flex flex-col gap-6 md:gap-8 max-w-full mx-auto 
            text-zinc-900 dark:text-zinc-100 
            transition-colors duration-700 
            ${focusId ? 'bg-[#E4E4E7] dark:bg-[#000000]' : ''} 
            min-h-screen
        `}>
        
        {/* Header */}
        <header className="flex justify-between items-center h-auto md:h-[80px] px-1 md:px-8 z-50 py-3 md:py-0">
            <div className="flex items-center gap-2 md:gap-4">
                <button 
                  onClick={() => setIsSidebarOpen(true)}
                  className="p-1.5 md:p-2 rounded-full bg-zinc-200/50 dark:bg-zinc-800/50 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white transition-colors border border-transparent dark:border-zinc-700"
                  title="메뉴 및 알림 설정"
                >
                  <MenuIcon size={20} className="md:w-6 md:h-6" />
                </button>
                <div>
                    <h1 className="text-xl md:text-3xl font-black tracking-tighter text-zinc-900 dark:text-white leading-none">CORE TAB</h1>
                    <div className="flex items-center gap-1.5 mt-0.5 md:mt-1">
                        <p className="text-zinc-600 dark:text-zinc-400 font-bold text-[10px] md:text-xs tracking-wide">Priority Focus System</p>
                        {user && syncStatus !== 'idle' && (
                            <span className={`text-[9px] md:text-[10px] font-semibold px-1.5 py-0.5 rounded-full transition-all duration-300 ${
                                syncStatus === 'syncing' ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 animate-pulse' :
                                syncStatus === 'done' ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400' :
                                'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400'
                            }`}>
                                {syncStatus === 'syncing' ? '☁️ 동기화 중...' : syncStatus === 'done' ? '✓ 동기화 완료' : '⚠ 동기화 오류'}
                            </span>
                        )}
                    </div>
                </div>
            </div>
            
            <div className="flex items-center gap-2 md:gap-4">
                <button 
                    onClick={() => setIsDarkMode(!isDarkMode)}
                    className="p-2 md:p-3 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-300 dark:hover:bg-zinc-700 transition-colors"
                >
                    {isDarkMode ? <Sun size={18} className="md:w-5 md:h-5" /> : <Moon size={18} className="md:w-5 md:h-5" />}
                </button>

                <button 
                    onClick={() => setIsAIBrainDumpOpen(true)}
                    className="group flex items-center justify-center p-2 md:py-3 md:px-5 rounded-full bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-all border border-blue-200 dark:border-blue-900/50"
                    title="AI 브레인덤프 비서"
                >
                    <Sparkles size={18} className="md:w-5 md:h-5" fill="currentColor" />
                    <span className="hidden md:block ml-2 font-bold text-sm">AI 비서</span>
                </button>

                <button 
                    onClick={openAddModal}
                    className="group flex items-center gap-1.5 md:gap-4 bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 pl-3 pr-4 md:pl-8 md:pr-10 py-2 md:py-5 rounded-full hover:bg-zinc-800 dark:hover:bg-200 transition-all shadow-xl active:scale-95"
                >
                    <div className="bg-orange-500 rounded-full p-1 md:p-2">
                        <Plus size={14} className="md:w-6 md:h-6" strokeWidth={4} color="white" />
                    </div>
                    <span className="font-black tracking-wider text-xs md:text-lg whitespace-nowrap">탭 추가</span>
                </button>
            </div>
        </header>


            <main className="flex-1 w-full flex flex-row items-stretch gap-2 md:gap-6 pt-1 md:pt-4 overflow-hidden">
                {topTasks.map((task, index) => {
                    const taskId = task ? task.id : `empty-${index}`;
                    const isActive = task ? task.isActive : false;
                    const isDimmed = focusId !== null && focusId !== taskId;

                    return (
                        <MultitapCard
                        key={taskId}
                        task={task || undefined}
                        onToggle={task ? toggleFocus : undefined}
                        onComplete={task ? completeTask : undefined}
                        onAdd={openAddModal}
                        onEdit={task ? openEditModal : undefined}
                        onSessionComplete={handleSessionComplete}
                        isActive={isActive}
                        isDimmed={isDimmed}
                        />
                    );
                })}
            </main>

            {!isEmptyState && (
                <section className={`grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-10 pb-8 transition-opacity duration-500 items-start ${focusId ? 'opacity-40 pointer-events-none' : 'opacity-100'}`}>
                    <TaskDashboard 
                        tasks={tasks} 
                        onDelete={deleteTask} 
                        onEdit={openEditModal}
                    />
                    <div className="relative w-full">
                        <EnergyStats
                            tasks={tasks}
                            onOpenBill={() => setIsBillModalOpen(true)}
                            todayEnergy={todayEnergy}
                            archivedWorkLogs={archivedWorkLogs}
                            monthlyEventRewards={monthlyEventRewards}
                        />
                    </div>
                </section>
            )}

        
        <AddTaskModal 
            isOpen={isModalOpen} 
            onClose={() => setIsModalOpen(false)} 
            onAdd={addTask}
            onUpdate={updateTask}
            taskToEdit={editingTask}
            categories={categories}
            onAddCategory={addCategory}
            onDeleteCategory={deleteCategory}
        />

        <EnergyBillModal 
            isOpen={isBillModalOpen}
            onClose={() => setIsBillModalOpen(false)}
            tasks={tasks}
        />
        
        <AIBrainDumpModal
            isOpen={isAIBrainDumpOpen}
            onClose={() => setIsAIBrainDumpOpen(false)}
            onTasksGenerated={(generatedTasks) => {
              generatedTasks.forEach(task => addTask(task));
            }}
            categories={categories}
        />

        <Sidebar
            isOpen={isSidebarOpen}
            onClose={() => setIsSidebarOpen(false)}
            reminderInterval={reminderInterval}
            setReminderInterval={setReminderInterval}
            user={user}
            currentView={currentView}
            setCurrentView={setCurrentView}
        />

        {!isElectronApp && <InstallPrompt />}
        </div>
      )}

      {/* ── Compact Mode View ──────────────────────────────────── */}
      {isCompactMode && activeTask && (
        <div className="fixed inset-0 z-[100] bg-zinc-900/90 backdrop-blur-2xl flex items-center justify-center p-6">
          <div className="w-full max-w-sm relative">
             <button 
                onClick={() => setIsCompactMode(false)}
                className="absolute -top-12 right-0 p-2 text-zinc-400 hover:text-white transition-colors"
                title="전체 화면으로 보기"
              >
                전체 화면으로 돌아가기
              </button>
              <MultitapCard
                task={activeTask}
                onToggle={toggleFocus}
                onComplete={completeTask}
                onAdd={openAddModal}
                onEdit={openEditModal}
                onSessionComplete={handleSessionComplete}
                isActive={true}
                isDimmed={false}
              />
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
