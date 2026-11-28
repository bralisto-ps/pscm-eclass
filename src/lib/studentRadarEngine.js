// ============================================================================
// PSCM E-Class — Early-Warning "At-Risk Student Radar" Engine
// Detects attendance drops, missed deadlines, low quiz averages & inactivity
// ============================================================================

import { sanitizeSpreadsheetCell } from './thesisEngine.js';

export const RISK_LEVEL_META = {
  critical: { label: 'Critical Support', color: '#dc2626', cls: 'badge-red' },
  watch: { label: 'Early Watch', color: '#c26d08', cls: 'badge-amber' },
  ok: { label: 'On Track', color: '#0f766e', cls: 'badge-teal' },
};

export const CHECKIN_TEMPLATES = [
  {
    id: 'supportive',
    label: 'Warm Office-Hours Check-In',
    title: 'Checking in — how are you getting on?',
    body: 'I noticed you have missed a few recent activities in class. I want to make sure everything is okay—please drop by office hours or reply in the portal so we can put together a simple catch-up plan together.',
  },
  {
    id: 'attendance',
    label: 'Attendance Reminder',
    title: 'Attendance Check-In',
    body: 'You have missed recent lecture sessions. Consistent attendance is important for continuous assessment and practical labs—please reach out if you are facing any challenges.',
  },
  {
    id: 'deadline',
    label: 'Missed Assignment / Quiz Support',
    title: 'Upcoming Assessment Support',
    body: 'You have pending or low-scoring coursework that could affect your continuous assessment. Please review the course materials and message me if you need guidance before the next deadline.',
  },
];

export function analyzeAtRiskStudents({
  courses = [],
  enrollments = [],
  attendanceSessions = [],
  attendanceRecords = [],
  assignments = [],
  submissions = [],
  quizzes = [],
  quizAttempts = [],
  profilesById = {},
  nowMs = Date.now(),
}) {
  const courseById = new Map(courses.map((c) => [c.id, c]));

  // Index sessions by course (sorted descending by date)
  const sessionsByCourse = new Map();
  for (const s of attendanceSessions || []) {
    if (!sessionsByCourse.has(s.course_id)) sessionsByCourse.set(s.course_id, []);
    sessionsByCourse.get(s.course_id).push(s);
  }
  for (const list of sessionsByCourse.values()) {
    list.sort((a, b) => new Date(b.created_at || b.opens_at || 0) - new Date(a.created_at || a.opens_at || 0));
  }

  // Index attendance presence set: `${sessionId}::${studentId}`
  const attendedSet = new Set();
  const lastActivityByStudentCourse = new Map();
  const touch = (key, iso) => {
    if (!iso) return;
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) return;
    const prev = lastActivityByStudentCourse.get(key) || 0;
    if (ms > prev) lastActivityByStudentCourse.set(key, ms);
  };

  for (const r of attendanceRecords || []) {
    if (!r.session_id || !r.student_id) continue;
    attendedSet.add(`${r.session_id}::${r.student_id}`);
    const sess = (attendanceSessions || []).find((s) => s.id === r.session_id);
    if (sess) touch(`${r.student_id}::${sess.course_id}`, r.checked_in_at || r.created_at || sess.created_at);
  }

  // Past-due assignments by course
  const overdueAssignByCourse = new Map();
  for (const a of assignments || []) {
    if (a.due_at && new Date(a.due_at).getTime() < nowMs) {
      if (!overdueAssignByCourse.has(a.course_id)) overdueAssignByCourse.set(a.course_id, []);
      overdueAssignByCourse.get(a.course_id).push(a);
    }
  }

  // Submissions set: `${assignmentId}::${studentId}`
  const subSet = new Set();
  const assignCourseById = new Map((assignments || []).map((a) => [a.id, a.course_id]));
  for (const s of submissions || []) {
    if (!s.assignment_id || !s.student_id) continue;
    subSet.add(`${s.assignment_id}::${s.student_id}`);
    const cid = assignCourseById.get(s.assignment_id);
    if (cid) touch(`${s.student_id}::${cid}`, s.submitted_at || s.created_at);
  }

  // Quizzes map & student attempts
  const quizById = new Map((quizzes || []).map((q) => [q.id, q]));
  const quizPctsByStudentCourse = new Map();
  for (const att of quizAttempts || []) {
    const q = quizById.get(att.quiz_id);
    if (!q || q.is_practice || !att.student_id) continue;
    const key = `${att.student_id}::${q.course_id}`;
    touch(key, att.submitted_at || att.started_at || att.created_at);
    if (att.score !== null && att.score !== undefined && Number(att.max_score) > 0) {
      const pct = (Number(att.score) / Number(att.max_score)) * 100;
      if (!quizPctsByStudentCourse.has(key)) quizPctsByStudentCourse.set(key, []);
      quizPctsByStudentCourse.get(key).push(pct);
    }
  }

  const rows = [];
  for (const enr of enrollments || []) {
    const sid = enr.student_id;
    const cid = enr.course_id;
    const course = courseById.get(cid);
    if (!sid || !course) continue;

    const prof = profilesById[sid] || {};
    const key = `${sid}::${cid}`;
    const reasons = [];
    let severity = 0;

    // 1. Attendance check
    const courseSessions = sessionsByCourse.get(cid) || [];
    let attended = 0;
    let consecutiveAbsences = 0;
    let streakOpen = true;
    for (const s of courseSessions) {
      const present = attendedSet.has(`${s.id}::${sid}`);
      if (present) {
        attended += 1;
        streakOpen = false;
      } else if (streakOpen) {
        consecutiveAbsences += 1;
      }
    }
    const attendancePct = courseSessions.length ? Math.round((attended / courseSessions.length) * 100) : null;
    if (consecutiveAbsences >= 2) {
      severity += consecutiveAbsences >= 3 ? 3 : 2;
      reasons.push(`Missed last ${consecutiveAbsences} classes in a row`);
    } else if (attendancePct !== null && courseSessions.length >= 3 && attendancePct < 65) {
      severity += 2;
      reasons.push(`Low attendance (${attendancePct}%)`);
    }

    // 2. Missed past-due assignments
    const overdueList = overdueAssignByCourse.get(cid) || [];
    const missedAssigns = overdueList.filter((a) => !subSet.has(`${a.id}::${sid}`));
    if (missedAssigns.length >= 1) {
      severity += missedAssigns.length >= 2 ? 3 : 2;
      reasons.push(`Missed ${missedAssigns.length} past-due assignment${missedAssigns.length === 1 ? '' : 's'}`);
    }

    // 3. Quiz average < 50%
    const qPcts = quizPctsByStudentCourse.get(key) || [];
    const quizAvg = qPcts.length ? Math.round(qPcts.reduce((a, b) => a + b, 0) / qPcts.length) : null;
    if (quizAvg !== null && quizAvg < 50) {
      severity += quizAvg < 35 ? 3 : 2;
      reasons.push(`Quiz average ${quizAvg}% (< 50%)`);
    }

    // 4. Inactivity >= 14 days (only if course has at least 1 session or assignment)
    const lastMs = lastActivityByStudentCourse.get(key) || (enr.created_at ? new Date(enr.created_at).getTime() : null);
    const inactiveDays = lastMs ? Math.max(0, Math.floor((nowMs - lastMs) / 86400000)) : null;
    const courseHasActivity = courseSessions.length > 0 || overdueList.length > 0;
    if (courseHasActivity && inactiveDays !== null && inactiveDays >= 14) {
      severity += 1;
      reasons.push(`No class activity in ${inactiveDays}d`);
    }

    const level = severity >= 4 ? 'critical' : severity >= 2 ? 'watch' : 'ok';
    rows.push({
      studentId: sid,
      studentName: prof.full_name || enr.full_name || prof.index_no || 'Student',
      indexNo: prof.index_no || enr.index_no || '',
      courseId: cid,
      courseCode: course.code,
      courseTitle: course.title,
      attendancePct,
      consecutiveAbsences,
      missedAssignments: missedAssigns.length,
      quizAvg,
      inactiveDays,
      severity,
      level,
      reasons,
    });
  }

  rows.sort((a, b) => {
    if (b.severity !== a.severity) return b.severity - a.severity;
    return String(a.studentName).localeCompare(String(b.studentName));
  });

  const critical = rows.filter((r) => r.level === 'critical');
  const watch = rows.filter((r) => r.level === 'watch');
  const flagged = [...critical, ...watch];

  return {
    all: rows,
    flagged,
    criticalCount: critical.length,
    watchCount: watch.length,
    onTrackCount: rows.length - flagged.length,
  };
}

