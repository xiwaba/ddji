import {
  formatLocalDate,
  isTaskDueToday,
  isTaskDueWithinDays,
  isTaskOverdue,
  type ModuleToggles,
  type Task,
  type TaskList,
} from '@ddji/core';
import {
  Calendar, CalendarClock, Check, Columns3, Grid2x2, Hash, Inbox, Keyboard,
  Layers, ListTodo, Plus, RefreshCw, Search, Settings, Sun, Timer, Trash2,
} from 'lucide-react';
import { useState } from 'react';

export type NavView =
  | { kind: 'inbox' } | { kind: 'today' } | { kind: 'upcoming' } | { kind: 'all' }
  | { kind: 'tag'; tag: string } | { kind: 'trash' }
  | { kind: 'calendar' } | { kind: 'matrix' } | { kind: 'kanban'; listId?: string }
  | { kind: 'focus' } | { kind: 'list'; listId: string } | { kind: 'settings' };

interface SidebarProps {
  activeView: NavView;
  onSelect: (view: NavView) => void;
  lists: TaskList[];
  tasks: Task[];
  modules: ModuleToggles;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onCreateList: (name: string, color: string) => Promise<void>;
  onDeleteList: (id: string) => Promise<void>;
  syncLabel: string;
  syncing: boolean;
  onSyncNow: () => void;
  onShowShortcuts?: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
}

const LIST_COLORS = ['#2563EB', '#059669', '#D97706', '#7C3AED', '#DB2777', '#0891B2'];

