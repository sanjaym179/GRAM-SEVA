import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import {
  fetchAdminAuditLogs,
  fetchAdminNotifications,
  retryAdminNotification,
} from '../services/api';
import type {
  AdminAuditLogItem,
  NotificationRecord,
  ProviderConfigStatus,
} from '../types/complaint';

interface AdminNotificationsPanelProps {
  token: string;
}

const FILTER_CLASS =
  'px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30';

export function AdminNotificationsPanel({ token }: AdminNotificationsPanelProps) {
  const { t } = useTranslation();
  const { formatDate } = useLanguage();

  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogItem[]>([]);
  const [configStatus, setConfigStatus] = useState<ProviderConfigStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<number | null>(null);

  const [channelFilter, setChannelFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [complaintIdFilter, setComplaintIdFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [activeSubTab, setActiveSubTab] = useState<'deliveries' | 'audit'>('deliveries');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [notifRes, auditRes] = await Promise.all([
        fetchAdminNotifications(token, {
          channel: channelFilter,
          deliveryStatus: statusFilter,
          complaintId: complaintIdFilter,
          dateFrom,
          dateTo,
        }),
        fetchAdminAuditLogs(token),
      ]);
      setNotifications(notifRes.notifications);
      setConfigStatus(notifRes.configStatus);
      setAuditLogs(auditRes.logs);
    } catch {
      // Handled gracefully
    } finally {
      setLoading(false);
    }
  }, [token, channelFilter, statusFilter, complaintIdFilter, dateFrom, dateTo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRetry = async (id: number) => {
    setRetryingId(id);
    try {
      await retryAdminNotification(token, id);
      await loadData();
    } finally {
      setRetryingId(null);
    }
  };

  const statusTone = (status: string) => {
    if (status === 'SENT' || status === 'DELIVERED') {
      return 'text-[#16A34A] dark:text-[#34D399]';
    }
    if (status === 'FAILED') {
      return 'text-[#DC2626] dark:text-[#F87171]';
    }
    return 'text-[#A87010] dark:text-[#FBBF24]';
  };

  return (
    <section
      aria-labelledby="notifications-panel-heading"
      className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 sm:p-6 space-y-5 transition-colors"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2
            id="notifications-panel-heading"
            className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2"
          >
            <BellRing className="w-5 h-5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            <span>{t('notifications.adminPanelTitle')}</span>
          </h2>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('notifications.adminPanelSubtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('deliveries')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              activeSubTab === 'deliveries'
                ? 'bg-[#173B57] dark:bg-[#168C83] text-white border-[#173B57] dark:border-[#168C83]'
                : 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#526170] dark:text-[#CBD5E1] border-[#DCE5EC] dark:border-[#283A4B]'
            }`}
          >
            {t('notifications.deliveryLogsTab')}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('audit')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              activeSubTab === 'audit'
                ? 'bg-[#173B57] dark:bg-[#168C83] text-white border-[#173B57] dark:border-[#168C83]'
                : 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#526170] dark:text-[#CBD5E1] border-[#DCE5EC] dark:border-[#283A4B]'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('notifications.auditLogsTab')}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t('admin.refresh')}</span>
          </button>
        </div>
      </div>

      {/* Provider Configuration Honesty Strip */}
      {configStatus && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-3.5 flex items-start gap-2.5">
            {configStatus.smsConfigured ? (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#E5A12C] shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#168C83]" aria-hidden="true" />
                <span>
                  SMS Gateway:{' '}
                  {configStatus.smsConfigured
                    ? `Configured (${configStatus.smsProvider})`
                    : 'PENDING_CONFIG'}
                </span>
              </p>
              {!configStatus.smsConfigured && (
                <p className="mt-1 text-[11px] text-[#526170] dark:text-[#CBD5E1]">
                  {t('notifications.smsConfigHelp')}{' '}
                  <span className="font-mono">{configStatus.smsRequiredEnvVars.join(' | ')}</span>
                </p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-3.5 flex items-start gap-2.5">
            {configStatus.emailConfigured ? (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#E5A12C] shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-[#168C83]" aria-hidden="true" />
                <span>
                  Email Gateway:{' '}
                  {configStatus.emailConfigured
                    ? `Configured (${configStatus.emailProvider})`
                    : 'PENDING_CONFIG'}
                </span>
              </p>
              {!configStatus.emailConfigured && (
                <p className="mt-1 text-[11px] text-[#526170] dark:text-[#CBD5E1]">
                  {t('notifications.emailConfigHelp')}{' '}
                  <span className="font-mono">{configStatus.emailRequiredEnvVars.join(' | ')}</span>
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'deliveries' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              aria-label={t('notifications.filterChannel')}
              className={FILTER_CLASS}
            >
              <option value="ALL">{t('notifications.allChannels')}</option>
              <option value="SMS">SMS</option>
              <option value="EMAIL">Email</option>
              <option value="IN_APP">In-App</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={t('notifications.filterStatus')}
              className={FILTER_CLASS}
            >
              <option value="ALL">{t('notifications.allDeliveryStatuses')}</option>
              <option value="SENT">Sent</option>
              <option value="DELIVERED">Delivered</option>
              <option value="PENDING_CONFIG">Pending Config</option>
              <option value="FAILED">Failed</option>
            </select>

            <input
              type="text"
              value={complaintIdFilter}
              onChange={(e) => setComplaintIdFilter(e.target.value)}
              placeholder={t('notifications.filterComplaintId')}
              className={FILTER_CLASS}
            />

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label={t('adminGps.dateFrom')}
              className={FILTER_CLASS}
            />

            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label={t('adminGps.dateTo')}
              className={FILTER_CLASS}
            />
          </div>

          <div className="overflow-x-auto border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border-b border-[#DCE5EC] dark:border-[#283A4B] text-[#172B3A] dark:text-[#F1F5F9]">
                  <th className="py-3 px-3.5">{t('notifications.colComplaint')}</th>
                  <th className="py-3 px-3.5">{t('notifications.colChannel')}</th>
                  <th className="py-3 px-3.5">{t('notifications.colType')}</th>
                  <th className="py-3 px-3.5">{t('notifications.colRecipient')}</th>
                  <th className="py-3 px-3.5">{t('notifications.colStatus')}</th>
                  <th className="py-3 px-3.5">{t('notifications.colTime')}</th>
                  <th className="py-3 px-3.5 text-right">{t('notifications.colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5EC] dark:divide-[#283A4B]">
                {notifications.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#526170] dark:text-[#94A3B8]">
                      {t('notifications.noDeliveryLogs')}
                    </td>
                  </tr>
                ) : (
                  notifications.slice(0, 40).map((n) => (
                    <tr key={n.notificationId} className="hover:bg-[#F4F7FA]/60 dark:hover:bg-[#1D2D3D]/60">
                      <td className="py-2.5 px-3.5 font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] whitespace-nowrap">
                        {n.complaintId || '—'}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] whitespace-nowrap">
                        {n.channel}
                      </td>
                      <td className="py-2.5 px-3.5 text-[#526170] dark:text-[#CBD5E1] whitespace-nowrap">
                        {n.notificationType}
                      </td>
                      <td className="py-2.5 px-3.5 text-[#172B3A] dark:text-[#CBD5E1] max-w-[180px] truncate">
                        {n.recipient || '—'}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <span className={`font-semibold ${statusTone(n.deliveryStatus)}`}>
                          {n.deliveryStatus}
                        </span>
                        {n.provider && n.provider !== 'NONE' && (
                          <span className="ml-1 text-[10px] text-[#526170] dark:text-[#94A3B8]">
                            ({n.provider})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-[#526170] dark:text-[#94A3B8] tabular-nums whitespace-nowrap">
                        {formatDate(n.createdAt, {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        {(n.channel === 'SMS' || n.channel === 'EMAIL') &&
                          n.deliveryStatus !== 'SENT' && (
                            <button
                              type="button"
                              disabled={retryingId === n.notificationId}
                              onClick={() => void handleRetry(n.notificationId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#1D2D3D] hover:border-[#168C83] text-[11px] font-semibold cursor-pointer"
                            >
                              {retryingId === n.notificationId ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <RotateCw className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>{t('notifications.retryBtn')}</span>
                            </button>
                          )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="overflow-x-auto border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border-b border-[#DCE5EC] dark:border-[#283A4B] text-[#172B3A] dark:text-[#F1F5F9]">
                <th className="py-3 px-3.5">{t('notifications.colTime')}</th>
                <th className="py-3 px-3.5">Admin</th>
                <th className="py-3 px-3.5">Action</th>
                <th className="py-3 px-3.5">{t('notifications.colComplaint')}</th>
                <th className="py-3 px-3.5">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5EC] dark:divide-[#283A4B]">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#526170] dark:text-[#94A3B8]">
                    {t('notifications.noAuditLogs')}
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.auditId} className="hover:bg-[#F4F7FA]/60 dark:hover:bg-[#1D2D3D]/60">
                    <td className="py-2.5 px-3.5 text-[#526170] dark:text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDate(log.createdAt, {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-3.5 font-medium text-[#172B3A] dark:text-[#F1F5F9] whitespace-nowrap">
                      {log.adminName}
                    </td>
                    <td className="py-2.5 px-3.5 font-mono text-[11px] font-semibold text-[#168C83] dark:text-[#2DD4BF] whitespace-nowrap">
                      {log.actionType}
                    </td>
                    <td className="py-2.5 px-3.5 font-mono font-semibold text-[#173B57] dark:text-[#F1F5F9] whitespace-nowrap">
                      {log.targetComplaintId || '—'}
                    </td>
                    <td className="py-2.5 px-3.5 text-[#526170] dark:text-[#CBD5E1]">
                      {log.details}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
