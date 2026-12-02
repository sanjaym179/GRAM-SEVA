import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  Navigation,
  PhoneCall,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ComplaintLocationPicker,
  type GpsLocationState,
} from '../components/ComplaintLocationPicker';
import { useAdminAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  buildCoordinatesText,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsViewUrl,
  requestCitizenOtp,
  submitComplaint,
  verifyCitizenOtp,
} from '../services/api';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_PRIORITIES,
  type ComplaintPriority,
  type GoogleMapsLinks,
  type VerificationSummary,
} from '../types/complaint';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

interface FormState {
  title: string;
  description: string;
  category: string;
  priority: ComplaintPriority;
  location: string;
  wardNumber: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  villageName: string;
}

const INPUT_BASE_CLASS =
  'w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] transition-colors';

export function FileComplaintPage() {
  const { t } = useTranslation();
  const { translateCategory, translatePriority } = useLanguage();
  const { citizenToken, citizenProfile, setCitizenSession, setTrackedComplaintId } = useAdminAuth();
  const [searchParams] = useSearchParams();
  const initialCategory = searchParams.get('category') || '';
  const validInitialCategory = COMPLAINT_CATEGORIES.includes(
    initialCategory as (typeof COMPLAINT_CATEGORIES)[number],
  )
    ? initialCategory
    : COMPLAINT_CATEGORIES[0];

  const [form, setForm] = useState<FormState>({
    title: '',
    description: '',
    category: validInitialCategory,
    priority: 'Medium',
    location: '',
    wardNumber: '',
    fullName: citizenProfile?.fullName || '',
    email: citizenProfile?.email || '',
    mobileNumber: citizenProfile?.mobileNumber || '',
    villageName: '',
  });

  const [gpsLocation, setGpsLocation] = useState<GpsLocationState>({
    latitude: null,
    longitude: null,
    deviceLatitude: null,
    deviceLongitude: null,
    accuracy: null,
    source: 'NONE',
    street: '',
    villageArea: '',
    panchayat: '',
    taluk: '',
    district: '',
    state: '',
    pincode: '',
    country: '',
    reverseDistrict: '',
    reverseVillage: '',
    locationVerified: false,
    trackingEnabled: false,
    trackingStatus: 'STOPPED',
    consentGranted: true,
    lastUpdatedAt: null,
  });

  // Citizen OTP state
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpNotice, setOtpNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
    requiredEnvVars?: string[];
  } | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileErrorKey, setFileErrorKey] = useState<string | null>(null);
  const [fieldErrorKeys, setFieldErrorKeys] = useState<Record<string, string>>({});
  const [submitErrorMsg, setSubmitErrorMsg] = useState<{ key?: string; raw?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [submittedResult, setSubmittedResult] = useState<{
    complaintId: string;
    citizenCode: string;
    createdAt: string;
    location: string;
    villageName: string;
    latitude?: number | null;
    longitude?: number | null;
    googleMapsLinks?: GoogleMapsLinks;
    verification?: VerificationSummary;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [coordsCopied, setCoordsCopied] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (
      initialCategory &&
      COMPLAINT_CATEGORIES.includes(initialCategory as (typeof COMPLAINT_CATEGORIES)[number])
    ) {
      setForm((prev) => ({ ...prev, category: initialCategory }));
    }
  }, [initialCategory]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFieldChange = (field: keyof FormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (fieldErrorKeys[field]) {
      setFieldErrorKeys((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSendOtp = async () => {
    setOtpNotice(null);
    if (!/^[0-9+\-\s()]{8,16}$/.test(form.mobileNumber.trim())) {
      setOtpNotice({ type: 'error', text: t('fileComplaint.errors.mobileInvalid') });
      return;
    }
    setOtpSending(true);
    try {
      const res = await requestCitizenOtp({
        mobileNumber: form.mobileNumber.trim(),
        email: form.email.trim() || undefined,
        fullName: form.fullName.trim() || undefined,
      });
      if (!res.smsConfigured || res.deliveryStatus === 'PENDING_CONFIG') {
        setOtpRequested(false);
        setOtpNotice({
          type: 'warning',
          text: res.message,
          requiredEnvVars: res.requiredEnvVars,
        });
      } else {
        setOtpRequested(true);
        setOtpNotice({ type: 'success', text: res.message });
      }
    } catch (err) {
      setOtpNotice({
        type: 'error',
        text: (err as Error).message || 'Could not send verification OTP.',
      });
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyOtp = async () => {
    setOtpNotice(null);
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setOtpNotice({ type: 'error', text: t('verification.enterSixDigitOtp') });
      return;
    }
    setOtpVerifying(true);
    try {
      const res = await verifyCitizenOtp({
        mobileNumber: form.mobileNumber.trim(),
        otp: otpCode.trim(),
        fullName: form.fullName.trim() || undefined,
        email: form.email.trim() || undefined,
      });
      setCitizenSession(res.token, res.citizen);
      setOtpRequested(false);
      setOtpCode('');
      setOtpNotice({
        type: 'success',
        text: `${res.message} Citizen ID: ${res.citizen.citizenCode}`,
      });
    } catch (err) {
      setOtpNotice({
        type: 'error',
        text: (err as Error).message || 'OTP verification failed.',
      });
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleFileSelection = (event: ChangeEvent<HTMLInputElement>) => {
    setFileErrorKey(null);
    const file = event.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      setFileErrorKey('fileComplaint.errors.fileType');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setFileErrorKey('fileComplaint.errors.fileSize');
      event.target.value = '';
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleRemoveImage = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setFileErrorKey(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const validateClient = (): boolean => {
    const errors: Record<string, string> = {};
    if (form.title.trim().length < 5) {
      errors.title = 'fileComplaint.errors.titleMin';
    }
    if (form.description.trim().length < 15) {
      errors.description = 'fileComplaint.errors.descMin';
    }
    if (!form.category) {
      errors.category = 'fileComplaint.errors.categoryReq';
    }
    if (!form.location.trim()) {
      errors.location = 'fileComplaint.errors.locationReq';
    }
    if (form.fullName.trim().length < 2) {
      errors.fullName = 'fileComplaint.errors.nameReq';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errors.email = 'fileComplaint.errors.emailInvalid';
    }
    if (!/^[0-9+\-\s()]{8,16}$/.test(form.mobileNumber.trim())) {
      errors.mobileNumber = 'fileComplaint.errors.mobileInvalid';
    }
    if (form.villageName.trim().length < 2) {
      errors.villageName = 'fileComplaint.errors.villageReq';
    }

    setFieldErrorKeys(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitErrorMsg(null);

    if (!validateClient()) {
      setSubmitErrorMsg({ key: 'fileComplaint.errors.reviewFields' });
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('title', form.title.trim());
      formData.append('description', form.description.trim());
      formData.append('category', form.category);
      formData.append('priority', form.priority);
      formData.append('location', form.location.trim());
      if (form.wardNumber.trim()) formData.append('wardNumber', form.wardNumber.trim());
      formData.append('fullName', form.fullName.trim());
      formData.append('email', form.email.trim());
      formData.append('mobileNumber', form.mobileNumber.trim());
      formData.append('villageName', form.villageName.trim());
      if (gpsLocation.street) formData.append('street', gpsLocation.street);
      if (gpsLocation.panchayat) formData.append('panchayat', gpsLocation.panchayat);
      if (gpsLocation.taluk) formData.append('taluk', gpsLocation.taluk);
      if (gpsLocation.latitude !== null && gpsLocation.longitude !== null) {
        formData.append('latitude', String(gpsLocation.latitude));
        formData.append('longitude', String(gpsLocation.longitude));
        if (gpsLocation.deviceLatitude !== null && gpsLocation.deviceLongitude !== null) {
          formData.append('deviceLatitude', String(gpsLocation.deviceLatitude));
          formData.append('deviceLongitude', String(gpsLocation.deviceLongitude));
        }
        if (gpsLocation.accuracy !== null) {
          formData.append('locationAccuracy', String(gpsLocation.accuracy));
        }
        formData.append('locationSource', gpsLocation.source === 'NONE' ? 'GPS' : gpsLocation.source);
      } else {
        formData.append('locationSource', 'NONE');
      }
      if (gpsLocation.district) formData.append('district', gpsLocation.district);
      if (gpsLocation.state) formData.append('state', gpsLocation.state);
      if (gpsLocation.pincode) formData.append('pincode', gpsLocation.pincode);
      if (gpsLocation.country) formData.append('country', gpsLocation.country);
      if (gpsLocation.trackingEnabled) {
        formData.append('trackingEnabled', '1');
        formData.append('trackingStatus', gpsLocation.trackingStatus || 'ACTIVE');
      }
      if (gpsLocation.consentGranted) formData.append('consentGranted', '1');
      if (gpsLocation.locationVerified) formData.append('locationVerified', '1');
      if (gpsLocation.reverseDistrict) formData.append('gpsReverseDistrict', gpsLocation.reverseDistrict);
      if (gpsLocation.reverseVillage) formData.append('gpsReverseVillage', gpsLocation.reverseVillage);
      if (selectedFile) {
        formData.append('image', selectedFile);
      }

      const result = await submitComplaint(formData, citizenToken);
      setTrackedComplaintId(result.complaintId);
      setSubmittedResult({
        complaintId: result.complaintId,
        citizenCode: result.citizenCode,
        createdAt: result.createdAt,
        location: form.location.trim(),
        villageName: form.villageName.trim(),
        latitude: result.locationData?.latitude ?? null,
        longitude: result.locationData?.longitude ?? null,
        googleMapsLinks: result.googleMapsLinks,
        verification: result.verification,
      });
      handleRemoveImage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const typedErr = err as Error & { fieldErrors?: Record<string, string> };
      if (typedErr.fieldErrors) {
        setFieldErrorKeys(typedErr.fieldErrors);
      }
      setSubmitErrorMsg(
        typedErr.message
          ? { raw: typedErr.message }
          : { key: 'fileComplaint.errors.submitFailed' },
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyId = async () => {
    if (!submittedResult) return;
    try {
      await navigator.clipboard.writeText(submittedResult.complaintId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleCopyCoordinates = async () => {
    if (
      submittedResult?.latitude === null ||
      submittedResult?.latitude === undefined ||
      submittedResult?.longitude === null ||
      submittedResult?.longitude === undefined
    ) {
      return;
    }
    try {
      await navigator.clipboard.writeText(
        buildCoordinatesText(submittedResult.latitude, submittedResult.longitude)
      );
      setCoordsCopied(true);
      setTimeout(() => setCoordsCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleShareSubmittedLocation = async () => {
    if (
      submittedResult?.latitude === null ||
      submittedResult?.latitude === undefined ||
      submittedResult?.longitude === null ||
      submittedResult?.longitude === undefined
    ) {
      return;
    }
    const url =
      submittedResult.googleMapsLinks?.viewUrl ||
      buildGoogleMapsViewUrl(submittedResult.latitude, submittedResult.longitude);
    const shareText = `${submittedResult.complaintId} · ${submittedResult.villageName} (${submittedResult.location}) — ${url}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `Gram Seva ${submittedResult.complaintId}`,
          text: shareText,
          url,
        });
      } else {
        await navigator.clipboard.writeText(shareText);
      }
      setSharedFeedback(true);
      setTimeout(() => setSharedFeedback(false), 2200);
    } catch {
      // Share cancelled or unavailable
    }
  };

  const handleFileAnother = () => {
    setSubmittedResult(null);
    setForm({
      title: '',
      description: '',
      category: COMPLAINT_CATEGORIES[0],
      priority: 'Medium',
      location: '',
      wardNumber: '',
      fullName: citizenProfile?.fullName || '',
      email: citizenProfile?.email || '',
      mobileNumber: citizenProfile?.mobileNumber || '',
      villageName: '',
    });
    setGpsLocation({
      latitude: null,
      longitude: null,
      deviceLatitude: null,
      deviceLongitude: null,
      accuracy: null,
      source: 'NONE',
      street: '',
      villageArea: '',
      panchayat: '',
      taluk: '',
      district: '',
      state: '',
      pincode: '',
      country: '',
      reverseDistrict: '',
      reverseVillage: '',
      locationVerified: false,
      trackingEnabled: false,
      trackingStatus: 'STOPPED',
      consentGranted: true,
      lastUpdatedAt: null,
    });
    setFieldErrorKeys({});
    setSubmitErrorMsg(null);
  };

  const resolveFieldError = (field: string): string | null => {
    const val = fieldErrorKeys[field];
    if (!val) return null;
    return val.startsWith('fileComplaint.') ? t(val) : val;
  };

  if (submittedResult) {
    const ver = submittedResult.verification;
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
        <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-8 sm:p-10 text-center transition-colors">
          <div className="w-14 h-14 rounded-full bg-[#269B65]/12 text-[#269B65] dark:text-[#34D399] flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9]">
            {t('fileComplaint.successTitle')}
          </h1>
          <p className="mt-2.5 text-sm sm:text-base text-[#526170] dark:text-[#CBD5E1] max-w-lg mx-auto">
            {t('fileComplaint.successDesc')}
          </p>

          <div className="mt-7 bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 inline-flex flex-col sm:flex-row items-center gap-4">
            <div className="text-left">
              <p className="text-xs font-medium text-[#526170] dark:text-[#94A3B8]">
                {t('fileComplaint.uniqueIdLabel')}
              </p>
              <p className="font-mono font-bold text-2xl text-[#173B57] dark:text-[#2DD4BF] tabular-nums tracking-tight">
                {submittedResult.complaintId}
              </p>
              <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1 font-mono tabular-nums">
                {t('verification.citizenIdLabel')}: {submittedResult.citizenCode}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyId}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-[#269B65] dark:text-[#34D399]" aria-hidden="true" />
                  <span>{t('fileComplaint.copied')}</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  <span>{t('fileComplaint.copyId')}</span>
                </>
              )}
            </button>
          </div>

          {submittedResult.latitude !== null &&
            submittedResult.latitude !== undefined &&
            submittedResult.longitude !== null &&
            submittedResult.longitude !== undefined && (
              <div className="mt-4 space-y-2.5">
                <p className="text-xs text-[#526170] dark:text-[#94A3B8] font-mono tabular-nums">
                  {t('gps.coordinatesLabel')}: {submittedResult.latitude.toFixed(6)},{' '}
                  {submittedResult.longitude.toFixed(6)}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <a
                    href={
                      submittedResult.googleMapsLinks?.viewUrl ||
                      buildGoogleMapsViewUrl(submittedResult.latitude, submittedResult.longitude)
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('gps.viewMyLocationGoogleMaps')}</span>
                  </a>
                  <a
                    href={
                      submittedResult.googleMapsLinks?.directionsUrl ||
                      buildGoogleMapsDirectionsUrl(
                        submittedResult.latitude,
                        submittedResult.longitude
                      )
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F4A340] hover:bg-[#E0922E] text-xs font-semibold text-[#172B3A]"
                  >
                    <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('gps.navigateToComplaint')}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleShareSubmittedLocation()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                  >
                    {sharedFeedback ? (
                      <Check className="w-3.5 h-3.5 text-[#269B65]" aria-hidden="true" />
                    ) : (
                      <Share2 className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                    )}
                    <span>{sharedFeedback ? t('gps.sharedNotice') : t('gps.shareLocationBtn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyCoordinates()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                  >
                    {coordsCopied ? (
                      <Check className="w-3.5 h-3.5 text-[#269B65]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                    )}
                    <span>
                      {coordsCopied ? t('fileComplaint.copied') : t('gps.copyCoordinatesBtn')}
                    </span>
                  </button>
                </div>
              </div>
            )}

          {ver && (
            <div className="mt-6 text-left rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  {t('verification.submissionCheckTitle')}
                </span>
                <span className="font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                  {t('verification.riskScoreLabel')}: {ver.riskScore}/100 ({ver.riskLevel})
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                <div className="rounded-md bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-2.5 py-1.5">
                  <span className="text-[#526170] dark:text-[#94A3B8]">{t('verification.mobileStatus')}: </span>
                  <strong className="text-[#172B3A] dark:text-[#F1F5F9]">{ver.mobileVerificationStatus}</strong>
                </div>
                <div className="rounded-md bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-2.5 py-1.5">
                  <span className="text-[#526170] dark:text-[#94A3B8]">{t('verification.gpsStatus')}: </span>
                  <strong className="text-[#172B3A] dark:text-[#F1F5F9]">{ver.gpsVerificationStatus}</strong>
                </div>
                <div className="rounded-md bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-2.5 py-1.5">
                  <span className="text-[#526170] dark:text-[#94A3B8]">{t('verification.dupStatus')}: </span>
                  <strong className="text-[#172B3A] dark:text-[#F1F5F9]">{ver.duplicateDetectionStatus}</strong>
                </div>
              </div>
              {ver.reasons.length > 0 && (
                <p className="text-[11px] text-[#526170] dark:text-[#CBD5E1]">
                  {ver.reasons.join(' · ')}
                </p>
              )}
            </div>
          )}

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link
              to={`/track?id=${encodeURIComponent(submittedResult.complaintId)}`}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-sm font-semibold transition-colors"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>{t('fileComplaint.trackThis')}</span>
            </Link>
            <button
              type="button"
              onClick={handleFileAnother}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#1D2D3D] hover:bg-[#F4F7FA] dark:hover:bg-[#233548] text-[#172B3A] dark:text-[#F1F5F9] text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>{t('fileComplaint.fileAnother')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
      <div className="mb-8">
        <p className="text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1.5">
          {t('fileComplaint.kicker')}
        </p>
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight">
          {t('fileComplaint.title')}
        </h1>
        <p className="mt-2 text-sm sm:text-base text-[#526170] dark:text-[#CBD5E1] max-w-2xl">
          {t('fileComplaint.subtitle')}
        </p>
      </div>

      {submitErrorMsg && (
        <div
          role="alert"
          className="mb-6 rounded-xl border border-[#D9534F]/40 bg-[#D9534F]/8 dark:bg-[#D9534F]/15 px-4 py-3.5 flex items-start gap-3 text-sm text-[#B93D3A] dark:text-[#FCA5A5]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{submitErrorMsg.key ? t(submitErrorMsg.key) : submitErrorMsg.raw}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {/* Card A: Issue Details */}
        <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors">
          <div className="border-b border-[#DCE5EC] dark:border-[#283A4B] pb-4 mb-6">
            <h2 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9]">
              {t('fileComplaint.sec1Title')}
            </h2>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
              {t('fileComplaint.sec1Sub')}
            </p>
          </div>

          <div className="space-y-5">
            <div>
              <label
                htmlFor="title"
                className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('fileComplaint.titleLabel')} <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="title"
                name="title"
                type="text"
                required
                maxLength={160}
                value={form.title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                placeholder={t('fileComplaint.titlePlaceholder')}
                className={`${INPUT_BASE_CLASS} ${
                  fieldErrorKeys.title ? 'border-[#D9534F]' : 'border-[#DCE5EC] dark:border-[#283A4B]'
                }`}
              />
              {resolveFieldError('title') && (
                <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                  {resolveFieldError('title')}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label
                  htmlFor="category"
                  className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                >
                  {t('fileComplaint.categoryLabel')} <span className="text-[#D9534F]">*</span>
                </label>
                <select
                  id="category"
                  name="category"
                  value={form.category}
                  onChange={(e) => handleFieldChange('category', e.target.value)}
                  className={`${INPUT_BASE_CLASS} ${
                    fieldErrorKeys.category
                      ? 'border-[#D9534F]'
                      : 'border-[#DCE5EC] dark:border-[#283A4B]'
                  }`}
                >
                  {COMPLAINT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {translateCategory(cat)}
                    </option>
                  ))}
                </select>
                {resolveFieldError('category') && (
                  <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                    {resolveFieldError('category')}
                  </p>
                )}
              </div>

              <div>
                <span className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5">
                  {t('fileComplaint.priorityLabel')} <span className="text-[#D9534F]">*</span>
                </span>
                <div
                  className="grid grid-cols-4 gap-2"
                  role="radiogroup"
                  aria-label={t('fileComplaint.priorityLabel')}
                >
                  {COMPLAINT_PRIORITIES.map((level) => {
                    const active = form.priority === level;
                    return (
                      <button
                        key={level}
                        type="button"
                        onClick={() => handleFieldChange('priority', level)}
                        className={`py-2.5 px-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#173B57] dark:bg-[#168C83] text-white border-[#173B57] dark:border-[#168C83]'
                            : 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#526170] dark:text-[#CBD5E1] border-[#DCE5EC] dark:border-[#283A4B] hover:border-[#168C83] hover:text-[#172B3A] dark:hover:text-white'
                        }`}
                      >
                        {translatePriority(level)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <ComplaintLocationPicker
              value={gpsLocation}
              onChange={setGpsLocation}
              onAddressAutofill={({ addressLine, villageName }) => {
                setForm((prev) => ({
                  ...prev,
                  location: addressLine ? addressLine.slice(0, 250) : prev.location,
                  villageName: villageName ? villageName.slice(0, 120) : prev.villageName,
                }));
                if (addressLine) {
                  setFieldErrorKeys((prev) => {
                    const next = { ...prev };
                    delete next.location;
                    if (villageName) delete next.villageName;
                    return next;
                  });
                }
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              <div className="sm:col-span-2">
                <label
                  htmlFor="location"
                  className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                >
                  {t('fileComplaint.locationLabel')} <span className="text-[#D9534F]">*</span>
                </label>
                <input
                  id="location"
                  name="location"
                  type="text"
                  required
                  maxLength={250}
                  value={form.location}
                  onChange={(e) => handleFieldChange('location', e.target.value)}
                  placeholder={t('fileComplaint.locationPlaceholder')}
                  className={`${INPUT_BASE_CLASS} ${
                    fieldErrorKeys.location
                      ? 'border-[#D9534F]'
                      : 'border-[#DCE5EC] dark:border-[#283A4B]'
                  }`}
                />
                {resolveFieldError('location') && (
                  <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                    {resolveFieldError('location')}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="wardNumber"
                  className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
                >
                  {t('fileComplaint.wardLabel')}
                </label>
                <input
                  id="wardNumber"
                  name="wardNumber"
                  type="text"
                  maxLength={40}
                  value={form.wardNumber}
                  onChange={(e) => handleFieldChange('wardNumber', e.target.value)}
                  placeholder={t('fileComplaint.wardPlaceholder')}
                  className={`${INPUT_BASE_CLASS} border-[#DCE5EC] dark:border-[#283A4B]`}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="description"
                className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('fileComplaint.descLabel')} <span className="text-[#D9534F]">*</span>
              </label>
              <textarea
                id="description"
                name="description"
                rows={4}
                required
                maxLength={3000}
                value={form.description}
                onChange={(e) => handleFieldChange('description', e.target.value)}
                placeholder={t('fileComplaint.descPlaceholder')}
                className={`${INPUT_BASE_CLASS} ${
                  fieldErrorKeys.description
                    ? 'border-[#D9534F]'
                    : 'border-[#DCE5EC] dark:border-[#283A4B]'
                }`}
              />
              <div className="mt-1 flex items-center justify-between text-xs text-[#526170] dark:text-[#94A3B8]">
                <span className="text-[#D9534F] dark:text-[#F87171]">
                  {resolveFieldError('description') || ''}
                </span>
                <span className="tabular-nums">{form.description.length} / 3000</span>
              </div>
            </div>
          </div>
        </section>

        {/* Card B: Attach Image */}
        <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors">
          <div className="border-b border-[#DCE5EC] dark:border-[#283A4B] pb-4 mb-6">
            <h2 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9]">
              {t('fileComplaint.sec2Title')}
            </h2>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
              {t('fileComplaint.sec2Sub')}
            </p>
          </div>

          {!previewUrl ? (
            <label
              htmlFor="issue-image"
              className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#DCE5EC] dark:border-[#283A4B] hover:border-[#168C83] dark:hover:border-[#2DD4BF] bg-[#F4F7FA] dark:bg-[#1D2D3D] px-6 py-10 text-center cursor-pointer transition-colors"
            >
              <div className="w-12 h-12 rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] text-[#173B57] dark:text-[#2DD4BF] flex items-center justify-center mb-3">
                <ImagePlus className="w-6 h-6" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                {t('fileComplaint.uploadClick')}
              </p>
              <p className="mt-1 text-xs text-[#526170] dark:text-[#94A3B8]">
                {t('fileComplaint.uploadHelp')}
              </p>
              <input
                ref={fileInputRef}
                id="issue-image"
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                onChange={handleFileSelection}
                className="sr-only"
              />
            </label>
          ) : (
            <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="w-full sm:w-44 h-32 rounded-lg overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] shrink-0">
                  <img
                    src={previewUrl}
                    alt={selectedFile?.name || 'Issue preview'}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate">
                    {selectedFile?.name}
                  </p>
                  <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1 tabular-nums">
                    {selectedFile ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D9534F]/40 bg-white dark:bg-[#162330] hover:bg-[#D9534F]/10 text-xs font-semibold text-[#B93D3A] dark:text-[#F87171] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('fileComplaint.removeImage')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {fileErrorKey && (
            <p role="alert" className="mt-3 text-xs font-medium text-[#D9534F] dark:text-[#F87171]">
              {t(fileErrorKey)}
            </p>
          )}
        </section>

        {/* Card C: Contact Information & Citizen OTP Verification */}
        <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 transition-colors space-y-6">
          <div className="border-b border-[#DCE5EC] dark:border-[#283A4B] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9]">
                {t('fileComplaint.sec3Title')}
              </h2>
              <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
                {t('fileComplaint.sec3Sub')}
              </p>
            </div>
            {citizenProfile && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#269B65]/12 text-[#1D7D50] dark:text-[#34D399] text-xs font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-mono">{citizenProfile.citizenCode}</span>
                <span>· {t('verification.mobileVerifiedLabel')}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label
                htmlFor="fullName"
                className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('fileComplaint.fullNameLabel')} <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="fullName"
                name="fullName"
                type="text"
                required
                value={form.fullName}
                onChange={(e) => handleFieldChange('fullName', e.target.value)}
                placeholder={t('fileComplaint.fullNamePlaceholder')}
                className={`${INPUT_BASE_CLASS} ${
                  fieldErrorKeys.fullName
                    ? 'border-[#D9534F]'
                    : 'border-[#DCE5EC] dark:border-[#283A4B]'
                }`}
              />
              {resolveFieldError('fullName') && (
                <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                  {resolveFieldError('fullName')}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="villageName"
                className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('fileComplaint.villageLabel')} <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="villageName"
                name="villageName"
                type="text"
                required
                value={form.villageName}
                onChange={(e) => handleFieldChange('villageName', e.target.value)}
                placeholder={t('fileComplaint.villagePlaceholder')}
                className={`${INPUT_BASE_CLASS} ${
                  fieldErrorKeys.villageName
                    ? 'border-[#D9534F]'
                    : 'border-[#DCE5EC] dark:border-[#283A4B]'
                }`}
              />
              {resolveFieldError('villageName') && (
                <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                  {resolveFieldError('villageName')}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="email"
                className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('fileComplaint.emailLabel')} <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                value={form.email}
                onChange={(e) => handleFieldChange('email', e.target.value)}
                placeholder={t('fileComplaint.emailPlaceholder')}
                className={`${INPUT_BASE_CLASS} ${
                  fieldErrorKeys.email
                    ? 'border-[#D9534F]'
                    : 'border-[#DCE5EC] dark:border-[#283A4B]'
                }`}
              />
              {resolveFieldError('email') && (
                <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                  {resolveFieldError('email')}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="mobileNumber"
                className="block text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1.5"
              >
                {t('fileComplaint.mobileLabel')} <span className="text-[#D9534F]">*</span>
              </label>
              <div className="flex gap-2">
                <input
                  id="mobileNumber"
                  name="mobileNumber"
                  type="tel"
                  required
                  value={form.mobileNumber}
                  onChange={(e) => handleFieldChange('mobileNumber', e.target.value)}
                  placeholder={t('fileComplaint.mobilePlaceholder')}
                  className={`flex-1 min-w-0 ${INPUT_BASE_CLASS} ${
                    fieldErrorKeys.mobileNumber
                      ? 'border-[#D9534F]'
                      : 'border-[#DCE5EC] dark:border-[#283A4B]'
                  }`}
                />
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={otpSending || Boolean(citizenProfile)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] disabled:opacity-50 text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {otpSending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{citizenProfile ? t('verification.verifiedBtn') : t('verification.sendOtpBtn')}</span>
                </button>
              </div>
              {resolveFieldError('mobileNumber') && (
                <p className="mt-1.5 text-xs text-[#D9534F] dark:text-[#F87171]">
                  {resolveFieldError('mobileNumber')}
                </p>
              )}
            </div>
          </div>

          {/* OTP Verification Input Row */}
          {otpRequested && !citizenProfile && (
            <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1">
                <label
                  htmlFor="citizen-otp"
                  className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1"
                >
                  {t('verification.otpInputLabel')}
                </label>
                <input
                  id="citizen-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="6-digit OTP"
                  className={INPUT_BASE_CLASS}
                />
              </div>
              <button
                type="button"
                onClick={handleVerifyOtp}
                disabled={otpVerifying}
                className="sm:mt-5 inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {otpVerifying && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                <span>{t('verification.verifyOtpBtn')}</span>
              </button>
            </div>
          )}

          {otpNotice && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
                otpNotice.type === 'success'
                  ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                  : otpNotice.type === 'warning'
                    ? 'border-[#E5A12C]/50 bg-[#E5A12C]/10 text-[#172B3A] dark:text-[#FDE68A]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
              }`}
            >
              {otpNotice.type === 'success' ? (
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="space-y-1">
                <p className="font-medium">{otpNotice.text}</p>
                {otpNotice.requiredEnvVars && (
                  <p className="font-mono text-[11px] opacity-85">
                    {otpNotice.requiredEnvVars.join(' | ')}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Card D: Submission */}
        <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors">
          <div>
            <h2 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9]">
              {t('fileComplaint.readyTitle')}
            </h2>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
              {t('fileComplaint.readySub')}
            </p>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-7 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{t('fileComplaint.submittingBtn')}</span>
              </>
            ) : (
              <>
                <span>{t('fileComplaint.submitBtn')}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </>
            )}
          </button>
        </section>
      </form>
    </div>
  );
}
