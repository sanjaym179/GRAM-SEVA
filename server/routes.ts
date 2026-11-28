import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import {
  type AuthenticatedRequest,
  hashPassword,
  requireAdmin,
  safeCompareStrings,
  signAdminToken,
  verifyPassword,
} from './auth.ts';
import {
  db,
  DEPARTMENTS,
  VALID_CATEGORIES,
  VALID_PRIORITIES,
  VALID_STATUSES,
} from './db.ts';

export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype] || '.jpg';
    const safeName = `issue_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB
  },
  fileFilter: (_req, file, cb) => {
    if (Object.prototype.hasOwnProperty.call(MIME_TO_EXT, file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('INVALID_FILE_TYPE'));
    }
  },
});

function computeDashboardStats() {
  const rows = db
    .prepare('SELECT complaint_id, category, priority, status, village_name, created_at, updated_at FROM complaints')
    .all() as Array<{
    complaint_id: string;
    category: string;
    priority: string;
    status: string;
    village_name: string;
    created_at: string;
    updated_at: string;
  }>;

  const totalReports = rows.length;
  let resolvedIssues = 0;
  let inProgressIssues = 0;
  let pendingIssues = 0;
  let rejectedIssues = 0;

  let resolutionHoursSum = 0;
  let resolvedWithDuration = 0;

  const categoryMap = new Map<string, number>();
  for (const cat of VALID_CATEGORIES) {
    categoryMap.set(cat, 0);
  }

  const statusMap = new Map<string, number>();
  for (const st of VALID_STATUSES) {
    statusMap.set(st, 0);
  }

  const villageSet = new Set<string>();

  for (const r of rows) {
    if (r.status === 'Resolved') {
      resolvedIssues++;
      const start = Date.parse(r.created_at);
      const end = Date.parse(r.updated_at);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        resolutionHoursSum += (end - start) / (1000 * 60 * 60);
        resolvedWithDuration++;
      }
    } else if (r.status === 'In Progress') {
      inProgressIssues++;
    } else if (r.status === 'Rejected') {
      rejectedIssues++;
    } else {
      pendingIssues++;
    }

    categoryMap.set(r.category, (categoryMap.get(r.category) ?? 0) + 1);
    statusMap.set(r.status, (statusMap.get(r.status) ?? 0) + 1);
    if (r.village_name) {
      villageSet.add(r.village_name);
    }
  }

  const avgHours = resolvedWithDuration > 0 ? Math.round(resolutionHoursSum / resolvedWithDuration) : 0;
  let avgResolutionDisplay = 'N/A';
  if (resolvedWithDuration > 0) {
    if (avgHours < 24) {
      avgResolutionDisplay = `${Math.max(1, avgHours)} hrs`;
    } else {
      const days = (avgHours / 24).toFixed(1).replace(/\.0$/, '');
      avgResolutionDisplay = `${days} days`;
    }
  }

  const categoryBreakdown = Array.from(categoryMap.entries()).map(([category, count]) => ({
    category,
    count,
  }));

  const statusBreakdown = Array.from(statusMap.entries()).map(([status, count]) => ({
    status,
    count,
  }));

  return {
    totalReports,
    resolvedIssues,
    inProgressIssues,
    pendingIssues,
    rejectedIssues,
    avgResolutionHours: avgHours,
    avgResolutionDisplay,
    categoryBreakdown,
    statusBreakdown,
    villages: Array.from(villageSet).sort(),
  };
}

function generateComplaintId(): string {
  const year = new Date().getFullYear();
  const rows = db.prepare('SELECT complaint_id FROM complaints').all() as Array<{ complaint_id: string }>;
  let maxSeq = 0;
  const prefix = `GS-${year}-`;
  for (const row of rows) {
    if (row.complaint_id.startsWith(prefix)) {
      const seq = Number.parseInt(row.complaint_id.slice(prefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  const nextSeq = String(maxSeq + 1).padStart(4, '0');
  return `${prefix}${nextSeq}`;
}

function getLatestRemarks(complaintId: string): string | null {
  const row = db
    .prepare(
      'SELECT admin_remarks FROM complaint_history WHERE complaint_id = ? ORDER BY updated_at DESC, history_id DESC LIMIT 1'
    )
    .get(complaintId) as { admin_remarks: string | null } | undefined;
  return row?.admin_remarks ?? null;
}

export function createApiRouter() {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'gram-seva-api' });
  });

  router.get('/meta', (_req: Request, res: Response) => {
    res.json({
      categories: VALID_CATEGORIES,
      priorities: VALID_PRIORITIES,
      statuses: VALID_STATUSES,
      departments: DEPARTMENTS,
    });
  });

  router.get('/stats', (_req: Request, res: Response) => {
    res.json(computeDashboardStats());
  });

  router.get('/complaints/recent', (_req: Request, res: Response) => {
    const rows = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
                c.location, c.village_name, c.image_path, c.assigned_department,
                c.status, c.created_at, c.updated_at, u.full_name AS citizen_name
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         ORDER BY c.created_at DESC
         LIMIT 6`
      )
      .all() as Array<Record<string, unknown>>;

    const formatted = rows.map((row) => ({
      complaintId: row.complaint_id,
      title: row.title,
      description: row.description,
      category: row.category,
      priority: row.priority,
      location: row.location,
      villageName: row.village_name,
      imagePath: row.image_path,
      assignedDepartment: row.assigned_department,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      citizenName: row.citizen_name,
    }));

    res.json({ complaints: formatted });
  });

  router.get('/complaints/track/:complaintId', (req: Request, res: Response) => {
    const rawId = String(req.params.complaintId || '').trim().toUpperCase();
    if (!rawId || rawId.length > 40) {
      res.status(400).json({ error: 'Please provide a valid Complaint ID.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
                c.location, c.village_name, c.image_path, c.assigned_department,
                c.status, c.created_at, c.updated_at, u.full_name AS citizen_name
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         WHERE UPPER(c.complaint_id) = ?`
      )
      .get(rawId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: `No complaint found matching ID "${rawId}".` });
      return;
    }

    const historyRows = db
      .prepare(
        `SELECT history_id, previous_status, new_status, admin_remarks, updated_by, updated_at
         FROM complaint_history
         WHERE complaint_id = ?
         ORDER BY updated_at ASC, history_id ASC`
      )
      .all(String(row.complaint_id)) as Array<Record<string, unknown>>;

    const history = historyRows.map((h) => ({
      historyId: h.history_id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      adminRemarks: h.admin_remarks,
      updatedBy: h.updated_by,
      updatedAt: h.updated_at,
    }));

    const latestRemarks = history.length > 0 ? history[history.length - 1].adminRemarks : null;

    res.json({
      complaint: {
        complaintId: row.complaint_id,
        title: row.title,
        description: row.description,
        category: row.category,
        priority: row.priority,
        location: row.location,
        villageName: row.village_name,
        imagePath: row.image_path,
        assignedDepartment: row.assigned_department || 'Pending Assignment',
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        citizenName: row.citizen_name,
        latestRemarks,
      },
      history,
    });
  });

  router.post('/complaints', (req: Request, res: Response) => {
    upload.single('image')(req, res, (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Uploaded image exceeds the maximum 5 MB limit.' });
          return;
        }
        if (uploadErr instanceof Error && uploadErr.message === 'INVALID_FILE_TYPE') {
          res.status(400).json({ error: 'Only JPG, JPEG, PNG, and WEBP image files are accepted.' });
          return;
        }
        res.status(400).json({ error: 'Failed to process uploaded image.' });
        return;
      }

      const cleanupUploadedFile = () => {
        if (req.file?.filename) {
          const target = path.resolve(UPLOADS_DIR, req.file.filename);
          if (target.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(target)) {
            fs.unlinkSync(target);
          }
        }
      };

      const body = req.body as Record<string, string | undefined>;
      const title = (body.title || '').trim();
      const description = (body.description || '').trim();
      const category = (body.category || '').trim();
      const priority = (body.priority || '').trim();
      const location = (body.location || '').trim();
      const fullName = (body.fullName || '').trim();
      const email = (body.email || '').trim().toLowerCase();
      const mobileNumber = (body.mobileNumber || '').trim();
      const villageName = (body.villageName || '').trim();

      const errors: Record<string, string> = {};
      if (title.length < 5 || title.length > 160) {
        errors.title = 'Complaint title must be between 5 and 160 characters.';
      }
      if (description.length < 15 || description.length > 3000) {
        errors.description = 'Description must be between 15 and 3000 characters.';
      }
      if (!VALID_CATEGORIES.includes(category as (typeof VALID_CATEGORIES)[number])) {
        errors.category = 'Please choose a valid complaint category.';
      }
      if (!VALID_PRIORITIES.includes(priority as (typeof VALID_PRIORITIES)[number])) {
        errors.priority = 'Please select a valid priority level.';
      }
      if (location.length < 3 || location.length > 250) {
        errors.location = 'Location or landmark address is required.';
      }
      if (fullName.length < 2 || fullName.length > 120) {
        errors.fullName = 'Full name is required.';
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.email = 'Please enter a valid email address.';
      }
      if (!/^[0-9+\-\s()]{8,16}$/.test(mobileNumber)) {
        errors.mobileNumber = 'Please enter a valid mobile number (8–16 digits).';
      }
      if (villageName.length < 2 || villageName.length > 120) {
        errors.villageName = 'Village name is required.';
      }

      if (Object.keys(errors).length > 0) {
        cleanupUploadedFile();
        res.status(400).json({ error: 'Please correct the highlighted form fields.', fieldErrors: errors });
        return;
      }

      const nowIso = new Date().toISOString();
      const imagePath = req.file ? `/uploads/${req.file.filename}` : null;

      try {
        let userId: number;
        const existingUser = db
          .prepare('SELECT user_id FROM users WHERE email = ?')
          .get(email) as { user_id: number } | undefined;

        if (existingUser) {
          userId = existingUser.user_id;
          db.prepare('UPDATE users SET full_name = ?, mobile_number = ? WHERE user_id = ?').run(
            fullName,
            mobileNumber,
            userId
          );
        } else {
          const userInsert = db
            .prepare(
              `INSERT INTO users (full_name, email, mobile_number, password, role, created_at)
               VALUES (?, ?, ?, 'CITIZEN_NO_LOGIN', 'CITIZEN', ?)`
            )
            .run(fullName, email, mobileNumber, nowIso);
          userId = Number(userInsert.lastInsertRowid);
        }

        const complaintId = generateComplaintId();

        db.prepare(
          `INSERT INTO complaints (
            complaint_id, title, description, category, priority, location, village_name,
            image_path, user_id, assigned_department, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Submitted', ?, ?)`
        ).run(
          complaintId,
          title,
          description,
          category,
          priority,
          location,
          villageName,
          imagePath,
          userId,
          nowIso,
          nowIso
        );

        db.prepare(
          `INSERT INTO complaint_history (
            complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at
          ) VALUES (?, NULL, 'Submitted', ?, 'Citizen Portal', ?)`
        ).run(complaintId, 'Complaint submitted and awaiting initial Panchayat review.', nowIso);

        res.status(201).json({
          message: 'Your complaint has been registered successfully.',
          complaintId,
          status: 'Submitted',
          createdAt: nowIso,
          imagePath,
        });
      } catch (err) {
        cleanupUploadedFile();
        console.error('Complaint submission error:', err);
        res.status(500).json({ error: 'Unable to save complaint at this time. Please try again.' });
      }
    });
  });

  // --- Admin Auth & Management Endpoints ---

  router.get('/admin/auth-status', (_req: Request, res: Response) => {
    const adminRow = db
      .prepare("SELECT user_id, email FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number; email: string } | undefined;

    if (adminRow) {
      res.json({
        setupRequired: false,
        envConfigured: false,
      });
      return;
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim();
    if (envPasscode) {
      res.json({
        setupRequired: false,
        envConfigured: true,
        adminEmailHint: envEmail || 'admin@gramseva.gov.in',
      });
      return;
    }

    res.json({
      setupRequired: true,
      envConfigured: false,
    });
  });

  router.post('/admin/setup', (req: Request, res: Response) => {
    if (process.env.ADMIN_PASSCODE?.trim()) {
      res.status(409).json({ error: 'Administrator credentials are already configured via environment secrets.' });
      return;
    }

    const existingAdmin = db
      .prepare("SELECT user_id FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number } | undefined;

    if (existingAdmin) {
      res.status(409).json({ error: 'An administrator account has already been claimed. Please sign in.' });
      return;
    }

    const { fullName, email, password, mobileNumber } = (req.body || {}) as Record<string, string | undefined>;
    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPass = password || '';
    const cleanMobile = (mobileNumber || '9800000000').trim();

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Administrator full name is required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      return;
    }
    if (cleanPass.length < 8) {
      res.status(400).json({ error: 'Administrator password must be at least 8 characters long.' });
      return;
    }

    const hashed = hashPassword(cleanPass);
    const nowIso = new Date().toISOString();

    const existingEmail = db
      .prepare('SELECT user_id FROM users WHERE email = ?')
      .get(cleanEmail) as { user_id: number } | undefined;

    let adminId: number;
    if (existingEmail) {
      db.prepare("UPDATE users SET full_name = ?, mobile_number = ?, password = ?, role = 'ADMIN' WHERE user_id = ?").run(
        cleanName,
        cleanMobile,
        hashed,
        existingEmail.user_id
      );
      adminId = existingEmail.user_id;
    } else {
      const insertRes = db
        .prepare(
          `INSERT INTO users (full_name, email, mobile_number, password, role, created_at)
           VALUES (?, ?, ?, ?, 'ADMIN', ?)`
        )
        .run(cleanName, cleanEmail, cleanMobile, hashed, nowIso);
      adminId = Number(insertRes.lastInsertRowid);
    }

    const token = signAdminToken({
      userId: adminId,
      email: cleanEmail,
      fullName: cleanName,
      role: 'ADMIN',
    });

    res.status(201).json({
      token,
      admin: {
        userId: adminId,
        fullName: cleanName,
        email: cleanEmail,
        role: 'ADMIN',
      },
    });
  });

  router.post('/admin/login', (req: Request, res: Response) => {
    const { email, password } = (req.body || {}) as Record<string, string | undefined>;
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPass = password || '';

    if (!cleanEmail || !cleanPass) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const anyDbAdmin = db
      .prepare("SELECT user_id FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number } | undefined;

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

    if (!anyDbAdmin && envPasscode) {
      if (envEmail && !safeCompareStrings(cleanEmail, envEmail)) {
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }
      if (!safeCompareStrings(cleanPass, envPasscode)) {
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }
      const token = signAdminToken({
        userId: 0,
        email: cleanEmail,
        fullName: 'Panchayat Administrator',
        role: 'ADMIN',
      });
      res.json({
        token,
        admin: {
          userId: 0,
          fullName: 'Panchayat Administrator',
          email: cleanEmail,
          role: 'ADMIN',
        },
      });
      return;
    }

    const adminRow = db
      .prepare("SELECT user_id, full_name, email, password, role FROM users WHERE email = ? AND role = 'ADMIN'")
      .get(cleanEmail) as
      | { user_id: number; full_name: string; email: string; password: string; role: string }
      | undefined;

    if (!adminRow || !verifyPassword(cleanPass, adminRow.password)) {
      res.status(401).json({ error: 'Invalid administrator email or password.' });
      return;
    }

    const token = signAdminToken({
      userId: adminRow.user_id,
      email: adminRow.email,
      fullName: adminRow.full_name,
      role: 'ADMIN',
    });

    res.json({
      token,
      admin: {
        userId: adminRow.user_id,
        fullName: adminRow.full_name,
        email: adminRow.email,
        role: 'ADMIN',
      },
    });
  });

  router.get('/admin/me', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    res.json({ admin: req.admin });
  });

  router.patch('/admin/account', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const { fullName, email, newPassword } = (req.body || {}) as Record<string, string | undefined>;
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (fullName || req.admin?.fullName || 'Panchayat Administrator').trim();
    const cleanPassword = newPassword || '';

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      return;
    }
    if (cleanPassword && cleanPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const existingAdmin = db
      .prepare("SELECT user_id, password FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number; password: string } | undefined;

    if (!existingAdmin && !cleanPassword) {
      res.status(400).json({ error: 'Please provide a password (minimum 8 characters) for the administrator account.' });
      return;
    }

    const conflictUser = db
      .prepare('SELECT user_id FROM users WHERE email = ? AND user_id != ?')
      .get(cleanEmail, existingAdmin?.user_id ?? -1) as { user_id: number } | undefined;

    if (conflictUser) {
      res.status(409).json({ error: 'That email address is already associated with another account.' });
      return;
    }

    let adminId: number;
    if (existingAdmin) {
      const nextPasswordHash = cleanPassword ? hashPassword(cleanPassword) : existingAdmin.password;
      db.prepare('UPDATE users SET full_name = ?, email = ?, password = ? WHERE user_id = ?').run(
        cleanName,
        cleanEmail,
        nextPasswordHash,
        existingAdmin.user_id
      );
      adminId = existingAdmin.user_id;
    } else {
      const nowIso = new Date().toISOString();
      const insertRes = db
        .prepare(
          `INSERT INTO users (full_name, email, mobile_number, password, role, created_at)
           VALUES (?, ?, '9800000000', ?, 'ADMIN', ?)`
        )
        .run(cleanName, cleanEmail, hashPassword(cleanPassword), nowIso);
      adminId = Number(insertRes.lastInsertRowid);
    }

    const token = signAdminToken({
      userId: adminId,
      email: cleanEmail,
      fullName: cleanName,
      role: 'ADMIN',
    });

    res.json({
      message: 'Administrator account credentials updated.',
      token,
      admin: {
        userId: adminId,
        fullName: cleanName,
        email: cleanEmail,
        role: 'ADMIN',
      },
    });
  });

  router.get('/admin/complaints', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const priority = String(req.query.priority || '').trim();
    const village = String(req.query.village || '').trim();
    const status = String(req.query.status || '').trim();

    const conditions: string[] = [];
    const params: string[] = [];

    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        '(LOWER(c.complaint_id) LIKE ? OR LOWER(c.title) LIKE ? OR LOWER(c.location) LIKE ? OR LOWER(c.village_name) LIKE ? OR LOWER(u.full_name) LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }
    if (category && category !== 'ALL') {
      conditions.push('c.category = ?');
      params.push(category);
    }
    if (priority && priority !== 'ALL') {
      conditions.push('c.priority = ?');
      params.push(priority);
    }
    if (village && village !== 'ALL') {
      conditions.push('c.village_name = ?');
      params.push(village);
    }
    if (status && status !== 'ALL') {
      conditions.push('c.status = ?');
      params.push(status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const sql = `
      SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
             c.location, c.village_name, c.image_path, c.assigned_department,
             c.status, c.created_at, c.updated_at,
             u.full_name AS citizen_name, u.email AS citizen_email, u.mobile_number AS citizen_mobile
      FROM complaints c
      JOIN users u ON c.user_id = u.user_id
      ${whereClause}
      ORDER BY c.created_at DESC
    `;

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const complaints = rows.map((row) => ({
      complaintId: row.complaint_id,
      title: row.title,
      description: row.description,
      category: row.category,
      priority: row.priority,
      location: row.location,
      villageName: row.village_name,
      imagePath: row.image_path,
      assignedDepartment: row.assigned_department,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      citizenName: row.citizen_name,
      citizenEmail: row.citizen_email,
      citizenMobile: row.citizen_mobile,
      latestRemarks: getLatestRemarks(String(row.complaint_id)),
    }));

    res.json({
      complaints,
      stats: computeDashboardStats(),
    });
  });

  router.get('/admin/complaints/:complaintId', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const row = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
                c.location, c.village_name, c.image_path, c.assigned_department,
                c.status, c.created_at, c.updated_at,
                u.full_name AS citizen_name, u.email AS citizen_email, u.mobile_number AS citizen_mobile
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         WHERE c.complaint_id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const historyRows = db
      .prepare(
        `SELECT history_id, previous_status, new_status, admin_remarks, updated_by, updated_at
         FROM complaint_history
         WHERE complaint_id = ?
         ORDER BY updated_at ASC, history_id ASC`
      )
      .all(id) as Array<Record<string, unknown>>;

    res.json({
      complaint: {
        complaintId: row.complaint_id,
        title: row.title,
        description: row.description,
        category: row.category,
        priority: row.priority,
        location: row.location,
        villageName: row.village_name,
        imagePath: row.image_path,
        assignedDepartment: row.assigned_department,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        citizenName: row.citizen_name,
        citizenEmail: row.citizen_email,
        citizenMobile: row.citizen_mobile,
      },
      history: historyRows.map((h) => ({
        historyId: h.history_id,
        previousStatus: h.previous_status,
        newStatus: h.new_status,
        adminRemarks: h.admin_remarks,
        updatedBy: h.updated_by,
        updatedAt: h.updated_at,
      })),
    });
  });

  router.patch('/admin/complaints/:complaintId', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const existing = db
      .prepare('SELECT complaint_id, status, assigned_department FROM complaints WHERE complaint_id = ?')
      .get(id) as { complaint_id: string; status: string; assigned_department: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const { status, assignedDepartment, adminRemarks } = (req.body || {}) as Record<string, string | undefined>;
    const nextStatus = (status || '').trim();
    const nextDepartment = (assignedDepartment || '').trim() || null;
    const remarks = (adminRemarks || '').trim();

    if (!VALID_STATUSES.includes(nextStatus as (typeof VALID_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid complaint status selected.' });
      return;
    }
    if (remarks.length > 1000) {
      res.status(400).json({ error: 'Administrator remarks must not exceed 1000 characters.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedBy = req.admin?.fullName || 'Panchayat Administrator';

    db.prepare(
      `UPDATE complaints
       SET status = ?, assigned_department = ?, updated_at = ?
       WHERE complaint_id = ?`
    ).run(nextStatus, nextDepartment, nowIso, id);

    const historyRemark =
      remarks ||
      (nextDepartment
        ? `Status updated to ${nextStatus}. Assigned to ${nextDepartment}.`
        : `Status updated to ${nextStatus}.`);

    db.prepare(
      `INSERT INTO complaint_history (
        complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, existing.status, nextStatus, historyRemark, updatedBy, nowIso);

    res.json({
      message: 'Complaint updated successfully.',
      complaintId: id,
      status: nextStatus,
      assignedDepartment: nextDepartment,
      updatedAt: nowIso,
    });
  });

  router.delete('/admin/complaints/:complaintId', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const existing = db
      .prepare('SELECT complaint_id, image_path FROM complaints WHERE complaint_id = ?')
      .get(id) as { complaint_id: string; image_path: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    db.prepare('DELETE FROM complaints WHERE complaint_id = ?').run(id);

    if (existing.image_path && existing.image_path.startsWith('/uploads/')) {
      const fileName = existing.image_path.slice('/uploads/'.length);
      const resolved = path.resolve(UPLOADS_DIR, fileName);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    }

    res.json({ message: 'Complaint deleted successfully.', complaintId: id });
  });

  return router;
}
