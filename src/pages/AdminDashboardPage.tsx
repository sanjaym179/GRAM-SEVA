import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AdminCharts } from '../components/AdminCharts';
import { PriorityText, StatusIndicator } from '../components/StatusIndicator';
import { useAdminAuth } from '../context/AuthContext';
import {
  deleteAdminComplaint,
  fetchAdminAuthStatus,
  fetchAdminComplaintDetail,
  fetchAdminComplaints,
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

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSafeImagePath(src: string | null): boolean {
  if (!src) return false;
  return src.startsWith('/uploads/') || src.startsWith('/src/assets/images/');
}

export function AdminDashboardPage() {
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
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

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

  useEffect(() => {
    if (token) {
      loadComplaints();
    }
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
      setAuthError((err as Error).message || 'Authentication failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const openInspectModal = async (item: ComplaintSummary) => {
    if (!token) return;
    setInspectTarget(item);
    setEditStatus(item.status);
    setEditDepartment(item.assignedDepartment || '');
    setEditRemarks('');
    setModalFeedback(null);
    setModalImgError(false);
    setLoadingDetail(true);
    try {
      const detail = await fetchAdminComplaintDetail(token, item.complaintId);
      setInspectTarget(detail.complaint);
      setInspectHistory(detail.history);
    } catch (err) {
      setModalFeedback((err as Error).message || 'Could not load complaint history.');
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
        adminRemarks: editRemarks,
      });
      await loadComplaints();
      const refreshed = await fetchAdminComplaintDetail(token, inspectTarget.complaintId);
      setInspectTarget(refreshed.complaint);
      setInspectHistory(refreshed.history);
      setEditRemarks('');
      setModalFeedback('Complaint status and history updated.');
    } catch (err) {
      setModalFeedback((err as Error).message || 'Failed to update complaint.');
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
      await loadComplaints();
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
        <p className="mt-3 text-sm text-[#526170]">Checking administrator session...</p>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="max-w-md mx-auto px-4 sm:px-6 py-14">
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-7 sm:p-8">
          <div className="w-11 h-11 rounded-lg bg-[#173B57] text-white flex items-center justify-center mb-5">
            {setupRequired ? (
              <ShieldCheck className="w-6 h-6 text-[#F4A340]" aria-hidden="true" />
            ) : (
              <Lock className="w-5 h-5 text-[#F4A340]" aria-hidden="true" />
            )}
          </div>

          <h1 className="font-display font-bold text-2xl text-[#172B3A]">
            {setupRequired ? 'First-Run Administrator Setup' : 'Administrator Sign In'}
          </h1>
          <p className="mt-2 text-sm text-[#526170] leading-relaxed">
            {setupRequired
              ? 'No administrator account has been configured yet. Create the primary Panchayat administrator account below to unlock complaint management.'
              : 'Sign in with your Panchayat administrator credentials to inspect, assign, and resolve village complaints.'}
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-[#D9534F]/40 bg-[#D9534F]/8 px-3.5 py-2.5 text-xs text-[#B93D3A] flex items-start gap-2"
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
                    className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                  >
                    Administrator Full Name
                  </label>
                  <input
                    id="setup-name"
                    type="text"
                    required
                    value={setupFullName}
                    onChange={(e) => setSetupFullName(e.target.value)}
                    placeholder="e.g., Panchayat Secretary"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="setup-mobile"
                    className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                  >
                    Official Mobile Number
                  </label>
                  <input
                    id="setup-mobile"
                    type="tel"
                    value={setupMobile}
                    onChange={(e) => setSetupMobile(e.target.value)}
                    placeholder="e.g., 9825000001"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
                  />
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="admin-email"
                className="block text-xs font-semibold text-[#172B3A] mb-1.5"
              >
                Administrator Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder={adminEmailHint || 'admin@gramseva.org'}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-semibold text-[#172B3A] mb-1.5"
              >
                {setupRequired ? 'Create Password (min. 8 characters)' : 'Password'}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                minLength={setupRequired ? 8 : 1}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
              />
            </div>

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {authSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{setupRequired ? 'Create Admin Account & Enter' : 'Sign In to Dashboard'}</span>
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
          <p className="text-xs font-semibold text-[#168C83] mb-1">
            Panchayat Administration Console
          </p>
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight">
            Complaint Management Dashboard
          </h1>
          <p className="text-xs text-[#526170] mt-1">
            Signed in as <span className="font-semibold text-[#172B3A]">{admin?.fullName}</span> ({admin?.email})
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] bg-white hover:border-[#168C83] text-xs font-semibold text-[#172B3A] transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#168C83]" aria-hidden="true" />
            <span>Account Settings</span>
          </button>
          <button
            type="button"
            onClick={loadComplaints}
            disabled={loadingData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] bg-white hover:bg-[#F4F7FA] text-xs font-semibold text-[#172B3A] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={clearSession}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] bg-white hover:border-[#D9534F] hover:text-[#B93D3A] text-xs font-semibold text-[#172B3A] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Overview KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-5">
          <p className="text-xs font-medium text-[#526170]">Total Complaints</p>
          <p className="mt-1.5 font-display font-bold text-2xl text-[#172B3A] tabular-nums">
            {stats?.totalReports ?? 0}
          </p>
        </div>
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-5">
          <p className="text-xs font-medium text-[#526170]">Pending Review</p>
          <p className="mt-1.5 font-display font-bold text-2xl text-[#E5A12C] tabular-nums">
            {stats?.pendingIssues ?? 0}
          </p>
        </div>
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-5">
          <p className="text-xs font-medium text-[#526170]">In Progress</p>
          <p className="mt-1.5 font-display font-bold text-2xl text-[#168C83] tabular-nums">
            {stats?.inProgressIssues ?? 0}
          </p>
        </div>
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-5">
          <p className="text-xs font-medium text-[#526170]">Resolved</p>
          <p className="mt-1.5 font-display font-bold text-2xl text-[#269B65] tabular-nums">
            {stats?.resolvedIssues ?? 0}
          </p>
        </div>
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-5 col-span-2 sm:col-span-1">
          <p className="text-xs font-medium text-[#526170]">Rejected</p>
          <p className="mt-1.5 font-display font-bold text-2xl text-[#D9534F] tabular-nums">
            {stats?.rejectedIssues ?? 0}
          </p>
        </div>
      </div>

      {/* Analytics Charts */}
      {stats && <AdminCharts stats={stats} />}

      {/* Search & Filter Toolbar */}
      <section className="bg-white border border-[#DCE5EC] rounded-xl p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2 relative">
            <Search
              className="w-4 h-4 text-[#526170] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, title, citizen, location..."
              aria-label="Search complaints"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#DCE5EC] text-xs text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="px-3 py-2 rounded-lg border border-[#DCE5EC] text-xs text-[#172B3A] bg-white"
          >
            <option value="ALL">All Categories</option>
            {COMPLAINT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label="Filter by priority"
            className="px-3 py-2 rounded-lg border border-[#DCE5EC] text-xs text-[#172B3A] bg-white"
          >
            <option value="ALL">All Priorities</option>
            {COMPLAINT_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            value={villageFilter}
            onChange={(e) => setVillageFilter(e.target.value)}
            aria-label="Filter by village"
            className="px-3 py-2 rounded-lg border border-[#DCE5EC] text-xs text-[#172B3A] bg-white"
          >
            <option value="ALL">All Villages</option>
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
              aria-label="Filter by status"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-[#DCE5EC] text-xs text-[#172B3A] bg-white"
            >
              <option value="ALL">All Statuses</option>
              {COMPLAINT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-lg border border-[#DCE5EC] bg-[#F4F7FA] hover:bg-white text-xs font-medium text-[#526170] hover:text-[#172B3A] shrink-0 cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>
      </section>

      {dataError && (
        <div
          role="alert"
          className="rounded-xl border border-[#D9534F]/40 bg-[#D9534F]/8 px-4 py-3 text-sm text-[#B93D3A]"
        >
          {dataError}
        </div>
      )}

      {/* Complaints Table */}
      <section className="bg-white border border-[#DCE5EC] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F4F7FA] border-b border-[#DCE5EC] text-xs font-semibold text-[#172B3A]">
                <th className="py-3.5 px-4 whitespace-nowrap">Complaint ID</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Citizen Name</th>
                <th className="py-3.5 px-4">Complaint Title</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Category</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Location</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Priority</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Submitted</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Status</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5EC] text-xs">
              {loadingData && complaints.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-[#526170]">
                    Loading complaints...
                  </td>
                </tr>
              ) : complaints.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-[#526170]">
                    No complaints match the current search or filter criteria.
                  </td>
                </tr>
              ) : (
                complaints.map((item) => (
                  <tr key={item.complaintId} className="hover:bg-[#F4F7FA]/70 transition-colors">
                    <td className="py-3 px-4 font-mono font-semibold text-[#173B57] tabular-nums whitespace-nowrap">
                      {item.complaintId}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#172B3A] whitespace-nowrap">
                      {item.citizenName}
                    </td>
                    <td className="py-3 px-4 text-[#172B3A] max-w-[240px]">
                      <p className="truncate font-medium" title={item.title}>
                        {item.title}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-[#526170] whitespace-nowrap">{item.category}</td>
                    <td className="py-3 px-4 text-[#526170] whitespace-nowrap">
                      {item.villageName}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <PriorityText priority={item.priority} />
                    </td>
                    <td className="py-3 px-4 text-[#526170] tabular-nums whitespace-nowrap">
                      {formatDate(item.createdAt)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusIndicator status={item.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openInspectModal(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#DCE5EC] bg-white hover:border-[#168C83] text-[#173B57] font-semibold transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Manage</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          aria-label={`Delete complaint ${item.complaintId}`}
                          className="inline-flex items-center justify-center p-1.5 rounded-md border border-[#DCE5EC] bg-white hover:border-[#D9534F] hover:text-[#B93D3A] text-[#526170] transition-colors cursor-pointer"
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

      {/* Inspect & Update Modal */}
      {inspectTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#172B3A]/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-complaint-title"
        >
          <div className="bg-white border border-[#DCE5EC] rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-[#DCE5EC] px-6 py-4 flex items-center justify-between gap-4 z-10">
              <div>
                <p className="font-mono text-xs font-semibold text-[#168C83] tabular-nums">
                  {inspectTarget.complaintId}
                </p>
                <h2
                  id="modal-complaint-title"
                  className="font-display font-bold text-lg text-[#172B3A]"
                >
                  {inspectTarget.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInspectTarget(null)}
                aria-label="Close modal"
                className="w-9 h-9 rounded-lg border border-[#DCE5EC] flex items-center justify-center text-[#526170] hover:text-[#172B3A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Details Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-[#F4F7FA] border border-[#DCE5EC] rounded-xl p-4">
                <div>
                  <span className="text-[#526170]">Citizen:</span>{' '}
                  <span className="font-semibold text-[#172B3A]">{inspectTarget.citizenName}</span>
                </div>
                <div>
                  <span className="text-[#526170]">Contact:</span>{' '}
                  <span className="font-semibold text-[#172B3A]">
                    {inspectTarget.citizenMobile || '—'} · {inspectTarget.citizenEmail || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#526170]">Category / Priority:</span>{' '}
                  <span className="font-semibold text-[#172B3A]">
                    {inspectTarget.category} · {inspectTarget.priority}
                  </span>
                </div>
                <div>
                  <span className="text-[#526170]">Village &amp; Location:</span>{' '}
                  <span className="font-semibold text-[#172B3A]">
                    {inspectTarget.villageName} — {inspectTarget.location}
                  </span>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-[#526170] mb-1.5">Issue Description</h3>
                <p className="text-sm text-[#172B3A] leading-relaxed">{inspectTarget.description}</p>
              </div>

              {isSafeImagePath(inspectTarget.imagePath) && !modalImgError && (
                <div>
                  <h3 className="text-xs font-semibold text-[#526170] mb-2">Attached Photograph</h3>
                  <div className="rounded-xl overflow-hidden border border-[#DCE5EC] max-h-64 bg-[#F4F7FA]">
                    <img
                      src={inspectTarget.imagePath!}
                      alt={`Evidence for ${inspectTarget.complaintId}`}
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
                className="border-t border-[#DCE5EC] pt-6 space-y-4"
              >
                <h3 className="font-display font-semibold text-base text-[#172B3A]">
                  Update Status &amp; Assign Department
                </h3>

                {modalFeedback && (
                  <div className="rounded-lg border border-[#168C83]/40 bg-[#168C83]/10 px-3.5 py-2.5 text-xs font-medium text-[#173B57] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#269B65] shrink-0" aria-hidden="true" />
                    <span>{modalFeedback}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="edit-status"
                      className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                    >
                      New Status
                    </label>
                    <select
                      id="edit-status"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as ComplaintStatus)}
                      className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] bg-white"
                    >
                      {COMPLAINT_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="edit-department"
                      className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                    >
                      Assigned Department
                    </label>
                    <select
                      id="edit-department"
                      value={editDepartment}
                      onChange={(e) => setEditDepartment(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] bg-white"
                    >
                      <option value="">Unassigned</option>
                      {DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {dept}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-remarks"
                    className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                  >
                    Administrator Remarks
                  </label>
                  <textarea
                    id="edit-remarks"
                    rows={3}
                    value={editRemarks}
                    onChange={(e) => setEditRemarks(e.target.value)}
                    placeholder="Add inspection findings, contractor assignment, or resolution notes..."
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A] bg-white"
                  />
                </div>

                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setInspectTarget(null)}
                    className="px-4 py-2 rounded-lg border border-[#DCE5EC] text-xs font-semibold text-[#526170] hover:text-[#172B3A] cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingUpdate}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    {savingUpdate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Save Status Update</span>
                  </button>
                </div>
              </form>

              {/* Audit History */}
              <div className="border-t border-[#DCE5EC] pt-6">
                <h3 className="font-display font-semibold text-sm text-[#172B3A] mb-3">
                  Status History Log
                </h3>
                {loadingDetail ? (
                  <p className="text-xs text-[#526170]">Loading history...</p>
                ) : (
                  <ul className="space-y-3 text-xs">
                    {inspectHistory.map((h) => (
                      <li
                        key={h.historyId}
                        className="rounded-lg bg-[#F4F7FA] border border-[#DCE5EC] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#172B3A]">
                          <span>{h.newStatus}</span>
                          <span className="font-mono text-[11px] text-[#526170] tabular-nums">
                            {formatDateTime(h.updatedAt)}
                          </span>
                        </div>
                        {h.adminRemarks && (
                          <p className="mt-1 text-[#526170]">{h.adminRemarks}</p>
                        )}
                        <p className="mt-1 text-[11px] text-[#526170]">By {h.updatedBy}</p>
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
          className="fixed inset-0 z-50 bg-[#172B3A]/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="bg-white border border-[#DCE5EC] rounded-xl max-w-md w-full p-6">
            <h2 id="delete-modal-title" className="font-display font-bold text-lg text-[#172B3A]">
              Confirm Complaint Deletion
            </h2>
            <p className="mt-2 text-sm text-[#526170]">
              Are you sure you want to permanently remove complaint{' '}
              <span className="font-mono font-semibold text-[#173B57]">
                {deleteTarget.complaintId}
              </span>{' '}
              ({deleteTarget.title})? This action cannot be undone.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#DCE5EC] text-xs font-semibold text-[#526170] hover:text-[#172B3A] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D9534F] hover:bg-[#B93D3A] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete Complaint</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Settings Modal */}
      {accountModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#172B3A]/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-modal-title"
        >
          <div className="bg-white border border-[#DCE5EC] rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#DCE5EC]">
              <h2 id="account-modal-title" className="font-display font-bold text-lg text-[#172B3A]">
                Administrator Account Settings
              </h2>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                aria-label="Close account settings"
                className="w-8 h-8 rounded-lg border border-[#DCE5EC] flex items-center justify-center text-[#526170] hover:text-[#172B3A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {accountFeedback && (
              <div
                role="alert"
                className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  accountFeedback.type === 'success'
                    ? 'border-[#168C83]/40 bg-[#168C83]/10 text-[#173B57]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/8 text-[#B93D3A]'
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
                    text: (err as Error).message || 'Could not update administrator account.',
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
                  className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                >
                  Administrator Name
                </label>
                <input
                  id="acc-name"
                  type="text"
                  required
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A]"
                />
              </div>

              <div>
                <label
                  htmlFor="acc-email"
                  className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                >
                  Administrator Email
                </label>
                <input
                  id="acc-email"
                  type="email"
                  required
                  value={accountEmail}
                  onChange={(e) => setAccountEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A]"
                />
              </div>

              <div>
                <label
                  htmlFor="acc-password"
                  className="block text-xs font-semibold text-[#172B3A] mb-1.5"
                >
                  New Password (leave blank to keep current)
                </label>
                <input
                  id="acc-password"
                  type="password"
                  minLength={8}
                  value={accountPassword}
                  onChange={(e) => setAccountPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] text-sm text-[#172B3A]"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-[#DCE5EC] text-xs font-semibold text-[#526170] hover:text-[#172B3A] cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={accountSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {accountSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
