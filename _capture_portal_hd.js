/**
 * HD screenshot capture of the auth-gated portal (admin / student / trainee).
 *
 * The portal cannot be reached without a session and the live Supabase users
 * have unknown passwords, so this stubs the Supabase Auth + REST endpoints with
 * fixtures and seeds a non-expired session into localStorage. Nothing is written
 * to the database — every Supabase request is answered locally.
 *
 * Usage: node _capture_portal_hd.js [baseUrl]
 */
const PW = 'C:/Users/Christian Mabbayad/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const OUT = 'C:/Users/Christian Mabbayad/Downloads/HYTFoundation/Website-Screenshots/portal';

const env = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
const SUPABASE_URL = (env.match(/REACT_APP_SUPABASE_URL\s*=\s*(\S+)/) || [])[1];
const SUPABASE_HOST = new URL(SUPABASE_URL).hostname;
const STORAGE_KEY = `sb-${SUPABASE_HOST.split('.')[0]}-auth-token`;

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const STUDENT_ID = '22222222-2222-4222-8222-222222222222';
const TRAINEE_ID = '33333333-3333-4333-8333-333333333333';
const MENTOR_ID = '44444444-4444-4444-8444-444444444444';

const now = Date.now();
const iso = (d) => new Date(now + d * 86400000).toISOString();
const day = (d) => iso(d).slice(0, 10);

const ADMIN_PROFILE = {
  id: ADMIN_ID, email: 'admin@hytfoundation.org', role: 'ADMIN',
  full_name: 'Hydee Tabao', first_name: 'Hydee', last_name: 'Tabao',
  account_type: 'admin', application_status: 'APPROVED', is_active: true,
  created_at: '2026-01-05T00:00:00.000Z',
};

const STUDENT_PROFILE = {
  id: STUDENT_ID, email: 'juan.santos@example.com', role: 'OJT/Intern',
  full_name: 'Juan Santos', first_name: 'Juan', last_name: 'Santos',
  account_type: 'ojt-student', application_status: 'APPROVED', is_active: true,
  school: 'University of the Philippines', course: 'BS Information Technology',
  required_hours: 486, rendered_hours: 312,
  created_at: '2026-01-10T00:00:00.000Z',
};

const TRAINEE_PROFILE = {
  id: TRAINEE_ID, email: 'maria.rodriguez@example.com', role: 'Trainee',
  full_name: 'Maria Rodriguez', first_name: 'Maria', last_name: 'Rodriguez',
  account_type: 'trainee', application_status: 'APPROVED', is_active: true,
  school: 'Polytechnic University of the Philippines', course: 'BS Office Administration',
  required_hours: 240, rendered_hours: 96,
  created_at: '2026-01-12T00:00:00.000Z',
};

const MENTOR_PROFILE = {
  id: MENTOR_ID, email: 'mentor@hytfoundation.org', role: 'MENTOR',
  full_name: 'Carlo Reyes', first_name: 'Carlo', last_name: 'Reyes',
  account_type: 'mentor', mentor_program: 'OJT',
  application_status: 'APPROVED', is_active: true,
  created_at: '2026-01-08T00:00:00.000Z',
};

// Extra people so the admin roster and queues look real.
const PEOPLE = [
  ['aaaaaaaa-1111-4111-8111-000000000001', 'Alyssa Mercado', 'OJT/Intern', 'a.mercado@example.com', 'Technological University of the Philippines', 'BS Computer Science', 486, 402],
  ['aaaaaaaa-1111-4111-8111-000000000002', 'Ken Villanueva', 'OJT/Intern', 'k.villanueva@example.com', 'Pamantasan ng Lungsod ng Maynila', 'BS Information Systems', 486, 268],
  ['aaaaaaaa-1111-4111-8111-000000000003', 'Rhea Domingo', 'OJT/Intern', 'r.domingo@example.com', 'Quezon City University', 'BS Office Administration', 486, 180],
  ['aaaaaaaa-1111-4111-8111-000000000004', 'Paolo Bautista', 'Trainee', 'p.bautista@example.com', 'Polytechnic University of the Philippines', 'BS Entrepreneurship', 240, 208],
  ['aaaaaaaa-1111-4111-8111-000000000005', 'Jasmine Cruz', 'Trainee', 'j.cruz@example.com', 'Batangas State University', 'BS Accountancy', 240, 120],
].map(([id, full_name, role, email, school, course, required_hours, rendered_hours]) => ({
  id, full_name, role, email, school, course, required_hours, rendered_hours,
  first_name: full_name.split(' ')[0], last_name: full_name.split(' ').slice(1).join(' '),
  account_type: role === 'Trainee' ? 'trainee' : 'ojt-student',
  application_status: 'APPROVED', is_active: true, created_at: iso(-40),
  mentor_id: id.endsWith('000000000001') || id.endsWith('000000000002') || id.endsWith('000000000003')
    ? MENTOR_ID
    : null,
}));

