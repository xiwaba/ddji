import {
  addDays,
  formatChineseDateLabel,
  formatLocalDate,
  formatRepeatRuleLabel,
  isTaskOverdue,
  PRIORITY_META,
  sortTasksForView,
  type Priority,
  type Task,
  type TaskList,
  type VoiceSettings,
} from '@ddji/core';
import { Calendar, Check, CheckSquare, ChevronDown, ChevronRight, Columns3, ListChecks, Pencil, Pin, Repeat } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { CreateTaskInput } from '../db/database.js';
import { QuickAddBar } from './QuickAddBar.js';

interface TaskListViewProps {
  title: string;
  subtitle?: string;
  currentList?: TaskList;
  onUpdateList?: (id: string, patch: Partial<Pick<TaskList, 'name' | 'color' | 'viewMode'>>) => Promise<void>;
  canSwitchKanban?: boolean;
  groupByDate?: boolean;
  onPostponeOverdue?: (ids: string[]) => Promise<void>;
  onBulkUpdate?: (ids: string[], patch: Partial<Omit<Task, 'id' | 'createdAt'>>) => Promise<void>;
  onBulkDelete?: (ids: string[]) => Promise<void>;
  tasks: Task[];
  lists: TaskList[];
  defaultListId: string;
  defaultDueDate?: string | null;
  voiceSettings?: VoiceSettings;
  onOpenSettings?: () => void;
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  onAddTask: (input: CreateTaskInput) => Promise<void>;
  onToggleComplete: (id: string) => Promise<void>;
  onReorder?: (draggedId: string, targetId: string) => Promise<void>;
  quickAddRef?: React.RefObject<HTMLInputElement | null>;
  mobileActionsOpen?: boolean;
  onCloseMobileActions?: () => void;
}

const SWATCHES = ['#2563EB', '#059669', '#D97706', '#7C3AED', '#DB2777', '#0891B2'];

