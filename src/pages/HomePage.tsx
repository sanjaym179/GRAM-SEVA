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
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { CategoryIcon } from '../components/CategoryIcon';
import { InstallPWAButton } from '../components/InstallPWAButton';
import { StatusIndicator } from '../components/StatusIndicator';
import { useLanguage } from '../context/LanguageContext';
import { fetchRecentComplaints, fetchStats } from '../services/api';
import {
  COMPLAINT_CATEGORIES,
  type ComplaintSummary,
  type DashboardStats,
} from '../types/complaint';

interface WorkflowStep {
  step: string;
  title: string;
  description: string;
}

interface BenefitItem {
  title: string;
  description: string;
}

function translateResolutionDisplay(
  raw: string | undefined,
  t: (key: string) => string,
): string {
  if (!raw || raw === 'N/A') return t('home.stats.na');
  if (raw.endsWith(' hrs')) {
    return `${raw.replace(' hrs', '')} ${t('home.stats.hrs')}`;
  }
  if (raw.endsWith(' days')) {
    return `${raw.replace(' days', '')} ${t('home.stats.days')}`;
  }
  return raw;
}

export function HomePage() {
  const { t } = useTranslation();
  const {
    translateCategory,
    translateCategoryDescription,
    translatePriority,
    formatDate,
  } = useLanguage();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentComplaints, setRecentComplaints] = useState<ComplaintSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [heroImgError, setHeroImgError] = useState(false);
  const [benefitImgError, setBenefitImgError] = useState(false);

  const workflowSteps = t('home.workflow.steps', { returnObjects: true }) as WorkflowStep[];
  const benefitItems = t('home.benefitsSection.items', { returnObjects: true }) as BenefitItem[];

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
      <section className="bg-white dark:bg-[#162330] border-b border-[#DCE5EC] dark:border-[#283A4B] transition-colors">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-4">
                <Landmark className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('home.kicker')}</span>
              </div>

              <h1
                className="font-display font-bold text-[#172B3A] dark:text-[#F1F5F9] tracking-tight leading-[1.12] mb-5"
                style={{ fontSize: 'clamp(2.15rem, 3.8vw, 3.25rem)', textWrap: 'balance' }}
              >
                {t('home.heroPart1')}{' '}
                <span className="text-[#168C83] dark:text-[#2DD4BF]">{t('home.heroPart2')}</span>{' '}
                <span className="text-[#F4A340]">{t('home.heroPart3')}</span>
              </h1>

              <p className="text-base text-[#526170] dark:text-[#CBD5E1] leading-relaxed max-w-xl mb-8">
                {t('home.heroDesc')}
              </p>

              <div className="flex flex-wrap items-center gap-3.5">
                <Link
                  to="/file-complaint"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F4A340]"
                >
                  <span>{t('home.submitReport')}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/track"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:bg-white dark:hover:bg-[#24374B] hover:border-[#173B57] dark:hover:border-[#2DD4BF] text-[#172B3A] dark:text-[#F1F5F9] text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Search className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  <span>{t('home.trackMyReports')}</span>
                </Link>
                <InstallPWAButton variant="hero" />
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[260px] lg:min-h-[380px] rounded-xl overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D]">
                {!heroImgError ? (
                  <img
                    src="/src/assets/images/hero_village_community_1795835096250.jpg"
                    alt={t('home.heroImgAlt')}
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#173B57] to-[#168C83] text-white">
                    <Landmark className="w-12 h-12 mb-3 text-[#F4A340]" aria-hidden="true" />
                    <p className="font-display font-semibold text-lg">{t('home.heroFallbackTitle')}</p>
                    <p className="text-sm text-white/80 mt-1 max-w-xs">
                      {t('home.heroFallbackDesc')}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Statistics Strip */}
          <div className="mt-10 pt-10 border-t border-[#DCE5EC] dark:border-[#283A4B] grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 flex items-center justify-between gap-4 transition-colors">
              <div>
                <p className="text-sm font-medium text-[#526170] dark:text-[#CBD5E1]">
                  {t('home.stats.totalLabel')}
                </p>
                <p className="mt-1 font-display font-bold text-3xl text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                  {loading ? '—' : (stats?.totalReports ?? 0)}
                </p>
                <p className="mt-1 text-xs text-[#526170] dark:text-[#94A3B8]">
                  {t('home.stats.totalSub')}
                </p>
              </div>
              <div className="w-11 h-11 rounded-lg bg-[#173B57]/10 dark:bg-[#93C5FD]/15 text-[#173B57] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>

            <div className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 flex items-center justify-between gap-4 transition-colors">
              <div>
                <p className="text-sm font-medium text-[#526170] dark:text-[#CBD5E1]">
                  {t('home.stats.resolvedLabel')}
                </p>
                <p className="mt-1 font-display font-bold text-3xl text-[#269B65] dark:text-[#34D399] tabular-nums">
                  {loading ? '—' : (stats?.resolvedIssues ?? 0)}
                </p>
                <p className="mt-1 text-xs text-[#526170] dark:text-[#94A3B8]">
                  {t('home.stats.resolvedSub')}
                </p>
              </div>
              <div className="w-11 h-11 rounded-lg bg-[#269B65]/12 dark:bg-[#34D399]/15 text-[#269B65] dark:text-[#34D399] flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>

            <div className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 flex items-center justify-between gap-4 transition-colors">
              <div>
                <p className="text-sm font-medium text-[#526170] dark:text-[#CBD5E1]">
                  {t('home.stats.avgLabel')}
                </p>
                <p className="mt-1 font-display font-bold text-3xl text-[#168C83] dark:text-[#2DD4BF] tabular-nums">
                  {loading ? '—' : translateResolutionDisplay(stats?.avgResolutionDisplay, t)}
                </p>
                <p className="mt-1 text-xs text-[#526170] dark:text-[#94A3B8]">
                  {t('home.stats.avgSub')}
                </p>
              </div>
              <div className="w-11 h-11 rounded-lg bg-[#F4A340]/18 dark:bg-[#F4A340]/20 text-[#B86814] dark:text-[#F4A340] flex items-center justify-center shrink-0">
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
            <p className="text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1.5">
              {t('home.workflow.kicker')}
            </p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight">
              {t('home.workflow.title')}
            </h2>
          </div>
          <p className="text-sm text-[#526170] dark:text-[#CBD5E1] max-w-md">
            {t('home.workflow.subtitle')}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {workflowSteps.map((item) => (
            <div
              key={item.step}
              className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 flex flex-col justify-between hover:border-[#168C83]/60 transition-colors"
            >
              <div>
                <span className="font-mono text-sm font-semibold text-[#F4A340] tabular-nums">
                  {item.step}.
                </span>
                <h3 className="mt-2 font-display font-semibold text-lg text-[#172B3A] dark:text-[#F1F5F9]">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                  {item.description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Report Categories */}
      <section className="bg-white dark:bg-[#162330] border-y border-[#DCE5EC] dark:border-[#283A4B] transition-colors">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1.5">
                {t('home.categoriesSection.kicker')}
              </p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight">
                {t('home.categoriesSection.title')}
              </h2>
            </div>
            <Link
              to="/file-complaint"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#173B57] dark:text-[#2DD4BF] hover:text-[#168C83] dark:hover:text-[#F4A340] transition-colors whitespace-nowrap"
            >
              <span>{t('home.categoriesSection.openFullForm')}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {COMPLAINT_CATEGORIES.map((category) => (
              <Link
                key={category}
                to={`/file-complaint?category=${encodeURIComponent(category)}`}
                className="group bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:bg-white dark:hover:bg-[#233548] border border-[#DCE5EC] dark:border-[#283A4B] hover:border-[#168C83] dark:hover:border-[#2DD4BF] rounded-xl p-5 transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="w-10 h-10 rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] text-[#173B57] dark:text-[#2DD4BF] group-hover:bg-[#173B57] dark:group-hover:bg-[#168C83] group-hover:text-white group-hover:border-[#173B57] dark:group-hover:border-[#168C83] flex items-center justify-center transition-colors">
                    <CategoryIcon category={category} className="w-5 h-5" />
                  </div>
                  <h3 className="mt-4 font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9]">
                    {translateCategory(category)}
                  </h3>
                  <p className="mt-1.5 text-xs text-[#526170] dark:text-[#94A3B8] leading-relaxed">
                    {translateCategoryDescription(category)}
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#168C83] dark:text-[#2DD4BF] group-hover:text-[#173B57] dark:group-hover:text-[#F4A340]">
                  <span>{t('home.categoriesSection.reportIssue')}</span>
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
            <p className="text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1.5">
              {t('home.recentSection.kicker')}
            </p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight">
              {t('home.recentSection.title')}
            </h2>
          </div>
          <Link
            to="/track"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#173B57] dark:text-[#2DD4BF] hover:text-[#168C83] dark:hover:text-[#F4A340] transition-colors whitespace-nowrap"
          >
            <span>{t('home.recentSection.lookupLink')}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-44 rounded-xl bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] animate-pulse"
              />
            ))}
          </div>
        ) : recentComplaints.length === 0 ? (
          <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-10 text-center">
            <p className="font-display font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {t('home.recentSection.emptyTitle')}
            </p>
            <p className="text-sm text-[#526170] dark:text-[#94A3B8] mt-1 mb-5">
              {t('home.recentSection.emptyDesc')}
            </p>
            <Link
              to="/file-complaint"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#173B57] dark:bg-[#168C83] text-white text-sm font-semibold"
            >
              {t('home.submitReport')}
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {recentComplaints.map((item) => (
              <article
                key={item.complaintId}
                className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 flex flex-col justify-between hover:border-[#168C83]/70 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-3 text-xs text-[#526170] dark:text-[#94A3B8] mb-3">
                    <span className="font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                      {item.complaintId}
                    </span>
                    <StatusIndicator status={item.status} />
                  </div>

                  <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9] leading-snug">
                    {item.title}
                  </h3>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#526170] dark:text-[#94A3B8]">
                    <span className="font-medium text-[#172B3A] dark:text-[#CBD5E1]">
                      {translateCategory(item.category)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                      {item.villageName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatDate(item.createdAt, {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-[#DCE5EC] dark:border-[#283A4B] flex items-center justify-between text-xs">
                  <span className="text-[#526170] dark:text-[#94A3B8]">
                    {t('home.recentSection.priorityLabel')} {translatePriority(item.priority)}
                  </span>
                  <Link
                    to={`/track?id=${encodeURIComponent(item.complaintId)}`}
                    className="inline-flex items-center gap-1 font-semibold text-[#173B57] dark:text-[#2DD4BF] hover:text-[#168C83] dark:hover:text-[#F4A340] transition-colors"
                  >
                    <span>{t('home.recentSection.viewStatus')}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Community Benefits */}
      <section className="bg-white dark:bg-[#162330] border-t border-[#DCE5EC] dark:border-[#283A4B] transition-colors">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-5">
              <div className="h-full min-h-[260px] rounded-xl overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D]">
                {!benefitImgError ? (
                  <img
                    src="/src/assets/images/community_infrastructure_road_1795835096160.jpg"
                    alt={t('home.benefitsSection.imgAlt')}
                    referrerPolicy="no-referrer"
                    onError={() => setBenefitImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-[#173B57] text-white">
                    <ShieldCheck className="w-10 h-10 text-[#F4A340] mb-3" aria-hidden="true" />
                    <p className="font-display font-semibold">{t('home.benefitsSection.fallbackTitle')}</p>
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1.5">
                {t('home.benefitsSection.kicker')}
              </p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-[#172B3A] dark:text-[#F1F5F9] tracking-tight mb-6">
                {t('home.benefitsSection.title')}
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                {benefitItems.map((benefit) => (
                  <div
                    key={benefit.title}
                    className="border-t border-[#DCE5EC] dark:border-[#283A4B] pt-4"
                  >
                    <div className="flex items-start gap-2.5">
                      <ClipboardCheck
                        className="w-5 h-5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9]">
                          {benefit.title}
                        </h3>
                        <p className="mt-1.5 text-sm text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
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
                  <span>{t('home.benefitsSection.cta')}</span>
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