const USERS = [ADMIN_PROFILE, MENTOR_PROFILE, STUDENT_PROFILE, TRAINEE_PROFILE, ...PEOPLE];

const SITE = { lat: 14.642625282062204, lng: 121.02453106633574 };

/** Local-time timestamp, so clock-in/out read as real office hours. */
const at = (dayOffset, hour) => {
  const d = new Date(now + dayOffset * 86400000);
  d.setHours(hour, 2, 0, 0);
  return d.toISOString();
};

const attLog = (n, who, dayOffset, inH, outH, status, note) => ({
  id: `log-${n}`, user_id: who, date: day(dayOffset),
  time_in: at(dayOffset, inH),
  time_out: outH ? at(dayOffset, outH) : null,
  status, rendered_hours: outH ? outH - inH : 0,
  duration_seconds: outH ? (outH - inH) * 3600 : 0,
  latitude: SITE.lat + (n % 3) * 0.00008,
  longitude: SITE.lng + (n % 2) * 0.00009,
  accuracy_meters: 8 + (n % 5),
  site_name: 'HYT Building',
  admin_note: note || null,
  created_at: at(dayOffset, inH),
});

const FIXTURES = {
  users: USERS,
  programs: [
    { id: 'p1', title: 'Youth Leadership Camp', organization: 'HYT Foundation Inc.', description: 'A three-day leadership intensive for community youth leaders.', category: 'Community Outreach', thrust: 'Empowerment', location: 'Quezon City', status: 'PUBLISHED', slots: 20, slots_taken: 14, total_slots: 20, available_slots: 6, start_date: day(-10), end_date: day(20), application_deadline: day(12), mentor_id: MENTOR_ID, created_at: iso(-30) },
    { id: 'p2', title: 'Digital Literacy Bootcamp', organization: 'HYT Foundation Inc.', description: 'Hands-on training in office productivity and web fundamentals.', category: 'Technical Training', thrust: 'Experience', location: 'Quezon City', status: 'PUBLISHED', slots: 30, slots_taken: 22, total_slots: 30, available_slots: 8, start_date: day(3), end_date: day(35), application_deadline: day(1), created_at: iso(-22) },
    { id: 'p3', title: 'Community Health Caravan', organization: 'HYT Foundation Inc.', description: 'Mobile health screening across four partner barangays.', category: 'Community Outreach', thrust: 'Service', location: 'San Juan', status: 'DRAFT', slots: 25, slots_taken: 0, total_slots: 25, available_slots: 25, start_date: day(18), end_date: day(19), application_deadline: day(14), created_at: iso(-6) },
  ],
  events: [
    { id: 'e1', title: 'Youth Leadership Summit 2026', description: 'A whole-day summit for the foundation scholars and partner schools.', location: 'HYT Building, Quezon City', status: 'PUBLISHED', event_date: day(9), start_date: day(9), end_date: day(9), capacity: 120, slots: 120, slots_taken: 86, total_slots: 120, available_slots: 34, created_at: iso(-14) },
    { id: 'e2', title: 'Community Health Caravan', description: 'Free screening and consultation in four partner barangays.', location: 'Atlanta San Juan', status: 'PUBLISHED', event_date: day(21), start_date: day(21), end_date: day(22), capacity: 80, slots: 80, slots_taken: 41, total_slots: 80, available_slots: 39, created_at: iso(-8) },
    { id: 'e3', title: 'OJT Orientation and Contract Signing', description: 'Onboarding for the incoming OJT batch.', location: 'HYT Building, Quezon City', status: 'DRAFT', event_date: day(4), start_date: day(4), end_date: day(4), capacity: 60, slots: 60, slots_taken: 0, total_slots: 60, available_slots: 60, created_at: iso(-2) },
  ],
  opportunities: [
    { id: 'o1', title: 'Backend Developer Intern', organization: 'Acme Software Corp', description: 'Work with the platform team on the internship tracking portal.', category: 'Technical Training', thrust: 'Experience', location: 'Makati City', status: 'PUBLISHED', slots: 5, slots_taken: 3, total_slots: 5, available_slots: 2, start_date: day(-5), end_date: day(40), application_deadline: day(15), setup: 'On-site', required_hours: 486, mentor_id: MENTOR_ID, created_at: iso(-20) },
    { id: 'o2', title: 'HR Administrative Assistant', organization: 'Level Up International Manpower Services Corp.', description: 'Support onboarding paperwork and trainee records.', category: 'Administrative', thrust: 'Empowerment', location: 'Atlanta San Juan', status: 'PUBLISHED', slots: 8, slots_taken: 8, total_slots: 8, available_slots: 0, start_date: day(-30), end_date: day(60), application_deadline: day(-31), setup: 'On-site', required_hours: 240, created_at: iso(-45) },
    { id: 'o3', title: 'Social Media Content Creator', organization: 'HYT Foundation Inc.', description: 'Document community programs for the foundation channels.', category: 'Creative', thrust: 'Service', location: 'Quezon City', status: 'PUBLISHED', slots: 3, slots_taken: 1, total_slots: 3, available_slots: 2, start_date: day(7), end_date: day(67), application_deadline: day(5), setup: 'Hybrid', required_hours: 200, created_at: iso(-9) },
  ],
  applications: [
    { id: 'a1', user_id: STUDENT_ID, opportunity_id: 'o1', program_id: null, mentor_id: MENTOR_ID, type: 'opportunity', status: 'APPROVED', applied_at: iso(-18), reviewed_at: iso(-5), created_at: iso(-18), updated_at: iso(-5) },
    { id: 'a2', user_id: STUDENT_ID, opportunity_id: null, program_id: 'p1', type: 'program', status: 'Applied', applied_at: iso(-3), created_at: iso(-3), updated_at: iso(-3) },
    { id: 'a3', user_id: 'aaaaaaaa-1111-4111-8111-000000000001', opportunity_id: 'o1', program_id: null, type: 'opportunity', status: 'Pending', applied_at: iso(-2), created_at: iso(-2), updated_at: iso(-2) },
    { id: 'a4', user_id: 'aaaaaaaa-1111-4111-8111-000000000002', opportunity_id: 'o3', program_id: null, type: 'opportunity', status: 'Pending', applied_at: iso(-1), created_at: iso(-1), updated_at: iso(-1) },
    { id: 'a5', user_id: 'aaaaaaaa-1111-4111-8111-000000000003', opportunity_id: null, program_id: 'p2', type: 'program', status: 'REJECTED', applied_at: iso(-8), reviewed_at: iso(-6), created_at: iso(-8), updated_at: iso(-6) },
  ],
  attendance_logs: [
    attLog(1, STUDENT_ID, -1, 8, 17, 'PENDING', null),
    attLog(2, STUDENT_ID, -2, 8, 17, 'APPROVED', 'Verified inside the 100 m geofence.'),
    attLog(3, STUDENT_ID, -3, 9, 18, 'APPROVED', 'Verified.'),
    attLog(4, STUDENT_ID, -4, 8, 16, 'REJECTED', 'Clock-in was 480 m from the site.'),
    attLog(5, STUDENT_ID, -5, 8, 17, 'APPROVED', 'Verified.'),
    attLog(6, 'aaaaaaaa-1111-4111-8111-000000000001', -1, 8, 17, 'PENDING', null),
    attLog(7, 'aaaaaaaa-1111-4111-8111-000000000002', -1, 9, 18, 'PENDING', null),
    attLog(8, 'aaaaaaaa-1111-4111-8111-000000000003', -2, 8, 12, 'APPROVED', 'Half day, approved by supervisor.'),
  ],
  ot_requests: [
    { id: 'ot1', user_id: STUDENT_ID, attendance_id: 'log-3', requested_hours: 2, reason: 'Extended deployment for the release cutover.', status: 'Pending', created_at: iso(-2) },
    { id: 'ot2', user_id: 'aaaaaaaa-1111-4111-8111-000000000001', attendance_id: 'log-6', requested_hours: 1.5, reason: 'Finished the attendance reconciliation batch.', status: 'Pending', created_at: iso(-1) },
    { id: 'ot3', user_id: 'aaaaaaaa-1111-4111-8111-000000000002', attendance_id: 'log-7', requested_hours: 3, reason: 'Supported the weekend orientation.', status: 'APPROVED', created_at: iso(-6) },
  ],
  absence_requests: [
    { id: 'ab1', user_id: STUDENT_ID, absence_date: day(2), reason: 'Medical appointment at the university clinic.', status: 'Noted', admin_note: 'Noted, get well soon.', created_at: iso(-1) },
    { id: 'ab2', user_id: STUDENT_ID, absence_date: day(6), reason: 'Family emergency out of town for two days.', status: 'Submitted', created_at: iso(0) },
    { id: 'ab3', user_id: 'aaaaaaaa-1111-4111-8111-000000000003', absence_date: day(-3), reason: 'Fever, advised to rest.', status: 'Noted', created_at: iso(-4) },
  ],
  daily_reports: [
    {
      id: 'rep-1', user_id: STUDENT_ID, report_date: day(-1), status: 'Pending', created_at: iso(-1),
      slot_entries: {
        '11:00': { accomplished: 'Stood up the attendance approval endpoint and wired the admin verification queue to the new status field.', inProgress: 'The reject path still needs a reason field.', pending: 'Re-run the RLS smoke test on the reports table.', submittedAt: iso(-1) },
        '15:00': { accomplished: 'Connected the DTR summary print layout to the verified-hours view.', inProgress: 'A4 print margins.', pending: 'Check the hour totals against the manual logbook.', submittedAt: iso(-1) },
        '17:00': { accomplished: 'Reconciled the day: 8 verified hours, 2 pending overtime requests.', inProgress: 'Certificate template placeholders.', pending: 'Submit the DTR before the cutoff.', submittedAt: iso(-1) },
      },
    },
    {
      id: 'rep-2', user_id: STUDENT_ID, report_date: day(-2), status: 'Approved', created_at: iso(-2),
      slot_entries: {
        '11:00': { accomplished: 'Reviewed the row-level security policies for daily reports and certificates.', inProgress: 'One policy still allows a supervisor read.', pending: 'Ask the adviser to confirm the rule.', submittedAt: iso(-2) },
        '15:00': { accomplished: 'Fixed the geofence distance label so it reads in metres below 1 km.', inProgress: 'Edge case at exactly 100 m.', pending: 'Write a unit test for the boundary.', submittedAt: iso(-2) },
        '17:00': { accomplished: 'Wrapped the day with the boundary test written and passing.', inProgress: 'Nothing outstanding.', pending: 'None.', submittedAt: iso(-2) },
      },
    },
    {
      id: 'rep-3', user_id: STUDENT_ID, report_date: day(-3), status: 'Approved', created_at: iso(-3),
      slot_entries: {
        '11:00': { accomplished: 'Mapped the trainee attendance flow against the time-in / time-out only rule.', inProgress: 'Half-day handling.', pending: 'Confirm with the coordinator.', submittedAt: iso(-3) },
        '15:00': { accomplished: 'Built the overtime request card with the supervisor note field.', inProgress: 'Approval toast copy.', pending: 'Test the reject path.', submittedAt: iso(-3) },
        '17:00': { accomplished: 'Overtime request submitted end to end and verified in the admin queue.', inProgress: 'None.', pending: 'None.', submittedAt: iso(-3) },
      },
    },
    {
      id: 'rep-4', user_id: 'aaaaaaaa-1111-4111-8111-000000000001', report_date: day(-1), status: 'Pending', created_at: iso(-1),
      slot_entries: {
        '11:00': { accomplished: 'Prepared the orientation slide deck and the sign-in sheets.', inProgress: 'Room booking confirmation.', pending: 'Print 40 copies.', submittedAt: iso(-1) },
        '15:00': { accomplished: 'Printed the sign-in sheets and confirmed the main hall booking.', inProgress: 'Name tags.', pending: 'Coordinate with the caterer.', submittedAt: iso(-1) },
        '17:00': { accomplished: 'Orientation pack complete and handed to the coordinator.', inProgress: 'None.', pending: 'None.', submittedAt: iso(-1) },
      },
    },
    {
      id: 'rep-5', user_id: 'aaaaaaaa-1111-4111-8111-000000000002', report_date: day(-1), status: 'Pending', created_at: iso(-1),
      slot_entries: {
        '11:00': { accomplished: 'Filed the trainee 201 files and encoded the missing contact details.', inProgress: 'Three files still missing a guardian number.', pending: 'Follow up by text.', submittedAt: iso(-1) },
        '15:00': { accomplished: 'Completed the encoding backlog for the September intake.', inProgress: 'Cross-checking against the masterlist.', pending: 'None.', submittedAt: iso(-1) },
      },
    },
  ],
  requirements: [
    { id: 'q1', user_id: STUDENT_ID, student_id: STUDENT_ID, name: 'Medical Certificate', file: 'medical-certificate.pdf', status: 'Submitted', created_at: iso(-9) },
    { id: 'q2', user_id: STUDENT_ID, student_id: STUDENT_ID, name: 'Parent Consent Form', file: 'parent-consent-signed.pdf', status: 'Approved', created_at: iso(-12) },
    { id: 'q3', user_id: STUDENT_ID, student_id: STUDENT_ID, name: 'Endorsement Letter', file: 'endorsement-letter.pdf', status: 'Required', created_at: iso(-9) },
    { id: 'q4', user_id: STUDENT_ID, student_id: STUDENT_ID, name: 'NBI Clearance', file: 'nbi-clearance.pdf', status: 'Approved', created_at: iso(-15) },
    { id: 'q5', user_id: 'aaaaaaaa-1111-4111-8111-000000000001', student_id: 'aaaaaaaa-1111-4111-8111-000000000001', name: 'Medical Certificate', file: 'mercado-medical.pdf', status: 'Submitted', created_at: iso(-3) },
  ],
  certificates: [
    { id: 'c1', user_id: STUDENT_ID, student_id: STUDENT_ID, title: 'OJT Completion with Hours', recipient: 'Juan Santos', recipient_name: 'Juan Santos', recipient_email: 'juan.santos@example.com', school: 'University of the Philippines', hours: 486, status: 'Issued', issued_at: iso(-1), created_at: iso(-1) },
    { id: 'c2', user_id: STUDENT_ID, student_id: STUDENT_ID, title: 'Certificate of Participation', recipient: 'Juan Santos', recipient_name: 'Juan Santos', recipient_email: 'juan.santos@example.com', school: 'University of the Philippines', hours: 16, status: 'Issued', issued_at: iso(-20), created_at: iso(-20) },
    { id: 'c3', user_id: 'aaaaaaaa-1111-4111-8111-000000000004', student_id: 'aaaaaaaa-1111-4111-8111-000000000004', title: 'Trainee Completion', recipient: 'Paolo Bautista', recipient_name: 'Paolo Bautista', recipient_email: 'p.bautista@example.com', school: 'Polytechnic University of the Philippines', hours: 240, status: 'Pending', created_at: iso(-2) },
    { id: 'c4', user_id: 'aaaaaaaa-1111-4111-8111-000000000001', student_id: 'aaaaaaaa-1111-4111-8111-000000000001', title: 'OJT Completion with Hours', recipient: 'Alyssa Mercado', recipient_name: 'Alyssa Mercado', recipient_email: 'a.mercado@example.com', school: 'Technological University of the Philippines', hours: 486, status: 'Issued', issued_at: iso(-4), created_at: iso(-4) },
  ],
  announcements: [
    { id: 'n1', title: 'Orientation moved to Monday', content: 'The general orientation has been moved to Monday 9 AM at the main hall.', priority: 'High', status: 'Published', published_at: iso(-1), created_at: iso(-1) },
    { id: 'n2', title: 'DTR submission cut-off', content: 'Submit your DTR for the current cutoff before Friday 5 PM.', priority: 'Normal', status: 'Published', published_at: iso(-4), created_at: iso(-4) },
    { id: 'n3', title: 'New geofence site: Atlanta San Juan', content: 'Clock-ins at the Atlanta Centre are now accepted within 100 m of the site.', priority: 'Normal', status: 'Published', published_at: iso(-8), created_at: iso(-8) },
  ],
  notifications: [
    { id: 'nt1', user_id: STUDENT_ID, title: 'Application approved', body: 'Your application was approved.', read: false, created_at: iso(-5) },
    { id: 'nt2', user_id: STUDENT_ID, title: 'Report returned', body: 'Your daily report needs more detail.', read: false, created_at: iso(-1) },
  ],
  ojt_records: [
    { id: 'ojt1', student_id: STUDENT_ID, company: 'Acme Software Corp', supervisor: 'Engr. Reyes', required_hours: 486, verified_hours: 312, pending_hours: 8, remaining_hours: 166, progress: 64, status: 'Active', start_date: day(-40), created_at: iso(-40) },
    { id: 'ojt2', student_id: 'aaaaaaaa-1111-4111-8111-000000000001', company: 'Acme Software Corp', supervisor: 'Engr. Reyes', required_hours: 486, verified_hours: 402, pending_hours: 0, remaining_hours: 84, progress: 83, status: 'Active', start_date: day(-52), created_at: iso(-52) },
    { id: 'ojt3', student_id: 'aaaaaaaa-1111-4111-8111-000000000004', company: 'HYT Foundation Inc.', supervisor: 'Ms. Dela Cruz', required_hours: 240, verified_hours: 208, pending_hours: 8, remaining_hours: 24, progress: 87, status: 'Active', start_date: day(-30), created_at: iso(-30) },
  ],
  settings: [
    { id: 's1', key: 'geofence_enforcement_enabled', value: true },
    { id: 's2', key: 'geofence_radius_meters', value: 100 },
  ],
};

