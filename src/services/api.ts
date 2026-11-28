import type {
  AdminUser,
  ComplaintHistoryItem,
  ComplaintStatus,
  ComplaintSummary,
  DashboardStats,
} from '../types/complaint';

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      (data as { error?: string }).error || `Request failed with status ${response.status}`;
    const err = new Error(message) as Error & { fieldErrors?: Record<string, string>; status?: number };
    err.fieldErrors = (data as { fieldErrors?: Record<string, string> }).fieldErrors;
    err.status = response.status;
    throw err;
  }
  return data as T;
}

export async function fetchStats(): Promise<DashboardStats> {
  const res = await fetch('/api/stats');
  return parseJsonResponse<DashboardStats>(res);
}

export async function fetchRecentComplaints(): Promise<ComplaintSummary[]> {
  const res = await fetch('/api/complaints/recent');
  const data = await parseJsonResponse<{ complaints: ComplaintSummary[] }>(res);
  return data.complaints;
}

export async function trackComplaint(complaintId: string): Promise<{
  complaint: ComplaintSummary;
  history: ComplaintHistoryItem[];
}> {
  const res = await fetch(`/api/complaints/track/${encodeURIComponent(complaintId.trim())}`);
  return parseJsonResponse<{ complaint: ComplaintSummary; history: ComplaintHistoryItem[] }>(res);
}

export async function submitComplaint(formData: FormData): Promise<{
  message: string;
  complaintId: string;
  status: ComplaintStatus;
  createdAt: string;
  imagePath: string | null;
}> {
  const res = await fetch('/api/complaints', {
    method: 'POST',
    body: formData,
  });
  return parseJsonResponse(res);
}

export async function fetchAdminAuthStatus(): Promise<{
  setupRequired: boolean;
  envConfigured: boolean;
  adminEmailHint?: string;
}> {
  const res = await fetch('/api/admin/auth-status');
  return parseJsonResponse(res);
}

export async function setupAdminAccount(payload: {
  fullName: string;
  email: string;
  password: string;
  mobileNumber?: string;
}): Promise<{ token: string; admin: AdminUser }> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function loginAdmin(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; admin: AdminUser }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function fetchAdminComplaints(
  token: string,
  filters: {
    search?: string;
    category?: string;
    priority?: string;
    village?: string;
    status?: string;
  }
): Promise<{ complaints: ComplaintSummary[]; stats: DashboardStats }> {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.category && filters.category !== 'ALL') params.set('category', filters.category);
  if (filters.priority && filters.priority !== 'ALL') params.set('priority', filters.priority);
  if (filters.village && filters.village !== 'ALL') params.set('village', filters.village);
  if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);

  const query = params.toString();
  const res = await fetch(`/api/admin/complaints${query ? `?${query}` : ''}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseJsonResponse(res);
}

export async function fetchAdminComplaintDetail(
  token: string,
  complaintId: string
): Promise<{ complaint: ComplaintSummary; history: ComplaintHistoryItem[] }> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseJsonResponse(res);
}

export async function updateAdminComplaint(
  token: string,
  complaintId: string,
  payload: {
    status: ComplaintStatus;
    assignedDepartment: string;
    adminRemarks: string;
  }
): Promise<{ message: string; complaintId: string; status: ComplaintStatus }> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function deleteAdminComplaint(
  token: string,
  complaintId: string
): Promise<{ message: string; complaintId: string }> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseJsonResponse(res);
}

export async function updateAdminAccount(
  token: string,
  payload: {
    fullName: string;
    email: string;
    newPassword?: string;
  }
): Promise<{ message: string; token: string; admin: AdminUser }> {
  const res = await fetch('/api/admin/account', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}
