import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'N', desc: '聚焦智能速记输入框' },
  { keys: 'Ctrl + K', desc: '聚焦全局搜索' },
  { keys: 'J / ↓', desc: '选中下一条任务' },
  { keys: 'K / ↑', desc: '选中上一条任务' },
  { keys: 'X / Space', desc: '切换当前选中任务完成状态' },
  { keys: 'Delete', desc: '删除当前选中任务（支持撤销）' },
  { keys: '1 / 2 / 3', desc: '切换 收集箱 / 今天 / 未来 7 天' },
  { keys: '4 / 5 / 6 / 7', desc: '切换 日历 / 四象限 / 看板 / 番茄专注' },
  { keys: 'Esc', desc: '关闭任务详情、弹窗或抽屉' },
  { keys: '?', desc: '打开 / 关闭本快捷键指南' },
  { keys: 'Alt + Space', desc: 'Windows 桌面端全局呼出速记悬浮框（备选 Ctrl+Shift+A）' },
];

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border p-5 shadow-xl"
        style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard size={16} style={{ color: 'var(--accent)' }} />
            全键盘流快捷键
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭快捷键指南"
            className="rounded-md p-1 hover:opacity-80 cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="space-y-2 text-xs">
          {SHORTCUTS.map((item) => (
            <div
              key={item.keys}
              className="flex items-center justify-between gap-4 border-b pb-1.5 last:border-b-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--ink-secondary)' }}>{item.desc}</span>
              <kbd
                className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums"
                style={{
                  background: 'var(--bg-panel)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