const ROLES = [
  {
    name: 'admin',
    profile: ADMIN_PROFILE,
    routes: [
      ['dashboard', '/admin/dashboard'],
      ['students', '/admin/students'],
      ['mentors', '/admin/mentors'],
      ['programs', '/admin/programs'],
      ['events', '/admin/events'],
      ['opportunities', '/admin/opportunities'],
      ['attendance-verification', '/admin/attendance-verification'],
      ['ojt', '/admin/ojt'],
      ['daily-reports', '/admin/daily-reports'],
      ['report-approvals', '/admin/report-approvals'],
      ['requirements', '/admin/requirements'],
      ['certificates', '/admin/certificates'],
      ['announcements', '/admin/announcements'],
      ['reports', '/admin/reports'],
      ['ot-approvals', '/admin/ot-approvals'],
      ['application-review', '/admin/application-review'],
    ],
  },
  {
    name: 'student',
    profile: STUDENT_PROFILE,
    routes: [
      ['dashboard', '/student/dashboard'],
      ['profile', '/student/profile'],
      ['events', '/student/events'],
      ['opportunities', '/student/opportunities'],
      ['applications', '/student/applications'],
      ['requirements', '/student/requirements'],
      ['ojt', '/student/ojt'],
      ['attendance', '/student/attendance'],
      ['daily-reports', '/student/daily-reports'],
      ['certificates', '/student/certificates'],
      ['announcements', '/student/announcements'],
    ],
  },
  {
    name: 'trainee',
    profile: TRAINEE_PROFILE,
    routes: [
      ['dashboard', '/trainee/dashboard'],
      ['profile', '/trainee/profile'],
      ['programs', '/trainee/programs'],
      ['opportunities', '/trainee/opportunities'],
      ['applications', '/trainee/applications'],
      ['requirements', '/trainee/requirements'],
      ['attendance', '/trainee/attendance'],
      ['daily-reports', '/trainee/daily-reports'],
      ['certificates', '/trainee/certificates'],
      ['announcements', '/trainee/announcements'],
    ],
  },
  {
    name: 'mentor',
    profile: MENTOR_PROFILE,
    routes: [
      ['dashboard', '/mentor/dashboard'],
      ['students', '/mentor/students'],
      ['ojt-posts', '/mentor/ojt-posts'],
      ['attendance', '/mentor/attendance'],
      ['absences', '/mentor/absences'],
      ['ot-approvals', '/mentor/ot-approvals'],
      ['daily-reports', '/mentor/daily-reports'],
      ['certificates', '/mentor/certificates'],
      ['dtr', '/mentor/dtr'],
      ['change-password', '/change-password'],
    ],
  },
  {
    // Signed-in student browsing the PUBLIC catalogue pages, so the posting
    // cards render with data instead of an empty state.
    name: 'catalogue',
    profile: STUDENT_PROFILE,
    routes: [
      ['programs', '/programs'],
      ['events', '/events'],
      ['opportunities', '/opportunities'],
      ['home', '/'],
    ],
  },
];

