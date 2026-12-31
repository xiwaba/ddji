import type { Task, TaskList } from '@ddji/core';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useMemo } from 'react';

interface TrashViewProps {
  tasks: Task[];
  lists: TaskList[];
  onRestore: (id: string) => Promise<void>;
  onPermanentDelete: (id: string) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
}

export function TrashView({ tasks, lists, onRestore, onPermanentDelete, onEmptyTrash }: TrashViewProps) {
  const deletedTasks = useMemo(
    () => tasks.filter((t) => Boolean(t.deletedAt)).sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '')),
    [tasks],
  );
  const listMap = useMemo(() => new Map(lists.map((l) => [l.id, l.name])), [lists]);

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col px-6 py-6 overflow-y-auto">
      <div className="mb-5 flex items-end justify-between gap-2">
        <div>
          <h1 className="hidden md:block text-[22px] font-semibold tracking-tight">垃圾桶</h1>
          <p className="mt-0.5 text-xs dd-muted">已删除的任务可随时恢复到原清单，或彻底清除释放本地空间。</p>
        </div>
        {deletedTasks.length > 0 && (
          <button
            type="button"
            onClick={() => { if (window.confirm(`彻底清空垃圾桶中的 ${deletedTasks.length} 条任务？此操作不可撤销。`)) void onEmptyTrash(); }}
            className="dd-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            style={{ color: 'var(--danger)' }}
          >
            <Trash2 size={13} />清空垃圾桶
          </button>
        )}
      </div>

      {deletedTasks.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center text-sm dd-muted" style={{ borderColor: 'var(--border-strong)' }}>
          垃圾桶为空。
        </div>
      ) : (
        <div className="space-y-1.5">
          {deletedTasks.map((t) => (
            <div key={t.id} className="dd-surface flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] line-through opacity-70">{t.title}</div>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] dd-muted">
                  <span>原清单：{listMap.get(t.listId) ?? '收集箱'}</span>
                  {t.deletedAt && <span>删除于 {new Date(t.deletedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</span>}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button type="button" onClick={() => void onRestore(t.id)} className="dd-btn inline-flex items-center gap-1 px-2.5 py-1">
                  <RotateCcw size={12} />恢复
                </button>
                <button type="button" onClick={() => void onPermanentDelete(t.id)} title="彻底删除" className="dd-btn p-1.5" style={{ color: 'var(--danger)' }}>
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
