import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'gram_seva.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    mobile_number TEXT NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'CITIZEN',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS complaints (
    complaint_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL,
    location TEXT NOT NULL,
    village_name TEXT NOT NULL,
    image_path TEXT,
    user_id INTEGER NOT NULL,
    assigned_department TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id)
  );

  CREATE TABLE IF NOT EXISTS complaint_history (
    history_id INTEGER PRIMARY KEY AUTOINCREMENT,
    complaint_id TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    admin_remarks TEXT,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );
`);

export const VALID_CATEGORIES = [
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

export const VALID_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;

export const VALID_STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Rejected',
] as const;

export const DEPARTMENTS = [
  'Public Works Department (PWD)',
  'Rural Water Supply & Sanitation',
  'Village Electricity Board',
  'Sanitation & Solid Waste Cell',
  'Panchayat Safety & Vigilance',
  'Environment & Forestry Desk',
  'General Panchayat Administration',
] as const;

function seedInitialData(): void {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM complaints').get() as { count: number };
  if (countRow.count > 0) {
    return;
  }

  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000).toISOString();

  const insertCitizen = db.prepare(`
    INSERT INTO users (full_name, email, mobile_number, password, role, created_at)
    VALUES (?, ?, ?, ?, 'CITIZEN', ?)
  `);

  const citizens = [
    ['Ramesh Patel', 'ramesh.patel@example.org', '9825011223', 'CITIZEN_NO_LOGIN', hoursAgo(180)],
    ['Sunita Devi', 'sunita.devi@example.org', '9825044556', 'CITIZEN_NO_LOGIN', hoursAgo(140)],
    ['Mahesh Deshmukh', 'mahesh.d@example.org', '9825077889', 'CITIZEN_NO_LOGIN', hoursAgo(96)],
    ['Kavita Verma', 'kavita.verma@example.org', '9825099001', 'CITIZEN_NO_LOGIN', hoursAgo(72)],
    ['Harish Yadav', 'harish.y@example.org', '9825033445', 'CITIZEN_NO_LOGIN', hoursAgo(30)],
  ];

  const citizenIds: number[] = [];
  for (const c of citizens) {
    const res = insertCitizen.run(c[0], c[1], c[2], c[3], c[4]);
    citizenIds.push(Number(res.lastInsertRowid));
  }

  const insertComplaint = db.prepare(`
    INSERT INTO complaints (
      complaint_id, title, description, category, priority, location, village_name,
      image_path, user_id, assigned_department, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertHistory = db.prepare(`
    INSERT INTO complaint_history (
      complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const sampleComplaints = [
    {
      id: 'GS-2026-0001',
      title: 'Deep pothole near Primary School main gate',
      description: 'A wide asphalt pothole has formed near the Primary School bus stop causing waterlogging and difficulty for two-wheelers and school children.',
      category: 'Road Problems',
      priority: 'High',
      location: 'Main Bazaar Road, opposite Government Primary School',
      village: 'Pipliya Kalan',
      image: '/src/assets/images/report_road_pothole_1795835096878.jpg',
      userId: citizenIds[0],
      dept: 'Public Works Department (PWD)',
      status: 'In Progress',
      createdAt: hoursAgo(96),
      updatedAt: hoursAgo(18),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(96)],
        ['Submitted', 'Under Review', 'Verified road damage photo with ward supervisor.', 'Panchayat Desk', hoursAgo(72)],
        ['Under Review', 'Assigned', 'Assigned to PWD road maintenance unit.', 'Panchayat Desk', hoursAgo(48)],
        ['Assigned', 'In Progress', 'Bitumen patching crew scheduled and gravel delivered on site.', 'PWD Engineer', hoursAgo(18)],
      ],
    },
    {
      id: 'GS-2026-0002',
      title: 'Leaking valve at Ward 3 community water standpost',
      description: 'The main brass shutoff valve at the Ward 3 community tap is leaking continuously, creating slippery mud around the stone platform and wasting drinking water.',
      category: 'Water Supply',
      priority: 'Critical',
      location: 'Ward 3 Chok, near Hanuman Temple',
      village: 'Pipliya Kalan',
      image: '/src/assets/images/report_water_tap_1795835097882.jpg',
      userId: citizenIds[1],
      dept: 'Rural Water Supply & Sanitation',
      status: 'Resolved',
      createdAt: hoursAgo(140),
      updatedAt: hoursAgo(92),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(140)],
        ['Submitted', 'Assigned', 'Prioritized for urgent plumbing repair.', 'Panchayat Desk', hoursAgo(132)],
        ['Assigned', 'In Progress', 'Technician replacing worn valve assembly and sealing joint.', 'Water Supply Team', hoursAgo(110)],
        ['In Progress', 'Resolved', 'New brass valve fitted and drainage apron cleaned. Verified leak-free.', 'Water Supply Team', hoursAgo(92)],
      ],
    },
    {
      id: 'GS-2026-0003',
      title: 'Solar streetlights non-functional along East Canal lane',
      description: 'Four consecutive solar LED poles along the East Canal footpath have stopped turning on after dusk, affecting evening commuters.',
      category: 'Street Lights',
      priority: 'Medium',
      location: 'East Canal Footpath, Poles 12 to 15',
      village: 'Nandgaon',
      image: null,
      userId: citizenIds[2],
      dept: 'Village Electricity Board',
      status: 'Resolved',
      createdAt: hoursAgo(120),
      updatedAt: hoursAgo(84),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(120)],
        ['Submitted', 'Under Review', 'Logged for electrical maintenance inspection.', 'Panchayat Desk', hoursAgo(112)],
        ['Under Review', 'Resolved', 'Replaced faulty battery charge controllers on all 4 poles.', 'Electrical Team', hoursAgo(84)],
      ],
    },
    {
      id: 'GS-2026-0004',
      title: 'Blocked stormwater drain near Panchayat Mandi',
      description: 'Silt and plastic debris have clogged the covered drain outlet beside the vegetable mandi, causing stagnant water overflow.',
      category: 'Drainage Problems',
      priority: 'High',
      location: 'North Mandi Lane, Sector B',
      village: 'Devpura',
      image: null,
      userId: citizenIds[3],
      dept: 'Sanitation & Solid Waste Cell',
      status: 'Assigned',
      createdAt: hoursAgo(48),
      updatedAt: hoursAgo(24),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(48)],
        ['Submitted', 'Under Review', 'Reviewed drain blockage report from North Mandi.', 'Panchayat Desk', hoursAgo(36)],
        ['Under Review', 'Assigned', 'Desilting tractor and sanitation crew assigned.', 'Sanitation Officer', hoursAgo(24)],
      ],
    },
    {
      id: 'GS-2026-0005',
      title: 'Overflowing community waste bin at Bus Stand',
      description: 'The twin segregation bins near the main village bus stand have not been cleared for three days.',
      category: 'Waste Management',
      priority: 'Medium',
      location: 'Central Bus Stand Gate',
      village: 'Nandgaon',
      image: null,
      userId: citizenIds[4],
      dept: 'Sanitation & Solid Waste Cell',
      status: 'Resolved',
      createdAt: hoursAgo(72),
      updatedAt: hoursAgo(46),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(72)],
        ['Submitted', 'Resolved', 'Waste collection vehicle cleared bins and restored daily pickup schedule.', 'Sanitation Officer', hoursAgo(46)],
      ],
    },
    {
      id: 'GS-2026-0006',
      title: 'Low-hanging electrical cable near Dairy Cooperative',
      description: 'An overhead service cable has sagged low across the Dairy Cooperative entrance after strong winds.',
      category: 'Electricity',
      priority: 'Critical',
      location: 'Dairy Cooperative Road, Ward 1',
      village: 'Devpura',
      image: null,
      userId: citizenIds[2],
      dept: null,
      status: 'Submitted',
      createdAt: hoursAgo(8),
      updatedAt: hoursAgo(8),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(8)],
      ],
    },
  ];

  for (const item of sampleComplaints) {
    insertComplaint.run(
      item.id,
      item.title,
      item.description,
      item.category,
      item.priority,
      item.location,
      item.village,
      item.image,
      item.userId,
      item.dept,
      item.status,
      item.createdAt,
      item.updatedAt
    );

    for (const h of item.history) {
      insertHistory.run(item.id, h[0], h[1], h[2], h[3], h[4]);
    }
  }
}

seedInitialData();
