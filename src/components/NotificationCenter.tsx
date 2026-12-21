import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Bell, CheckCircle2, Info, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export type AppNotificationType = 'success' | 'info' | 'warning' | 'error';

export interface AppNotificationItem {
  id: string;
  title: string;
  message?: string;
  type: AppNotificationType;
  createdAt: string;
  read: boolean;
}

const NOTIFY_EVENT = 'sosta-app-notify';
const STORAGE_KEY = 'sosta_notifications_v1';

export function isUserInactive(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState !== 'visible' || !document.hasFocus();
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission !== 'default') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function notifyTaskCompletedWhenAway(params: {
  title: string;
  body?: string;
  tag?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (!isUserInactive()) return false;
  if (Notification.permission !== 'granted') return false;

  const options: NotificationOptions = {
    body: params.body || 'Your task is complete.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag || 'sosta-task-complete',
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall back to standard Notification constructor below
  }

  try {
    const n = new Notification(params.title, options);
    n.onclick = () => {
      try {
        window.focus();
        n.close();
      } catch {
        // Ignore
      }
    };
    return true;
  } catch {
    return false;
  }
}

export function notifyUser(params: {
  title: string;
  message?: string;
  type?: AppNotificationType;
  systemWhenAway?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  const item: AppNotificationItem = {
    id: `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: params.title,
    message: params.message,
    type: params.type || 'info',
    createdAt: new Date().toISOString(),
    read: false,
  };
  window.dispatchEvent(new CustomEvent<AppNotificationItem>(NOTIFY_EVENT, { detail: item }));
  if (params.systemWhenAway) {
    void notifyTaskCompletedWhenAway({
      title: params.title,
      body: params.message,
    });
  }
}

function loadSavedNotifications(): AppNotificationItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AppNotificationItem[];
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

export const NotificationToastContainer: React.FC = () => {
  const [toasts, setToasts] = useState<AppNotificationItem[]>([]);

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<AppNotificationItem>;
      const item = custom.detail;
      if (!item) return;
      setToasts((prev) => [...prev.slice(-3), item]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== item.id));
      }, 4200);
    };
    window.addEventListener(NOTIFY_EVENT, handler);
    return () => window.removeEventListener(NOTIFY_EVENT, handler);
  }, []);

  return (
    <div className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-[#E5E5E5] dark:border-[#2F3340] bg-white dark:bg-[#1A1D24] p-3 shadow-xl text-xs"
          >
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            ) : t.type === 'error' || t.type === 'warning' ? (
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[#0D0D0D] dark:text-white">{t.title}</div>
              {t.message && (
                <div className="text-[11px] text-[#6B7280] dark:text-zinc-400 mt-0.5 line-clamp-2">
                  {t.message}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

export const NotificationBell: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotificationItem[]>(() =>
    typeof window !== 'undefined' ? loadSavedNotifications() : []
  );
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<AppNotificationItem>;
      if (!custom.detail) return;
      setItems((prev) => {
        const next = [custom.detail, ...prev].slice(0, 30);
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota
        }
        return next;
      });
    };
    window.addEventListener(NOTIFY_EVENT, handler);
    return () => window.removeEventListener(NOTIFY_EVENT, handler);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const unreadCount = items.filter((i) => !i.read).length;

  const markAllRead = () => {
    setItems((prev) => {
      const next = prev.map((i) => ({ ...i, read: true }));
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const clearAll = () => {
    setItems([]);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          if (!open && unreadCount > 0) markAllRead();
        }}
        aria-label="Notifications"
        title="Notifications"
        className="relative w-8 h-8 rounded-full border border-[#E5E5E5] dark:border-[#3A3A3A] inline-flex items-center justify-center text-[#5C5C5C] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors"
      >
        <Bell className="w-3.5 h-3.5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-500 text-neutral-950 text-[9px] font-bold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 rounded-2xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-white dark:bg-[#232323] shadow-2xl p-2 z-50">
          <div className="flex items-center justify-between px-2 py-1.5 border-b border-[#E5E5E5] dark:border-[#333333]">
            <span className="text-xs font-semibold text-[#0D0D0D] dark:text-white">
              Notifications
            </span>
            {items.length > 0 && (
              <button
                type="button"
                onClick={clearAll}
                className="text-[11px] text-zinc-400 hover:text-red-400 inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            )}
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-[#F0F0F0] dark:divide-[#2E2E2E]">
            {items.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-400">
                No notifications yet
              </div>
            ) : (
              items.map((n) => (
                <div key={n.id} className="px-2 py-2 text-xs">
                  <div className="font-medium text-[#0D0D0D] dark:text-zinc-100">{n.title}</div>
                  {n.message && (
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {n.message}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
