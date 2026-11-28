import {
  CheckCircle2,
  Clock,
  Eye,
  FileCheck2,
  UserCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { ComplaintPriority, ComplaintStatus } from '../types/complaint';

export function StatusIndicator({ status }: { status: ComplaintStatus | string }) {
  switch (status) {
    case 'Resolved':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D7D50] whitespace-nowrap">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Resolved</span>
        </span>
      );
    case 'In Progress':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#168C83] whitespace-nowrap">
          <Wrench className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>In Progress</span>
        </span>
      );
    case 'Assigned':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#173B57] whitespace-nowrap">
          <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Assigned</span>
        </span>
      );
    case 'Under Review':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A87010] whitespace-nowrap">
          <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Under Review</span>
        </span>
      );
    case 'Rejected':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B93D3A] whitespace-nowrap">
          <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Rejected</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526170] whitespace-nowrap">
          <FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Submitted</span>
        </span>
      );
  }
}

export function PriorityText({ priority }: { priority: ComplaintPriority | string }) {
  const colorClass =
    priority === 'Critical'
      ? 'text-[#B93D3A] font-semibold'
      : priority === 'High'
        ? 'text-[#B86814] font-semibold'
        : priority === 'Medium'
          ? 'text-[#173B57] font-medium'
          : 'text-[#526170] font-medium';

  return (
    <span className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${colorClass}`}>
      <Clock className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
      <span>{priority}</span>
    </span>
  );
}
