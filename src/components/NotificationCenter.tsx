import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, CheckCheck, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAdminAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  fetchAdminNotifications,
  fetchCitizenNotifications,
  markAdminNotificationRead,
  markCitizenNotificationRead,
} from '../services/api';
import type { NotificationRecord } from '../types/complaint';

export function NotificationCenter() {
  const { t } = useTranslation();
  const { formatDate } = useLanguage();
  const { token, citizenToken, citizenProfile, trackedComplaintId } = useAdminAuth();

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isAdminMode = Boolean(token);
  const hasCitizenScope = Boolean(citizenToken || trackedComplaintId);

  const loadNotifications = useCallback(async () => {
    try {
      if (isAdminMode && token) {
        const res = await fetchAdminNotifications(token, { channel: 'IN_APP' });
        const adminOnly = res.notifications.filter((n) => n.recipientRole === 'ADMIN');
        setItems(adminOnly.slice(0, 15));
        setUnreadCount(res.unreadAdminCount);
      } else if (hasCitizenScope) {
        const res = await fetchCitizenNotifications({
          citizenToken,
          complaintId: trackedComplaintId || undefined,
        });
        setItems(res.notifications.slice(0, 15));
        setUnreadCount(res.unreadCount);
      } else {
        setItems([]);
        setUnreadCount(0);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [isAdminMode, token, hasCitizenScope, citizenToken, trackedComplaintId]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  // Real-time WebSocket stream for instant notification updates
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isAdminMode && !hasCitizenScope) return;

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const path = isAdminMode ? '/ws/admin' : '/ws/citizen';
    const ws = new WebSocket(`${wsProto}//${window.location.host}${path}`);

    ws.onopen = () => {
      if (isAdminMode && token) {
        ws.send(JSON.stringify({ type: 'auth', token }));
      } else {
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            token: citizenToken || undefined,
            complaintId: trackedComplaintId || undefined,
          })
        );
      }
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as { type?: string };
        if (msg.type === 'admin:alert' || msg.type === 'citizen:notification') {
          void loadNotifications();
        }
      } catch {
        // Ignore malformed messages
      }
    };

    return () => {
      ws.close();
    };
  }, [isAdminMode, token, hasCitizenScope, citizenToken, trackedComplaintId, loadNotifications]);

  useEffect(() => {
    const onMouseDown = (evt: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(evt.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleMarkRead = async (id: number) => {
    try {
      if (isAdminMode && token) {
        await markAdminNotificationRead(token, id);
      } else {
        await markCitizenNotificationRead(id, {
          citizenToken,
          complaintId: trackedComplaintId || undefined,
        });
      }
      setItems((prev) => prev.map((n) => (n.notificationId === id ? { ...n, readStatus: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Ignore error
    }
  };

  const handleMarkAllAdminRead = async () => {
    if (!isAdminMode || !token) return;
    try {
      await markAdminNotificationRead(token, 'all');
      setItems((prev) => prev.map((n) => ({ ...n, readStatus: true })));
      setUnreadCount(0);
    } catch {
      // Ignore error
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => !prev);
          if (!open) void loadNotifications();
        }}
        aria-label={t('notifications.bellLabel')}
        aria-expanded={open}
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-[#172B3A] dark:text-[#F1F5F9] transition-colors shrink-0 cursor-pointer"
      >
        <Bell className="w-4 h-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#F4A340] text-[#172B3A] text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DCE5EC] dark:border-[#283A4B] flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[#172B3A] dark:text-[#F1F5F9]">
                {isAdminMode
                  ? t('notifications.adminCenterTitle')
                  : citizenProfile
                    ? `${t('notifications.citizenCenterTitle')} · ${citizenProfile.citizenCode}`
                    : t('notifications.citizenCenterTitle')}
              </p>
              <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
                {unreadCount > 0
                  ? t('notifications.unreadCount', { count: unreadCount })
                  : t('notifications.allCaughtUp')}
              </p>
            </div>
            {isAdminMode && unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllAdminRead}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#168C83] dark:text-[#2DD4BF] hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('notifications.markAllRead')}</span>
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[#DCE5EC] dark:divide-[#283A4B]">
            {items.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#526170] dark:text-[#94A3B8]">
                {!isAdminMode && !hasCitizenScope
                  ? t('notifications.trackPrompt')
                  : t('notifications.empty')}
              </div>
            ) : (
              items.map((item) => (
                <div
                  key={item.notificationId}
                  className={`px-4 py-3 text-xs transition-colors ${
                    item.readStatus
                      ? 'bg-white dark:bg-[#162330]'
                      : 'bg-[#F4F7FA] dark:bg-[#1D2D3D]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] leading-snug">
                      {item.subject || item.notificationType}
                    </p>
                    {!item.readStatus && (
                      <button
                        type="button"
                        onClick={() => void handleMarkRead(item.notificationId)}
                        title={t('notifications.markRead')}
                        className="text-[#168C83] dark:text-[#2DD4BF] hover:opacity-80 shrink-0 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                    {item.message}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#526170] dark:text-[#94A3B8]">
                    <span className="tabular-nums">
                      {formatDate(item.createdAt, {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {item.complaintId && (
                      <Link
                        to={isAdminMode ? '/admin' : `/track?id=${encodeURIComponent(item.complaintId)}`}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#168C83] dark:text-[#2DD4BF] hover:underline"
                      >
                        <span>{item.complaintId}</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
