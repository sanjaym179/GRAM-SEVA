import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  Clock,
  FileSearch,
  Loader2,
  MapPin,
  MessageSquareText,
  Search,
  XCircle,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { CategoryIcon } from '../components/CategoryIcon';
import { PriorityText, StatusIndicator } from '../components/StatusIndicator';
import { fetchRecentComplaints, trackComplaint } from '../services/api';
import type { ComplaintHistoryItem, ComplaintSummary } from '../types/complaint';

const LIFECYCLE_STEPS = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
] as const;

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

export function TrackComplaintPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryId = searchParams.get('id') || '';

  const [inputId, setInputId] = useState(queryId);
  const [complaint, setComplaint] = useState<ComplaintSummary | null>(null);
  const [history, setHistory] = useState<ComplaintHistoryItem[]>([]);
  const [recentIds, setRecentIds] = useState<Array<{ complaintId: string; title: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const performLookup = async (idToFetch: string) => {
    const clean = idToFetch.trim();
    if (!clean) {
      setError('Please enter a Complaint ID (for example, GS-2026-0001).');
      return;
    }

    setLoading(true);
    setError(null);
    setImgError(false);

    try {
      const data = await trackComplaint(clean);
      setComplaint(data.complaint);
      setHistory(data.history);
    } catch (err) {
      setComplaint(null);
      setHistory([]);
      setError((err as Error).message || 'Could not find a complaint with that ID.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecentComplaints()
      .then((rows) => {
        setRecentIds(rows.slice(0, 4).map((r) => ({ complaintId: r.complaintId, title: r.title })));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (queryId) {
      setInputId(queryId);
      performLookup(queryId);
    }
  }, [queryId]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = inputId.trim().toUpperCase();
    if (!trimmed) {
      setError('Please enter a Complaint ID.');
      return;
    }
    setSearchParams({ id: trimmed });
  };

  const handleQuickSelect = (id: string) => {
    setInputId(id);
    setSearchParams({ id });
  };

  const activeStepIndex = complaint
    ? LIFECYCLE_STEPS.indexOf(complaint.status as (typeof LIFECYCLE_STEPS)[number])
    : -1;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
      <div className="mb-8">
        <p className="text-sm font-semibold text-[#168C83] mb-1.5">Citizen Status Lookup</p>
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight">
          Track Complaint Status
        </h1>
        <p className="mt-2 text-sm sm:text-base text-[#526170] max-w-2xl">
          Enter your unique Gram Seva Complaint ID to inspect current resolution stage, assigned department, administrator remarks, and full update history.
        </p>
      </div>

      {/* Search Card */}
      <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 mb-8">
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-[#526170] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={inputId}
              onChange={(e) => setInputId(e.target.value)}
              placeholder="Enter Complaint ID (e.g., GS-2026-0001)"
              aria-label="Complaint ID"
              className="w-full pl-10 pr-4 py-3 rounded-lg border border-[#DCE5EC] text-sm font-mono text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Searching...</span>
              </>
            ) : (
              <span>Track Status</span>
            )}
          </button>
        </form>

        {recentIds.length > 0 && (
          <div className="mt-4 pt-4 border-t border-[#DCE5EC] flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#526170] font-medium mr-1">Recent IDs:</span>
            {recentIds.map((item) => (
              <button
                key={item.complaintId}
                type="button"
                onClick={() => handleQuickSelect(item.complaintId)}
                className="font-mono px-2.5 py-1 rounded-md bg-[#F4F7FA] hover:bg-[#173B57] text-[#173B57] hover:text-white border border-[#DCE5EC] transition-colors cursor-pointer"
              >
                {item.complaintId}
              </button>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="mb-8 rounded-xl border border-[#D9534F]/40 bg-white p-6 flex items-start gap-3 text-sm text-[#B93D3A]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Complaint Lookup Notice</p>
            <p className="mt-1 text-[#526170]">{error}</p>
          </div>
        </div>
      )}

      {!loading && !complaint && !error && (
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-12 text-center">
          <div className="w-12 h-12 rounded-lg bg-[#F4F7FA] border border-[#DCE5EC] text-[#173B57] flex items-center justify-center mx-auto mb-4">
            <FileSearch className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="font-display font-semibold text-lg text-[#172B3A]">
            Ready to Check Your Report
          </h2>
          <p className="mt-1.5 text-sm text-[#526170] max-w-md mx-auto">
            Enter a Complaint ID above or select one of the recent sample IDs to view its progress timeline.
          </p>
        </div>
      )}

      {complaint && (
        <div className="space-y-6">
          {/* Summary Details Card */}
          <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-[#DCE5EC]">
              <div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#526170] mb-2">
                  <span className="font-mono font-bold text-sm text-[#173B57] tabular-nums">
                    {complaint.complaintId}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#172B3A]">
                    <CategoryIcon category={complaint.category} className="w-4 h-4 text-[#168C83]" />
                    {complaint.category}
                  </span>
                  <span aria-hidden="true">·</span>
                  <PriorityText priority={complaint.priority} />
                </div>
                <h2 className="font-display font-bold text-xl sm:text-2xl text-[#172B3A]">
                  {complaint.title}
                </h2>
              </div>
              <div className="shrink-0">
                <StatusIndicator status={complaint.status} />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-6 border-b border-[#DCE5EC]">
              <div className="flex items-start gap-3">
                <Calendar className="w-4 h-4 text-[#168C83] shrink-0 mt-1" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-[#526170]">Submitted Date</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#172B3A] tabular-nums">
                    {formatDateTime(complaint.createdAt)}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#168C83] shrink-0 mt-1" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-[#526170]">Reported Location</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#172B3A]">
                    {complaint.location}
                  </p>
                  <p className="text-xs text-[#526170]">{complaint.villageName}</p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Building2 className="w-4 h-4 text-[#168C83] shrink-0 mt-1" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-[#526170]">Assigned Department</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#172B3A]">
                    {complaint.assignedDepartment || 'Pending Assignment'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-6">
              <div className={isSafeImagePath(complaint.imagePath) && !imgError ? 'lg:col-span-7' : 'lg:col-span-12'}>
                <h3 className="text-xs font-semibold text-[#526170] mb-1.5">
                  Reported Issue Description
                </h3>
                <p className="text-sm text-[#172B3A] leading-relaxed whitespace-pre-line">
                  {complaint.description}
                </p>

                <div className="mt-5 rounded-xl bg-[#F4F7FA] border border-[#DCE5EC] p-4 flex items-start gap-3">
                  <MessageSquareText
                    className="w-5 h-5 text-[#173B57] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#172B3A]">
                      Latest Administrator Remarks
                    </p>
                    <p className="mt-1 text-sm text-[#526170]">
                      {complaint.latestRemarks || 'Awaiting initial administrator review.'}
                    </p>
                  </div>
                </div>
              </div>

              {isSafeImagePath(complaint.imagePath) && !imgError && (
                <div className="lg:col-span-5">
                  <p className="text-xs font-semibold text-[#526170] mb-2">Attached Photograph</p>
                  <div className="rounded-xl overflow-hidden border border-[#DCE5EC] bg-[#F4F7FA] aspect-[4/3]">
                    <img
                      src={complaint.imagePath!}
                      alt={`Evidence photograph for ${complaint.complaintId}`}
                      referrerPolicy="no-referrer"
                      onError={() => setImgError(true)}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Visual Progress Tracker */}
          <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8">
            <h3 className="font-display font-semibold text-lg text-[#172B3A] mb-6">
              Resolution Progress Tracker
            </h3>

            {complaint.status === 'Rejected' ? (
              <div className="rounded-xl border border-[#D9534F]/40 bg-[#D9534F]/6 p-5 flex items-start gap-3">
                <XCircle className="w-6 h-6 text-[#B93D3A] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-display font-semibold text-base text-[#B93D3A]">
                    Complaint Closed as Rejected
                  </p>
                  <p className="mt-1 text-sm text-[#526170]">
                    {complaint.latestRemarks ||
                      'This report was closed by Panchayat administrators. Please see the history log below or submit a clarified report.'}
                  </p>
                  <Link
                    to="/file-complaint"
                    className="mt-3 inline-flex text-xs font-semibold text-[#173B57] hover:text-[#168C83]"
                  >
                    File a clarified report →
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                {LIFECYCLE_STEPS.map((step, index) => {
                  const completed = activeStepIndex > index || complaint.status === 'Resolved';
                  const current = activeStepIndex === index && complaint.status !== 'Resolved';
                  return (
                    <div key={step} className="relative flex sm:flex-col items-center sm:items-start gap-3">
                      <div className="flex items-center w-auto sm:w-full">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border transition-colors ${
                            completed
                              ? 'bg-[#269B65] border-[#269B65] text-white'
                              : current
                                ? 'bg-[#F4A340] border-[#F4A340] text-[#172B3A]'
                                : 'bg-[#F4F7FA] border-[#DCE5EC] text-[#526170]'
                          }`}
                        >
                          {completed ? (
                            <Check className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <span className="tabular-nums">{index + 1}</span>
                          )}
                        </div>
                        {index < LIFECYCLE_STEPS.length - 1 && (
                          <div
                            className={`hidden sm:block flex-1 h-0.5 mx-2 ${
                              activeStepIndex > index ? 'bg-[#269B65]' : 'bg-[#DCE5EC]'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <div>
                        <p
                          className={`text-sm font-semibold ${
                            completed || current ? 'text-[#172B3A]' : 'text-[#526170]'
                          }`}
                        >
                          {step}
                        </p>
                        <p className="text-xs text-[#526170]">
                          {completed ? 'Completed' : current ? 'Current stage' : 'Pending'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Complete Complaint History Timeline */}
          <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8">
            <h3 className="font-display font-semibold text-lg text-[#172B3A] mb-6">
              Complaint History &amp; Update Timeline
            </h3>

            <ol className="space-y-5">
              {history.map((entry, idx) => (
                <li
                  key={entry.historyId}
                  className="relative pl-7 pb-5 border-b border-[#DCE5EC] last:border-b-0 last:pb-0"
                >
                  <span
                    className={`absolute left-0 top-1 w-3.5 h-3.5 rounded-full border-2 ${
                      idx === history.length - 1
                        ? 'bg-[#168C83] border-[#168C83]'
                        : 'bg-white border-[#173B57]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#172B3A]">
                      <span>{entry.newStatus}</span>
                      {entry.previousStatus && (
                        <span className="text-xs font-normal text-[#526170]">
                          (from {entry.previousStatus})
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-[#526170] tabular-nums">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      {formatDateTime(entry.updatedAt)}
                    </span>
                  </div>
                  {entry.adminRemarks && (
                    <p className="mt-1.5 text-sm text-[#526170] leading-relaxed">
                      {entry.adminRemarks}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-[#526170]">Updated by: {entry.updatedBy}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </div>
  );
}
