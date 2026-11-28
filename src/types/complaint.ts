export const COMPLAINT_CATEGORIES = [
  'Road Problems',
  'Drainage Problems',
  'Water Supply',
  'Street Lights',
  'Waste Management',
  'Sanitation',
  'Electricity',
  'Public Safety',
  'Environmental Issues',
  'Other',
] as const;

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const COMPLAINT_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;
export type ComplaintPriority = (typeof COMPLAINT_PRIORITIES)[number];

export const COMPLAINT_STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Rejected',
] as const;

export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const DEPARTMENTS = [
  'Public Works Department (PWD)',
  'Rural Water Supply & Sanitation',
  'Village Electricity Board',
  'Sanitation & Solid Waste Cell',
  'Panchayat Safety & Vigilance',
  'Environment & Forestry Desk',
  'General Panchayat Administration',
] as const;

export interface ComplaintSummary {
  complaintId: string;
  title: string;
  description: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  location: string;
  villageName: string;
  imagePath: string | null;
  assignedDepartment: string | null;
  status: ComplaintStatus;
  createdAt: string;
  updatedAt: string;
  citizenName: string;
  citizenEmail?: string;
  citizenMobile?: string;
  latestRemarks?: string | null;
}

export interface ComplaintHistoryItem {
  historyId: number;
  previousStatus: ComplaintStatus | null;
  newStatus: ComplaintStatus;
  adminRemarks: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface DashboardStats {
  totalReports: number;
  resolvedIssues: number;
  inProgressIssues: number;
  pendingIssues: number;
  rejectedIssues: number;
  avgResolutionHours: number;
  avgResolutionDisplay: string;
  categoryBreakdown: Array<{ category: string; count: number }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  villages: string[];
}

export interface AdminUser {
  userId: number;
  fullName: string;
  email: string;
  role: 'ADMIN';
}
