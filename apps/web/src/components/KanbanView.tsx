import { PRIORITY_META, type KanbanColumn, type Task, type TaskList } from '@ddji/core';
import { Check, ListChecks, ListTodo, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ensureDefaultColumns, type CreateTaskInput } from '../db/database.js';

interface KanbanViewProps {
  lists: TaskList[];
  columns: KanbanColumn[];
  tasks: Task[];
  initialListId?: string;
  onSelectTask: (id: string) => void;
  onToggleComplete: (id: string) => Promise<void>;
  onMoveTask: (taskId: string, columnId: string) => Promise<void>;
  onAddTask: (input: CreateTaskInput) => Promise<void>;
  onCreateColumn: (listId: string, name: string) => Promise<void>;
  onRenameColumn: (columnId: string, name: string) => Promise<void>;
  onDeleteColumn: (columnId: string) => Promise<void>;
  onSwitchToList?: (listId: string) => Promise<void>;
}

export function KanbanView({
  lists, columns, tasks, initialListId, onSelectTask, onToggleComplete,
  onMoveTask, onAddTask, onCreateColumn, onRenameColumn, onDeleteColumn, onSwitchToList,
}: KanbanViewProps) {
  const availableLists = useMemo(() => lists.filter((l) => !l.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder), [lists]);
  const [selectedListId, setSelectedListId] = useState(
    () => initialListId ?? availableLists.find((l) => l.viewMode === 'kanban')?.id ?? availableLists.find((l) => l.kind === 'custom')?.id ?? availableLists[0]?.id ?? 'inbox',
  );
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [hoverColId, setHoverColId] = useState<string | null>(null);
  const [colDrafts, setColDrafts] = useState<Record<string, string>>({});
  const [newColName, setNewColName] = useState('');
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [editingColName, setEditingColName] = useState('');

  useEffect(() => {
    if (availableLists.length > 0 && !availableLists.some((l) => l.id === selectedListId)) setSelectedListId(availableLists[0].id);
  }, [availableLists, selectedListId]);

  useEffect(() => { if (selectedListId) void ensureDefaultColumns(selectedListId); }, [selectedListId]);

  const listColumns = useMemo(() => columns.filter((c) => !c.deletedAt && c.listId === selectedListId).sort((a, b) => a.sortOrder - b.sortOrder), [columns, selectedListId]);
  const listTasks = useMemo(() => tasks.filter((t) => !t.deletedAt && t.listId === selectedListId), [tasks, selectedListId]);
  const firstColId = listColumns[0]?.id;

  return (
    <div className="flex h-full flex-col overflow-hidden px-6 py-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="hidden md:block text-[22px] font-semibold tracking-tight">看板</h1>
          <p className="mt-0.5 text-xs dd-muted">按分组列拖拽推进任务阶段。</p>
        </div>
        <div className="flex items-center gap-2">
          {onSwitchToList && (
            <button type="button" onClick={() => void onSwitchToList(selectedListId)} className="dd-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs">
              <ListTodo size={13} />切换列表
            </button>
          )}
          <select value={selectedListId} onChange={(e) => setSelectedListId(e.target.value)} className="dd-input px-3 py-1.5 text-xs">
            {availableLists.map((l) => <option key={l.id} value={l.id}>清单：{l.name}</option>)}
          </select>
        </div>
      </div>

      <div className="flex flex-1 gap-3.5 overflow-x-auto pb-4">
        {listColumns.map((col, idx) => {
          const colTasks = listTasks.filter((t) => t.columnId === col.id || (!t.columnId && idx === 0 && col.id === firstColId));
          const isHover = hoverColId === col.id;
          return (
            <div
              key={col.id}
              onDragOver={(e) => { e.preventDefault(); setHoverColId(col.id); }}
              onDragLeave={() => setHoverColId(null)}
              onDrop={(e) => { e.preventDefault(); if (draggedId) void onMoveTask(draggedId, col.id); setDraggedId(null); setHoverColId(null); }}
              className="dd-card flex w-[276px] shrink-0 flex-col p-3 transition-colors"
              style={{ background: isHover ? 'var(--bg-active)' : undefined, borderColor: isHover ? 'var(--accent)' : undefined }}
            >
              <div className="mb-2.5 flex items-center justify-between gap-1">
                {editingColId === col.id ? (
                  <form
                    className="flex flex-1 items-center gap-1"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (editingColName.trim() && editingColName.trim() !== col.name) await onRenameColumn(col.id, editingColName.trim());
                      setEditingColId(null);
                    }}
                  >
                    <input autoFocus type="text" value={editingColName} onChange={(e) => setEditingColName(e.target.value)} onBlur={() => setEditingColId(null)} className="dd-input w-full px-1.5 py-0.5 text-xs" style={{ borderColor: 'var(--accent)' }} />
                  </form>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-[13px] font-semibold">{col.name}</span>
                    <span className="tabular-nums text-[11px] dd-muted">{colTasks.length}</span>
                  </div>
                )}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button type="button" title="重命名列" onClick={() => { setEditingColId(col.id); setEditingColName(col.name); }} className="rounded p-1 opacity-50 hover:opacity-100 cursor-pointer"><Pencil size={12} /></button>
                  {listColumns.length > 1 && (
                    <button type="button" title="删除分组列" onClick={() => { if (window.confirm(`删除分组列「${col.name}」？`)) void onDeleteColumn(col.id); }} className="rounded p-1 opacity-50 hover:opacity-100 cursor-pointer"><Trash2 size={12} /></button>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {colTasks.map((task) => {
                  const isDone = task.status === 'completed';
                  const doneSubs = task.subtasks.filter((s) => s.completed).length;
                  return (
                    <div
                      key={task.id}
                      draggable
                      onDragStart={() => setDraggedId(task.id)}
                      onDragEnd={() => { setDraggedId(null); setHoverColId(null); }}
                      onClick={() => onSelectTask(task.id)}
                      className="dd-surface rounded-lg p-2.5 text-xs cursor-grab active:cursor-grabbing"
                      style={{ borderLeft: `3px solid ${PRIORITY_META[task.priority].color}`, opacity: draggedId === task.id ? 0.45 : 1 }}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); void onToggleComplete(task.id); }}
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border cursor-pointer"
                          style={{ borderColor: isDone ? 'var(--accent)' : 'var(--border-strong)', background: isDone ? 'var(--accent)' : 'transparent', color: '#fff' }}
                        >
                          {isDone && <Check size={10} strokeWidth={3} />}
                        </button>
                        <span className={`flex-1 leading-snug ${isDone ? 'line-through opacity-55' : ''}`}>{task.title}</span>
                      </div>
                      {(task.subtasks.length > 0 || task.tags.length > 0) && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] dd-muted">
                          {task.subtasks.length > 0 && <span className="inline-flex items-center gap-0.5 tabular-nums"><ListChecks size={10} />{doneSubs}/{task.subtasks.length}</span>}
                          {task.tags.slice(0, 3).map((tag) => <span key={tag} className="rounded px-1" style={{ background: 'var(--bg-hover)' }}>#{tag}</span>)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const title = (colDrafts[col.id] ?? '').trim();
                  if (!title) return;
                  await onAddTask({ listId: selectedListId, columnId: col.id, title });
                  setColDrafts((prev) => ({ ...prev, [col.id]: '' }));
                }}
                className="mt-2.5 flex gap-1.5"
              >
                <input type="text" value={colDrafts[col.id] ?? ''} onChange={(e) => setColDrafts((prev) => ({ ...prev, [col.id]: e.target.value }))} placeholder="新建任务" className="dd-input flex-1 px-2 py-1.5 text-xs" />
                <button type="submit" className="dd-btn px-2"><Plus size={13} /></button>
              </form>
            </div>
          );
        })}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newColName.trim()) return;
            await onCreateColumn(selectedListId, newColName.trim());
            setNewColName('');
          }}
          className="flex h-fit w-[240px] shrink-0 flex-col gap-2 rounded-xl border border-dashed p-3"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <span className="text-xs font-medium dd-muted">新增分组列</span>
          <input type="text" value={newColName} onChange={(e) => setNewColName(e.target.value)} placeholder="例如：待评审" className="dd-input px-2.5 py-1.5 text-xs" />
          <button type="submit" disabled={!newColName.trim()} className="dd-btn-primary py-1.5 text-xs disabled:opacity-35">添加列</button>
        </form>
      </div>
    </div>
  );
}
