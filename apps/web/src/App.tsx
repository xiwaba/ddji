import {
  createDefaultSettings,
  formatLocalDate,
  isTaskDueToday,
  isTaskDueWithinDays,
  isTaskOverdue,
  sortTasksForView,
  type Task,
  type TaskList,
} from '@ddji/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, CheckSquare, Menu, MoreVertical, Plus, Search, Settings, Timer, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarView } from './components/CalendarView.js';
import { FocusView } from './components/FocusView.js';
import { KanbanView } from './components/KanbanView.js';
import { MatrixView } from './components/MatrixView.js';
import { QuickAddBar } from './components/QuickAddBar.js';
import { QuickAddOverlay } from './components/QuickAddOverlay.js';
import { SettingsView } from './components/SettingsView.js';
import { ShortcutsModal } from './components/ShortcutsModal.js';
import { Sidebar, type NavView } from './components/Sidebar.js';
import { TaskInspector } from './components/TaskInspector.js';
import { TaskListView } from './components/TaskListView.js';
import { TrashView } from './components/TrashView.js';
import {
  bulkDeleteTasks, bulkUpdateTasks, createColumn, createList, createTask, db, deleteColumn, deleteList, deleteTask,
  duplicateTask, emptyTrash, ensureSeeded, permanentlyDeleteTask, recordFocusSession, restoreTask, toggleTaskComplete, updateColumn,
  updateList, updateSettings, updateTask,
} from './db/database.js';
import {
  consumeAndroidLaunchAction, consumeAndroidWidgetActions, setAndroidSystemBarStyle, subscribeDesktopEvents,
  syncAndroidWidgetTasks, updateDesktopTrayTooltip,
} from './lib/platform.js';
import { processLocalReminders } from './lib/reminderScheduler.js';
import { getLastSyncedAt, loadAuthSession, runSyncCycle } from './lib/syncClient.js';

