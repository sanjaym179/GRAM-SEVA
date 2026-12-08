import {
  CheckCircle2,
  Clock,
  Eye,
  FileCheck2,
  UserCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { ComplaintPriority, ComplaintStatus } from '../types/complaint';

export function StatusIndicator({ status }: { status: ComplaintStatus | string }) {
  const { translateStatus } = useLanguage();
  const label = translateStatus(status);

  switch (status) {
    case 'Resolved':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D7D50] dark:text-[#34D399] whitespace-nowrap">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    case 'In Progress':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#168C83] dark:text-[#2DD4BF] whitespace-nowrap">
          <Wrench className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    case 'Assigned':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#173B57] dark:text-[#93C5FD] whitespace-nowrap">
          <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    case 'Under Review':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A87010] dark:text-[#FBBF24] whitespace-nowrap">
          <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    case 'Rejected':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B93D3A] dark:text-[#F87171] whitespace-nowrap">
          <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526170] dark:text-[#CBD5E1] whitespace-nowrap">
          <FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
      );
  }
}

export function PriorityText({ priority }: { priority: ComplaintPriority | string }) {
  const { translatePriority } = useLanguage();
  const label = translatePriority(priority);

  const colorClass =
    priority === 'Critical'
      ? 'text-[#B93D3A] dark:text-[#F87171] font-semibold'
      : priority === 'High'
        ? 'text-[#B86814] dark:text-[#FBBF24] font-semibold'
        : priority === 'Medium'
          ? 'text-[#173B57] dark:text-[#93C5FD] font-medium'
          : 'text-[#526170] dark:text-[#94A3B8] font-medium';

  return (
    <span className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${colorClass}`}>
      <Clock className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
