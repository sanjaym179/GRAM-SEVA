import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  fetchAdminVerifications,
  mergeDuplicateComplaint,
  submitAdminVerificationDecision,
} from '../services/api';
import type { ComplaintSummary } from '../types/complaint';

interface AdminVerificationPanelProps {
  token: string;
  onInspectComplaint: (complaint: ComplaintSummary) => void;
  onRefreshDashboard: () => Promise<void>;
}

const FILTER_CLASS =
  'px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30';

export function AdminVerificationPanel({
  token,
  onInspectComplaint,
  onRefreshDashboard,
}: AdminVerificationPanelProps) {
  const { t } = useTranslation();

  const [items, setItems] = useState<ComplaintSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [riskFilter, setRiskFilter] = useState('ALL');
  const [reviewFilter, setReviewFilter] = useState('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [mergeTargetInput, setMergeTargetInput] = useState<Record<string, string>>({});

  const loadVerifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminVerifications(token, {
        riskLevel: riskFilter,
        reviewStatus: reviewFilter,
      });
      setItems(res.verifications);
    } catch {
      // Handled gracefully
    } finally {
      setLoading(false);
    }
  }, [token, riskFilter, reviewFilter]);

  useEffect(() => {
    void loadVerifications();
  }, [loadVerifications]);

  const handleDecision = async (
    complaintId: string,
    decision: 'APPROVED' | 'ADDITIONAL_VERIFICATION' | 'FLAGGED_FOR_REVIEW' | 'REJECT_SPAM'
  ) => {
    setBusyId(complaintId);
    setFeedback(null);
    try {
      const res = await submitAdminVerificationDecision(token, complaintId, { decision });
      setFeedback(res.message);
      await Promise.all([loadVerifications(), onRefreshDashboard()]);
    } catch (err) {
      setFeedback((err as Error).message || 'Verification action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMergeOrLink = async (
    sourceId: string,
    defaultTargetId: string,
    action: 'MERGE' | 'LINK'
  ) => {
    const targetComplaintId = (mergeTargetInput[sourceId] || defaultTargetId || '').trim().toUpperCase();
    if (!targetComplaintId) return;
    setBusyId(sourceId);
    setFeedback(null);
    try {
      const res = await mergeDuplicateComplaint(token, sourceId, { targetComplaintId, action });
      setFeedback(res.message);
      await Promise.all([loadVerifications(), onRefreshDashboard()]);
    } catch (err) {
      setFeedback((err as Error).message || 'Duplicate merge failed.');
    } finally {
      setBusyId(null);
    }
  };

  const riskColor = (score: number) =>
    score >= 80
      ? 'text-[#DC2626] dark:text-[#F87171]'
      : score >= 60
        ? 'text-[#EA580C] dark:text-[#FBBF24]'
        : score >= 30
          ? 'text-[#A87010] dark:text-[#FDE68A]'
          : 'text-[#16A34A] dark:text-[#34D399]';

  return (
    <section
      aria-labelledby="verification-panel-heading"
      className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 sm:p-6 space-y-5 transition-colors"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2
            id="verification-panel-heading"
            className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2"
          >
            <ShieldAlert className="w-5 h-5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            <span>{t('verification.adminPanelTitle')}</span>
          </h2>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('verification.adminPanelSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            aria-label={t('verification.filterRisk')}
            className={FILTER_CLASS}
          >
            <option value="ALL">{t('verification.allRiskLevels')}</option>
            <option value="Critical Risk">Critical Risk (80–100)</option>
            <option value="High Risk">High Risk (60–79)</option>
            <option value="Medium Risk">Medium Risk (30–59)</option>
            <option value="Low Risk">Low Risk (0–29)</option>
          </select>

          <select
            value={reviewFilter}
            onChange={(e) => setReviewFilter(e.target.value)}
            aria-label={t('verification.filterReview')}
            className={FILTER_CLASS}
          >
            <option value="ALL">{t('verification.allReviewStatuses')}</option>
            <option value="FLAGGED_FOR_REVIEW">Flagged for Review</option>
            <option value="APPEAL_SUBMITTED">Appeal Submitted</option>
            <option value="ADDITIONAL_VERIFICATION">Additional Verification</option>
            <option value="PENDING_REVIEW">Pending Review</option>
            <option value="APPROVED">Approved</option>
            <option value="AUTO_CLEARED">Auto Cleared</option>
          </select>

          <button
            type="button"
            onClick={() => void loadVerifications()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t('admin.refresh')}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-lg border border-[#168C83]/40 bg-[#168C83]/10 px-3.5 py-2.5 text-xs font-medium text-[#173B57] dark:text-[#F1F5F9] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="space-y-3">
        {loading && items.length === 0 ? (
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] py-8 text-center">
            {t('admin.table.loading')}
          </p>
        ) : items.length === 0 ? (
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] py-8 text-center">
            {t('verification.noItems')}
          </p>
        ) : (
          items.map((item) => {
            const ver = item.verification;
            const score = ver?.riskScore ?? 0;
            const dups = item.duplicateLinks ?? [];
            const isBusy = busyId === item.complaintId;

            return (
              <div
                key={item.complaintId}
                className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4 space-y-3 text-xs"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onInspectComplaint(item)}
                        className="font-mono font-bold text-[#173B57] dark:text-[#2DD4BF] hover:underline cursor-pointer"
                      >
                        {item.complaintId}
                      </button>
                      <span className="font-mono text-[11px] text-[#526170] dark:text-[#94A3B8]">
                        {item.citizenCode || ver?.citizenCode || '—'}
                      </span>
                      <span className="text-[#172B3A] dark:text-[#F1F5F9] font-semibold truncate">
                        {item.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
                      {item.citizenName} ({item.citizenMobileMasked || item.citizenMobile}) · {item.villageName}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div className="text-right">
                      <span className="block text-[10px] text-[#526170] dark:text-[#94A3B8]">
                        {t('verification.riskScoreLabel')}
                      </span>
                      <span className={`font-mono font-bold text-sm tabular-nums ${riskColor(score)}`}>
                        {score}/100 ({ver?.riskLevel || 'Low Risk'})
                      </span>
                    </div>
                    <span className="px-2.5 py-1 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                      {ver?.adminReviewStatus || 'AUTO_CLEARED'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                    <span className="text-[#526170] dark:text-[#94A3B8]">{t('verification.mobileStatus')}: </span>
                    <strong className="text-[#172B3A] dark:text-[#F1F5F9]">
                      {ver?.mobileVerificationStatus || 'UNVERIFIED'}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                    <span className="text-[#526170] dark:text-[#94A3B8]">{t('verification.gpsStatus')}: </span>
                    <strong className="text-[#172B3A] dark:text-[#F1F5F9]">
                      {ver?.gpsVerificationStatus || 'NO_GPS'}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                    <span className="text-[#526170] dark:text-[#94A3B8]">{t('verification.dupStatus')}: </span>
                    <strong className="text-[#172B3A] dark:text-[#F1F5F9]">
                      {ver?.duplicateDetectionStatus || 'CLEAR'}
                    </strong>
                  </div>
                </div>

                {ver && ver.reasons.length > 0 && (
                  <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2 text-[11px] text-[#526170] dark:text-[#CBD5E1] flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#E5A12C] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{ver.reasons.join(' · ')}</span>
                  </div>
                )}

                {ver?.citizenAppealNote && (
                  <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#168C83]/40 px-3 py-2 text-[11px] text-[#172B3A] dark:text-[#F1F5F9]">
                    <strong>{t('verification.citizenAppealLabel')}:</strong> {ver.citizenAppealNote}
                  </div>
                )}

                {/* Duplicate Links & Merge Controls */}
                {(dups.length > 0 || item.mergedIntoId) && (
                  <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] p-3 space-y-2 text-[11px]">
                    <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-1.5">
                      <GitMerge className="w-3.5 h-3.5 text-[#168C83]" aria-hidden="true" />
                      <span>{t('verification.possibleDuplicatesTitle')}</span>
                    </p>
                    {dups.map((d) => (
                      <div
                        key={d.linkId}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-[#DCE5EC] dark:border-[#283A4B] pt-2"
                      >
                        <div>
                          <span className="font-mono font-bold text-[#173B57] dark:text-[#2DD4BF]">
                            {d.targetComplaintId}
                          </span>{' '}
                          <span className="text-[#526170] dark:text-[#CBD5E1]">
                            ({Math.round(d.similarityScore * 100)}% · {d.linkType}) — {d.matchReasons.join(', ')}
                          </span>
                        </div>
                        {d.linkType === 'DETECTED' && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMergeOrLink(item.complaintId, d.targetComplaintId, 'LINK')}
                              className="px-2.5 py-1 rounded border border-[#DCE5EC] dark:border-[#283A4B] hover:border-[#168C83] font-semibold cursor-pointer"
                            >
                              {t('verification.linkBtn')}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMergeOrLink(item.complaintId, d.targetComplaintId, 'MERGE')}
                              className="px-2.5 py-1 rounded bg-[#173B57] hover:bg-[#168C83] text-white font-semibold cursor-pointer"
                            >
                              {t('verification.mergeBtn')}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Human Verification Review Actions + Manual Merge Input */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDecision(item.complaintId, 'APPROVED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                      <span>{t('verification.approveBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDecision(item.complaintId, 'ADDITIONAL_VERIFICATION')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#E5A12C] text-[11px] font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                    >
                      <span>{t('verification.requestMoreBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDecision(item.complaintId, 'REJECT_SPAM')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#D9534F]/40 bg-white dark:bg-[#162330] hover:bg-[#D9534F]/10 text-[11px] font-semibold text-[#B93D3A] dark:text-[#F87171] cursor-pointer"
                    >
                      <span>{t('verification.confirmSpamBtn')}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Merge into ID (e.g. GS-2026-0001)"
                      value={mergeTargetInput[item.complaintId] || ''}
                      onChange={(e) =>
                        setMergeTargetInput((prev) => ({ ...prev, [item.complaintId]: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[11px] font-mono text-[#172B3A] dark:text-[#F1F5F9] w-44"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !mergeTargetInput[item.complaintId]?.trim()}
                      onClick={() => void handleMergeOrLink(item.complaintId, '', 'MERGE')}
                      className="px-2.5 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] disabled:opacity-50 text-[11px] font-semibold cursor-pointer"
                    >
                      {t('verification.mergeBtn')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
