import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { submitComplaint } from '../services/api';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_PRIORITIES,
  type ComplaintPriority,
} from '../types/complaint';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

interface FormState {
  title: string;
  description: string;
  category: string;
  priority: ComplaintPriority;
  location: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  villageName: string;
}

export function FileComplaintPage() {
  const [searchParams] = useSearchParams();
  const initialCategory = searchParams.get('category') || '';
  const validInitialCategory = COMPLAINT_CATEGORIES.includes(
    initialCategory as (typeof COMPLAINT_CATEGORIES)[number]
  )
    ? initialCategory
    : COMPLAINT_CATEGORIES[0];

  const [form, setForm] = useState<FormState>({
    title: '',
    description: '',
    category: validInitialCategory,
    priority: 'Medium',
    location: '',
    fullName: '',
    email: '',
    mobileNumber: '',
    villageName: '',
  });

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [submittedResult, setSubmittedResult] = useState<{
    complaintId: string;
    createdAt: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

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
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleFileSelection = (event: ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = event.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      setFileError('Unsupported file format. Please upload JPG, JPEG, PNG, or WEBP.');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setFileError('Image size exceeds the 5 MB maximum limit.');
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
    setFileError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const validateClient = (): boolean => {
    const errors: Record<string, string> = {};
    if (form.title.trim().length < 5) {
      errors.title = 'Please enter a concise title (at least 5 characters).';
    }
    if (form.description.trim().length < 15) {
      errors.description = 'Please describe the issue in at least 15 characters.';
    }
    if (!form.category) {
      errors.category = 'Please choose a complaint category.';
    }
    if (!form.location.trim()) {
      errors.location = 'Please specify the street, landmark, or ward location.';
    }
    if (form.fullName.trim().length < 2) {
      errors.fullName = 'Full name is required.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errors.email = 'Please provide a valid email address.';
    }
    if (!/^[0-9+\-\s()]{8,16}$/.test(form.mobileNumber.trim())) {
      errors.mobileNumber = 'Please enter a valid 8–16 digit mobile number.';
    }
    if (form.villageName.trim().length < 2) {
      errors.villageName = 'Village name is required.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!validateClient()) {
      setSubmitError('Please review and complete all required fields.');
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
      formData.append('fullName', form.fullName.trim());
      formData.append('email', form.email.trim());
      formData.append('mobileNumber', form.mobileNumber.trim());
      formData.append('villageName', form.villageName.trim());
      if (selectedFile) {
        formData.append('image', selectedFile);
      }

      const result = await submitComplaint(formData);
      setSubmittedResult({
        complaintId: result.complaintId,
        createdAt: result.createdAt,
      });
      handleRemoveImage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const typedErr = err as Error & { fieldErrors?: Record<string, string> };
      if (typedErr.fieldErrors) {
        setFieldErrors(typedErr.fieldErrors);
      }
      setSubmitError(typedErr.message || 'Could not submit your complaint. Please try again.');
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

  const handleFileAnother = () => {
    setSubmittedResult(null);
    setForm({
      title: '',
      description: '',
      category: COMPLAINT_CATEGORIES[0],
      priority: 'Medium',
      location: '',
      fullName: '',
      email: '',
      mobileNumber: '',
      villageName: '',
    });
    setFieldErrors({});
    setSubmitError(null);
  };

  if (submittedResult) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
        <div className="bg-white border border-[#DCE5EC] rounded-xl p-8 sm:p-10 text-center">
          <div className="w-14 h-14 rounded-full bg-[#269B65]/12 text-[#269B65] flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A]">
            Complaint Registered Successfully
          </h1>
          <p className="mt-2.5 text-sm sm:text-base text-[#526170] max-w-lg mx-auto">
            Your report has been saved to the Gram Seva database and queued for Panchayat review. Keep your Complaint ID below to track status updates.
          </p>

          <div className="mt-7 bg-[#F4F7FA] border border-[#DCE5EC] rounded-xl p-5 inline-flex flex-col sm:flex-row items-center gap-4">
            <div className="text-left">
              <p className="text-xs font-medium text-[#526170]">Unique Complaint ID</p>
              <p className="font-mono font-bold text-2xl text-[#173B57] tabular-nums tracking-tight">
                {submittedResult.complaintId}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyId}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] bg-white hover:border-[#168C83] text-xs font-semibold text-[#172B3A] transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-[#269B65]" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[#168C83]" aria-hidden="true" />
                  <span>Copy ID</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link
              to={`/track?id=${encodeURIComponent(submittedResult.complaintId)}`}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] text-white text-sm font-semibold transition-colors"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>Track This Complaint</span>
            </Link>
            <button
              type="button"
              onClick={handleFileAnother}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-[#DCE5EC] bg-white hover:bg-[#F4F7FA] text-[#172B3A] text-sm font-semibold transition-colors"
            >
              <span>File Another Complaint</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
      <div className="mb-8">
        <p className="text-sm font-semibold text-[#168C83] mb-1.5">Citizen Grievance Portal</p>
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight">
          File a Village Complaint
        </h1>
        <p className="mt-2 text-sm sm:text-base text-[#526170] max-w-2xl">
          Complete the structured form below to report local infrastructure, sanitation, water, electricity, or safety issues to your Gram Panchayat desk.
        </p>
      </div>

      {submitError && (
        <div
          role="alert"
          className="mb-6 rounded-xl border border-[#D9534F]/40 bg-[#D9534F]/8 px-4 py-3.5 flex items-start gap-3 text-sm text-[#B93D3A]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{submitError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {/* Card A: Issue Details */}
        <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8">
          <div className="border-b border-[#DCE5EC] pb-4 mb-6">
            <h2 className="font-display font-semibold text-lg text-[#172B3A]">
              1. Issue Details
            </h2>
            <p className="text-xs text-[#526170] mt-1">
              Provide a clear summary, category, urgency level, and exact village location.
            </p>
          </div>

          <div className="space-y-5">
            <div>
              <label htmlFor="title" className="block text-sm font-semibold text-[#172B3A] mb-1.5">
                Complaint Title <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="title"
                name="title"
                type="text"
                required
                maxLength={160}
                value={form.title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                placeholder="e.g., Broken water pipeline near Ward 4 primary school"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.title ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              {fieldErrors.title && (
                <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.title}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label
                  htmlFor="category"
                  className="block text-sm font-semibold text-[#172B3A] mb-1.5"
                >
                  Category <span className="text-[#D9534F]">*</span>
                </label>
                <select
                  id="category"
                  name="category"
                  value={form.category}
                  onChange={(e) => handleFieldChange('category', e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                    fieldErrors.category ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                  }`}
                >
                  {COMPLAINT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                {fieldErrors.category && (
                  <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.category}</p>
                )}
              </div>

              <div>
                <span className="block text-sm font-semibold text-[#172B3A] mb-1.5">
                  Priority Level <span className="text-[#D9534F]">*</span>
                </span>
                <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Priority Level">
                  {COMPLAINT_PRIORITIES.map((level) => {
                    const active = form.priority === level;
                    return (
                      <button
                        key={level}
                        type="button"
                        onClick={() => handleFieldChange('priority', level)}
                        className={`py-2.5 px-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#173B57] text-white border-[#173B57]'
                            : 'bg-[#F4F7FA] text-[#526170] border-[#DCE5EC] hover:border-[#168C83] hover:text-[#172B3A]'
                        }`}
                      >
                        {level}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="location"
                className="block text-sm font-semibold text-[#172B3A] mb-1.5"
              >
                Location / Village Address <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="location"
                name="location"
                type="text"
                required
                maxLength={250}
                value={form.location}
                onChange={(e) => handleFieldChange('location', e.target.value)}
                placeholder="e.g., Main Bazaar Road, opposite Cooperative Bank, Ward 2"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.location ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              {fieldErrors.location && (
                <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.location}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="description"
                className="block text-sm font-semibold text-[#172B3A] mb-1.5"
              >
                Complaint Description <span className="text-[#D9534F]">*</span>
              </label>
              <textarea
                id="description"
                name="description"
                rows={4}
                required
                maxLength={3000}
                value={form.description}
                onChange={(e) => handleFieldChange('description', e.target.value)}
                placeholder="Describe the problem, how long it has persisted, and any safety hazards or nearby landmarks..."
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.description ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              <div className="mt-1 flex items-center justify-between text-xs text-[#526170]">
                <span className="text-[#D9534F]">{fieldErrors.description || ''}</span>
                <span className="tabular-nums">{form.description.length} / 3000</span>
              </div>
            </div>
          </div>
        </section>

        {/* Card B: Attach Image */}
        <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8">
          <div className="border-b border-[#DCE5EC] pb-4 mb-6">
            <h2 className="font-display font-semibold text-lg text-[#172B3A]">
              2. Attach Issue Photograph (Optional)
            </h2>
            <p className="text-xs text-[#526170] mt-1">
              Accepted formats: JPG, JPEG, PNG, WEBP · Maximum file size: 5 MB.
            </p>
          </div>

          {!previewUrl ? (
            <label
              htmlFor="issue-image"
              className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#DCE5EC] hover:border-[#168C83] bg-[#F4F7FA] px-6 py-10 text-center cursor-pointer transition-colors"
            >
              <div className="w-12 h-12 rounded-lg bg-white border border-[#DCE5EC] text-[#173B57] flex items-center justify-center mb-3">
                <ImagePlus className="w-6 h-6" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-[#172B3A]">
                Click to upload an issue photograph
              </p>
              <p className="mt-1 text-xs text-[#526170]">
                Clear daylight photos help maintenance teams assess tools and materials faster.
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
            <div className="rounded-xl border border-[#DCE5EC] bg-[#F4F7FA] p-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="w-full sm:w-44 h-32 rounded-lg overflow-hidden border border-[#DCE5EC] bg-white shrink-0">
                  <img
                    src={previewUrl}
                    alt="Uploaded issue preview"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[#172B3A] truncate">
                    {selectedFile?.name}
                  </p>
                  <p className="text-xs text-[#526170] mt-1 tabular-nums">
                    {selectedFile ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D9534F]/40 bg-white hover:bg-[#D9534F]/10 text-xs font-semibold text-[#B93D3A] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Remove Image</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {fileError && (
            <p role="alert" className="mt-3 text-xs font-medium text-[#D9534F]">
              {fileError}
            </p>
          )}
        </section>

        {/* Card C: Contact Information */}
        <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8">
          <div className="border-b border-[#DCE5EC] pb-4 mb-6">
            <h2 className="font-display font-semibold text-lg text-[#172B3A]">
              3. Contact Information
            </h2>
            <p className="text-xs text-[#526170] mt-1">
              Used by Panchayat staff if clarification or on-site verification is needed.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label
                htmlFor="fullName"
                className="block text-sm font-semibold text-[#172B3A] mb-1.5"
              >
                Full Name <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="fullName"
                name="fullName"
                type="text"
                required
                value={form.fullName}
                onChange={(e) => handleFieldChange('fullName', e.target.value)}
                placeholder="e.g., Suresh Kumar"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.fullName ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              {fieldErrors.fullName && (
                <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.fullName}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="villageName"
                className="block text-sm font-semibold text-[#172B3A] mb-1.5"
              >
                Village Name <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="villageName"
                name="villageName"
                type="text"
                required
                value={form.villageName}
                onChange={(e) => handleFieldChange('villageName', e.target.value)}
                placeholder="e.g., Pipliya Kalan"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.villageName ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              {fieldErrors.villageName && (
                <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.villageName}</p>
              )}
            </div>

            <div>
              <label htmlFor="email" className="block text-sm font-semibold text-[#172B3A] mb-1.5">
                Email Address <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                value={form.email}
                onChange={(e) => handleFieldChange('email', e.target.value)}
                placeholder="e.g., suresh.kumar@example.com"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.email ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              {fieldErrors.email && (
                <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.email}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="mobileNumber"
                className="block text-sm font-semibold text-[#172B3A] mb-1.5"
              >
                Mobile Number <span className="text-[#D9534F]">*</span>
              </label>
              <input
                id="mobileNumber"
                name="mobileNumber"
                type="tel"
                required
                value={form.mobileNumber}
                onChange={(e) => handleFieldChange('mobileNumber', e.target.value)}
                placeholder="e.g., 9825012345"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-sm text-[#172B3A] bg-white focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] ${
                  fieldErrors.mobileNumber ? 'border-[#D9534F]' : 'border-[#DCE5EC]'
                }`}
              />
              {fieldErrors.mobileNumber && (
                <p className="mt-1.5 text-xs text-[#D9534F]">{fieldErrors.mobileNumber}</p>
              )}
            </div>
          </div>
        </section>

        {/* Card D: Submission */}
        <section className="bg-white border border-[#DCE5EC] rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display font-semibold text-base text-[#172B3A]">
              Ready to submit your report?
            </h2>
            <p className="text-xs text-[#526170] mt-1">
              A unique Complaint ID will be generated immediately for tracking.
            </p>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-7 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Submitting Complaint...</span>
              </>
            ) : (
              <>
                <span>Submit Complaint</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </>
            )}
          </button>
        </section>
      </form>
    </div>
  );
}
