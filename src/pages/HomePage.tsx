import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  Landmark,
  MapPin,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { CategoryIcon } from '../components/CategoryIcon';
import { InstallPWAButton } from '../components/InstallPWAButton';
import { StatusIndicator } from '../components/StatusIndicator';
import { fetchRecentComplaints, fetchStats } from '../services/api';
import {
  COMPLAINT_CATEGORIES,
  type ComplaintCategory,
  type ComplaintSummary,
  type DashboardStats,
} from '../types/complaint';

const CATEGORY_DESCRIPTIONS: Record<ComplaintCategory, string> = {
  'Road Problems': 'Potholes, cracked asphalt, damaged culverts, and village approach roads.',
  'Drainage Problems': 'Blocked stormwater drains, overflowing gutters, and waterlogging.',
  'Water Supply': 'Leaking public taps, broken pipelines, low pressure, and handpump repairs.',
  'Street Lights': 'Non-working solar poles, flickering bulbs, and unlit lanes.',
  'Waste Management': 'Overflowing bins, irregular collection, and open dumping spots.',
  Sanitation: 'Public toilet upkeep, open drain cleaning, and hygiene hazards.',
  Electricity: 'Sagging overhead wires, damaged poles, and local transformer faults.',
  'Public Safety': 'Broken railings, blind intersections, and unsafe public structures.',
  'Environmental Issues': 'Illegal tree felling, pond contamination, and air/smoke nuisances.',
  Other: 'Any other local civic facility or community maintenance issue.',
};

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Submit a Local Report',
    description:
      'Describe the civic issue, choose a category, attach an optional photo up to 5 MB, and pin the village location.',
  },
  {
    step: '02',
    title: 'Panchayat Review & Routing',
    description:
      'Administrators verify the report and assign it to the responsible technical department with priority.',
  },
  {
    step: '03',
    title: 'On-Ground Field Action',
    description:
      'Department engineers update progress notes and status milestones from inspection through repair.',
  },
  {
    step: '04',
    title: 'Transparent Resolution',
    description:
      'Track every remark and timestamp online using your unique Gram Seva Complaint ID.',
  },
];

