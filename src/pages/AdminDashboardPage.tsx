import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AdminCharts } from '../components/AdminCharts';
import { AdminGpsTrackingSection } from '../components/AdminGpsTrackingSection';
import { AdminOtpConfigSection } from '../components/AdminOtpConfigSection';
import { AdminVerificationPanel } from '../components/AdminVerificationPanel';
import { PriorityText, StatusIndicator } from '../components/StatusIndicator';
import { useAdminAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  deleteAdminComplaint,
  fetchAdminAuthStatus,
  fetchAdminComplaintDetail,
  fetchAdminComplaints,
  fetchAdminLocations,
  loginAdmin,
  setupAdminAccount,
  updateAdminAccount,
  updateAdminComplaint,
} from '../services/api';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_PRIORITIES,
  COMPLAINT_STATUSES,
  DEPARTMENTS,
  type ComplaintHistoryItem,
  type ComplaintStatus,
  type ComplaintSummary,
  type DashboardStats,
} from '../types/complaint';

function isSafeImagePath(src: string | null): boolean {
  if (!src) return false;
  return src.startsWith('/uploads/') || src.startsWith('/src/assets/images/');
}

const ADMIN_INPUT_CLASS =
  'w-full px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-sm text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] transition-colors';

const FILTER_SELECT_CLASS =
  'px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] transition-colors';

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const {
    translateCategory,
    translatePriority,
    translateStatus,
    translateDepartment,
    formatDate,
  } = useLanguage();
  const { token, admin, setSession, clearSession } = useAdminAuth();

  // Auth / Setup state
  const [authChecking, setAuthChecking] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [adminEmailHint, setAdminEmailHint] = useState<string>('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [setupFullName, setSetupFullName] = useState('');
  const [setupMobile, setSetupMobile] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard Data state
  const [complaints, setComplaints] = useState<ComplaintSummary[]>([]);
  const [allMapComplaints, setAllMapComplaints] = useState<ComplaintSummary[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [activeSection, setActiveSection] = useState<
    'all' | 'analytics' | 'complaints' | 'verification' | 'otpConfig'
  >('all');

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [villageFilter, setVillageFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Inspect & Update modal
  const [inspectTarget, setInspectTarget] = useState<ComplaintSummary | null>(null);
  const [inspectHistory, setInspectHistory] = useState<ComplaintHistoryItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editStatus, setEditStatus] = useState<ComplaintStatus>('Submitted');
  const [editDepartment, setEditDepartment] = useState('');
  const [editOfficer, setEditOfficer] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);
  const [modalImgError, setModalImgError] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<ComplaintSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Account settings modal
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountName, setAccountName] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [accountSaving, setAccountSaving] = useState(false);
  const [accountFeedback, setAccountFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (token) {
      setAuthChecking(false);
      return;
    }
    fetchAdminAuthStatus()
      .then((res) => {
        setSetupRequired(res.setupRequired);
        if (res.adminEmailHint) {
          setAdminEmailHint(res.adminEmailHint);
          setAuthEmail(res.adminEmailHint);
        }
      })
      .catch(() => {})
      .finally(() => setAuthChecking(false));
  }, [token]);

  const loadComplaints = useCallback(async () => {
    if (!token) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const res = await fetchAdminComplaints(token, {
        search,
        category: categoryFilter,
        priority: priorityFilter,
        village: villageFilter,
        status: statusFilter,
      });
      setComplaints(res.complaints);
      setStats(res.stats);
    } catch (err) {
      const typed = err as Error & { status?: number };
      if (typed.status === 401) {
        clearSession();
      } else {
        setDataError(typed.message || 'Failed to load complaints.');
      }
    } finally {
      setLoadingData(false);
    }
  }, [token, search, categoryFilter, priorityFilter, villageFilter, statusFilter, clearSession]);

  const loadMapComplaints = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetchAdminLocations(token, {});
      setAllMapComplaints(res.locations);
    } catch {
      // Ignore transient location fetch errors; primary loader handles auth expiry
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      loadComplaints();
    }
  }, [token, loadComplaints]);

  useEffect(() => {
    if (token) {
      loadMapComplaints();
    } else {
      setAllMapComplaints([]);
    }
  }, [token, loadMapComplaints]);

  // Real-time WebSocket subscription for instant GPS map & dashboard updates
  useEffect(() => {
    if (!token || typeof window === 'undefined') {
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (cancelled) return;
      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${wsProtocol}//${window.location.host}/ws/admin`);

      socket.onopen = () => {
        socket?.send(JSON.stringify({ type: 'auth', token }));
      };

      socket.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            type: string;
            complaint?: ComplaintSummary;
            complaintId?: string;
          };
          if (msg.type === 'auth:ok') {
            setWsConnected(true);
            return;
          }
          if (msg.type === 'complaint:created' && msg.complaint) {
            const incoming = msg.complaint;
            setAllMapComplaints((prev) =>
              prev.some((c) => c.complaintId === incoming.complaintId)
                ? prev.map((c) => (c.complaintId === incoming.complaintId ? incoming : c))
                : [incoming, ...prev]
            );
            void loadComplaints();
          } else if (
            (msg.type === 'complaint:updated' || msg.type === 'complaint:location_updated') &&
            msg.complaint
          ) {
            const updated = msg.complaint;
            setAllMapComplaints((prev) =>
              prev.some((c) => c.complaintId === updated.complaintId)
                ? prev.map((c) => (c.complaintId === updated.complaintId ? updated : c))
                : [updated, ...prev]
            );
            setComplaints((prev) =>
              prev.some((c) => c.complaintId === updated.complaintId)
                ? prev.map((c) => (c.complaintId === updated.complaintId ? updated : c))
                : prev
            );
            setInspectTarget((prev) =>
              prev && prev.complaintId === updated.complaintId ? updated : prev
            );
            if (msg.type === 'complaint:updated') {
              void loadComplaints();
            }
          } else if (msg.type === 'complaint:deleted' && msg.complaintId) {
            setAllMapComplaints((prev) =>
              prev.filter((c) => c.complaintId !== msg.complaintId)
            );
            void loadComplaints();
          } else if (msg.type === 'admin:alert') {
            void loadComplaints();
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimer = setTimeout(connect, 3500);
        }
      };

      socket.onerror = () => {
        setWsConnected(false);
      };
    };

    connect();

    return () => {
      cancelled = true;
      setWsConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      } else {
        socket?.close();
      }
    };
  }, [token, loadComplaints]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      if (setupRequired) {
        const res = await setupAdminAccount({
          fullName: setupFullName,
          email: authEmail,
          password: authPassword,
          mobileNumber: setupMobile,
        });
        setSession(res.token, res.admin);
      } else {
        const res = await loginAdmin({
          email: authEmail,
          password: authPassword,
        });
        setSession(res.token, res.admin);
      }
      setAuthPassword('');
    } catch (err) {
      setAuthError((err as Error).message || t('admin.authFailed'));
    } finally {
      setAuthSubmitting(false);
    }
  };

  const openInspectModal = async (item: ComplaintSummary) => {
    if (!token) return;
    setInspectTarget(item);
    setEditStatus(item.status);
    setEditDepartment(item.assignedDepartment || '');
    setEditOfficer(item.assignedOfficer || '');
    setEditRemarks('');
    setModalFeedback(null);
    setModalImgError(false);
    setLoadingDetail(true);
    try {
      const detail = await fetchAdminComplaintDetail(token, item.complaintId);
      setInspectTarget(detail.complaint);
      setEditOfficer(detail.complaint.assignedOfficer || '');
      setInspectHistory(detail.history);
    } catch (err) {
      setModalFeedback((err as Error).message || t('admin.modal.updateError'));
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSaveUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !inspectTarget) return;
    setSavingUpdate(true);
    setModalFeedback(null);
    try {
      await updateAdminComplaint(token, inspectTarget.complaintId, {
        status: editStatus,
        assignedDepartment: editDepartment,
        assignedOfficer: editOfficer,
        adminRemarks: editRemarks,
      });
      await Promise.all([loadComplaints(), loadMapComplaints()]);
      const refreshed = await fetchAdminComplaintDetail(token, inspectTarget.complaintId);
      setInspectTarget(refreshed.complaint);
      setEditOfficer(refreshed.complaint.assignedOfficer || '');
      setInspectHistory(refreshed.history);
      setEditRemarks('');
      setModalFeedback(t('admin.modal.updateSuccess'));
    } catch (err) {
      setModalFeedback((err as Error).message || t('admin.modal.updateError'));
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAdminComplaint(token, deleteTarget.complaintId);
      setDeleteTarget(null);
      if (inspectTarget?.complaintId === deleteTarget.complaintId) {
        setInspectTarget(null);
      }
      await Promise.all([loadComplaints(), loadMapComplaints()]);
    } catch (err) {
      setDataError((err as Error).message || 'Failed to delete complaint.');
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('ALL');
    setPriorityFilter('ALL');
    setVillageFilter('ALL');
    setStatusFilter('ALL');
  };

  if (authChecking) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#168C83] mx-auto" aria-hidden="true" />
        <p className="mt-3 text-sm text-[#526170] dark:text-[#CBD5E1]">
          {t('admin.checkingSession')}
        </p>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="max-w-md mx-auto px-4 sm:px-6 py-14">
        <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-7 sm:p-8 transition-colors">
          <div className="w-11 h-11 rounded-lg bg-[#173B57] dark:bg-[#1D2D3D] text-white flex items-center justify-center mb-5">
            {setupRequired ? (
              <ShieldCheck className="w-6 h-6 text-[#F4A340]" aria-hidden="true" />
            ) : (
              <Lock className="w-5 h-5 text-[#F4A340]" aria-hidden="true" />
            )}
          </div>

          <h1 className="font-display font-bold text-2xl text-[#172B3A] dark:text-[#F1F5F9]">
            {setupRequired ? t('admin.setupTitle') : t('admin.loginTitle')}
          </h1>
          <p className="mt-2 text-sm text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
            {setupRequired ? t('admin.setupDesc') : t('admin.loginDesc')}
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-[#D9534F]/40 bg-[#D9534F]/8 dark:bg-[#D9534F]/15 px-3.5 py-2.5 text-xs text-[#B93D3A] dark:text-[#FCA5A5] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="mt-6 space-y-4">
            {setupRequired && (
              <>
                <div>
                  <label
                    htmlFor="setup-name"
                    className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                  >
                    {t('admin.setupNameLabel')}
                  </label>
                  <input
                    id="setup-name"
                    type="text"
                    required
                    value={setupFullName}
                    onChange={(e) => setSetupFullName(e.target.value)}
                    placeholder={t('admin.setupNamePlaceholder')}
                    className={ADMIN_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label
                    htmlFor="setup-mobile"
                    className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                  >
                    {t('admin.setupMobileLabel')}
                  </label>
                  <input
                    id="setup-mobile"
                    type="tel"
                    value={setupMobile}
                    onChange={(e) => setSetupMobile(e.target.value)}
                    placeholder={t('admin.setupMobilePlaceholder')}
                    className={ADMIN_INPUT_CLASS}
                  />
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="admin-email"
                className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('admin.emailLabel')}
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder={adminEmailHint || 'admin@gramseva.org'}
                className={ADMIN_INPUT_CLASS}
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {setupRequired ? t('admin.createPasswordLabel') : t('admin.passwordLabel')}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                minLength={setupRequired ? 8 : 1}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder={t('admin.passwordPlaceholder')}
                className={ADMIN_INPUT_CLASS}
              />
            </div>

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {authSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{setupRequired ? t('admin.createAdminBtn') : t('admin.signInBtn')}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      {/* Top Admin Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1">
            {t('admin.consoleKicker')}
          </p>
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight">
            {t('admin.dashboardTitle')}
          </h1>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('admin.signedInAs')}{' '}
            <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {admin?.fullName}
            </span>{' '}
            ({admin?.email})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setAccountName(admin?.fullName || 'Panchayat Administrator');
              setAccountEmail(admin?.email || '');
              setAccountPassword('');
              setAccountFeedback(null);
              setAccountModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            <span>{t('admin.accountSettings')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadComplaints();
              void loadMapComplaints();
            }}
            disabled={loadingData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t('admin.refresh')}</span>
          </button>
          <button
            type="button"
            onClick={clearSession}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#D9534F] hover:text-[#B93D3A] dark:hover:text-[#F87171] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('admin.signOut')}</span>
          </button>
        </div>
      </div>

      {/* Overview 9-Card KPI Strip */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiTotal')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
              {stats?.totalReports ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiGpsVerified')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#168C83] dark:text-[#2DD4BF] tabular-nums">
              {stats?.gpsVerifiedComplaints ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiPendingVerification')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#E5A12C] dark:text-[#FBBF24] tabular-nums">
              {stats?.pendingVerificationCount ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiSuspicious')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#D9534F] dark:text-[#F87171] tabular-nums">
              {stats?.suspiciousComplaintsCount ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 col-span-2 sm:col-span-1 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiDuplicate')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#EA580C] dark:text-[#FB923C] tabular-nums">
              {stats?.duplicateComplaintsCount ?? 0}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiPending')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#E5A12C] dark:text-[#FBBF24] tabular-nums">
              {stats?.pendingIssues ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiInProgress')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
              {stats?.inProgressIssues ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiResolved')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#269B65] dark:text-[#34D399] tabular-nums">
              {stats?.resolvedIssues ?? 0}
            </p>
          </div>
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4 transition-colors">
            <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
              {t('admin.kpiRejected')}
            </p>
            <p className="mt-1.5 font-display font-bold text-2xl text-[#D9534F] dark:text-[#F87171] tabular-nums">
              {stats?.rejectedIssues ?? 0}
            </p>
          </div>
        </div>
      </div>

      {/* Section Switcher Bar */}
      <div
        role="tablist"
        aria-label={t('admin.dashboardTitle')}
        className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-2"
      >
        {(
          [
            { id: 'all', label: t('admin.tabs.all'), icon: null },
            { id: 'analytics', label: t('admin.tabs.mapAnalytics'), icon: MapPin },
            { id: 'verification', label: t('admin.tabs.verification'), icon: ShieldAlert },
            { id: 'complaints', label: t('admin.tabs.complaints'), icon: Search },
            { id: 'otpConfig', label: t('admin.tabs.otpConfig'), icon: KeyRound },
          ] as const
        ).map((tab) => {
          const active = activeSection === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSection(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-[#173B57] dark:bg-[#168C83] text-white'
                  : 'text-[#526170] dark:text-[#CBD5E1] hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D]'
              }`}
            >
              {Icon && <Icon className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{tab.label}</span>
              {tab.id === 'verification' && (stats?.suspiciousComplaintsCount ?? 0) > 0 && (
                <span className="ml-1 font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#D9534F] text-white tabular-nums">
                  {stats?.suspiciousComplaintsCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* OTP & Notification Configuration Section */}
      {activeSection === 'otpConfig' && <AdminOtpConfigSection token={token} />}

      {/* Analytics Charts */}
      {(activeSection === 'all' || activeSection === 'analytics') && stats && (
        <AdminCharts stats={stats} />
      )}

      {/* GPS Complaint Tracking Map & Location Analytics */}
      {(activeSection === 'all' || activeSection === 'analytics') && (
        <AdminGpsTrackingSection
          token={token}
          allComplaints={allMapComplaints}
          stats={stats}
          wsConnected={wsConnected}
          onInspectComplaint={openInspectModal}
          onComplaintMutated={async (updated) => {
            if (updated) {
              setAllMapComplaints((prev) =>
                prev.map((c) => (c.complaintId === updated.complaintId ? updated : c))
              );
            } else {
              await loadMapComplaints();
            }
            await loadComplaints();
          }}
        />
      )}

      {/* Intelligent Fake Complaint Detection & Duplicate Review Panel */}
      {(activeSection === 'all' || activeSection === 'verification') && (
        <AdminVerificationPanel
          token={token}
          onInspectComplaint={openInspectModal}
          onRefreshDashboard={async () => {
            await Promise.all([loadComplaints(), loadMapComplaints()]);
          }}
        />
      )}

      {/* Search & Filter Toolbar */}
      {(activeSection === 'all' || activeSection === 'complaints') && (
      <>
      <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 transition-colors">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2 relative">
            <Search
              className="w-4 h-4 text-[#526170] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('admin.filters.searchPlaceholder')}
              aria-label={t('admin.filters.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label={t('admin.filters.allCategories')}
            className={FILTER_SELECT_CLASS}
          >
            <option value="ALL">{t('admin.filters.allCategories')}</option>
            {COMPLAINT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {translateCategory(c)}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label={t('admin.filters.allPriorities')}
            className={FILTER_SELECT_CLASS}
          >
            <option value="ALL">{t('admin.filters.allPriorities')}</option>
            {COMPLAINT_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {translatePriority(p)}
              </option>
            ))}
          </select>

          <select
            value={villageFilter}
            onChange={(e) => setVillageFilter(e.target.value)}
            aria-label={t('admin.filters.allVillages')}
            className={FILTER_SELECT_CLASS}
          >
            <option value="ALL">{t('admin.filters.allVillages')}</option>
            {(stats?.villages ?? []).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <div className="flex gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={t('admin.filters.allStatuses')}
              className={`flex-1 min-w-0 ${FILTER_SELECT_CLASS}`}
            >
              <option value="ALL">{t('admin.filters.allStatuses')}</option>
              {COMPLAINT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {translateStatus(s)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:bg-white dark:hover:bg-[#233548] text-xs font-medium text-[#526170] dark:text-[#CBD5E1] hover:text-[#172B3A] dark:hover:text-white shrink-0 cursor-pointer"
            >
              {t('admin.filters.reset')}
            </button>
          </div>
        </div>
      </section>

      {dataError && (
        <div
          role="alert"
          className="rounded-xl border border-[#D9534F]/40 bg-[#D9534F]/8 dark:bg-[#D9534F]/15 px-4 py-3 text-sm text-[#B93D3A] dark:text-[#FCA5A5]"
        >
          {dataError}
        </div>
      )}

      {/* Complaints Table */}
      <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl overflow-hidden transition-colors">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border-b border-[#DCE5EC] dark:border-[#283A4B] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.id')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.citizen')}</th>
                <th className="py-3.5 px-4">{t('admin.table.title')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.category')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.location')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.priority')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.submitted')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.status')}</th>
                <th className="py-3.5 px-4 whitespace-nowrap">{t('admin.table.notifications')}</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">
                  {t('admin.table.actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5EC] dark:divide-[#283A4B] text-xs">
              {loadingData && complaints.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.table.loading')}
                  </td>
                </tr>
              ) : complaints.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.table.empty')}
                  </td>
                </tr>
              ) : (
                complaints.map((item) => (
                  <tr
                    key={item.complaintId}
                    className="hover:bg-[#F4F7FA]/70 dark:hover:bg-[#1D2D3D]/70 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] tabular-nums whitespace-nowrap">
                      {item.complaintId}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#172B3A] dark:text-[#F1F5F9] whitespace-nowrap">
                      <span>{item.citizenName}</span>
                      {item.citizenCode && (
                        <span className="block font-mono text-[10px] text-[#526170] dark:text-[#94A3B8] tabular-nums">
                          {item.citizenCode}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#172B3A] dark:text-[#CBD5E1] max-w-[240px]">
                      <p className="truncate font-medium" title={item.title}>
                        {item.title}
                      </p>
                      {item.verification && item.verification.riskScore >= 60 && (
                        <span className="inline-block text-[10px] font-semibold text-[#D9534F] dark:text-[#F87171] tabular-nums">
                          {item.verification.riskLevel} ({item.verification.riskScore}/100)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#526170] dark:text-[#CBD5E1] whitespace-nowrap">
                      {translateCategory(item.category)}
                    </td>
                    <td className="py-3 px-4 text-[#526170] dark:text-[#CBD5E1] whitespace-nowrap">
                      {item.villageName}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <PriorityText priority={item.priority} />
                    </td>
                    <td className="py-3 px-4 text-[#526170] dark:text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDate(item.createdAt, {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusIndicator status={item.status} />
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex flex-col gap-1 text-[10px] font-semibold tabular-nums">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded border w-fit ${
                            item.notificationStatuses?.emailStatus === 'DELIVERED' ||
                            item.notificationStatuses?.emailStatus === 'SENT'
                              ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                              : item.notificationStatuses?.emailStatus === 'FAILED'
                                ? 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                                : 'border-[#E5A12C]/40 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FBBF24]'
                          }`}
                        >
                          E: {item.notificationStatuses?.emailStatus || 'PENDING'}
                        </span>
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded border w-fit ${
                            item.notificationStatuses?.whatsappStatus === 'DELIVERED' ||
                            item.notificationStatuses?.whatsappStatus === 'SENT'
                              ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                              : item.notificationStatuses?.whatsappStatus === 'FAILED'
                                ? 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                                : 'border-[#E5A12C]/40 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FBBF24]'
                          }`}
                        >
                          W: {item.notificationStatuses?.whatsappStatus || 'PENDING'}
                        </span>
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded border w-fit ${
                            item.notificationStatuses?.smsStatus === 'DELIVERED' ||
                            item.notificationStatuses?.smsStatus === 'SENT'
                              ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                              : item.notificationStatuses?.smsStatus === 'FAILED'
                                ? 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                                : 'border-[#E5A12C]/40 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FBBF24]'
                          }`}
                        >
                          S: {item.notificationStatuses?.smsStatus || 'PENDING'}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openInspectModal(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#1D2D3D] hover:border-[#168C83] text-[#173B57] dark:text-[#F1F5F9] font-semibold transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('admin.table.manage')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          aria-label={`${t('admin.deleteModal.delete')} ${item.complaintId}`}
                          className="inline-flex items-center justify-center p-1.5 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#1D2D3D] hover:border-[#D9534F] hover:text-[#B93D3A] dark:hover:text-[#F87171] text-[#526170] dark:text-[#CBD5E1] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      </>
      )}

      {/* Inspect & Update Modal */}
      {inspectTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#172B3A]/60 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-complaint-title"
        >
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-[#162330] border-b border-[#DCE5EC] dark:border-[#283A4B] px-6 py-4 flex items-center justify-between gap-4 z-10">
              <div>
                <p className="font-mono text-xs font-semibold text-[#168C83] dark:text-[#2DD4BF] tabular-nums">
                  {inspectTarget.complaintId}
                </p>
                <h2
                  id="modal-complaint-title"
                  className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9]"
                >
                  {inspectTarget.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInspectTarget(null)}
                aria-label={t('admin.modal.close')}
                className="w-9 h-9 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] flex items-center justify-center text-[#526170] dark:text-[#94A3B8] hover:text-[#172B3A] dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Details Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-4">
                <div>
                  <span className="text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.modal.citizen')}
                  </span>{' '}
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {inspectTarget.citizenName}
                  </span>
                  {inspectTarget.citizenCode && (
                    <span className="ml-1.5 font-mono text-[11px] text-[#168C83] dark:text-[#2DD4BF] tabular-nums">
                      ({inspectTarget.citizenCode})
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.modal.contact')}
                  </span>{' '}
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {inspectTarget.citizenMobile || '—'} · {inspectTarget.citizenEmail || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.modal.catPriority')}
                  </span>{' '}
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {translateCategory(inspectTarget.category)} ·{' '}
                    {translatePriority(inspectTarget.priority)}
                  </span>
                </div>
                <div>
                  <span className="text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.modal.villageLoc')}
                  </span>{' '}
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {inspectTarget.street ? `${inspectTarget.street}, ` : ''}
                    {inspectTarget.villageName}
                    {inspectTarget.wardNumber ? `, ${inspectTarget.wardNumber}` : ''}
                    {inspectTarget.panchayat ? ` (${inspectTarget.panchayat})` : ''}
                    {inspectTarget.taluk ? `, ${inspectTarget.taluk}` : ''}
                    {inspectTarget.district ? `, ${inspectTarget.district}` : ''}
                    {inspectTarget.state ? `, ${inspectTarget.state}` : ''}
                    {inspectTarget.country ? `, ${inspectTarget.country}` : ''} — {inspectTarget.location}
                  </span>
                </div>
                <div>
                  <span className="text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.modal.submittedDate')}:
                  </span>{' '}
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                    {formatDate(inspectTarget.createdAt, {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                {inspectTarget.notificationStatuses && (
                  <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#DCE5EC] dark:border-[#283A4B]">
                    <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-[#526170] dark:text-[#94A3B8]">
                        {t('admin.modal.emailNotification')}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          inspectTarget.notificationStatuses.emailStatus === 'DELIVERED' ||
                          inspectTarget.notificationStatuses.emailStatus === 'SENT'
                            ? 'text-[#1D7D50] dark:text-[#34D399]'
                            : inspectTarget.notificationStatuses.emailStatus === 'FAILED'
                              ? 'text-[#B93D3A] dark:text-[#FCA5A5]'
                              : 'text-[#9A6700] dark:text-[#FBBF24]'
                        }`}
                      >
                        {inspectTarget.notificationStatuses.emailStatus} (
                        {inspectTarget.notificationStatuses.emailProvider})
                      </span>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-[#526170] dark:text-[#94A3B8]">
                        {t('admin.modal.whatsappNotification')}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          inspectTarget.notificationStatuses.whatsappStatus === 'DELIVERED' ||
                          inspectTarget.notificationStatuses.whatsappStatus === 'SENT'
                            ? 'text-[#1D7D50] dark:text-[#34D399]'
                            : inspectTarget.notificationStatuses.whatsappStatus === 'FAILED'
                              ? 'text-[#B93D3A] dark:text-[#FCA5A5]'
                              : 'text-[#9A6700] dark:text-[#FBBF24]'
                        }`}
                      >
                        {inspectTarget.notificationStatuses.whatsappStatus || 'PENDING'} (
                        {inspectTarget.notificationStatuses.whatsappProvider || 'NONE'})
                      </span>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-[#526170] dark:text-[#94A3B8]">
                        {t('admin.modal.smsNotification')}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          inspectTarget.notificationStatuses.smsStatus === 'DELIVERED' ||
                          inspectTarget.notificationStatuses.smsStatus === 'SENT'
                            ? 'text-[#1D7D50] dark:text-[#34D399]'
                            : inspectTarget.notificationStatuses.smsStatus === 'FAILED'
                              ? 'text-[#B93D3A] dark:text-[#FCA5A5]'
                              : 'text-[#9A6700] dark:text-[#FBBF24]'
                        }`}
                      >
                        {inspectTarget.notificationStatuses.smsStatus} (
                        {inspectTarget.notificationStatuses.smsProvider})
                      </span>
                    </div>
                  </div>
                )}
                {inspectTarget.latitude !== null && inspectTarget.longitude !== null && (
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DCE5EC] dark:border-[#283A4B]">
                    <div className="space-y-1">
                      <div>
                        <span className="text-[#526170] dark:text-[#94A3B8]">
                          {t('gps.coordinatesLabel')}:{' '}
                        </span>
                        <span className="font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                          {inspectTarget.latitude.toFixed(6)}, {inspectTarget.longitude.toFixed(6)}
                        </span>
                        {inspectTarget.locationAccuracy !== null && (
                          <span className="text-[#526170] dark:text-[#94A3B8] ml-1.5">
                            (±{Math.round(inspectTarget.locationAccuracy)}m)
                          </span>
                        )}
                      </div>
                      {inspectTarget.trackingEnabled &&
                        inspectTarget.liveLatitude !== null &&
                        inspectTarget.liveLatitude !== undefined &&
                        inspectTarget.liveLongitude !== null &&
                        inspectTarget.liveLongitude !== undefined && (
                          <div>
                            <span className="text-[#2563EB] dark:text-[#60A5FA] font-semibold">
                              {t('gps.liveCoordinatesLabel')}:{' '}
                            </span>
                            <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
                              {inspectTarget.liveLatitude.toFixed(6)},{' '}
                              {inspectTarget.liveLongitude.toFixed(6)}
                            </span>
                            {inspectTarget.liveAccuracy !== null &&
                              inspectTarget.liveAccuracy !== undefined && (
                                <span className="text-[#526170] dark:text-[#94A3B8] ml-1.5">
                                  (±{Math.round(inspectTarget.liveAccuracy)}m)
                                </span>
                              )}
                          </div>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${
                          inspectTarget.trackingEnabled &&
                          inspectTarget.liveLatitude !== null &&
                          inspectTarget.liveLatitude !== undefined &&
                          inspectTarget.liveLongitude !== null &&
                          inspectTarget.liveLongitude !== undefined
                            ? `${inspectTarget.liveLatitude},${inspectTarget.liveLongitude}`
                            : `${inspectTarget.latitude},${inspectTarget.longitude}`
                        }`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#173B57] dark:text-[#CBD5E1] hover:underline"
                      >
                        {t('admin.modal.viewOnGoogleMaps')} ↗
                      </a>
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${
                          inspectTarget.trackingEnabled &&
                          inspectTarget.liveLatitude !== null &&
                          inspectTarget.liveLatitude !== undefined &&
                          inspectTarget.liveLongitude !== null &&
                          inspectTarget.liveLongitude !== undefined
                            ? `${inspectTarget.liveLatitude},${inspectTarget.liveLongitude}`
                            : `${inspectTarget.latitude},${inspectTarget.longitude}`
                        }`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#168C83] dark:text-[#2DD4BF] hover:underline"
                      >
                        {t('adminGps.actionDirections')} →
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {inspectTarget.verification && (
                <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display font-bold text-[#172B3A] dark:text-[#F1F5F9]">
                      {t('verification.submissionCheckTitle')}
                    </span>
                    <span className="font-mono font-bold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                      {t('verification.riskScoreLabel')}: {inspectTarget.verification.riskScore}/100 ·{' '}
                      {inspectTarget.verification.riskLevel}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                      <span className="text-[#526170] dark:text-[#94A3B8]">
                        {t('verification.mobileStatus')}:{' '}
                      </span>
                      <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                        {inspectTarget.verification.mobileVerificationStatus}
                      </span>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                      <span className="text-[#526170] dark:text-[#94A3B8]">
                        {t('verification.gpsStatus')}:{' '}
                      </span>
                      <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                        {inspectTarget.verification.gpsVerificationStatus}
                      </span>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                      <span className="text-[#526170] dark:text-[#94A3B8]">
                        {t('verification.dupStatus')}:{' '}
                      </span>
                      <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                        {inspectTarget.verification.duplicateDetectionStatus}
                      </span>
                    </div>
                  </div>
                  {inspectTarget.verification.reasons.length > 0 && (
                    <ul className="list-disc pl-5 text-[#526170] dark:text-[#CBD5E1] space-y-0.5">
                      {inspectTarget.verification.reasons.map((reason, idx) => (
                        <li key={idx}>{reason}</li>
                      ))}
                    </ul>
                  )}
                  {inspectTarget.verification.citizenAppealNote && (
                    <p className="rounded-lg bg-white dark:bg-[#162330] border border-[#168C83]/35 px-3 py-2 text-[#172B3A] dark:text-[#F1F5F9]">
                      <span className="font-semibold">{t('verification.citizenAppealLabel')}: </span>
                      {inspectTarget.verification.citizenAppealNote}
                    </p>
                  )}
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold text-[#526170] dark:text-[#94A3B8] mb-1.5">
                  {t('admin.modal.description')}
                </h3>
                <p className="text-sm text-[#172B3A] dark:text-[#CBD5E1] leading-relaxed">
                  {inspectTarget.description}
                </p>
              </div>

              {isSafeImagePath(inspectTarget.imagePath) && !modalImgError && (
                <div>
                  <h3 className="text-xs font-semibold text-[#526170] dark:text-[#94A3B8] mb-2">
                    {t('admin.modal.photo')}
                  </h3>
                  <div className="rounded-xl overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] max-h-64 bg-[#F4F7FA] dark:bg-[#1D2D3D]">
                    <img
                      src={inspectTarget.imagePath!}
                      alt={inspectTarget.complaintId}
                      referrerPolicy="no-referrer"
                      onError={() => setModalImgError(true)}
                      className="w-full h-full max-h-64 object-contain"
                    />
                  </div>
                </div>
              )}

              {/* Update Status Form */}
              <form
                onSubmit={handleSaveUpdate}
                className="border-t border-[#DCE5EC] dark:border-[#283A4B] pt-6 space-y-4"
              >
                <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9]">
                  {t('admin.modal.updateTitle')}
                </h3>

                {modalFeedback && (
                  <div className="rounded-lg border border-[#168C83]/40 bg-[#168C83]/10 dark:bg-[#168C83]/20 px-3.5 py-2.5 text-xs font-medium text-[#173B57] dark:text-[#F1F5F9] flex items-center gap-2">
                    <CheckCircle2
                      className="w-4 h-4 text-[#269B65] dark:text-[#34D399] shrink-0"
                      aria-hidden="true"
                    />
                    <span>{modalFeedback}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label
                      htmlFor="edit-status"
                      className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                    >
                      {t('admin.modal.newStatus')}
                    </label>
                    <select
                      id="edit-status"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as ComplaintStatus)}
                      className={ADMIN_INPUT_CLASS}
                    >
                      {COMPLAINT_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {translateStatus(s)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="edit-department"
                      className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                    >
                      {t('admin.modal.assignedDept')}
                    </label>
                    <select
                      id="edit-department"
                      value={editDepartment}
                      onChange={(e) => setEditDepartment(e.target.value)}
                      className={ADMIN_INPUT_CLASS}
                    >
                      <option value="">{translateDepartment('Unassigned')}</option>
                      {DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {translateDepartment(dept)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="edit-officer"
                      className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                    >
                      {t('adminGps.officerInputLabel')}
                    </label>
                    <input
                      id="edit-officer"
                      type="text"
                      value={editOfficer}
                      onChange={(e) => setEditOfficer(e.target.value)}
                      placeholder={t('adminGps.officerPlaceholder')}
                      className={ADMIN_INPUT_CLASS}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-remarks"
                    className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                  >
                    {t('admin.modal.remarksLabel')}
                  </label>
                  <textarea
                    id="edit-remarks"
                    rows={3}
                    value={editRemarks}
                    onChange={(e) => setEditRemarks(e.target.value)}
                    placeholder={t('admin.modal.remarksPlaceholder')}
                    className={ADMIN_INPUT_CLASS}
                  />
                </div>

                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setInspectTarget(null)}
                    className="px-4 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs font-semibold text-[#526170] dark:text-[#CBD5E1] hover:text-[#172B3A] dark:hover:text-white cursor-pointer"
                  >
                    {t('admin.modal.close')}
                  </button>
                  <button
                    type="submit"
                    disabled={savingUpdate}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    {savingUpdate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{t('admin.modal.saveUpdate')}</span>
                  </button>
                </div>
              </form>

              {/* Audit History */}
              <div className="border-t border-[#DCE5EC] dark:border-[#283A4B] pt-6">
                <h3 className="font-display font-semibold text-sm text-[#172B3A] dark:text-[#F1F5F9] mb-3">
                  {t('admin.modal.historyLog')}
                </h3>
                {loadingDetail ? (
                  <p className="text-xs text-[#526170] dark:text-[#94A3B8]">
                    {t('admin.modal.loadingHistory')}
                  </p>
                ) : (
                  <ul className="space-y-3 text-xs">
                    {inspectHistory.map((h) => (
                      <li
                        key={h.historyId}
                        className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                          <span>{translateStatus(h.newStatus)}</span>
                          <span className="font-mono text-[11px] text-[#526170] dark:text-[#94A3B8] tabular-nums">
                            {formatDate(h.updatedAt, {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        {h.adminRemarks && (
                          <p className="mt-1 text-[#526170] dark:text-[#CBD5E1]">{h.adminRemarks}</p>
                        )}
                        <p className="mt-1 text-[11px] text-[#526170] dark:text-[#94A3B8]">
                          {t('admin.modal.byAuthor', { name: h.updatedBy })}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#172B3A]/60 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl max-w-md w-full p-6">
            <h2
              id="delete-modal-title"
              className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9]"
            >
              {t('admin.deleteModal.title')}
            </h2>
            <p className="mt-2 text-sm text-[#526170] dark:text-[#CBD5E1]">
              {t('admin.deleteModal.confirmText', {
                id: deleteTarget.complaintId,
                title: deleteTarget.title,
              })}
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs font-semibold text-[#526170] dark:text-[#CBD5E1] hover:text-[#172B3A] dark:hover:text-white cursor-pointer"
              >
                {t('admin.deleteModal.cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D9534F] hover:bg-[#B93D3A] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{t('admin.deleteModal.delete')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Settings Modal */}
      {accountModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#172B3A]/60 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-modal-title"
        >
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#DCE5EC] dark:border-[#283A4B]">
              <h2
                id="account-modal-title"
                className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9]"
              >
                {t('admin.accountModal.title')}
              </h2>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                aria-label={t('admin.modal.close')}
                className="w-8 h-8 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] flex items-center justify-center text-[#526170] dark:text-[#94A3B8] hover:text-[#172B3A] dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {accountFeedback && (
              <div
                role="alert"
                className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  accountFeedback.type === 'success'
                    ? 'border-[#168C83]/40 bg-[#168C83]/10 dark:bg-[#168C83]/20 text-[#173B57] dark:text-[#F1F5F9]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/8 dark:bg-[#D9534F]/15 text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {accountFeedback.text}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!token) return;
                setAccountSaving(true);
                setAccountFeedback(null);
                try {
                  const res = await updateAdminAccount(token, {
                    fullName: accountName,
                    email: accountEmail,
                    newPassword: accountPassword || undefined,
                  });
                  setSession(res.token, res.admin);
                  setAccountPassword('');
                  setAccountFeedback({ type: 'success', text: res.message });
                } catch (err) {
                  setAccountFeedback({
                    type: 'error',
                    text: (err as Error).message || t('admin.accountModal.updateError'),
                  });
                } finally {
                  setAccountSaving(false);
                }
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="acc-name"
                  className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                >
                  {t('admin.accountModal.nameLabel')}
                </label>
                <input
                  id="acc-name"
                  type="text"
                  required
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  className={ADMIN_INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="acc-email"
                  className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                >
                  {t('admin.accountModal.emailLabel')}
                </label>
                <input
                  id="acc-email"
                  type="email"
                  required
                  value={accountEmail}
                  onChange={(e) => setAccountEmail(e.target.value)}
                  className={ADMIN_INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="acc-password"
                  className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                >
                  {t('admin.accountModal.newPasswordLabel')}
                </label>
                <input
                  id="acc-password"
                  type="password"
                  minLength={8}
                  value={accountPassword}
                  onChange={(e) => setAccountPassword(e.target.value)}
                  placeholder={t('admin.accountModal.newPasswordPlaceholder')}
                  className={ADMIN_INPUT_CLASS}
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs font-semibold text-[#526170] dark:text-[#CBD5E1] hover:text-[#172B3A] dark:hover:text-white cursor-pointer"
                >
                  {t('admin.modal.close')}
                </button>
                <button
                  type="submit"
                  disabled={accountSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {accountSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{t('admin.accountModal.saveChanges')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