export function TaskListView({
  title, subtitle, currentList, onUpdateList, canSwitchKanban, groupByDate, onPostponeOverdue,
  onBulkUpdate, onBulkDelete,
  tasks, lists, defaultListId,
  defaultDueDate = null, voiceSettings, onOpenSettings, selectedTaskId,
  onSelectTask, onAddTask, onToggleComplete, onReorder, quickAddRef,
  mobileActionsOpen = false, onCloseMobileActions,
}: TaskListViewProps) {
  const [priorityFilter, setPriorityFilter] = useState<Priority | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<'smart' | 'due' | 'priority' | 'manual'>('smart');
  const [showCompleted, setShowCompleted] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [editingList, setEditingList] = useState(false);
  const [listNameDraft, setListNameDraft] = useState('');
  const [listColorDraft, setListColorDraft] = useState(SWATCHES[0]);
  const [batchMode, setBatchMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setBatchMode(false);
    setCheckedIds(new Set());
  }, [title, defaultListId]);

  const todayYmd = formatLocalDate(new Date());
  const listMap = useMemo(() => new Map(lists.map((l) => [l.id, l])), [lists]);
  const allTags = useMemo(() => [...new Set(tasks.flatMap((t) => t.tags))].sort(), [tasks]);

  const filtered = useMemo(
    () => tasks.filter((t) => (priorityFilter === 'all' || t.priority === priorityFilter) && (tagFilter === 'all' || t.tags.includes(tagFilter))),
    [tasks, priorityFilter, tagFilter],
  );
  const todoTasks = useMemo(() => {
    const raw = filtered.filter((t) => t.status === 'todo');
    const pinCmp = (a: Task, b: Task) => (Boolean(a.pinned) === Boolean(b.pinned) ? 0 : a.pinned ? -1 : 1);
    if (sortMode === 'manual') return [...raw].sort((a, b) => pinCmp(a, b) || a.sortOrder - b.sortOrder);
    if (sortMode === 'due') {
      return [...raw].sort((a, b) => pinCmp(a, b) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') || b.priority - a.priority);
    }
    if (sortMode === 'priority') return [...raw].sort((a, b) => pinCmp(a, b) || b.priority - a.priority || a.sortOrder - b.sortOrder);
    return sortTasksForView(raw);
  }, [filtered, sortMode]);
  const completedTasks = useMemo(() => sortTasksForView(filtered.filter((t) => t.status === 'completed')), [filtered]);
  const overdue = todoTasks.filter((t) => isTaskOverdue(t, todayYmd));
  const activeRest = todoTasks.filter((t) => !isTaskOverdue(t, todayYmd));
  const groupedByDate = useMemo(() => {
    if (!groupByDate) return null;
    const map = new Map<string, Task[]>();
    for (const t of activeRest) {
      const k = t.dueDate ?? '无日期';
      const arr = map.get(k) ?? [];
      arr.push(t);
      map.set(k, arr);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [groupByDate, activeRest]);

  const toggleBatchId = (id: string) =>
    setCheckedIds((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const renderTaskRow = (task: Task, inCard = false) => {
    const selected = batchMode ? checkedIds.has(task.id) : selectedTaskId === task.id;
    const isDone = task.status === 'completed';
    const isOver = isTaskOverdue(task, todayYmd);
    const list = listMap.get(task.listId);
    const doneSubs = task.subtasks.filter((s) => s.completed).length;

    return (
      <div
        key={task.id}
        draggable={!batchMode && !isDone && Boolean(onReorder)}
        onDragStart={() => setDraggedId(task.id)}
        onDragOver={(e) => { if (draggedId && draggedId !== task.id) e.preventDefault(); }}
        onDrop={(e) => { e.preventDefault(); if (draggedId && draggedId !== task.id && onReorder) { setSortMode('manual'); void onReorder(draggedId, task.id); } setDraggedId(null); }}
        onDragEnd={() => setDraggedId(null)}
        onClick={() => (batchMode ? toggleBatchId(task.id) : onSelectTask(task.id))}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') (batchMode ? toggleBatchId(task.id) : onSelectTask(task.id)); }}
        className={`group flex items-start gap-3 transition-colors cursor-pointer ${
          inCard
            ? 'border-t px-0.5 py-2.5 first:border-t-0 md:rounded-xl md:border md:px-3.5 md:py-2.5'
            : 'rounded-2xl md:rounded-xl border px-4 py-3 md:px-3.5 md:py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] md:shadow-none'
        }`}
        style={{
          background: selected ? 'var(--bg-active)' : 'var(--bg-canvas)',
          borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
          opacity: draggedId === task.id ? 0.45 : 1,
        }}
      >
        {batchMode ? (
          <input
            type="checkbox"
            checked={checkedIds.has(task.id)}
            onChange={() => toggleBatchId(task.id)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`选择 ${task.title}`}
            className="mt-1 h-4 w-4 shrink-0 cursor-pointer"
          />
        ) : (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void onToggleComplete(task.id); }}
            aria-label={isDone ? '标为未完成' : '标为已完成'}
            className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] cursor-pointer"
            style={{
              borderColor: isDone ? 'var(--accent)' : PRIORITY_META[task.priority].color,
              background: isDone ? 'var(--accent)' : 'transparent',
              color: '#fff',
            }}
          >
            {isDone && <Check size={11} strokeWidth={3} />}
          </button>
        )}

        <div className="min-w-0 flex-1">
          <div className={`flex items-center gap-1.5 text-[13.5px] leading-snug ${isDone ? 'line-through opacity-55' : ''}`}>
            {task.pinned && <Pin size={12} className="shrink-0" style={{ color: 'var(--accent)' }} />}
            <span className="truncate">{task.title}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] dd-muted">
            {task.dueDate && (
              <span className="inline-flex items-center gap-1 tabular-nums" style={{ color: isOver ? 'var(--danger)' : undefined }}>
                <Calendar size={11} />
                {formatChineseDateLabel(task.dueDate, todayYmd)}{!task.allDay && task.dueTime ? ` ${task.dueTime}` : ''}
              </span>
            )}
            {task.repeat && <span className="inline-flex items-center gap-1"><Repeat size={11} />{formatRepeatRuleLabel(task.repeat)}</span>}
            {task.subtasks.length > 0 && <span className="inline-flex items-center gap-1 tabular-nums"><ListChecks size={11} />{doneSubs}/{task.subtasks.length}</span>}
            {task.tags.map((tag) => <span key={tag} className="rounded px-1.5" style={{ background: 'var(--bg-hover)', color: 'var(--ink-secondary)' }}>#{tag}</span>)}
            {list && list.kind === 'custom' && (
              <span className="ml-auto inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: list.color }} />{list.name}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col px-3.5 py-2.5 pb-28 md:px-6 md:py-6 md:pb-10 overflow-y-auto">
      {mobileActionsOpen && (
        <div className="fixed inset-0 z-30 md:hidden" onClick={onCloseMobileActions}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="dd-card absolute top-12 right-3 w-64 space-y-2.5 p-3 text-xs shadow-xl"
            style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-strong)' }}
          >
            <div className="flex flex-wrap gap-1.5">
              {onBulkUpdate && todoTasks.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setBatchMode((v) => !v); setCheckedIds(new Set()); onCloseMobileActions?.(); }}
                  className="dd-btn inline-flex items-center gap-1 px-2.5 py-1.5"
                  style={{ borderColor: batchMode ? 'var(--accent)' : undefined, background: batchMode ? 'var(--bg-active)' : undefined, color: batchMode ? 'var(--accent-ink)' : undefined }}
                >
                  <CheckSquare size={12} />{batchMode ? '退出批量' : '批量操作'}
                </button>
              )}
              {currentList?.kind === 'custom' && canSwitchKanban && onUpdateList && (
                <button
                  type="button"
                  onClick={() => { void onUpdateList(currentList.id, { viewMode: 'kanban' }); onCloseMobileActions?.(); }}
                  className="dd-btn inline-flex items-center gap-1 px-2.5 py-1.5"
                >
                  <Columns3 size={12} />切换看板
                </button>
              )}
              {currentList?.kind === 'custom' && onUpdateList && (
                <button
                  type="button"
                  onClick={() => { setListNameDraft(currentList.name); setListColorDraft(currentList.color); setEditingList(true); onCloseMobileActions?.(); }}
                  className="dd-btn inline-flex items-center gap-1 px-2.5 py-1.5"
                >
                  <Pencil size={12} />编辑清单
                </button>
              )}
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] dd-muted">排序方式</span>
              <select value={sortMode} onChange={(e) => setSortMode(e.target.value as typeof sortMode)} aria-label="移动端排序方式" className="dd-input w-full px-2 py-1.5">
                <option value="smart">智能排序</option>
                <option value="due">按时间</option>
                <option value="priority">按优先级</option>
                <option value="manual">手动排序</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] dd-muted">优先级筛选</span>
              <select value={String(priorityFilter)} onChange={(e) => setPriorityFilter(e.target.value === 'all' ? 'all' : (Number(e.target.value) as Priority))} className="dd-input w-full px-2 py-1.5">
                <option value="all">全部优先级</option>
                <option value="3">P0 高</option><option value="2">P1 中</option><option value="1">P2 低</option><option value="0">P3 无</option>
              </select>
            </label>
            {allTags.length > 0 && (
              <label className="block space-y-1">
                <span className="text-[11px] dd-muted">标签筛选</span>
                <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className="dd-input w-full px-2 py-1.5">
                  <option value="all">全部标签</option>
                  {allTags.map((tag) => <option key={tag} value={tag}>#{tag}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
      )}

      {editingList && currentList && onUpdateList && (
        <form
          className="dd-card mb-3 flex flex-wrap items-center gap-2 p-2.5 md:hidden"
          onSubmit={async (e) => {
            e.preventDefault();
            if (listNameDraft.trim()) await onUpdateList(currentList.id, { name: listNameDraft.trim(), color: listColorDraft });
            setEditingList(false);
          }}
        >
          <input autoFocus type="text" value={listNameDraft} onChange={(e) => setListNameDraft(e.target.value)} className="dd-input flex-1 px-2.5 py-1 text-sm font-semibold" style={{ borderColor: 'var(--accent)' }} />
          <div className="flex items-center gap-1">
            {SWATCHES.map((c) => (
              <button key={c} type="button" onClick={() => setListColorDraft(c)} className="h-4 w-4 rounded-full cursor-pointer" style={{ background: c, boxShadow: listColorDraft === c ? `0 0 0 2px var(--bg-canvas), 0 0 0 3.5px ${c}` : 'none' }} />
            ))}
          </div>
          <button type="submit" className="dd-btn-primary px-2.5 py-1 text-xs">保存</button>
          <button type="button" onClick={() => setEditingList(false)} className="rounded-lg px-2 py-1 text-xs cursor-pointer dd-muted">取消</button>
        </form>
      )}

      <div className="mb-4 hidden md:flex flex-wrap items-end justify-between gap-2">
        <div>
          {editingList && currentList && onUpdateList ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (listNameDraft.trim()) await onUpdateList(currentList.id, { name: listNameDraft.trim(), color: listColorDraft });
                setEditingList(false);
              }}
            >
              <input autoFocus type="text" value={listNameDraft} onChange={(e) => setListNameDraft(e.target.value)} className="dd-input px-2.5 py-1 text-base font-semibold" style={{ borderColor: 'var(--accent)' }} />
              <div className="flex items-center gap-1">
                {SWATCHES.map((c) => (
                  <button key={c} type="button" onClick={() => setListColorDraft(c)} className="h-4 w-4 rounded-full cursor-pointer" style={{ background: c, boxShadow: listColorDraft === c ? `0 0 0 2px var(--bg-canvas), 0 0 0 3.5px ${c}` : 'none' }} />
                ))}
              </div>
              <button type="submit" className="dd-btn-primary px-2.5 py-1 text-xs">保存</button>
              <button type="button" onClick={() => setEditingList(false)} className="rounded-lg px-2 py-1 text-xs cursor-pointer dd-muted">取消</button>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              {currentList?.kind === 'custom' && <span className="h-3 w-3 rounded-full shrink-0" style={{ background: currentList.color }} />}
              <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
              {currentList?.kind === 'custom' && onUpdateList && (
                <button
                  type="button"
                  title="编辑清单名称与颜色"
                  onClick={() => { setListNameDraft(currentList.name); setListColorDraft(currentList.color); setEditingList(true); }}
                  className="rounded p-1 opacity-55 hover:opacity-100 cursor-pointer"
                >
                  <Pencil size={13} />
                </button>
              )}
            </div>
          )}
          {subtitle && <p className="mt-0.5 text-xs dd-muted">{subtitle}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {onBulkUpdate && todoTasks.length > 0 && (
            <button
              type="button"
              onClick={() => { setBatchMode((v) => !v); setCheckedIds(new Set()); }}
              className="dd-btn inline-flex items-center gap-1 px-2 py-1"
              style={{ borderColor: batchMode ? 'var(--accent)' : undefined, background: batchMode ? 'var(--bg-active)' : undefined, color: batchMode ? 'var(--accent-ink)' : undefined }}
            >
              <CheckSquare size={12} />{batchMode ? '退出批量' : '批量'}
            </button>
          )}
          {currentList?.kind === 'custom' && canSwitchKanban && onUpdateList && (
            <button
              type="button"
              onClick={() => void onUpdateList(currentList.id, { viewMode: 'kanban' })}
              title="切换为看板视图"
              className="dd-btn inline-flex items-center gap-1 px-2 py-1"
            >
              <Columns3 size={12} />看板
            </button>
          )}
          <select value={sortMode} onChange={(e) => setSortMode(e.target.value as typeof sortMode)} aria-label="排序方式" className="dd-input px-2 py-1">
            <option value="smart">智能排序</option>
            <option value="due">按时间</option>
            <option value="priority">按优先级</option>
            <option value="manual">手动排序</option>
          </select>
          <select value={String(priorityFilter)} onChange={(e) => setPriorityFilter(e.target.value === 'all' ? 'all' : (Number(e.target.value) as Priority))} className="dd-input px-2 py-1">
            <option value="all">全部优先级</option>
            <option value="3">P0 高</option><option value="2">P1 中</option><option value="1">P2 低</option><option value="0">P3 无</option>
          </select>
          {allTags.length > 0 && (
            <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className="dd-input px-2 py-1">
              <option value="all">全部标签</option>
              {allTags.map((tag) => <option key={tag} value={tag}>#{tag}</option>)}
            </select>
          )}
        </div>
      </div>

      {batchMode && (
        <div className="dd-card mb-4 flex flex-wrap items-center gap-2 px-3 py-2 text-xs" style={{ borderColor: 'var(--accent)' }}>
          <span className="font-medium tabular-nums">已选 {checkedIds.size} 项</span>
          <button type="button" onClick={() => setCheckedIds(new Set(todoTasks.map((t) => t.id)))} className="dd-btn px-2 py-0.5">全选</button>
          <button type="button" disabled={checkedIds.size === 0} onClick={async () => { await onBulkUpdate?.([...checkedIds], { dueDate: todayYmd, startDate: todayYmd }); setCheckedIds(new Set()); }} className="dd-btn px-2 py-0.5 disabled:opacity-40">改期今天</button>
          <button type="button" disabled={checkedIds.size === 0} onClick={async () => { const tm = addDays(todayYmd, 1); await onBulkUpdate?.([...checkedIds], { dueDate: tm, startDate: tm }); setCheckedIds(new Set()); }} className="dd-btn px-2 py-0.5 disabled:opacity-40">改期明天</button>
          <select
            disabled={checkedIds.size === 0}
            value=""
            onChange={async (e) => { if (e.target.value !== '') { await onBulkUpdate?.([...checkedIds], { priority: Number(e.target.value) as Priority }); setCheckedIds(new Set()); } }}
            className="dd-input px-1.5 py-0.5 disabled:opacity-40"
          >
            <option value="">设优先级…</option>
            <option value="3">P0 高</option><option value="2">P1 中</option><option value="1">P2 低</option><option value="0">P3 无</option>
          </select>
          <select
            disabled={checkedIds.size === 0}
            value=""
            onChange={async (e) => { if (e.target.value) { await onBulkUpdate?.([...checkedIds], { listId: e.target.value, columnId: null }); setCheckedIds(new Set()); } }}
            className="dd-input px-1.5 py-0.5 disabled:opacity-40"
          >
            <option value="">移至清单…</option>
            {lists.filter((l) => !l.deletedAt).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button type="button" disabled={checkedIds.size === 0} onClick={async () => { await onBulkUpdate?.([...checkedIds], { status: 'completed', completedAt: new Date().toISOString() }); setCheckedIds(new Set()); }} className="dd-btn-primary px-2 py-0.5 disabled:opacity-40">批量完成</button>
          <button type="button" disabled={checkedIds.size === 0} onClick={async () => { await onBulkDelete?.([...checkedIds]); setCheckedIds(new Set()); setBatchMode(false); }} className="dd-btn px-2 py-0.5 disabled:opacity-40" style={{ color: 'var(--danger)' }}>批量删除</button>
        </div>
      )}

      <div className="mb-5 hidden md:block">
        <QuickAddBar lists={lists} defaultListId={defaultListId} defaultDueDate={defaultDueDate} voiceSettings={voiceSettings} onOpenSettings={onOpenSettings} onAdd={onAddTask} inputRef={quickAddRef} />
      </div>

      <div className="space-y-4 md:space-y-5 pb-4">
        {overdue.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium" style={{ color: 'var(--danger)' }}>已逾期 ({overdue.length})</h2>
              {onPostponeOverdue && (
                <button
                  type="button"
                  onClick={() => void onPostponeOverdue(overdue.map((t) => t.id))}
                  className="text-[11px] font-medium hover:underline cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  顺延到今天
                </button>
              )}
            </div>
            <div className="space-y-1.5">{overdue.map((t) => renderTaskRow(t))}</div>
          </section>
        )}
        {groupedByDate ? (
          groupedByDate.map(([ymd, items]) => (
            <section key={ymd} className="space-y-1.5">
              <h2 className="text-xs font-medium dd-muted">
                {ymd === '无日期' ? '无日期' : formatChineseDateLabel(ymd, todayYmd)} ({items.length})
              </h2>
              {items.map((t) => renderTaskRow(t))}
            </section>
          ))
        ) : (
          activeRest.length > 0 && <section className="space-y-1.5">{activeRest.map((t) => renderTaskRow(t))}</section>
        )}
        {todoTasks.length === 0 && (
          <div className="rounded-xl border border-dashed py-12 text-center text-sm dd-muted" style={{ borderColor: 'var(--border-strong)' }}>
            当前视图没有待办任务，在上方输入框按回车即可快速记录。
          </div>
        )}
        {completedTasks.length > 0 && (
          <section className="rounded-2xl md:rounded-none border md:border-0 px-3.5 py-2.5 md:px-0 md:pt-2 md:py-0 dd-divider" style={{ background: 'var(--bg-canvas)' }}>
            <button type="button" onClick={() => setShowCompleted((v) => !v)} className="flex w-full md:w-auto items-center justify-between md:justify-start gap-1 text-xs font-medium cursor-pointer dd-muted">
              <span className="inline-flex items-center gap-1">
                <span className="hidden md:inline-flex">{showCompleted ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
                <span>已完成</span>
                <span className="hidden md:inline">({completedTasks.length})</span>
              </span>
              <span className="inline-flex md:hidden items-center gap-1 tabular-nums">
                {completedTasks.length} {showCompleted ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            {showCompleted && <div className="mt-2 md:mt-2.5 space-y-0 md:space-y-1.5">{completedTasks.map((t) => renderTaskRow(t, true))}</div>}
          </section>
        )}
      </div>
    </div>
  );
}