export function buildAtRiskAdvisorySheets(flaggedRows = []) {
  const rows = [
    [
      'Risk Level',
      'Index No.',
      'Student Name',
      'Course Code',
      'Attendance %',
      'Consecutive Absences',
      'Missed Assignments',
      'Quiz Avg %',
      'Inactive Days',
      'Early-Warning Signals',
    ],
  ];
  for (const r of flaggedRows) {
    rows.push([
      sanitizeSpreadsheetCell(RISK_LEVEL_META[r.level]?.label || r.level),
      sanitizeSpreadsheetCell(r.indexNo),
      sanitizeSpreadsheetCell(r.studentName),
      sanitizeSpreadsheetCell(r.courseCode),
      r.attendancePct !== null ? r.attendancePct : '—',
      r.consecutiveAbsences,
      r.missedAssignments,
      r.quizAvg !== null ? r.quizAvg : '—',
      r.inactiveDays !== null ? r.inactiveDays : '—',
      sanitizeSpreadsheetCell(r.reasons.join('; ')),
    ]);
  }
  return [
    {
      name: 'At-Risk Student Advisory',
      rows,
      widths: [16, 16, 24, 13, 14, 18, 16, 12, 13, 44],
    },
  ];
}

export function buildAtRiskAdvisoryPdfLines(flaggedRows = [], lecturerName = 'Lecturer') {
  const lines = [
    'DEPARTMENTAL EARLY-WARNING STUDENT ADVISORY REPORT',
    `Prepared by: ${lecturerName}`,
    `Generated:   ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    `Total Flagged Students: ${flaggedRows.length} (Critical: ${flaggedRows.filter((r) => r.level === 'critical').length} | Watch: ${flaggedRows.filter((r) => r.level === 'watch').length})`,
    '------------------------------------------------------------------------',
  ];
  if (!flaggedRows.length) {
    lines.push('All enrolled students are currently on track with no early-warning flags.');
    return lines;
  }
  flaggedRows.forEach((r, i) => {
    lines.push(
      `${i + 1}. [${r.level.toUpperCase()}] ${r.studentName} (${r.indexNo || '—'}) — ${r.courseCode}`,
      `   Signals: ${r.reasons.join(' · ')}`,
    );
  });
  return lines;
}
