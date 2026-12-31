import {
  createId,
  formatRepeatRuleLabel,
  PRIORITY_META,
  type KanbanColumn,
  type Priority,
  type RepeatFrequency,
  type Task,
  type TaskList,
} from '@ddji/core';
import { Bell, Check, Copy, GripVertical, Pin, Plus, Repeat, Timer, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { MarkdownPreview } from '../lib/markdown.js';

interface TaskInspectorProps {
  task: Task;
  lists: TaskList[];
  columns: KanbanColumn[];
  onClose: () => void;
  onUpdate: (id: string, patch: Partial<Omit<Task, 'id' | 'createdAt'>>) => Promise<void>;
  onToggleComplete: (id: string) => Promise<void>;
  onDuplicate?: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onStartFocus?: (taskId: string) => void;
}

const PRIORITIES: Priority[] = [3, 2, 1, 0];

export function TaskInspector({
  task, lists, columns, onClose, onUpdate, onToggleComplete, onDuplicate, onDelete, onStartFocus,
}: TaskInspectorProps) {
  const [newSubtask, setNewSubtask] = useState('');
  const [newTag, setNewTag] = useState('');
  const [noteTab, setNoteTab] = useState<'edit' | 'preview'>(task.notes ? 'preview' : 'edit');
  const [dragSubId, setDragSubId] = useState<string | null>(null);

  const activeLists = lists.filter((l) => !l.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder);
  const listColumns = columns.filter((c) => !c.deletedAt && c.listId === task.listId).sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <aside className="flex h-full w-full sm:w-[360px] xl:w-[336px] shrink-0 flex-col border-l dd-divider" style={{ background: 'var(--bg-panel)' }}>
      <div className="flex items-center justify-between border-b dd-divider px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onToggleComplete(task.id)}
            title="切换完成状态"
            className="flex h-5 w-5 items-center justify-center rounded-md border cursor-pointer"
            style={{
              borderColor: task.status === 'completed' ? 'var(--accent)' : PRIORITY_META[task.priority].color,
              background: task.status === 'completed' ? 'var(--accent)' : 'transparent',
              color: '#fff',
            }}
          >
            {task.status === 'completed' && <Check size={12} strokeWidth={3} />}
          </button>
          <span className="text-xs font-medium dd-muted">{task.status === 'completed' ? '已完成' : '任务详情'}</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void onUpdate(task.id, { pinned: !task.pinned })}
            title={task.pinned ? '取消置顶' : '置顶任务'}
            aria-label={task.pinned ? '取消置顶' : '置顶任务'}
            className="rounded-md p-1.5 hover:opacity-80 cursor-pointer"
            style={{ color: task.pinned ? 'var(--accent)' : 'var(--ink-muted)', background: task.pinned ? 'var(--bg-active)' : 'transparent' }}
          >
            <Pin size={14} />
          </button>
          {onDuplicate && (
            <button type="button" onClick={() => void onDuplicate(task.id)} title="复制任务" aria-label="复制任务" className="rounded-md p-1.5 hover:opacity-80 cursor-pointer dd-muted">
              <Copy size={14} />
            </button>
          )}
          {onStartFocus && (
            <button type="button" onClick={() => onStartFocus(task.id)} title="绑定此任务开始番茄专注" className="rounded-md p-1.5 hover:opacity-80 cursor-pointer dd-muted">
              <Timer size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={() => { void onDelete(task.id); onClose(); }}
            title="删除任务"
            className="rounded-md p-1.5 hover:opacity-80 cursor-pointer"
            style={{ color: 'var(--danger)' }}
          >
            <Trash2 size={15} />
          </button>
          <button type="button" onClick={onClose} title="关闭详情 (Esc)" className="rounded-md p-1.5 hover:opacity-80 cursor-pointer dd-muted">
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <input
          type="text"
          value={task.title}
          onChange={(e) => void onUpdate(task.id, { title: e.target.value })}
          className="w-full bg-transparent text-[15px] font-semibold outline-none"
        />

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="dd-muted">清单</span>
            <select
              value={task.listId}
              onChange={(e) => void onUpdate(task.id, { listId: e.target.value, columnId: null })}
              className="dd-input w-full px-2 py-1.5"
            >
              {activeLists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          {listColumns.length > 0 && (
            <label className="space-y-1">
              <span className="dd-muted">看板列</span>
              <select
                value={task.columnId ?? ''}
                onChange={(e) => void onUpdate(task.id, { columnId: e.target.value || null })}
                className="dd-input w-full px-2 py-1.5"
              >
                <option value="">未分组</option>
                {listColumns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
        </div>

        <div className="space-y-1.5">
          <span className="text-xs dd-muted">优先级</span>
          <div className="grid grid-cols-4 gap-1.5">
            {PRIORITIES.map((p) => {
              const active = task.priority === p;
              const meta = PRIORITY_META[p];
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => void onUpdate(task.id, { priority: p })}
                  className="dd-btn py-1.5 text-xs font-medium"
                  style={{
                    borderColor: active ? meta.color : 'var(--border-subtle)',
                    background: active ? `color-mix(in srgb, ${meta.color} 14%, transparent)` : 'var(--bg-canvas)',
                    color: active ? meta.color : 'var(--ink-secondary)',
                  }}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="dd-muted">截止日期</span>
              <input
                type="date"
                value={task.dueDate ?? ''}
                onChange={(e) => void onUpdate(task.id, { dueDate: e.target.value || null, startDate: e.target.value || null })}
                className="dd-input w-full px-2 py-1.5 tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="dd-muted">时间</span>
              <input
                type="time"
                value={task.dueTime ?? ''}
                onChange={(e) => { const v = e.target.value || null; void onUpdate(task.id, { dueTime: v, startTime: v, allDay: !v }); }}
                className="dd-input w-full px-2 py-1.5 tabular-nums"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="inline-flex items-center gap-1 dd-muted"><Repeat size={11} /> 重复规则</span>
              <select
                value={task.repeat?.frequency ?? ''}
                onChange={(e) => { const f = e.target.value as RepeatFrequency | ''; void onUpdate(task.id, { repeat: f ? { frequency: f, interval: 1 } : null }); }}
                className="dd-input w-full px-2 py-1.5"
              >
                <option value="">不重复</option>
                <option value="daily">每天</option>
                <option value="weekdays">每个工作日</option>
                <option value="weekly">每周</option>
                <option value="monthly">每月</option>
                <option value="yearly">每年</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="inline-flex items-center gap-1 dd-muted"><Bell size={11} /> 提醒时间</span>
              <select
                value={task.reminderOffsetMinutes ?? ''}
                onChange={(e) => void onUpdate(task.id, { reminderOffsetMinutes: e.target.value === '' ? null : Number(e.target.value) })}
                className="dd-input w-full px-2 py-1.5"
              >
                <option value="">不提醒</option>
                <option value="0">准点提醒</option>
                <option value="10">提前 10 分钟</option>
                <option value="30">提前 30 分钟</option>
                <option value="60">提前 1 小时</option>
                <option value="1440">提前 1 天</option>
              </select>
            </label>
          </div>

          {task.repeat && (
            <div className="space-y-1.5">
              {task.repeat.frequency === 'weekly' && (
                <div className="flex items-center gap-1">
                  {([1, 2, 3, 4, 5, 6, 0] as const).map((wd) => {
                    const labels = ['日', '一', '二', '三', '四', '五', '六'];
                    const days = task.repeat?.daysOfWeek ?? [];
                    const on = days.includes(wd);
                    return (
                      <button
                        key={wd}
                        type="button"
                        onClick={() => {
                          const nextDays = on ? days.filter((d) => d !== wd) : [...days, wd].sort((a, b) => a - b);
                          void onUpdate(task.id, { repeat: { ...task.repeat!, daysOfWeek: nextDays.length ? nextDays : undefined } });
                        }}
                        className="dd-btn h-6 flex-1 text-[11px] font-medium"
                        style={{
                          borderColor: on ? 'var(--accent)' : undefined,
                          background: on ? 'var(--bg-active)' : undefined,
                          color: on ? 'var(--accent-ink)' : 'var(--ink-muted)',
                        }}
                      >
                        {labels[wd]}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="dd-muted">推算基准：</span>
                {([['due', '按原到期日'], ['completed', '按完成日期']] as const).map(([mode, lbl]) => {
                  const active = (task.repeat?.from ?? 'due') === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void onUpdate(task.id, { repeat: { ...task.repeat!, from: mode } })}
                      className="dd-btn px-2 py-0.5"
                      style={{ borderColor: active ? 'var(--accent)' : undefined, background: active ? 'var(--bg-active)' : undefined, color: active ? 'var(--accent-ink)' : 'var(--ink-muted)' }}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--accent-ink)' }}>
                当前重复：{formatRepeatRuleLabel(task.repeat)}（勾选完成后自动生成下次任务）
              </div>
            </div>
          )}

          {!task.allDay && (
            <label className="block space-y-1">
              <span className="dd-muted">时间块时长（分钟）</span>
              <input
                type="number" min={15} max={480} step={15}
                value={task.durationMinutes ?? 60}
                onChange={(e) => void onUpdate(task.id, { durationMinutes: Math.max(15, Number(e.target.value) || 60) })}
                className="dd-input w-full px-2 py-1.5 tabular-nums"
              />
            </label>
          )}
        </div>

        <div className="space-y-1.5">
          <span className="text-xs dd-muted">标签</span>
          <div className="flex flex-wrap gap-1.5">
            {task.tags.map((tag) => (
              <span key={tag} className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs" style={{ background: 'var(--bg-hover)' }}>
                #{tag}
                <button type="button" onClick={() => void onUpdate(task.id, { tags: task.tags.filter((t) => t !== tag) })} className="opacity-60 hover:opacity-100 cursor-pointer"><X size={11} /></button>
              </span>
            ))}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const tag = newTag.trim().replace(/^#/, '');
              if (tag && !task.tags.includes(tag)) await onUpdate(task.id, { tags: [...task.tags, tag] });
              setNewTag('');
            }}
            className="flex gap-1.5"
          >
            <input type="text" value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="输入标签回车" className="dd-input flex-1 px-2 py-1 text-xs" />
            <button type="submit" className="dd-btn px-2.5 py-1 text-xs">添加</button>
          </form>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs dd-muted">
            <span>子任务 / 检查项</span>
            {task.subtasks.length > 0 && <span className="tabular-nums">{task.subtasks.filter((s) => s.completed).length}/{task.subtasks.length}</span>}
          </div>
          <div className="space-y-1">
            {task.subtasks.map((sub) => (
              <div
                key={sub.id}
                draggable
                onDragStart={() => setDragSubId(sub.id)}
                onDragOver={(e) => { if (dragSubId && dragSubId !== sub.id) e.preventDefault(); }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!dragSubId || dragSubId === sub.id) return;
                  const fromIdx = task.subtasks.findIndex((s) => s.id === dragSubId);
                  const toIdx = task.subtasks.findIndex((s) => s.id === sub.id);
                  if (fromIdx !== -1 && toIdx !== -1) {
                    const next = [...task.subtasks];
                    const [moved] = next.splice(fromIdx, 1);
                    next.splice(toIdx, 0, moved);
                    void onUpdate(task.id, { subtasks: next.map((s, idx) => ({ ...s, sortOrder: idx })) });
                  }
                  setDragSubId(null);
                }}
                onDragEnd={() => setDragSubId(null)}
                className="group flex items-center gap-1.5 rounded-lg px-2 py-1"
                style={{ background: 'var(--bg-canvas)', opacity: dragSubId === sub.id ? 0.45 : 1 }}
              >
                <GripVertical size={12} className="shrink-0 opacity-35 group-hover:opacity-80 cursor-grab" />
                <button
                  type="button"
                  onClick={() => void onUpdate(task.id, { subtasks: task.subtasks.map((s) => (s.id === sub.id ? { ...s, completed: !s.completed } : s)) })}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded border cursor-pointer"
                  style={{ borderColor: sub.completed ? 'var(--accent)' : 'var(--border-strong)', background: sub.completed ? 'var(--accent)' : 'transparent', color: '#fff' }}
                >
                  {sub.completed && <Check size={10} strokeWidth={3} />}
                </button>
                <span className={`flex-1 text-xs ${sub.completed ? 'line-through opacity-55' : ''}`}>{sub.title}</span>
                <button type="button" onClick={() => void onUpdate(task.id, { subtasks: task.subtasks.filter((s) => s.id !== sub.id) })} className="hidden opacity-60 hover:opacity-100 group-hover:block cursor-pointer"><X size={12} /></button>
              </div>
            ))}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newSubtask.trim()) return;
              await onUpdate(task.id, { subtasks: [...task.subtasks, { id: createId(), title: newSubtask.trim(), completed: false, sortOrder: task.subtasks.length }] });
              setNewSubtask('');
            }}
            className="flex gap-1.5"
          >
            <input type="text" value={newSubtask} onChange={(e) => setNewSubtask(e.target.value)} placeholder="新增子任务" className="dd-input flex-1 px-2 py-1 text-xs" />
            <button type="submit" className="dd-btn px-2 py-1 text-xs"><Plus size={13} /></button>
          </form>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="dd-muted">Markdown 备注</span>
            <div className="flex rounded-md border dd-divider overflow-hidden">
              {(['edit', 'preview'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setNoteTab(t)}
                  className="px-2 py-0.5 text-[11px] cursor-pointer"
                  style={{ background: noteTab === t ? 'var(--bg-active)' : 'transparent', color: noteTab === t ? 'var(--accent-ink)' : 'var(--ink-muted)' }}
                >
                  {t === 'edit' ? '编辑' : '预览'}
                </button>
              ))}
            </div>
          </div>
          {noteTab === 'edit' ? (
            <textarea
              rows={5}
              value={task.notes}
              onChange={(e) => void onUpdate(task.id, { notes: e.target.value })}
              placeholder="支持 # 标题、**加粗**、`代码`、- [ ] 检查项"
              className="dd-input w-full resize-y p-2.5 text-xs leading-relaxed"
            />
          ) : (
            <div className="dd-surface min-h-[84px] rounded-lg p-2.5"><MarkdownPreview content={task.notes} /></div>
          )}
        </div>
      </div>
    </aside>
  );
}