export function App() {
  const isQuickAddWindow = useMemo(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'quick-add',
    [],
  );

  const [ready, setReady] = useState(false);
  const [activeView, setActiveView] = useState<NavView>({ kind: 'today' });
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileQuickAddOpen, setMobileQuickAddOpen] = useState(false);
  const [mobileListActionsOpen, setMobileListActionsOpen] = useState(false);
  const [lastTaskView, setLastTaskView] = useState<NavView>({ kind: 'today' });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncLabel, setSyncLabel] = useState('仅本地保存');
  const [toast, setToast] = useState<{ message: string; undoTaskId?: string } | null>(null);

  const quickAddRef = useRef<HTMLInputElement | null>(null);
  const mobileQuickAddRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, undoTaskId?: string) => {
    setToast({ message, undoTaskId });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), undoTaskId ? 4500 : 2600);
  }, []);

  const syncAndroidPending = useCallback(async () => {
    for (const act of await consumeAndroidWidgetActions()) {
      const t = await db.tasks.get(act.taskId);
      if (t && !t.deletedAt && (t.status === 'completed') !== act.completed) await toggleTaskComplete(act.taskId);
    }
    if ((await consumeAndroidLaunchAction()) === 'quick-add') {
      setActiveView({ kind: 'today' });
      if (window.innerWidth < 768) setMobileQuickAddOpen(true);
      else window.setTimeout(() => quickAddRef.current?.focus(), 150);
    }
  }, []);

  useEffect(() => {
    ensureSeeded().then(async () => {
      setReady(true);
      const session = await loadAuthSession();
      if (session) {
        const last = await getLastSyncedAt();
        setSyncLabel(last ? `已同步 ${last.slice(11, 16)}` : `已登录 ${session.user.displayName}`);
      }
      await syncAndroidPending();
    });
    const onVisible = () => { if (document.visibilityState === 'visible') void syncAndroidPending(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [syncAndroidPending]);

  const lists = useLiveQuery(() => db.lists.toArray(), [], []);
  const columns = useLiveQuery(() => db.columns.toArray(), [], []);
  const tasks = useLiveQuery(() => db.tasks.toArray(), [], []);
  const focusSessions = useLiveQuery(() => db.focusSessions.toArray(), [], []);
  const icsSubscriptions = useLiveQuery(() => db.icsSubscriptions.toArray(), [], []);
  const settingsRecord = useLiveQuery(() => db.settings.get('default'), [], undefined);

  const settings = useMemo(() => {
    if (!settingsRecord) return createDefaultSettings();
    const { id: _id, ...rest } = settingsRecord;
    return rest;
  }, [settingsRecord]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
      void setAndroidSystemBarStyle(dark);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings.theme]);

  useEffect(() => {
    setMobileListActionsOpen(false);
    if (['inbox', 'today', 'upcoming', 'all', 'tag', 'list'].includes(activeView.kind)) setLastTaskView(activeView);
  }, [activeView]);

  useEffect(() => {
    if (mobileQuickAddOpen) window.setTimeout(() => mobileQuickAddRef.current?.focus(), 60);
  }, [mobileQuickAddOpen]);

  useEffect(() => {
    if (isQuickAddWindow) return;
    return subscribeDesktopEvents({
      onNavigate: (target) => {
        if (target === 'focus' && settings.modules.focus) setActiveView({ kind: 'focus' });
        else if (target === 'today') setActiveView({ kind: 'today' });
      },
    });
  }, [isQuickAddWindow, settings.modules.focus]);

  useEffect(() => {
    if (
      (activeView.kind === 'calendar' && !settings.modules.calendar) ||
      (activeView.kind === 'matrix' && !settings.modules.matrix) ||
      (activeView.kind === 'kanban' && !settings.modules.kanban) ||
      (activeView.kind === 'focus' && !settings.modules.focus)
    ) setActiveView({ kind: 'today' });
  }, [activeView.kind, settings.modules]);

  const todayYmd = formatLocalDate(new Date());
  const nonDeletedTasks = useMemo(() => tasks.filter((t) => !t.deletedAt), [tasks]);

  useEffect(() => {
    if (!ready || isQuickAddWindow) return;
    void processLocalReminders(nonDeletedTasks, settings.browserNotifications);
    const todayTodo = sortTasksForView(nonDeletedTasks.filter((t) => t.status === 'todo' && (isTaskDueToday(t, todayYmd) || isTaskOverdue(t, todayYmd))));
    void updateDesktopTrayTooltip(todayTodo.length > 0 ? `DD记 · 今日待办 ${todayTodo.length} 项` : 'DD记 · 今日已清空');
    void syncAndroidWidgetTasks(todayTodo.slice(0, 20).map((t) => ({ id: t.id, title: t.title, dueTime: !t.allDay ? t.dueTime ?? null : null, priority: t.priority, completed: false })));
    const timer = window.setInterval(() => { void processLocalReminders(nonDeletedTasks, settings.browserNotifications); }, 30_000);
    return () => window.clearInterval(timer);
  }, [ready, isQuickAddWindow, nonDeletedTasks, settings.browserNotifications, todayYmd]);

  const handleSyncNow = useCallback(async () => {
    if (!(await loadAuthSession())) { setActiveView({ kind: 'settings' }); showToast('请先在设置中登录云同步账号'); return; }
    setSyncing(true);
    try {
      const res = await runSyncCycle();
      setSyncLabel(`已同步 ${res.syncedAt.slice(11, 16)}`);
      showToast(`同步完成：上传 ${res.pushed} 条，拉取 ${res.pulled} 条`);
    } catch (err) {
      setSyncLabel('同步失败');
      showToast(err instanceof Error ? err.message : '同步失败');
    } finally { setSyncing(false); }
  }, [showToast]);

  const handleToggleComplete = useCallback(async (id: string) => {
    const res = await toggleTaskComplete(id);
    if (res?.nextTask) showToast(`已完成，并生成下一次任务（${res.nextTask.dueDate}）`);
  }, [showToast]);

  const handleDeleteTask = useCallback(async (id: string) => {
    await deleteTask(id);
    setSelectedTaskId((prev) => (prev === id ? null : prev));
    showToast('已删除任务', id);
  }, [showToast]);

  const handleReorder = useCallback(async (draggedId: string, targetId: string) => {
    const a = tasks.find((t) => t.id === draggedId);
    const b = tasks.find((t) => t.id === targetId);
    if (a && b) await Promise.all([updateTask(a.id, { sortOrder: b.sortOrder }), updateTask(b.id, { sortOrder: a.sortOrder })]);
  }, [tasks]);

  const listViewConfig = useMemo<{ title: string; subtitle?: string; currentList?: TaskList; defaultListId: string; defaultDueDate?: string | null; tasks: Task[]; reorderable?: boolean } | null>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const matched = nonDeletedTasks.filter((t) => t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q) || t.tags.some((tag) => tag.toLowerCase().includes(q)));
      return { title: `搜索：${searchQuery.trim()}`, subtitle: `匹配到 ${matched.length} 条任务`, defaultListId: 'inbox', tasks: matched };
    }
    if (activeView.kind === 'inbox') {
      return { title: '收集箱', subtitle: '快速倾倒灵感与待办，稍后再归类到清单或时间块。', defaultListId: 'inbox', tasks: nonDeletedTasks.filter((t) => t.listId === 'inbox'), reorderable: true };
    }
    if (activeView.kind === 'today') {
      return { title: '今天', subtitle: todayYmd, defaultListId: 'inbox', defaultDueDate: todayYmd, tasks: nonDeletedTasks.filter((t) => isTaskDueToday(t, todayYmd) || isTaskOverdue(t, todayYmd)), reorderable: true };
    }
    if (activeView.kind === 'upcoming') {
      return { title: '未来 7 天', subtitle: '包含已逾期与未来一周的日程安排。', defaultListId: 'inbox', defaultDueDate: todayYmd, tasks: nonDeletedTasks.filter((t) => isTaskDueWithinDays(t, 7, todayYmd) || isTaskOverdue(t, todayYmd)), reorderable: true };
    }
    if (activeView.kind === 'all') {
      return { title: '全部任务', subtitle: `共 ${nonDeletedTasks.filter((t) => t.status === 'todo').length} 项待办`, defaultListId: 'inbox', tasks: nonDeletedTasks, reorderable: true };
    }
    if (activeView.kind === 'tag') {
      return { title: `#${activeView.tag}`, subtitle: '跨清单标签视图', defaultListId: 'inbox', tasks: nonDeletedTasks.filter((t) => t.tags.includes(activeView.tag)), reorderable: true };
    }
    if (activeView.kind === 'list') {
      const list = lists.find((l) => l.id === activeView.listId);
      return { title: list?.name ?? '清单', currentList: list, defaultListId: activeView.listId, tasks: nonDeletedTasks.filter((t) => t.listId === activeView.listId), reorderable: true };
    }
    return null;
  }, [searchQuery, activeView, nonDeletedTasks, lists, todayYmd]);

  const visibleTodoTasks = useMemo(() => (listViewConfig ? sortTasksForView(listViewConfig.tasks.filter((t) => t.status === 'todo')) : []), [listViewConfig]);

  useEffect(() => {
    if (isQuickAddWindow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInputRef.current?.focus(); return; }
      if (e.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (selectedTaskId) setSelectedTaskId(null);
        else if (mobileMenuOpen) setMobileMenuOpen(false);
        return;
      }
      if (typing) return;

      const key = e.key.toLowerCase();
      if (e.key === '?' || (e.shiftKey && e.key === '/')) { e.preventDefault(); setShortcutsOpen((v) => !v); }
      else if (key === 'n') { e.preventDefault(); quickAddRef.current?.focus(); }
      else if (key === '1') setActiveView({ kind: 'inbox' });
      else if (key === '2') setActiveView({ kind: 'today' });
      else if (key === '3') setActiveView({ kind: 'upcoming' });
      else if (key === '4' && settings.modules.calendar) setActiveView({ kind: 'calendar' });
      else if (key === '5' && settings.modules.matrix) setActiveView({ kind: 'matrix' });
      else if (key === '6' && settings.modules.kanban) setActiveView({ kind: 'kanban' });
      else if (key === '7' && settings.modules.focus) setActiveView({ kind: 'focus' });
      else if ((key === 'j' || e.key === 'ArrowDown' || key === 'k' || e.key === 'ArrowUp') && visibleTodoTasks.length > 0) {
        e.preventDefault();
        const idx = visibleTodoTasks.findIndex((t) => t.id === selectedTaskId);
        const next = key === 'j' || e.key === 'ArrowDown'
          ? (idx === -1 ? 0 : Math.min(visibleTodoTasks.length - 1, idx + 1))
          : (idx <= 0 ? 0 : idx - 1);
        setSelectedTaskId(visibleTodoTasks[next].id);
      } else if ((key === 'x' || e.key === ' ') && selectedTaskId) { e.preventDefault(); void handleToggleComplete(selectedTaskId); }
      else if (e.key === 'Delete' && selectedTaskId) { e.preventDefault(); void handleDeleteTask(selectedTaskId); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isQuickAddWindow, shortcutsOpen, selectedTaskId, mobileMenuOpen, settings.modules, visibleTodoTasks, handleToggleComplete, handleDeleteTask]);

  const selectedTask = useMemo(() => (selectedTaskId ? nonDeletedTasks.find((t) => t.id === selectedTaskId) ?? null : null), [selectedTaskId, nonDeletedTasks]);

  if (!ready) return <div className="flex h-full items-center justify-center text-sm dd-muted">正在加载 DD记 本地数据...</div>;
  if (isQuickAddWindow) return <QuickAddOverlay lists={lists} settings={settings} onAdd={async (i) => { await createTask(i); }} />;

  const renderSidebar = (isMobile: boolean) => (
    <Sidebar
      activeView={activeView}
      onSelect={(v) => { setSearchQuery(''); setActiveView(v); if (isMobile) setMobileMenuOpen(false); }}
      lists={lists}
      tasks={tasks}
      modules={settings.modules}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onCreateList={async (name, color) => { await createList(name, color); }}
      onDeleteList={async (id) => { await deleteList(id); if (activeView.kind === 'list' && activeView.listId === id) setActiveView({ kind: 'inbox' }); }}
      syncLabel={syncLabel}
      syncing={syncing}
      onSyncNow={() => void handleSyncNow()}
      onShowShortcuts={() => { if (isMobile) setMobileMenuOpen(false); setShortcutsOpen(true); }}
      searchInputRef={isMobile ? undefined : searchInputRef}
    />
  );

  const renderMain = () => {
    if (
      activeView.kind === 'list' &&
      !searchQuery.trim() &&
      settings.modules.kanban &&
      lists.find((l) => l.id === activeView.listId)?.viewMode === 'kanban'
    ) {
      return (
        <KanbanView
          lists={lists} columns={columns} tasks={nonDeletedTasks} initialListId={activeView.listId}
          onSelectTask={setSelectedTaskId} onToggleComplete={handleToggleComplete}
          onMoveTask={async (id, columnId) => { await updateTask(id, { columnId }); }}
          onAddTask={async (i) => { await createTask(i); }}
          onCreateColumn={async (listId, name) => { await createColumn(listId, name); }}
          onRenameColumn={async (id, name) => { await updateColumn(id, { name }); }}
          onDeleteColumn={async (id) => { await deleteColumn(id); }}
          onSwitchToList={async (id) => { await updateList(id, { viewMode: 'list' }); }}
        />
      );
    }
    if (listViewConfig) {
      return (
        <TaskListView
          title={listViewConfig.title}
          subtitle={listViewConfig.subtitle}
          currentList={listViewConfig.currentList}
          onUpdateList={async (id, patch) => { await updateList(id, patch); }}
          canSwitchKanban={settings.modules.kanban}
          groupByDate={activeView.kind === 'upcoming' && !searchQuery.trim()}
          onPostponeOverdue={async (ids) => {
            await bulkUpdateTasks(ids, { dueDate: todayYmd, startDate: todayYmd });
            showToast(`已将 ${ids.length} 条逾期任务顺延到今天`);
          }}
          onBulkUpdate={async (ids, patch) => {
            await bulkUpdateTasks(ids, patch);
            showToast(`已批量更新 ${ids.length} 条任务`);
          }}
          onBulkDelete={async (ids) => {
            await bulkDeleteTasks(ids);
            if (selectedTaskId && ids.includes(selectedTaskId)) setSelectedTaskId(null);
            showToast(`已将 ${ids.length} 条任务移入垃圾桶`);
          }}
          tasks={listViewConfig.tasks}
          lists={lists}
          defaultListId={listViewConfig.defaultListId}
          defaultDueDate={listViewConfig.defaultDueDate}
          voiceSettings={settings.voice}
          onOpenSettings={() => setActiveView({ kind: 'settings' })}
          selectedTaskId={selectedTaskId}
          onSelectTask={setSelectedTaskId}
          onAddTask={async (i) => { await createTask(i); }}
          onToggleComplete={handleToggleComplete}
          onReorder={listViewConfig.reorderable ? handleReorder : undefined}
          quickAddRef={quickAddRef}
          mobileActionsOpen={mobileListActionsOpen}
          onCloseMobileActions={() => setMobileListActionsOpen(false)}
        />
      );
    }
    switch (activeView.kind) {
      case 'trash':
        return (
          <TrashView
            tasks={tasks}
            lists={lists}
            onRestore={async (id) => { await restoreTask(id); showToast('已恢复任务到原清单'); }}
            onPermanentDelete={async (id) => { await permanentlyDeleteTask(id); showToast('已彻底删除任务'); }}
            onEmptyTrash={async () => { const n = await emptyTrash(); showToast(`已清空 ${n} 条已删除任务`); }}
          />
        );
      case 'calendar':
        return <CalendarView tasks={nonDeletedTasks} icsSubscriptions={icsSubscriptions} settings={settings} onSelectTask={setSelectedTaskId} onAddTask={async (i) => { await createTask(i); }} onScheduleTask={async (id, patch) => { await updateTask(id, patch); }} />;
      case 'matrix':
        return <MatrixView tasks={nonDeletedTasks} onSelectTask={setSelectedTaskId} onToggleComplete={handleToggleComplete} onChangePriority={async (id, priority) => { await updateTask(id, { priority }); }} onQuickAdd={async (i) => { await createTask(i); }} />;
      case 'kanban':
        return <KanbanView lists={lists} columns={columns} tasks={nonDeletedTasks} initialListId={activeView.listId} onSelectTask={setSelectedTaskId} onToggleComplete={handleToggleComplete} onMoveTask={async (id, columnId) => { await updateTask(id, { columnId }); }} onAddTask={async (i) => { await createTask(i); }} onCreateColumn={async (listId, name) => { await createColumn(listId, name); }} onRenameColumn={async (id, name) => { await updateColumn(id, { name }); }} onDeleteColumn={async (id) => { await deleteColumn(id); }} />;
      case 'focus':
        return <FocusView tasks={nonDeletedTasks} sessions={focusSessions} settings={settings} initialTaskId={focusTaskId} onSaveSession={async (s) => { await recordFocusSession(s); showToast('专注记录已保存'); }} />;
      case 'settings':
        return <SettingsView settings={settings} lists={lists} icsSubscriptions={icsSubscriptions} onUpdateSettings={async (p) => { await updateSettings(p); }} onSyncNow={handleSyncNow} onToast={(m) => showToast(m)} />;
    }
  };

  const mobileTitle = (() => {
    if (listViewConfig) return listViewConfig.title;
    switch (activeView.kind) {
      case 'calendar': return '日历';
      case 'matrix': return '四象限';
      case 'kanban': return '看板';
      case 'focus': return '番茄专注';
      case 'trash': return '垃圾桶';
      case 'settings': return '设置';
      default: return 'DD记';
    }
  })();
  const isTaskTabActive = !mobileSearchOpen && ['inbox', 'today', 'upcoming', 'all', 'tag', 'list', 'trash', 'matrix', 'kanban'].includes(activeView.kind);
  const showMobileFab = !selectedTask && !mobileQuickAddOpen && !mobileMenuOpen && activeView.kind !== 'settings' && activeView.kind !== 'focus' && activeView.kind !== 'trash';

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-black dark:bg-black">
      <div className={`app-container flex h-full min-w-0 flex-1 overflow-hidden bg-canvas ambient-bg ${mobileQuickAddOpen || selectedTask ? 'shrunk' : ''}`}>
      <div className="hidden h-full md:block">{renderSidebar(false)}</div>
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="h-full shadow-xl">{renderSidebar(true)}</div>
          <div className="flex-1 bg-black/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      <main className="dd-mobile-canvas relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="dd-safe-top flex h-12 shrink-0 items-center justify-between gap-2 px-3 md:hidden">
          {mobileSearchOpen ? (
            <div className="flex flex-1 items-center gap-2">
              <div className="dd-input flex flex-1 items-center gap-2 px-3 py-1.5">
                <Search size={14} className="dd-muted" />
                <input
                  autoFocus
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索任务标题、备注或标签"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
                {searchQuery && (
                  <button type="button" onClick={() => setSearchQuery('')} aria-label="清空搜索" className="dd-muted cursor-pointer"><X size={14} /></button>
                )}
              </div>
              <button type="button" onClick={() => { setSearchQuery(''); setMobileSearchOpen(false); }} className="px-1.5 text-xs dd-muted cursor-pointer">取消</button>
            </div>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-2.5">
                <button type="button" onClick={() => setMobileMenuOpen(true)} aria-label="打开导航菜单" className="rounded-lg p-1.5 cursor-pointer"><Menu size={20} /></button>
                <span className="truncate text-[18px] font-semibold tracking-tight">{mobileTitle}</span>
              </div>
              <div className="flex items-center gap-0.5">
                {activeView.kind !== 'settings' && (
                  <button
                    type="button"
                    onClick={() => setMobileSearchOpen(true)}
                    aria-label="搜索任务"
                    className="rounded-lg p-1.5 cursor-pointer dd-muted"
                  >
                    <Search size={19} />
                  </button>
                )}
                {listViewConfig && (
                  <button
                    type="button"
                    onClick={() => setMobileListActionsOpen((v) => !v)}
                    aria-label="更多操作"
                    className="rounded-lg p-1.5 cursor-pointer dd-muted"
                  >
                    <MoreVertical size={19} />
                  </button>
                )}
              </div>
            </>
          )}
        </header>

        <div className="flex-1 overflow-hidden">{renderMain()}</div>

        <nav
          aria-label="底部导航"
          className="dd-floating-dock dd-dock-bottom dd-glass-dock fixed left-6 right-6 z-30 flex h-[68px] shrink-0 items-center justify-around rounded-[34px] md:hidden"
        >
          <button
            type="button"
            onClick={() => { setMobileSearchOpen(false); setSearchQuery(''); setActiveView(lastTaskView); }}
            aria-label="任务"
            className="flex flex-1 flex-col items-center justify-center gap-1 py-2 cursor-pointer transition-all active:scale-90"
            style={{ color: isTaskTabActive ? 'var(--accent)' : 'var(--ink-muted)' }}
          >
            <CheckSquare size={24} strokeWidth={isTaskTabActive ? 2.5 : 2} />
          </button>
          {settings.modules.calendar && (
            <button
              type="button"
              onClick={() => { setMobileSearchOpen(false); setSearchQuery(''); setActiveView({ kind: 'calendar' }); }}
              aria-label="日历"
              className="flex flex-1 flex-col items-center justify-center gap-1 py-2 cursor-pointer transition-all active:scale-90"
              style={{ color: !mobileSearchOpen && activeView.kind === 'calendar' ? 'var(--accent)' : 'var(--ink-muted)' }}
            >
              <Calendar size={24} strokeWidth={!mobileSearchOpen && activeView.kind === 'calendar' ? 2.5 : 2} />
            </button>
          )}

          {showMobileFab && (
            <button
              type="button"
              onClick={() => setMobileQuickAddOpen(true)}
              aria-label="快速新建任务"
              className="z-40 -mt-5 flex h-[56px] w-[56px] items-center justify-center rounded-[20px] text-white shadow-[0_10px_25px_-8px_rgba(99,102,241,0.6)] active:scale-75 transition-all duration-300 cursor-pointer hover:rounded-[16px]"
              style={{ background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)' }}
            >
              <Plus size={28} strokeWidth={2.5} />
            </button>
          )}

          {settings.modules.focus && (
            <button
              type="button"
              onClick={() => { setMobileSearchOpen(false); setSearchQuery(''); setActiveView({ kind: 'focus' }); }}
              aria-label="专注"
              className="flex flex-1 flex-col items-center justify-center gap-1 py-2 cursor-pointer transition-all active:scale-90"
              style={{ color: !mobileSearchOpen && activeView.kind === 'focus' ? 'var(--accent)' : 'var(--ink-muted)' }}
            >
              <Timer size={24} strokeWidth={!mobileSearchOpen && activeView.kind === 'focus' ? 2.5 : 2} />
            </button>
          )}
          <button
            type="button"
            onClick={() => { setMobileSearchOpen(false); setSearchQuery(''); setActiveView({ kind: 'settings' }); }}
            aria-label="设置"
            className="flex flex-1 flex-col items-center justify-center gap-1 py-2 cursor-pointer transition-all active:scale-90"
            style={{ color: !mobileSearchOpen && activeView.kind === 'settings' ? 'var(--accent)' : 'var(--ink-muted)' }}
          >
            <Settings size={24} strokeWidth={!mobileSearchOpen && activeView.kind === 'settings' ? 2.5 : 2} />
          </button>
        </nav>
      </main>
      </div>

      {mobileQuickAddOpen && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/45 backdrop-blur-lg md:hidden" onClick={() => setMobileQuickAddOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="dd-safe-bottom dd-glass-sheet rounded-t-[36px] p-6 shadow-2xl animate-in slide-in-from-bottom duration-300"
          >
            <div className="w-10 h-1 rounded-full mx-auto -mt-2 mb-4" style={{ background: 'var(--border-strong)' }}></div>
            <QuickAddBar
              lists={lists}
              defaultListId={listViewConfig?.defaultListId ?? 'inbox'}
              defaultDueDate={listViewConfig?.defaultDueDate ?? (activeView.kind === 'today' ? todayYmd : null)}
              placeholder="准备做什么？例如：明天3点 开会 #工作 !高"
              voiceSettings={settings.voice}
              onOpenSettings={() => { setMobileQuickAddOpen(false); setActiveView({ kind: 'settings' }); }}
              onAdd={async (i) => { await createTask(i); setMobileQuickAddOpen(false); showToast('已添加任务'); }}
              inputRef={mobileQuickAddRef}
            />
          </div>
        </div>
      )}

      {selectedTask && activeView.kind !== 'settings' && (
        <div className="fixed inset-0 z-40 h-full shadow-xl sm:left-auto xl:static xl:shadow-none">
          <TaskInspector
            task={selectedTask} lists={lists} columns={columns}
            onClose={() => setSelectedTaskId(null)}
            onUpdate={async (id, patch) => { await updateTask(id, patch); }}
            onToggleComplete={handleToggleComplete}
            onDuplicate={async (id) => {
              const copy = await duplicateTask(id);
              if (copy) { setSelectedTaskId(copy.id); showToast('已复制任务'); }
            }}
            onDelete={handleDeleteTask}
            onStartFocus={settings.modules.focus ? (id) => { setFocusTaskId(id); setActiveView({ kind: 'focus' }); } : undefined}
          />
        </div>
      )}

      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}

      {toast && (
        <div className="dd-card fixed bottom-20 md:bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 px-4 py-2 text-xs font-medium shadow-lg whitespace-nowrap" style={{ borderColor: 'var(--border-strong)' }}>
          <span>{toast.message}</span>
          {toast.undoTaskId && (
            <button type="button" onClick={async () => { const id = toast.undoTaskId!; await restoreTask(id); setSelectedTaskId(id); showToast('已撤销删除'); }} className="font-semibold underline underline-offset-2 cursor-pointer" style={{ color: 'var(--accent)' }}>
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  );
}
