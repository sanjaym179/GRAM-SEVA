import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bell,
  Building2,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileSearch,
  Loader2,
  MapPin,
  MessageSquareText,
  Navigation,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { CategoryIcon } from '../components/CategoryIcon';
import { CitizenLiveTrackingCard } from '../components/CitizenLiveTrackingCard';
import { PriorityText, StatusIndicator } from '../components/StatusIndicator';
import { useAdminAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  buildCoordinatesText,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsViewUrl,
  fetchCitizenNotifications,
  fetchRecentComplaints,
  submitComplaintAppeal,
  trackComplaint,
} from '../services/api';
import type {
  ComplaintHistoryItem,
  ComplaintSummary,
  NotificationRecord,
} from '../types/complaint';

const LIFECYCLE_STEPS = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
] as const;

function isSafeImagePath(src: string | null): boolean {
  if (!src) return false;
  return src.startsWith('/uploads/') || src.startsWith('/src/assets/images/');
}

export function TrackComplaintPage() {
  const { t } = useTranslation();
  const {
    translateCategory,
    translateDepartment,
    translateStatus,
    formatDate,
  } = useLanguage();
  const { citizenToken, setTrackedComplaintId } = useAdminAuth();

  const [searchParams, setSearchParams] = useSearchParams();
  const queryId = searchParams.get('id') || '';

  const [inputId, setInputId] = useState(queryId);
  const [complaint, setComplaint] = useState<ComplaintSummary | null>(null);
  const [history, setHistory] = useState<ComplaintHistoryItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [recentIds, setRecentIds] = useState<Array<{ complaintId: string; title: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [errorState, setErrorState] = useState<{ key?: string; raw?: string } | null>(null);
  const [imgError, setImgError] = useState(false);

  // Appeal / correction state
  const [appealOpen, setAppealOpen] = useState(false);
  const [appealContact, setAppealContact] = useState('');
  const [appealVillage, setAppealVillage] = useState('');
  const [appealLocation, setAppealLocation] = useState('');
  const [appealNote, setAppealNote] = useState('');
  const [appealSaving, setAppealSaving] = useState(false);
  const [appealFeedback, setAppealFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const performLookup = async (idToFetch: string) => {
    const clean = idToFetch.trim();
    if (!clean) {
      setErrorState({ key: 'track.enterIdPrompt' });
      return;
    }

    setLoading(true);
    setErrorState(null);
    setImgError(false);
    setAppealFeedback(null);

    try {
      const [data, notifData] = await Promise.all([
        trackComplaint(clean),
        fetchCitizenNotifications({ citizenToken, complaintId: clean }).catch(() => ({
          notifications: [],
          unreadCount: 0,
        })),
      ]);
      setComplaint(data.complaint);
      setHistory(data.history);
      setNotifications(notifData.notifications);
      setTrackedComplaintId(data.complaint.complaintId);
      setAppealVillage(data.complaint.villageName || '');
      setAppealLocation(data.complaint.location || '');
    } catch (err) {
      setComplaint(null);
      setHistory([]);
      setNotifications([]);
      const message = (err as Error).message;
      setErrorState(message ? { raw: message } : { key: 'track.notFoundFallback' });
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
      void performLookup(queryId);
    }
  }, [queryId]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = inputId.trim().toUpperCase();
    if (!trimmed) {
      setErrorState({ key: 'track.enterIdShort' });
      return;
    }
    setSearchParams({ id: trimmed });
  };

  const handleQuickSelect = (id: string) => {
    setInputId(id);
    setSearchParams({ id });
  };

  const handleAppealSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!complaint) return;
    setAppealSaving(true);
    setAppealFeedback(null);
    try {
      const res = await submitComplaintAppeal(
        complaint.complaintId,
        {
          appealNote,
          contactVerify: appealContact,
          villageName: appealVillage,
          location: appealLocation,
        },
        citizenToken
      );
      setAppealFeedback({ type: 'success', text: res.message });
      setAppealNote('');
      setAppealOpen(false);
      await performLookup(complaint.complaintId);
    } catch (err) {
      setAppealFeedback({
        type: 'error',
        text: (err as Error).message || 'Could not submit verification appeal.',
      });
    } finally {
      setAppealSaving(false);
    }
  };

  const activeStepIndex = complaint
    ? LIFECYCLE_STEPS.indexOf(complaint.status as (typeof LIFECYCLE_STEPS)[number])
    : -1;

  const dateTimeOptions: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  };

  const needsVerificationOrAppeal =
    complaint?.verification &&
    (complaint.verification.riskScore >= 30 ||
      complaint.verification.adminReviewStatus === 'ADDITIONAL_VERIFICATION' ||
      complaint.verification.adminReviewStatus === 'FLAGGED_FOR_REVIEW');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
      <div className="mb-8">
        <p className="text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1.5">
          {t('track.kicker')}
        </p>
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight">
          {t('track.title')}
        </h1>
        <p className="mt-2 text-sm sm:text-base text-[#526170] dark:text-[#CBD5E1] max-w-2xl">
          {t('track.subtitle')}
        </p>
      </div>

      <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 mb-8 transition-colors">
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-[#526170] dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={inputId}
              onChange={(e) => setInputId(e.target.value)}
              placeholder={t('track.placeholder')}
              aria-label={t('track.placeholder')}
              className="w-full pl-10 pr-4 py-3 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-sm font-mono text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{t('track.searchingBtn')}</span>
              </>
            ) : (
              <span>{t('track.searchBtn')}</span>
            )}
          </button>
        </form>

        {recentIds.length > 0 && (
          <div className="mt-4 pt-4 border-t border-[#DCE5EC] dark:border-[#283A4B] flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#526170] dark:text-[#94A3B8] font-medium mr-1">
              {t('track.recentIds')}
            </span>
            {recentIds.map((item) => (
              <button
                key={item.complaintId}
                type="button"
                onClick={() => handleQuickSelect(item.complaintId)}
                className="font-mono px-2.5 py-1 rounded-md bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:bg-[#173B57] dark:hover:bg-[#168C83] text-[#173B57] dark:text-[#2DD4BF] hover:text-white dark:hover:text-white border border-[#DCE5EC] dark:border-[#283A4B] transition-colors cursor-pointer"
              >
                {item.complaintId}
              </button>
            ))}
          </div>
        )}
      </section>

      {errorState && (
        <div
          role="alert"
          className="mb-8 rounded-xl border border-[#D9534F]/40 bg-white dark:bg-[#162330] p-6 flex items-start gap-3 text-sm text-[#B93D3A] dark:text-[#F87171]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t('track.noticeTitle')}</p>
            <p className="mt-1 text-[#526170] dark:text-[#CBD5E1]">
              {errorState.key ? t(errorState.key) : errorState.raw}
            </p>
          </div>
        </div>
      )}

      {!loading && !complaint && !errorState && (
        <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-12 text-center transition-colors">
          <div className="w-12 h-12 rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] text-[#173B57] dark:text-[#2DD4BF] flex items-center justify-center mx-auto mb-4">
            <FileSearch className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9]">
            {t('track.readyTitle')}
          </h2>
          <p className="mt-1.5 text-sm text-[#526170] dark:text-[#94A3B8] max-w-md mx-auto">
            {t('track.readyDesc')}
          </p>
        </div>
      )}

      {complaint && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-[#DCE5EC] dark:border-[#283A4B]">
              <div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#526170] dark:text-[#94A3B8] mb-2">
                  <span className="font-mono font-bold text-sm text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                    {complaint.complaintId}
                  </span>
                  {complaint.citizenCode && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-xs text-[#526170] dark:text-[#CBD5E1]">
                        {complaint.citizenCode}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#172B3A] dark:text-[#F1F5F9]">
                    <CategoryIcon
                      category={complaint.category}
                      className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]"
                    />
                    {translateCategory(complaint.category)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <PriorityText priority={complaint.priority} />
                </div>
                <h2 className="font-display font-bold text-xl sm:text-2xl text-[#172B3A] dark:text-[#F1F5F9]">
                  {complaint.title}
                </h2>
                {complaint.mergedIntoId && (
                  <p className="mt-1.5 text-xs font-medium text-[#168C83] dark:text-[#2DD4BF]">
                    {t('verification.mergedNotice', { id: complaint.mergedIntoId })}
                  </p>
                )}
              </div>
              <div className="shrink-0">
                <StatusIndicator status={complaint.status} />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-6 border-b border-[#DCE5EC] dark:border-[#283A4B]">
              <div className="flex items-start gap-3">
                <Calendar className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-1" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
                    {t('track.submittedDate')}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                    {formatDate(complaint.createdAt, dateTimeOptions)}
                  </p>
                  <p className="mt-0.5 text-xs text-[#526170] dark:text-[#94A3B8]">
                    {complaint.citizenName}
                    {complaint.citizenMobileMasked ? ` (${complaint.citizenMobileMasked})` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-1" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
                    {t('track.reportedLocation')}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {complaint.location}
                  </p>
                  <p className="text-xs text-[#526170] dark:text-[#94A3B8]">
                    {complaint.villageName}
                    {complaint.wardNumber ? `, ${complaint.wardNumber}` : ''}
                    {complaint.panchayat ? `, ${complaint.panchayat}` : ''}
                    {complaint.taluk ? `, ${complaint.taluk}` : ''}
                    {complaint.district ? `, ${complaint.district}` : ''}
                    {complaint.state ? `, ${complaint.state}` : ''}
                    {complaint.pincode ? ` - ${complaint.pincode}` : ''}
                    {complaint.country ? `, ${complaint.country}` : ''}
                  </p>
                  {complaint.latitude !== null && complaint.longitude !== null && (
                    <div className="mt-1.5 space-y-1.5 text-[11px]">
                      <div className="font-mono text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                        {complaint.latitude.toFixed(5)}, {complaint.longitude.toFixed(5)}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={
                            complaint.googleMapsLinks?.viewUrl ||
                            buildGoogleMapsViewUrl(complaint.latitude, complaint.longitude)
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#168C83] dark:text-[#2DD4BF] hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          <span>{t('gps.viewOnMap')}</span>
                        </a>
                        <a
                          href={
                            complaint.googleMapsLinks?.directionsUrl ||
                            buildGoogleMapsDirectionsUrl(complaint.latitude, complaint.longitude)
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#EA580C] dark:text-[#FBBF24] hover:underline"
                        >
                          <Navigation className="w-3 h-3" aria-hidden="true" />
                          <span>{t('gps.navigateToComplaint')}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            const url =
                              complaint.googleMapsLinks?.viewUrl ||
                              buildGoogleMapsViewUrl(complaint.latitude!, complaint.longitude!);
                            if (typeof navigator !== 'undefined' && navigator.share) {
                              void navigator.share({
                                title: `Gram Seva ${complaint.complaintId}`,
                                text: `${complaint.complaintId} · ${complaint.villageName} — ${url}`,
                                url,
                              });
                            } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
                              void navigator.clipboard.writeText(url);
                            }
                          }}
                          className="inline-flex items-center gap-1 font-semibold text-[#526170] dark:text-[#CBD5E1] hover:text-[#168C83] cursor-pointer"
                        >
                          <Share2 className="w-3 h-3" aria-hidden="true" />
                          <span>{t('gps.shareLocationBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof navigator !== 'undefined' && navigator.clipboard) {
                              void navigator.clipboard.writeText(
                                buildCoordinatesText(complaint.latitude!, complaint.longitude!)
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1 font-semibold text-[#526170] dark:text-[#CBD5E1] hover:text-[#168C83] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          <span>{t('gps.copyCoordinatesBtn')}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Building2 className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-1" aria-hidden="true" />
                <div>
                  <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
                    {t('track.assignedDept')}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {translateDepartment(complaint.assignedDepartment)}
                  </p>
                  {complaint.assignedOfficer && (
                    <p className="mt-0.5 text-xs text-[#526170] dark:text-[#94A3B8] inline-flex items-center gap-1">
                      <UserCheck className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                      <span>{complaint.assignedOfficer}</span>
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-6">
              <div
                className={
                  isSafeImagePath(complaint.imagePath) && !imgError
                    ? 'lg:col-span-7'
                    : 'lg:col-span-12'
                }
              >
                <h3 className="text-xs font-semibold text-[#526170] dark:text-[#94A3B8] mb-1.5">
                  {t('track.issueDesc')}
                </h3>
                <p className="text-sm text-[#172B3A] dark:text-[#CBD5E1] leading-relaxed whitespace-pre-line">
                  {complaint.description}
                </p>

                <div className="mt-5 rounded-xl bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-4 flex items-start gap-3">
                  <MessageSquareText
                    className="w-5 h-5 text-[#173B57] dark:text-[#2DD4BF] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                      {t('track.latestRemarksTitle')}
                    </p>
                    <p className="mt-1 text-sm text-[#526170] dark:text-[#CBD5E1]">
                      {complaint.latestRemarks || t('track.awaitingRemarks')}
                    </p>
                  </div>
                </div>
              </div>

              {isSafeImagePath(complaint.imagePath) && !imgError && (
                <div className="lg:col-span-5">
                  <p className="text-xs font-semibold text-[#526170] dark:text-[#94A3B8] mb-2">
                    {t('track.attachedPhoto')}
                  </p>
                  <div className="rounded-xl overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] aspect-[4/3]">
                    <img
                      src={complaint.imagePath!}
                      alt={`${complaint.complaintId}`}
                      referrerPolicy="no-referrer"
                      onError={() => setImgError(true)}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Real-Time Opt-In GPS Location Tracking & Interactive Map */}
          <CitizenLiveTrackingCard
            complaint={complaint}
            citizenToken={citizenToken}
            onComplaintSynced={() => performLookup(complaint.complaintId)}
          />

          {/* Verification Status & Citizen Appeal / Location Correction */}
          {complaint.verification && (
            <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 space-y-4 transition-colors">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {complaint.verification.riskScore >= 60 ? (
                    <ShieldAlert className="w-5 h-5 text-[#D9534F]" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-5 h-5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  )}
                  <div>
                    <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9]">
                      {t('verification.citizenStatusTitle')}
                    </h3>
                    <p className="text-xs text-[#526170] dark:text-[#94A3B8]">
                      {t('verification.reviewStatusLabel')}: {complaint.verification.adminReviewStatus} ·{' '}
                      {complaint.verification.riskLevel} ({complaint.verification.riskScore}/100)
                    </p>
                  </div>
                </div>

                {(needsVerificationOrAppeal || complaint.status !== 'Resolved') && (
                  <button
                    type="button"
                    onClick={() => setAppealOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] transition-colors cursor-pointer"
                  >
                    <span>{t('verification.updateAppealBtn')}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2.5">
                  <span className="text-[#526170] dark:text-[#94A3B8] block text-[11px]">
                    {t('verification.mobileStatus')}
                  </span>
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {complaint.verification.mobileVerificationStatus}
                  </span>
                </div>
                <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2.5">
                  <span className="text-[#526170] dark:text-[#94A3B8] block text-[11px]">
                    {t('verification.gpsStatus')}
                  </span>
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {complaint.verification.gpsVerificationStatus}
                  </span>
                </div>
                <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2.5">
                  <span className="text-[#526170] dark:text-[#94A3B8] block text-[11px]">
                    {t('verification.dupStatus')}
                  </span>
                  <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {complaint.verification.duplicateDetectionStatus}
                  </span>
                </div>
              </div>

              {appealFeedback && (
                <div
                  role="status"
                  className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                    appealFeedback.type === 'success'
                      ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                      : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                  }`}
                >
                  {appealFeedback.text}
                </div>
              )}

              {appealOpen && (
                <form
                  onSubmit={handleAppealSubmit}
                  className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4 space-y-3 text-xs"
                >
                  <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {t('verification.appealFormTitle')}
                  </p>
                  {!citizenToken && (
                    <div>
                      <label className="block font-medium text-[#526170] dark:text-[#CBD5E1] mb-1">
                        {t('verification.appealContactLabel')}
                      </label>
                      <input
                        type="text"
                        required
                        value={appealContact}
                        onChange={(e) => setAppealContact(e.target.value)}
                        placeholder={t('verification.appealContactPlaceholder')}
                        className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#172B3A] dark:text-[#F1F5F9]"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-[#526170] dark:text-[#CBD5E1] mb-1">
                        {t('fileComplaint.villageLabel')}
                      </label>
                      <input
                        type="text"
                        value={appealVillage}
                        onChange={(e) => setAppealVillage(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#172B3A] dark:text-[#F1F5F9]"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#526170] dark:text-[#CBD5E1] mb-1">
                        {t('fileComplaint.locationLabel')}
                      </label>
                      <input
                        type="text"
                        value={appealLocation}
                        onChange={(e) => setAppealLocation(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#172B3A] dark:text-[#F1F5F9]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-[#526170] dark:text-[#CBD5E1] mb-1">
                      {t('verification.appealNoteLabel')}
                    </label>
                    <textarea
                      rows={3}
                      required
                      minLength={10}
                      value={appealNote}
                      onChange={(e) => setAppealNote(e.target.value)}
                      placeholder={t('verification.appealNotePlaceholder')}
                      className="w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#172B3A] dark:text-[#F1F5F9]"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAppealOpen(false)}
                      className="px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-[#526170] dark:text-[#CBD5E1] cursor-pointer"
                    >
                      {t('admin.deleteModal.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={appealSaving}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] text-white font-semibold cursor-pointer"
                    >
                      {appealSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                      <span>{t('verification.submitAppealBtn')}</span>
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {/* Resolution Progress Tracker */}
          <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors">
            <h3 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9] mb-6">
              {t('track.trackerTitle')}
            </h3>

            {complaint.status === 'Rejected' ? (
              <div className="rounded-xl border border-[#D9534F]/40 bg-[#D9534F]/6 dark:bg-[#D9534F]/15 p-5 flex items-start gap-3">
                <XCircle
                  className="w-6 h-6 text-[#B93D3A] dark:text-[#F87171] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-display font-semibold text-base text-[#B93D3A] dark:text-[#FCA5A5]">
                    {t('track.rejectedTitle')}
                  </p>
                  <p className="mt-1 text-sm text-[#526170] dark:text-[#CBD5E1]">
                    {complaint.latestRemarks || t('track.rejectedFallback')}
                  </p>
                  <Link
                    to="/file-complaint"
                    className="mt-3 inline-flex text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] hover:text-[#168C83]"
                  >
                    {t('track.fileClarified')}
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                {LIFECYCLE_STEPS.map((step, index) => {
                  const completed = activeStepIndex > index || complaint.status === 'Resolved';
                  const current = activeStepIndex === index && complaint.status !== 'Resolved';
                  return (
                    <div
                      key={step}
                      className="relative flex sm:flex-col items-center sm:items-start gap-3"
                    >
                      <div className="flex items-center w-auto sm:w-full">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border transition-colors ${
                            completed
                              ? 'bg-[#269B65] border-[#269B65] text-white'
                              : current
                                ? 'bg-[#F4A340] border-[#F4A340] text-[#172B3A]'
                                : 'bg-[#F4F7FA] dark:bg-[#1D2D3D] border-[#DCE5EC] dark:border-[#283A4B] text-[#526170] dark:text-[#94A3B8]'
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
                              activeStepIndex > index
                                ? 'bg-[#269B65]'
                                : 'bg-[#DCE5EC] dark:bg-[#283A4B]'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <div>
                        <p
                          className={`text-sm font-semibold ${
                            completed || current
                              ? 'text-[#172B3A] dark:text-[#F1F5F9]'
                              : 'text-[#526170] dark:text-[#94A3B8]'
                          }`}
                        >
                          {translateStatus(step)}
                        </p>
                        <p className="text-xs text-[#526170] dark:text-[#94A3B8]">
                          {completed
                            ? t('track.completed')
                            : current
                              ? t('track.currentStage')
                              : t('track.pending')}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Citizen Real-Time Notifications for this Complaint */}
          {notifications.length > 0 && (
            <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors">
              <h3 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9] mb-4 flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('notifications.citizenFeedTitle')}</span>
              </h3>
              <ul className="space-y-3 text-xs">
                {notifications.map((n) => (
                  <li
                    key={n.notificationId}
                    className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                        {n.subject || n.notificationType}
                      </p>
                      <p className="mt-0.5 text-[#526170] dark:text-[#CBD5E1]">{n.message}</p>
                    </div>
                    <span className="font-mono text-[11px] text-[#526170] dark:text-[#94A3B8] tabular-nums shrink-0">
                      {formatDate(n.createdAt, dateTimeOptions)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Complaint History */}
          <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors">
            <h3 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9] mb-6">
              {t('track.historyTitle')}
            </h3>

            <ol className="space-y-5">
              {history.map((entry, idx) => (
                <li
                  key={entry.historyId}
                  className="relative pl-7 pb-5 border-b border-[#DCE5EC] dark:border-[#283A4B] last:border-b-0 last:pb-0"
                >
                  <span
                    className={`absolute left-0 top-1 w-3.5 h-3.5 rounded-full border-2 ${
                      idx === history.length - 1
                        ? 'bg-[#168C83] border-[#168C83]'
                        : 'bg-white dark:bg-[#162330] border-[#173B57] dark:border-[#93C5FD]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                      <span>{translateStatus(entry.newStatus)}</span>
                      {entry.previousStatus && (
                        <span className="text-xs font-normal text-[#526170] dark:text-[#94A3B8]">
                          {t('track.fromStatus', { status: translateStatus(entry.previousStatus) })}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-[#526170] dark:text-[#94A3B8] tabular-nums">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      {formatDate(entry.updatedAt, dateTimeOptions)}
                    </span>
                  </div>
                  {entry.adminRemarks && (
                    <p className="mt-1.5 text-sm text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                      {entry.adminRemarks}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-[#526170] dark:text-[#94A3B8]">
                    {t('track.updatedBy', { name: entry.updatedBy })}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </div>
  );
}
