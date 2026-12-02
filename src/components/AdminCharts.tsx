import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import type { DashboardStats } from '../types/complaint';

const STATUS_COLOR_MAP: Record<string, string> = {
  Submitted: '#DC2626',
  'Under Review': '#2563EB',
  Assigned: '#EA580C',
  'In Progress': '#7C3AED',
  Resolved: '#16A34A',
  Rejected: '#64748B',
};

const RISK_COLOR_MAP: Record<string, string> = {
  'Low Risk': '#16A34A',
  'Medium Risk': '#E5A12C',
  'High Risk': '#EA580C',
  'Critical Risk': '#DC2626',
};

function translateResolutionDisplay(
  raw: string,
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

export function AdminCharts({ stats }: { stats: DashboardStats }) {
  const { t } = useTranslation();
  const { translateCategory, translateStatus } = useLanguage();

  const maxCategoryCount = Math.max(1, ...stats.categoryBreakdown.map((item) => item.count));
  const totalForDonut = Math.max(1, stats.totalReports);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;
  const nonZeroStatuses = stats.statusBreakdown.filter((item) => item.count > 0);

  const maxVillageCount = Math.max(1, ...(stats.villageBreakdown ?? []).map((v) => v.count));
  const maxTrendTotal = Math.max(1, ...(stats.monthlyTrends ?? []).map((m) => m.total));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Category Distribution Bar Chart */}
        <div className="lg:col-span-7 bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 transition-colors">
          <div className="flex items-baseline justify-between mb-5 gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                {t('admin.charts.categoryTitle')}
              </h3>
              <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-0.5">
                {t('admin.charts.categorySub')}
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#526170] dark:text-[#94A3B8] shrink-0">
              {t('admin.charts.totalPrefix')} {stats.totalReports}
            </span>
          </div>

          <div className="space-y-3">
            {stats.categoryBreakdown.map((item) => {
              const widthPct =
                item.count === 0 ? 0 : Math.max(6, Math.round((item.count / maxCategoryCount) * 100));
              return (
                <div key={item.category} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <div className="col-span-5 sm:col-span-4 truncate text-[#172B3A] dark:text-[#CBD5E1] font-medium">
                    {translateCategory(item.category)}
                  </div>
                  <div className="col-span-6 sm:col-span-7 h-2.5 bg-[#F4F7FA] dark:bg-[#1D2D3D] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: item.count > 0 ? '#168C83' : 'transparent',
                      }}
                    />
                  </div>
                  <div className="col-span-1 text-right font-mono tabular-nums font-semibold text-[#173B57] dark:text-[#2DD4BF]">
                    {item.count}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Status Resolution Performance Donut */}
        <div className="lg:col-span-5 bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 flex flex-col justify-between transition-colors">
          <div>
            <h3 className="font-display text-base font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {t('admin.charts.performanceTitle')}
            </h3>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-0.5">
              {t('admin.charts.performanceSub')}
            </p>
          </div>

          <div className="my-6 flex flex-col sm:flex-row items-center gap-6">
            <div className="relative w-36 h-36 shrink-0">
              <svg
                viewBox="0 0 144 144"
                className="w-full h-full -rotate-90"
                aria-label={t('admin.charts.performanceTitle')}
              >
                <circle
                  cx="72"
                  cy="72"
                  r={radius}
                  fill="none"
                  className="stroke-[#F4F7FA] dark:stroke-[#1D2D3D]"
                  strokeWidth="16"
                />
                {nonZeroStatuses.map((segment) => {
                  const segmentLength = (segment.count / totalForDonut) * circumference;
                  const dashArray = `${segmentLength} ${circumference - segmentLength}`;
                  const dashOffset = -cumulativeOffset;
                  cumulativeOffset += segmentLength;
                  return (
                    <circle
                      key={segment.status}
                      cx="72"
                      cy="72"
                      r={radius}
                      fill="none"
                      stroke={STATUS_COLOR_MAP[segment.status] || '#173B57'}
                      strokeWidth="16"
                      strokeDasharray={dashArray}
                      strokeDashoffset={dashOffset}
                    />
                  );
                })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-display font-bold text-2xl text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                  {stats.totalReports > 0
                    ? `${Math.round((stats.resolvedIssues / stats.totalReports) * 100)}%`
                    : '0%'}
                </span>
                <span className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('admin.charts.resolvedCenter')}
                </span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-2">
              {stats.statusBreakdown.map((item) => (
                <div key={item.status} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: STATUS_COLOR_MAP[item.status] || '#173B57' }}
                      aria-hidden="true"
                    />
                    <span className="text-[#172B3A] dark:text-[#CBD5E1]">
                      {translateStatus(item.status)}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#173B57] dark:text-[#F1F5F9]">
                    {item.count}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-[#DCE5EC] dark:border-[#283A4B] flex items-center justify-between text-xs text-[#526170] dark:text-[#94A3B8]">
            <span>{t('admin.charts.avgTime')}</span>
            <span className="font-mono tabular-nums font-semibold text-[#173B57] dark:text-[#2DD4BF]">
              {translateResolutionDisplay(stats.avgResolutionDisplay, t)}
            </span>
          </div>
        </div>
      </div>

      {/* Extended Intelligence, GPS, Village, Risk, Trend & Notification Delivery Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {/* 1. Genuine vs Flagged + Risk Distribution */}
        <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {t('admin.charts.genuineVsFlaggedTitle')}
            </h3>
            <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
              {t('admin.charts.riskDistributionSub')}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            {(stats.genuineVsFlagged ?? []).map((item, idx) => (
              <div
                key={item.label}
                className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3"
              >
                <p className="text-[11px] text-[#526170] dark:text-[#94A3B8] truncate">{item.label}</p>
                <p
                  className={`mt-1 font-display font-bold text-lg tabular-nums ${
                    idx === 0 ? 'text-[#16A34A] dark:text-[#34D399]' : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  {item.count}
                </p>
              </div>
            ))}
          </div>
          <div className="space-y-2 pt-1">
            {(stats.riskDistribution ?? []).map((item) => {
              const pct = stats.totalReports > 0 ? Math.round((item.count / stats.totalReports) * 100) : 0;
              return (
                <div key={item.riskLevel} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#172B3A] dark:text-[#CBD5E1] font-medium">{item.riskLevel}</span>
                    <span className="font-mono tabular-nums text-[#526170] dark:text-[#94A3B8]">
                      {item.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#F4F7FA] dark:bg-[#1D2D3D] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${item.count > 0 ? Math.max(6, pct) : 0}%`,
                        backgroundColor: RISK_COLOR_MAP[item.riskLevel] || '#173B57',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Village-wise Complaints + GPS Verification Rate */}
        <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {t('admin.charts.villageGpsTitle')}
            </h3>
            <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
              {t('admin.charts.villageGpsSub')}
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            {(stats.villageBreakdown ?? []).slice(0, 5).map((v) => {
              const w = Math.max(8, Math.round((v.count / maxVillageCount) * 100));
              return (
                <div key={v.villageName} className="grid grid-cols-12 items-center gap-2">
                  <span className="col-span-5 truncate text-[#172B3A] dark:text-[#CBD5E1] font-medium">
                    {v.villageName}
                  </span>
                  <div className="col-span-5 h-2 rounded-full bg-[#F4F7FA] dark:bg-[#1D2D3D] overflow-hidden">
                    <div className="h-full rounded-full bg-[#173B57] dark:bg-[#2DD4BF]" style={{ width: `${w}%` }} />
                  </div>
                  <span className="col-span-2 text-right font-mono tabular-nums font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {v.count}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-[#DCE5EC] dark:border-[#283A4B] space-y-1.5 text-xs">
            {(stats.gpsVerificationBreakdown ?? []).map((g) => (
              <div key={g.label} className="flex items-center justify-between">
                <span className="text-[#526170] dark:text-[#94A3B8]">{g.label}</span>
                <span className="font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                  {g.count}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 3. Monthly Trends + Notification Delivery Health */}
        <div className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {t('admin.charts.trendsNotifTitle')}
            </h3>
            <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
              {t('admin.charts.trendsNotifSub')}
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            {(stats.monthlyTrends ?? []).slice(-4).map((m) => (
              <div key={m.month} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[#172B3A] dark:text-[#CBD5E1]">{m.month}</span>
                  <span className="font-mono tabular-nums text-[#526170] dark:text-[#94A3B8]">
                    {m.total} total · {m.resolved} resolved
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#F4F7FA] dark:bg-[#1D2D3D] overflow-hidden flex">
                  <div
                    className="h-full bg-[#168C83]"
                    style={{ width: `${Math.max(6, Math.round((m.total / maxTrendTotal) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#DCE5EC] dark:border-[#283A4B] space-y-2 text-xs">
            <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
              {t('admin.charts.deliveryHealthLabel')}
            </p>
            {(stats.notificationDeliveryBreakdown ?? []).map((n) => (
              <div key={n.channel} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF]">
                  {n.channel}
                </span>
                <span className="font-mono tabular-nums text-[#526170] dark:text-[#CBD5E1]">
                  {n.sent} sent · {n.pendingConfig} pending · {n.failed} failed
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
