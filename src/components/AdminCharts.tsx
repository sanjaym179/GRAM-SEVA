import type { DashboardStats } from '../types/complaint';

const STATUS_COLOR_MAP: Record<string, string> = {
  Submitted: '#526170',
  'Under Review': '#E5A12C',
  Assigned: '#173B57',
  'In Progress': '#168C83',
  Resolved: '#269B65',
  Rejected: '#D9534F',
};

export function AdminCharts({ stats }: { stats: DashboardStats }) {
  const maxCategoryCount = Math.max(1, ...stats.categoryBreakdown.map((item) => item.count));
  const totalForDonut = Math.max(1, stats.totalReports);

  // Donut arc calculations
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  const nonZeroStatuses = stats.statusBreakdown.filter((item) => item.count > 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Category Distribution Bar Chart */}
      <div className="lg:col-span-7 bg-white border border-[#DCE5EC] rounded-xl p-6">
        <div className="flex items-baseline justify-between mb-5">
          <div>
            <h3 className="font-display text-base font-semibold text-[#172B3A]">
              Complaints by Category
            </h3>
            <p className="text-xs text-[#526170] mt-0.5">
              Distribution of reported village issues across civic departments
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#526170]">
            Total: {stats.totalReports}
          </span>
        </div>

        <div className="space-y-3">
          {stats.categoryBreakdown.map((item) => {
            const widthPct = item.count === 0 ? 0 : Math.max(6, Math.round((item.count / maxCategoryCount) * 100));
            return (
              <div key={item.category} className="grid grid-cols-12 items-center gap-3 text-xs">
                <div className="col-span-5 sm:col-span-4 truncate text-[#172B3A] font-medium">
                  {item.category}
                </div>
                <div className="col-span-6 sm:col-span-7 h-2.5 bg-[#F4F7FA] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: item.count > 0 ? '#168C83' : 'transparent',
                    }}
                  />
                </div>
                <div className="col-span-1 text-right font-mono tabular-nums font-semibold text-[#173B57]">
                  {item.count}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Status Resolution Performance Donut */}
      <div className="lg:col-span-5 bg-white border border-[#DCE5EC] rounded-xl p-6 flex flex-col justify-between">
        <div>
          <h3 className="font-display text-base font-semibold text-[#172B3A]">
            Resolution Performance
          </h3>
          <p className="text-xs text-[#526170] mt-0.5">
            Current complaint lifecycle breakdown and turnaround
          </p>
        </div>

        <div className="my-6 flex flex-col sm:flex-row items-center gap-6">
          <div className="relative w-36 h-36 shrink-0">
            <svg viewBox="0 0 144 144" className="w-full h-full -rotate-90" aria-label="Status distribution chart">
              <circle
                cx="72"
                cy="72"
                r={radius}
                fill="none"
                stroke="#F4F7FA"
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
              <span className="font-display font-bold text-2xl text-[#172B3A] tabular-nums">
                {stats.totalReports > 0
                  ? `${Math.round((stats.resolvedIssues / stats.totalReports) * 100)}%`
                  : '0%'}
              </span>
              <span className="text-[11px] text-[#526170]">Resolved</span>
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
                  <span className="text-[#172B3A]">{item.status}</span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-[#173B57]">
                  {item.count}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="pt-4 border-t border-[#DCE5EC] flex items-center justify-between text-xs text-[#526170]">
          <span>Average Resolution Time</span>
          <span className="font-mono tabular-nums font-semibold text-[#173B57]">
            {stats.avgResolutionDisplay}
          </span>
        </div>
      </div>
    </div>
  );
}
