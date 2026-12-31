/**
 * DD记（ddji）核心领域模型
 * 优先级约定（降序）：3=P0(高/重要且紧急), 2=P1(中/重要不紧急), 1=P2(低/紧急不重要), 0=P3(无)
 */
export type Priority = 0 | 1 | 2 | 3;
export type TaskStatus = 'todo' | 'completed';
export type QuadrantId = 'q1' | 'q2' | 'q3' | 'q4';
export type RepeatFrequency = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';
export type ThemeMode = 'light' | 'dark' | 'system';
export type VoiceProvider = 'siliconflow' | 'workers_ai' | 'openai_compatible' | 'browser';
export type WebhookChannel = 'wecom' | 'feishu' | 'telegram' | 'bark' | 'email';
export type SyncEntityType = 'lists' | 'columns' | 'tasks' | 'focusSessions' | 'icsSubscriptions';

interface BaseEntity {
  id: string;
  userId?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface RepeatRule {
  frequency: RepeatFrequency;
  interval?: number;
  /** 0 = 周日, 1 = 周一, ..., 6 = 周六 */
  daysOfWeek?: number[];
  dayOfMonth?: number;
  endDate?: string | null;
  /** 'due' 按原到期日顺延（默认）；'completed' 按实际完成日顺延 */
  from?: 'due' | 'completed';
}

export interface Subtask { id: string; title: string; completed: boolean; sortOrder: number }

export interface Task extends BaseEntity {
  listId: string;
  columnId?: string | null;
  title: string;
  notes: string;
  priority: Priority;
  status: TaskStatus;
  dueDate?: string | null;
  dueTime?: string | null;
  startDate?: string | null;
  startTime?: string | null;
  durationMinutes?: number | null;
  allDay: boolean;
  repeat?: RepeatRule | null;
  tags: string[];
  subtasks: Subtask[];
  /** 到期前多少分钟提醒（0 = 准点） */
  reminderOffsetMinutes?: number | null;
  pinned?: boolean;
  sortOrder: number;
  completedAt?: string | null;
}

export interface TaskList extends BaseEntity {
  name: string;
  color: string;
  icon?: string | null;
  kind: 'inbox' | 'custom';
  viewMode: 'list' | 'kanban';
  sortOrder: number;
}

export interface KanbanColumn extends BaseEntity {
  listId: string;
  name: string;
  color?: string | null;
  sortOrder: number;
}

export interface FocusSession extends BaseEntity {
  taskId?: string | null;
  mode: 'pomodoro' | 'stopwatch';
  targetMinutes: number;
  durationSeconds: number;
  startedAt: string;
  endedAt: string;
  completed: boolean;
  note?: string;
}

export interface IcsSubscription extends BaseEntity {
  name: string;
  url: string;
  color: string;
  enabled: boolean;
  lastSyncedAt?: string | null;
}

export interface IcsEvent {
  uid: string;
  subscriptionId?: string;
  title: string;
  description?: string;
  location?: string;
  startDate: string;
  startTime?: string | null;
  endDate?: string | null;
  endTime?: string | null;
  allDay: boolean;
  color?: string;
}

export interface ModuleToggles { calendar: boolean; matrix: boolean; kanban: boolean; focus: boolean }
export interface VoiceSettings { provider: VoiceProvider; endpoint: string; model: string; autoSubmit: boolean }
export interface WebhookConfig { enabled: boolean; channel: WebhookChannel; endpoint?: string; secret?: string; chatId?: string; email?: string }

export interface UserSettings {
  theme: ThemeMode;
  modules: ModuleToggles;
  pomodoroMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  weekdayStart: 0 | 1;
  showLunar: boolean;
  showHolidays: boolean;
  browserNotifications: boolean;
  voice?: VoiceSettings;
  updatedAt: string;
}

export interface SyncChangesPayload {
  lists?: TaskList[];
  columns?: KanbanColumn[];
  tasks?: Task[];
  focusSessions?: FocusSession[];
  icsSubscriptions?: IcsSubscription[];
  settings?: UserSettings | null;
}

export interface SyncPullResponse { changes: SyncChangesPayload; nextCursor: string; hasMore: boolean; serverTime: string }
export interface SyncPushRequest { changes: SyncChangesPayload }
export interface SyncPushResultBucket { accepted: string[]; rejected: string[] }
export interface SyncPushResponse { results: Record<SyncEntityType, SyncPushResultBucket>; settingsAccepted: boolean; serverTime: string }
export interface AuthUser { id: string; email: string; displayName: string; createdAt: string }
export interface AuthResponse { user: AuthUser; accessToken: string; refreshToken: string; expiresIn: number }

export interface BackupSnapshot {
  app: 'ddji';
  schemaVersion: 1;
  exportedAt: string;
  lists: TaskList[];
  columns: KanbanColumn[];
  tasks: Task[];
  focusSessions: FocusSession[];
  icsSubscriptions: IcsSubscription[];
  settings: UserSettings;
}

export const PRIORITY_META: Record<
  Priority,
  { label: string; shortLabel: string; quadrant: QuadrantId; quadrantLabel: string; color: string }
> = {
  3: { label: '高 (P0)', shortLabel: 'P0', quadrant: 'q1', quadrantLabel: '重要且紧急', color: '#DC2626' },
  2: { label: '中 (P1)', shortLabel: 'P1', quadrant: 'q2', quadrantLabel: '重要不紧急', color: '#D97706' },
  1: { label: '低 (P2)', shortLabel: 'P2', quadrant: 'q3', quadrantLabel: '紧急不重要', color: '#2563EB' },
  0: { label: '无 (P3)', shortLabel: 'P3', quadrant: 'q4', quadrantLabel: '不重要不紧急', color: '#94A3B8' },
};

export const QUADRANT_PRIORITY: Record<QuadrantId, Priority> = { q1: 3, q2: 2, q3: 1, q4: 0 };

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  provider: 'siliconflow',
  endpoint: 'https://api.siliconflow.cn/v1/audio/transcriptions',
  model: 'FunAudioLLM/SenseVoiceSmall',
  autoSubmit: false,
};

export function createDefaultSettings(now = new Date().toISOString()): UserSettings {
  return {
    theme: 'system',
    modules: { calendar: true, matrix: true, kanban: true, focus: true },
    pomodoroMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    weekdayStart: 1,
    showLunar: true,
    showHolidays: true,
    browserNotifications: false,
    voice: { ...DEFAULT_VOICE_SETTINGS },
    updatedAt: now,
  };
}
