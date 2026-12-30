import { formatLocalDate, type TaskList, type UserSettings } from '@ddji/core';
import { Check, ExternalLink, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { CreateTaskInput } from '../db/database.js';
import { emitDesktopTasksChanged, hideDesktopQuickAdd, showDesktopMainWindow } from '../lib/platform.js';
import { QuickAddBar } from './QuickAddBar.js';

interface QuickAddOverlayProps {
  lists: TaskList[];
  settings: UserSettings;
  onAdd: (input: CreateTaskInput) => Promise<void>;
}

/**
 * Windows Tauri 全局快捷键（Alt+Space / Ctrl+Shift+A）呼出的独立极简速记悬浮框。
 * 可通过访问 `/?mode=quick-add` 直接预览或由桌面端独立窗口加载。
 */
export function QuickAddOverlay({ lists, settings, onAdd }: QuickAddOverlayProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const todayYmd = formatLocalDate(new Date());

  useEffect(() => {
    inputRef.current?.focus();
    const onFocus = () => inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void hideDesktopQuickAdd();
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <div
      className="flex h-full w-full flex-col justify-between p-4"
      style={{ background: 'var(--bg-canvas)' }}
    >
      <div className="flex items-center justify-between pb-2">
        <div className="flex items-center gap-2">
          <div
            className="flex h-6 w-6 items-center justify-center rounded-md"
            style={{ background: 'var(--accent)', color: '#fff' }}
          >
            <Check size={13} strokeWidth={2.75} />
          </div>
          <span className="text-xs font-semibold">DD记 极速记事</span>
          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            回车保存并收起 · Esc 隐藏
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="打开主窗口"
            onClick={() => {
              void showDesktopMainWindow();
              void hideDesktopQuickAdd();
            }}
            className="rounded p-1 hover:opacity-80 cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            <ExternalLink size={13} />
          </button>
          <button
            type="button"
            title="隐藏 (Esc)"
            onClick={() => void hideDesktopQuickAdd()}
            className="rounded p-1 hover:opacity-80 cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <QuickAddBar
        lists={lists}
        defaultListId="inbox"
        defaultDueDate={todayYmd}
        voiceSettings={settings.voice}
        inputRef={inputRef}
        onAdd={async (input) => {
          await onAdd(input);
          await emitDesktopTasksChanged();
          await hideDesktopQuickAdd();
        }}
      />
    </div>
  );
}