export function Sidebar({
  activeView, onSelect, lists, tasks, modules, searchQuery, onSearchChange,
  onCreateList, onDeleteList, syncLabel, syncing, onSyncNow, onShowShortcuts, searchInputRef,
}: SidebarProps) {
  const [addingList, setAddingList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListColor, setNewListColor] = useState(LIST_COLORS[0]);

  const todayYmd = formatLocalDate(new Date());
  const openTasks = tasks.filter((t) => !t.deletedAt && t.status === 'todo');
  const trashCount = tasks.filter((t) => Boolean(t.deletedAt)).length;
  const tagCounts = [...openTasks.reduce((m, t) => {
    for (const tag of t.tags) m.set(tag, (m.get(tag) ?? 0) + 1);
    return m;
  }, new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const customLists = lists.filter((l) => !l.deletedAt && l.kind === 'custom').sort((a, b) => a.sortOrder - b.sortOrder);

  const isSelected = (v: NavView) => {
    if (activeView.kind !== v.kind) return false;
    if (activeView.kind === 'list' && v.kind === 'list') return activeView.listId === v.listId;
    if (activeView.kind === 'tag' && v.kind === 'tag') return activeView.tag === v.tag;
    return true;
  };

  const coreNav = [
    { view: { kind: 'inbox' as const }, label: '收集箱', icon: Inbox, count: openTasks.filter((t) => t.listId === 'inbox').length },
    { view: { kind: 'today' as const }, label: '今天', icon: Sun, count: openTasks.filter((t) => isTaskDueToday(t, todayYmd) || isTaskOverdue(t, todayYmd)).length },
    { view: { kind: 'upcoming' as const }, label: '未来 7 天', icon: CalendarClock, count: openTasks.filter((t) => isTaskDueWithinDays(t, 7, todayYmd) || isTaskOverdue(t, todayYmd)).length },
    { view: { kind: 'all' as const }, label: '全部', icon: Layers, count: openTasks.length },
  ];

  const moduleNav = [
    { enabled: modules.calendar, view: { kind: 'calendar' as const }, label: '日历', icon: Calendar },
    { enabled: modules.matrix, view: { kind: 'matrix' as const }, label: '四象限', icon: Grid2x2 },
    { enabled: modules.kanban, view: { kind: 'kanban' as const }, label: '看板', icon: Columns3 },
    { enabled: modules.focus, view: { kind: 'focus' as const }, label: '番茄专注', icon: Timer },
  ].filter((m) => m.enabled);

  const renderNavBtn = (view: NavView, label: string, Icon: typeof Inbox, count?: number) => {
    const active = isSelected(view);
    return (
      <button
        key={view.kind}
        type="button"
        onClick={() => onSelect(view)}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer ${active ? 'font-medium' : ''}`}
        style={{ background: active ? 'var(--bg-active)' : 'transparent', color: active ? 'var(--accent-ink)' : 'var(--ink-primary)' }}
      >
        <Icon size={15} style={{ color: active ? 'var(--accent)' : 'var(--ink-muted)' }} />
        <span className="flex-1 text-left">{label}</span>
        {count ? <span className="tabular-nums text-[11px]" style={{ color: active ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>{count}</span> : null}
      </button>
    );
  };

  const handleSubmitList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) return;
    await onCreateList(newListName.trim(), newListColor);
    setNewListName('');
    setAddingList(false);
  };

  return (
    <aside className="flex h-full w-[264px] max-w-[82vw] md:w-[236px] shrink-0 flex-col border-r dd-divider" style={{ background: 'var(--bg-sidebar)' }}>
      <div className="flex items-center justify-between px-4 pt-4 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg" style={{ background: 'var(--accent)', color: '#fff' }}>
            <Check size={16} strokeWidth={2.75} />
          </div>
          <span className="text-[15px] font-semibold tracking-tight">DD记</span>
        </div>
        <div className="flex items-center gap-0.5">
          {onShowShortcuts && (
            <button type="button" onClick={onShowShortcuts} title="快捷键指南 (?)" className="rounded-md p-1.5 hover:opacity-80 cursor-pointer dd-muted">
              <Keyboard size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelect({ kind: 'settings' })}
            title="设置"
            className="rounded-md p-1.5 hover:opacity-80 cursor-pointer"
            style={{
              color: activeView.kind === 'settings' ? 'var(--accent)' : 'var(--ink-muted)',
              background: activeView.kind === 'settings' ? 'var(--bg-active)' : 'transparent',
            }}
          >
            <Settings size={15} />
          </button>
        </div>
      </div>

      <div className="px-3 pb-2.5">
        <div className="dd-input flex items-center gap-2 px-2.5 py-1.5">
          <Search size={13} className="dd-muted" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索任务 (Ctrl+K)"
            className="w-full bg-transparent text-xs outline-none placeholder:opacity-60"
          />
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 pb-3">
        <div className="space-y-0.5">{coreNav.map((n) => renderNavBtn(n.view, n.label, n.icon, n.count))}</div>

        {moduleNav.length > 0 && (
          <div className="mt-4 pt-3 border-t dd-divider">
            <div className="px-2.5 pb-1.5 text-[11px] font-medium dd-muted">效率视图</div>
            <div className="space-y-0.5">{moduleNav.map((m) => renderNavBtn(m.view, m.label, m.icon))}</div>
          </div>
        )}

        <div className="mt-4 pt-3 border-t dd-divider">
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <span className="text-[11px] font-medium dd-muted">清单</span>
            <button type="button" onClick={() => setAddingList((v) => !v)} title="新建清单" className="rounded p-0.5 hover:opacity-80 cursor-pointer dd-muted">
              <Plus size={13} />
            </button>
          </div>

          <div className="space-y-0.5">
            {customLists.map((list) => {
              const active = activeView.kind === 'list' && activeView.listId === list.id;
              const count = openTasks.filter((t) => t.listId === list.id).length;
              return (
                <div key={list.id} className="group flex items-center rounded-lg pr-1" style={{ background: active ? 'var(--bg-active)' : 'transparent' }}>
                  <button
                    type="button"
                    onClick={() => onSelect({ kind: 'list', listId: list.id })}
                    className="flex flex-1 items-center gap-2.5 px-2.5 py-1.5 text-[13px] cursor-pointer"
                    style={{ color: active ? 'var(--accent-ink)' : 'var(--ink-primary)' }}
                  >
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: list.color }} />
                    <span className="flex-1 truncate text-left">{list.name}</span>
                    {count > 0 && <span className="tabular-nums text-[11px]" style={{ color: active ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>{count}</span>}
                  </button>
                  <button
                    type="button"
                    title="删除清单"
                    onClick={() => { if (window.confirm(`删除清单「${list.name}」？其中任务将移至收集箱。`)) void onDeleteList(list.id); }}
                    className="hidden rounded p-1 group-hover:block cursor-pointer dd-muted"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
            {customLists.length === 0 && (
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs dd-muted">
                <ListTodo size={13} /><span>点击 + 创建第一个清单</span>
              </div>
            )}
          </div>

          {addingList && (
            <form onSubmit={handleSubmitList} className="dd-surface mt-2 rounded-lg p-2">
              <input
                autoFocus
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="清单名称"
                className="dd-input w-full px-2 py-1 text-xs"
              />
              <div className="mt-2 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  {LIST_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewListColor(c)}
                      className="h-4 w-4 rounded-full cursor-pointer"
                      style={{ background: c, boxShadow: newListColor === c ? `0 0 0 2px var(--bg-canvas), 0 0 0 3.5px ${c}` : 'none' }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => setAddingList(false)} className="rounded px-2 py-0.5 text-[11px] cursor-pointer dd-muted">取消</button>
                  <button type="submit" className="dd-btn-primary px-2 py-0.5 text-[11px]">创建</button>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Tags */}
        {tagCounts.length > 0 && (
          <div className="mt-4 pt-3 border-t dd-divider">
            <div className="px-2.5 pb-1.5 text-[11px] font-medium dd-muted">标签</div>
            <div className="space-y-0.5">
              {tagCounts.map(([tag, count]) => {
                const active = activeView.kind === 'tag' && activeView.tag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelect({ kind: 'tag', tag })}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] cursor-pointer ${active ? 'font-medium' : ''}`}
                    style={{ background: active ? 'var(--bg-active)' : 'transparent', color: active ? 'var(--accent-ink)' : 'var(--ink-primary)' }}
                  >
                    <Hash size={13} style={{ color: active ? 'var(--accent)' : 'var(--ink-muted)' }} />
                    <span className="flex-1 truncate text-left">{tag}</span>
                    <span className="tabular-nums text-[11px]" style={{ color: active ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Trash */}
        <div className="mt-4 pt-3 border-t dd-divider">
          {renderNavBtn({ kind: 'trash' }, '垃圾桶', Trash2, trashCount)}
        </div>
      </nav>

      <div className="flex items-center justify-between border-t dd-divider px-3.5 py-2.5 text-[11px] dd-muted">
        <span className="truncate">{syncLabel}</span>
        <button type="button" onClick={onSyncNow} disabled={syncing} title="立即同步" className="rounded p-1 hover:opacity-80 disabled:opacity-40 cursor-pointer">
          <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
        </button>
      </div>
    </aside>
  );
}
