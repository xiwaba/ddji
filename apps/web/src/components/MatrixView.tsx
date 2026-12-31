import {
  formatChineseDateLabel,
  parseTaskInput,
  PRIORITY_META,
  QUADRANT_PRIORITY,
  type Priority,
  type QuadrantId,
  type Task,
} from '@ddji/core';
import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import type { CreateTaskInput } from '../db/database.js';

interface MatrixViewProps {
  tasks: Task[];
  onSelectTask: (id: string) => void;
  onToggleComplete: (id: string) => Promise<void>;
  onChangePriority: (taskId: string, priority: Priority) => Promise<void>;
  onQuickAdd: (input: CreateTaskInput) => Promise<void>;
}

const QUADRANTS: Array<{ id: QuadrantId; priority: Priority; title: string; subtitle: string }> = [
  { id: 'q1', priority: 3, title: '重要且紧急', subtitle: '立即处理 · P0' },
  { id: 'q2', priority: 2, title: '重要不紧急', subtitle: '计划推进 · P1' },
  { id: 'q3', priority: 1, title: '紧急不重要', subtitle: '快速委派/批处理 · P2' },
  { id: 'q4', priority: 0, title: '不重要不紧急', subtitle: '有空再做 · P3' },
];

export function MatrixView({ tasks, onSelectTask, onToggleComplete, onChangePriority, onQuickAdd }: MatrixViewProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [hoverQuad, setHoverQuad] = useState<QuadrantId | null>(null);
  const [drafts, setDrafts] = useState<Record<QuadrantId, string>>({ q1: '', q2: '', q3: '', q4: '' });
  const openTasks = tasks.filter((t) => !t.deletedAt && t.status === 'todo');

  return (
    <div className="flex h-full flex-col overflow-hidden px-3.5 py-3 md:px-6 md:py-5">
      <div className="mb-3 md:mb-4">
        <h1 className="hidden md:block text-[22px] font-semibold tracking-tight">四象限</h1>
        <p className="mt-0.5 text-xs dd-muted">拖动任务卡片即可在不同象限间切换优先级。</p>
      </div>

      <div className="grid flex-1 grid-cols-1 gap-3.5 overflow-y-auto md:grid-cols-2 md:grid-rows-2 pb-4">
        {QUADRANTS.map((q) => {
          const meta = PRIORITY_META[q.priority];
          const items = openTasks.filter((t) => t.priority === q.priority);
          const isOver = hoverQuad === q.id;
          return (
            <section
              key={q.id}
              onDragOver={(e) => { e.preventDefault(); setHoverQuad(q.id); }}
              onDragLeave={() => setHoverQuad(null)}
              onDrop={(e) => { e.preventDefault(); if (draggedId) void onChangePriority(draggedId, q.priority); setDraggedId(null); setHoverQuad(null); }}
              className="dd-card flex min-h-[220px] flex-col p-3.5 transition-colors"
              style={{ background: isOver ? 'var(--bg-active)' : undefined, borderColor: isOver ? meta.color : undefined }}
            >
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: meta.color }} />
                  <h2 className="text-[13.5px] font-semibold">{q.title}</h2>
                  <span className="text-[11px] dd-muted">{q.subtitle}</span>
                </div>
                <span className="tabular-nums text-xs dd-muted">{items.length}</span>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                {items.map((task) => (
                  <div
                    key={task.id}
                    draggable
                    onDragStart={() => setDraggedId(task.id)}
                    onDragEnd={() => { setDraggedId(null); setHoverQuad(null); }}
                    onClick={() => onSelectTask(task.id)}
                    className="dd-surface flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs cursor-grab active:cursor-grabbing"
                    style={{ opacity: draggedId === task.id ? 0.45 : 1 }}
                  >
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); void onToggleComplete(task.id); }}
                      aria-label="完成任务"
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded border cursor-pointer"
                      style={{ borderColor: meta.color }}
                    >
                      <Check size={10} className="opacity-0 hover:opacity-50" />
                    </button>
                    <span className="flex-1 truncate">{task.title}</span>
                    {task.dueDate && <span className="shrink-0 tabular-nums text-[10px] dd-muted">{formatChineseDateLabel(task.dueDate)}</span>}
                  </div>
                ))}
                {items.length === 0 && <div className="py-6 text-center text-[11px] dd-muted">暂无任务，拖入或下方快速添加</div>}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const raw = drafts[q.id].trim();
                  if (!raw) return;
                  const p = parseTaskInput(raw);
                  await onQuickAdd({
                    listId: 'inbox', title: p.title, priority: p.priority ?? QUADRANT_PRIORITY[q.id],
                    dueDate: p.dueDate, dueTime: p.dueTime, startDate: p.dueDate, startTime: p.startTime,
                    durationMinutes: p.durationMinutes, allDay: p.allDay, repeat: p.repeat, tags: p.tags,
                  });
                  setDrafts((prev) => ({ ...prev, [q.id]: '' }));
                }}
                className="mt-2.5 flex gap-1.5"
              >
                <input
                  type="text"
                  value={drafts[q.id]}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder={`添加到「${q.title}」`}
                  className="dd-input flex-1 px-2.5 py-1.5 text-xs"
                />
                <button type="submit" aria-label="添加" className="dd-btn px-2 py-1.5"><Plus size={13} /></button>
              </form>
            </section>
          );
        })}
      </div>
    </div>
  );
}