const COMMUNITY_BENEFITS = [
  {
    title: 'Direct Accountability Across Departments',
    description:
      'Every complaint receives a unique tracking ID, an assigned department, and a timestamped audit log.',
  },
  {
    title: 'Photo-Verified Infrastructure Repairs',
    description:
      'Geographically tagged descriptions and uploaded site photographs help field crews arrive prepared.',
  },
  {
    title: 'Faster Turnaround for Critical Hazards',
    description:
      'Priority levels distinguish urgent drinking water or electrical hazards from routine upkeep.',
  },
  {
    title: 'Open Progress Visibility for Every Resident',
    description:
      'Citizens can check live status updates anytime without visiting the Panchayat office in person.',
  },
];

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Recent';
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function HomePage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentComplaints, setRecentComplaints] = useState<ComplaintSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [heroImgError, setHeroImgError] = useState(false);
  const [benefitImgError, setBenefitImgError] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([fetchStats(), fetchRecentComplaints()])
      .then(([statsData, recentData]) => {
        if (!active) return;
        setStats(statsData);
        setRecentComplaints(recentData);
      })
      .catch((err) => {
        console.error('Failed to load home data:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div>
      {/* Hero Section */}
      <section className="bg-white border-b border-[#DCE5EC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#168C83] mb-4">
                <Landmark className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Community-Powered Reporting</span>
              </div>

              <h1
                className="font-display font-bold text-[#172B3A] tracking-tight leading-[1.12] mb-5"
                style={{ fontSize: 'clamp(2.15rem, 3.8vw, 3.25rem)', textWrap: 'balance' }}
              >
                Report Issues.{' '}
                <span className="text-[#168C83]">Track Progress.</span>{' '}
                <span className="text-[#F4A340]">Build a Better Village.</span>
              </h1>

              <p className="text-base text-[#526170] leading-relaxed max-w-xl mb-8">
                Gram Seva gives villagers a direct, transparent channel to report road damage, water supply faults, drainage blockages, streetlights, and sanitation concerns—and follow every step until resolution.
              </p>

              <div className="flex flex-wrap items-center gap-3.5">
                <Link
                  to="/file-complaint"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F4A340]"
                >
                  <span>Submit a Report</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/track"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg border border-[#DCE5EC] bg-[#F4F7FA] hover:bg-white hover:border-[#173B57] text-[#172B3A] text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Search className="w-4 h-4 text-[#168C83]" aria-hidden="true" />
                  <span>Track My Reports</span>
                </Link>
                <InstallPWAButton variant="hero" />
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[260px] lg:min-h-[380px] rounded-xl overflow-hidden border border-[#DCE5EC] bg-[#F4F7FA]">
                {!heroImgError ? (
                  <img
                    src="/src/assets/images/hero_village_community_1795835096250.jpg"
                    alt="Clean village panchayat square with paved road and solar streetlights"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#173B57] to-[#168C83] text-white">
                    <Landmark className="w-12 h-12 mb-3 text-[#F4A340]" aria-hidden="true" />
                    <p className="font-display font-semibold text-lg">Gram Seva Civic Infrastructure</p>
                    <p className="text-sm text-white/80 mt-1 max-w-xs">
                      Connecting citizens and Panchayat departments for transparent local maintenance.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Statistics Strip */}
          <div className="mt-10 pt-10 border-t border-[#DCE5EC] grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-[#F4F7FA] border border-[#DCE5EC] rounded-xl p-6 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#526170]">Total Reports Submitted</p>
                <p className="mt-1 font-display font-bold text-3xl text-[#172B3A] tabular-nums">
                  {loading ? '—' : (stats?.totalReports ?? 0)}
                </p>
                <p className="mt-1 text-xs text-[#526170]">Recorded across active villages</p>
              </div>
              <div className="w-11 h-11 rounded-lg bg-[#173B57]/10 text-[#173B57] flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>

            <div className="bg-[#F4F7FA] border border-[#DCE5EC] rounded-xl p-6 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#526170]">Issues Successfully Resolved</p>
                <p className="mt-1 font-display font-bold text-3xl text-[#269B65] tabular-nums">
                  {loading ? '—' : (stats?.resolvedIssues ?? 0)}
                </p>
                <p className="mt-1 text-xs text-[#526170]">Verified closed by departments</p>
              </div>
              <div className="w-11 h-11 rounded-lg bg-[#269B65]/12 text-[#269B65] flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>

            <div className="bg-[#F4F7FA] border border-[#DCE5EC] rounded-xl p-6 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#526170]">Average Resolution Time</p>
                <p className="mt-1 font-display font-bold text-3xl text-[#168C83] tabular-nums">
                  {loading ? '—' : (stats?.avgResolutionDisplay ?? 'N/A')}
                </p>
                <p className="mt-1 text-xs text-[#526170]">Submission to final closure</p>
              </div>
              <div className="w-11 h-11 rounded-lg bg-[#F4A340]/18 text-[#B86814] flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How Gram Seva Works */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-sm font-semibold text-[#168C83] mb-1.5">Clear Civic Process</p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight">
              How Gram Seva Works
            </h2>
          </div>
          <p className="text-sm text-[#526170] max-w-md">
            From reporting an infrastructure fault to verifying its repair, every action follows four accountable stages.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {WORKFLOW_STEPS.map((item) => (
            <div
              key={item.step}
              className="bg-white border border-[#DCE5EC] rounded-xl p-6 flex flex-col justify-between hover:border-[#168C83]/60 transition-colors"
            >
              <div>
                <span className="font-mono text-sm font-semibold text-[#F4A340] tabular-nums">
                  {item.step}.
                </span>
                <h3 className="mt-2 font-display font-semibold text-lg text-[#172B3A]">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm text-[#526170] leading-relaxed">{item.description}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Report Categories */}
      <section className="bg-white border-y border-[#DCE5EC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-sm font-semibold text-[#168C83] mb-1.5">Report Categories</p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight">
                Select an Issue Category to Report
              </h2>
            </div>
            <Link
              to="/file-complaint"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#173B57] hover:text-[#168C83] transition-colors whitespace-nowrap"
            >
              <span>Open full complaint form</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {COMPLAINT_CATEGORIES.map((category) => (
              <Link
                key={category}
                to={`/file-complaint?category=${encodeURIComponent(category)}`}
                className="group bg-[#F4F7FA] hover:bg-white border border-[#DCE5EC] hover:border-[#168C83] rounded-xl p-5 transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="w-10 h-10 rounded-lg bg-white border border-[#DCE5EC] text-[#173B57] group-hover:bg-[#173B57] group-hover:text-white group-hover:border-[#173B57] flex items-center justify-center transition-colors">
                    <CategoryIcon category={category} className="w-5 h-5" />
                  </div>
                  <h3 className="mt-4 font-display font-semibold text-base text-[#172B3A]">
                    {category}
                  </h3>
                  <p className="mt-1.5 text-xs text-[#526170] leading-relaxed">
                    {CATEGORY_DESCRIPTIONS[category]}
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#168C83] group-hover:text-[#173B57]">
                  <span>Report issue</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Recently Reported Issues */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-sm font-semibold text-[#168C83] mb-1.5">Live Citizen Feed</p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight">
              Recently Reported Issues
            </h2>
          </div>
          <Link
            to="/track"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#173B57] hover:text-[#168C83] transition-colors whitespace-nowrap"
          >
            <span>Look up by Complaint ID</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-44 rounded-xl bg-white border border-[#DCE5EC] animate-pulse" />
            ))}
          </div>
        ) : recentComplaints.length === 0 ? (
          <div className="bg-white border border-[#DCE5EC] rounded-xl p-10 text-center">
            <p className="font-display font-semibold text-[#172B3A]">No complaints submitted yet</p>
            <p className="text-sm text-[#526170] mt-1 mb-5">
              Be the first resident to report a local infrastructure or civic issue.
            </p>
            <Link
              to="/file-complaint"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#173B57] text-white text-sm font-semibold"
            >
              Submit a Report
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {recentComplaints.map((item) => (
              <article
                key={item.complaintId}
                className="bg-white border border-[#DCE5EC] rounded-xl p-6 flex flex-col justify-between hover:border-[#168C83]/70 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-3 text-xs text-[#526170] mb-3">
                    <span className="font-mono font-semibold text-[#173B57] tabular-nums">
                      {item.complaintId}
                    </span>
                    <StatusIndicator status={item.status} />
                  </div>

                  <h3 className="font-display font-semibold text-base text-[#172B3A] leading-snug">
                    {item.title}
                  </h3>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#526170]">
                    <span className="font-medium text-[#172B3A]">{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-[#168C83]" aria-hidden="true" />
                      {item.villageName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatShortDate(item.createdAt)}</span>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-[#DCE5EC] flex items-center justify-between text-xs">
                  <span className="text-[#526170]">Priority: {item.priority}</span>
                  <Link
                    to={`/track?id=${encodeURIComponent(item.complaintId)}`}
                    className="inline-flex items-center gap-1 font-semibold text-[#173B57] hover:text-[#168C83] transition-colors"
                  >
                    <span>View status</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Community Benefits */}
      <section className="bg-white border-t border-[#DCE5EC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-5">
              <div className="h-full min-h-[260px] rounded-xl overflow-hidden border border-[#DCE5EC] bg-[#F4F7FA]">
                {!benefitImgError ? (
                  <img
                    src="/src/assets/images/community_infrastructure_road_1795835096160.jpg"
                    alt="Resurfaced village road with concrete drainage channels and solar streetlights"
                    referrerPolicy="no-referrer"
                    onError={() => setBenefitImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-[#173B57] text-white">
                    <ShieldCheck className="w-10 h-10 text-[#F4A340] mb-3" aria-hidden="true" />
                    <p className="font-display font-semibold">Strengthening Village Infrastructure</p>
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#168C83] mb-1.5">Community Benefits</p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] tracking-tight mb-6">
                Built for Transparent Local Governance
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                {COMMUNITY_BENEFITS.map((benefit) => (
                  <div key={benefit.title} className="border-t border-[#DCE5EC] pt-4">
                    <div className="flex items-start gap-2.5">
                      <ClipboardCheck
                        className="w-5 h-5 text-[#168C83] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="font-display font-semibold text-base text-[#172B3A]">
                          {benefit.title}
                        </h3>
                        <p className="mt-1.5 text-sm text-[#526170] leading-relaxed">
                          {benefit.description}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-8">
                <Link
                  to="/file-complaint"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#F4A340] hover:bg-[#E5A12C] text-[#172B3A] text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <span>Report an Issue Today</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