const buildSession = (profile) => ({
  access_token: 'stub-access-token', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(now / 1000) + 3600, refresh_token: 'stub-refresh-token',
  user: {
    id: profile.id, aud: 'authenticated', role: 'authenticated', email: profile.email,
    email_confirmed_at: iso(-60), phone: '',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { full_name: profile.full_name }, identities: [],
    created_at: iso(-60), updated_at: iso(-1),
  },
});

const rowsFor = (table, url, viewerId) => {
  const ownerKeys = ['user_id', 'student_id'];
  // Admin sees everyone's rows unchanged. Only the trainee portal needs the
  // student-owned demo rows re-pointed at the trainee so it looks like their own
  // record instead of a borrowed one.
  const reown = viewerId === TRAINEE_ID;
  let rows = FIXTURES[table]
    ? FIXTURES[table].map((row) => {
        if (!reown) return row;
        const owned = ownerKeys.some((k) => row[k] === STUDENT_ID);
        if (!owned) return row;
        const next = { ...row };
        ownerKeys.forEach((k) => { if (next[k] === STUDENT_ID) next[k] = viewerId; });
        return next;
      })
    : [];
  const params = new URL(url).searchParams;
  for (const [key, raw] of params.entries()) {
    if (['select', 'order', 'limit', 'offset', 'apikey'].includes(key)) continue;
    if (raw.startsWith('eq.')) rows = rows.filter((row) => String(row[key]) === raw.slice(3));
  }
  return rows;
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const role of ROLES) {
    const dir = path.join(OUT, role.name);
    fs.mkdirSync(dir, { recursive: true });

    const context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      deviceScaleFactor: 2,
      locale: 'en-US',
    });

    await context.addInitScript(
      ([key, session]) => window.localStorage.setItem(key, JSON.stringify(session)),
      [STORAGE_KEY, buildSession(role.profile)]
    );

    await context.route(`**/${SUPABASE_HOST}/**`, async (route) => {
      const request = route.request();
      const url = request.url();
      const pn = new URL(url).pathname;
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
        'access-control-max-age': '86400',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
      const json = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });

      if (pn.startsWith('/auth/v1/user')) return json(role.profile);
      if (pn.startsWith('/auth/v1/token')) return json(buildSession(role.profile));
      if (pn.startsWith('/auth/v1/logout')) return json({}, 204);
      if (pn.startsWith('/auth/v1/')) return json({});
      if (pn.startsWith('/rest/v1/rpc/')) return json({ code: 'PGRST202', message: 'function not found' }, 404);

      if (pn.startsWith('/rest/v1/')) {
        const table = pn.replace('/rest/v1/', '');
        const rows = rowsFor(table, url, role.profile.id);
        const accept = request.headers().accept || '';
        if (accept.includes('vnd.pgrst.object')) {
          return rows.length ? json(rows[0]) : json({ code: 'PGRST116', message: 'no rows' }, 406);
        }
        return json(rows);
      }
      return json({});
    });

    const page = await context.newPage();
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(String(msg.text()).slice(0, 140));
    });
    page.on('pageerror', (err) => pageErrors.push('pageerror: ' + String(err).slice(0, 140)));
    // `LOG_404=1` names the URL behind every 4xx. Without it the sweep can only
    // say "Failed to load resource", which is indistinguishable between the
    // stubbed RPCs (expected here) and a genuinely missing asset.
    if (process.env.LOG_404) {
      page.on('response', (res) => {
        if (res.status() >= 400) console.log(`      ${res.status()} ${res.url()}`);
      });
    }
    console.log(`\n##### ${role.name.toUpperCase()} #####`);

    for (let i = 0; i < role.routes.length; i++) {
      const [slug, route] = role.routes[i];
      const file = path.join(dir, `${String(i + 1).padStart(2, '0')}-${slug}.png`);
      try {
        await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 60000 });
        await page.waitForTimeout(1400);
        await page.evaluate(() => document.fonts && document.fonts.ready);
        await page.evaluate(async () => {
          const step = Math.round(window.innerHeight * 0.8);
          const h = document.body.scrollHeight;
          for (let y = 0; y < h; y += step) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 90));
          }
          window.scrollTo(0, 0);
        });
        await page.waitForTimeout(700);
        const finalUrl = page.url().replace(BASE, '');
        await page.screenshot({ path: file, fullPage: true });
        const h = await page.evaluate(() => document.body.scrollHeight);
        console.log(`${String(i + 1).padStart(2, '0')} ${route}  h=${h}${finalUrl !== route ? '  -> ' + finalUrl : ''}`);
        if (pageErrors.length) console.log(`   !! console: ${pageErrors.splice(0).join(' | ')}`);
        pageErrors.length = 0;
      } catch (e) {
        console.log(`ERR ${route}: ${String(e).slice(0, 140)}`);
      }
    }
    await context.close();
  }

  await browser.close();
})();
