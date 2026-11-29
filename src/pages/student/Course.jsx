import { isItemLocked, parseCourseMeta } from '../../lib/courseMeta.js';
import { announcementMatchesStudent, formatAnnouncementAudience, sortAnnouncementsPinnedFirst } from '../../lib/announcementMeta.js';
import CourseInfoCard from '../../components/CourseInfoCard.jsx';
import { cleanText } from '../../lib/quizMeta.js';
import { SUBMISSION_FORMATS, assignmentMatchesStudent, findStudentSyndicate, formatSubmissionRules, normalizeIndexNo, parseAssignmentMeta, resolveEffectiveDue, validateSubmissionFile } from '../../lib/assignmentMeta.js';
import { buildTypedResponsePdfBlob } from '../../lib/textPdf.js';
import FlashcardDeckModal from '../../components/FlashcardDeck.jsx';
import PscmToolkitModal from '../../components/PscmToolkit.jsx';
import SlotsPanel from '../../components/SlotsPanel.jsx';
import { getLetter, getRemarks, GradesTable, TargetGradeCalculator } from './Grades.jsx';
import Messages from '../../components/Messages.jsx';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { rpc, run, supabase, safeFileName } from '../../lib/supabase.js';
import { getSignedFileUrl, isViewOnlyPath, openStoredFile, removeFiles, setViewOnlyFlag, stripViewOnly, uploadFile, SUBMISSION_ACCEPT } from '../../lib/files.js';
const SecureSlideViewer = lazy(() => import('../../components/SecureSlideViewer.jsx'));
const SocialReadingModal = lazy(() => import('../../components/SocialReadingModal.jsx'));
const StudentCourseLabs = lazy(() => import('../../components/labs/StudentCourseLabs.jsx'));
const LabRunnerModal = lazy(() => import('../../components/labs/LabRunnerModal.jsx'));
import CheckInModal from '../../components/CheckIn.jsx';
import Forum from '../../components/Forum.jsx';
import NotificationBell from '../../components/NotificationBell.jsx';
import LiveSlideSyncModal from '../../components/LiveSlideSyncModal.jsx';
import PdfAnnotatorModal from '../../components/PdfAnnotatorModal.jsx';
import StudentTopicClaimBox from '../../components/StudentTopicClaimBox.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { fmtBytes, fmtDateTime, fmtFull, fmtNumber, hostOf, pct, relative } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import StudentPollsFeedback, { LivePollBanner } from '../../components/StudentPollsFeedback.jsx';
import {
  Bar, Confirm, CourseSkeleton, Empty, ErrorBoundary, ErrorNote, Field, KindTag, Loading, Modal, Tabs, useAction, useLoad, useToast,
} from '../../components/ui.jsx';

const TABS = [
  { id: 'materials', label: 'Materials' },
  { id: 'quizzes', label: 'Quizzes' },
  { id: 'assignments', label: 'Assignments' },
  { id: 'labs', label: 'Labs' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'grades', label: 'My grades' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'polls', label: 'Polls & Feedback' },
  { id: 'slots', label: 'Slots' },
  { id: 'qa', label: 'Q&A' },
  { id: 'messages', label: 'Messages' },
];

export default function StudentCourse() {
  const { courseId } = useParams();
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'materials';
  const setTab = (t) => setParams({ tab: t }, { replace: true });
  const [checkingIn, setCheckingIn] = useState(false);
  const [liveSession, setLiveSession] = useState(null);
  const [liveModalOpen, setLiveModalOpen] = useState(false);

  useEffect(() => {
    if (!courseId || liveModalOpen) return undefined;
    let alive = true;
    let ch = null;
    const topic = `live-slides:${courseId}`;

    async function connect() {
      try {
        const existing = supabase.getChannels?.().find((c) => c.topic === `realtime:${topic}`);
        if (existing) {
          await supabase.removeChannel(existing).catch(() => {});
          try { existing.teardown?.(); } catch { /* ignore */ }
        }
        if (!alive) return;

        ch = supabase.channel(topic);
        const readPresenter = () => {
          try {
            if (!ch || !alive) return;
            const state = ch.presenceState();
            let active = null;
            for (const entries of Object.values(state || {})) {
              for (const e of entries || []) {
                if (e?.role === 'presenter' && e?.materialId) {
                  active = e;
                }
              }
            }
            setLiveSession(active);
          } catch { /* ignore */ }
        };
        ch.on('presence', { event: 'sync' }, readPresenter)
          .on('broadcast', { event: 'slide_state' }, ({ payload }) => {
            if (!alive || !payload) return;
            if (payload.ended) {
              setLiveSession(null);
              return;
            }
            if (payload.materialId) {
              setLiveSession({
                role: 'presenter',
                materialId: payload.materialId,
                title: payload.title || 'Live lecture slides',
                page: payload.page || 1,
              });
            }
          })
          .subscribe();
      } catch {
        // Never crash Course view if Realtime fails
      }
    }

    connect();
    return () => {
      alive = false;
      if (ch) {
        supabase.removeChannel(ch).catch(() => {});
        try { ch.teardown?.(); } catch { /* ignore */ }
      }
    };
  }, [courseId, liveModalOpen]);

  const { data, error, loading, reload } = useLoad(async () => {
    const [course, modules, materials, news, quizzes, assignments, attendance, ca, viewsRes, cohort, excuses, reviews, annReads, attCounts, exemplars, seats, gatesMap] = await Promise.all([
      run(supabase.from('courses').select('*').eq('id', courseId).maybeSingle()),
      run(supabase.from('modules').select('*').eq('course_id', courseId).order('week_no', { nullsFirst: false }).order('position')),
      run(supabase.from('materials').select('*').eq('course_id', courseId).order('position').order('created_at')),
      run(supabase.from('announcements').select('*').eq('course_id', courseId).order('created_at', { ascending: false })),
      rpc('my_quizzes', { p_course: courseId }),
      rpc('my_assignments', { p_course: courseId }),
      rpc('my_attendance', { p_course: courseId }),
      rpc('my_ca', { p_course: courseId }),
      supabase.from('material_views').select('material_id').eq('course_id', courseId).then((r) => r.data || [], () => []),
      rpc('my_cohort').catch(() => null),
      rpc('my_attendance_excuses', { p_course: courseId }).catch(() => []),
      rpc('my_mark_reviews', { p_course: courseId }).catch(() => []),
      rpc('my_announcement_reads', { p_course: courseId }).catch(() => []),
      rpc('student_attention_counts', { p_course: courseId }).catch(() => null),
      rpc('course_assignment_exemplars', { p_course: courseId }).catch(() => []),
      rpc('course_exam_seating', { p_course: courseId }).catch(() => []),
      rpc('course_module_gates', { p_course: courseId }).catch(() => ({})),
    ]);
    return {
      course,
      modules,
      materials,
      news: sortAnnouncementsPinnedFirst(news || []),
      quizzes: quizzes || [],
      assignments: assignments || [],
      attendance,
      ca,
      viewedIds: (viewsRes || []).map((v) => v.material_id),
      cohort,
      excuses: Array.isArray(excuses) ? excuses : [],
      reviews: Array.isArray(reviews) ? reviews : [],
      readAnnIds: new Set(Array.isArray(annReads) ? annReads.map((r) => r.announcement_id) : []),
      attCounts: attCounts || { unread_announcements: 0, open_polls: 0 },
      exemplars: Array.isArray(exemplars) ? exemplars : [],
      seats: Array.isArray(seats) ? seats : [],
      gatesMap: gatesMap && typeof gatesMap === 'object' ? gatesMap : {},
    };
  }, [courseId]);

  const visibleAssignments = useMemo(() => {
    const list = data?.assignments || [];
    if (!data?.cohort) return list;
    return list.filter((a) => Boolean(a.submission) || assignmentMatchesStudent(parseAssignmentMeta(a), data.cohort));
  }, [data?.assignments, data?.cohort]);

  const visibleNews = useMemo(() => {
    const list = data?.news || [];
    return sortAnnouncementsPinnedFirst(list.filter((n) => announcementMatchesStudent(n, data?.cohort)));
  }, [data?.news, data?.cohort]);

  const reviewBySubmission = useMemo(() => {
    const m = new Map();
    for (const r of data?.reviews || []) {
      if (r.kind === 'assignment' && r.submission_id && !m.has(r.submission_id)) m.set(r.submission_id, r);
    }
    return m;
  }, [data?.reviews]);

  const unreadNewsCount = useMemo(() => {
    if (!data) return 0;
    const cutoff = Date.now() - 30 * 86400 * 1000;
    return visibleNews.filter((n) => new Date(n.created_at).getTime() >= cutoff && !data.readAnnIds?.has(n.id)).length;
  }, [visibleNews, data]);

  const tabsWithCounts = useMemo(
    () =>
      TABS.map((t) => {
        if (t.id === 'announcements' && unreadNewsCount > 0) return { ...t, count: unreadNewsCount };
        if (t.id === 'polls' && (data?.attCounts?.open_polls || 0) > 0) return { ...t, count: data.attCounts.open_polls };
        if (t.id === 'labs') {
          const openLabCount = (parseCourseMeta(data?.course).labs_config || []).filter((l) => l.enabled !== false).length;
          if (openLabCount > 0) return { ...t, count: openLabCount };
        }
        return t;
      }),
    [unreadNewsCount, data?.attCounts?.open_polls, data?.course]
  );

  if (loading) return <CourseSkeleton />;
  if (error) return <div className="page"><ErrorNote error={error} onRetry={reload} /></div>;
  if (!data.course) {
    return (
      <div className="page">
        <div className="card"><Empty icon="book" title="Course not found">You may not be enrolled in this course.</Empty></div>
      </div>
    );
  }
  const { course } = data;
  const graded = data.quizzes.filter((q) => !q.is_practice);
  const openAttendance = data.attendance?.open_now;

  return (
    <>
      <header className="course-band" style={{ background: course.color }}>
        <div className="between">
          <Link to="/" className="small">← <span className="hide-xs">Home</span></Link>
          <div className="row-wrap">
            {course.semester && <span className="band-chip hide-sm">{course.semester}</span>}
            <NotificationBell dark />
            <button type="button" className={`btn btn-sm ${openAttendance ? 'btn-light' : ''}`} onClick={() => setCheckingIn(true)}
              style={openAttendance ? undefined : { background: 'rgba(0,0,0,.2)', borderColor: 'transparent', color: '#fff' }}>
              <Icon name="check" size={16} /> {openAttendance ? 'Check in now' : 'Check in'}
            </button>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <div className="code">{course.code}</div>
          <h1>{course.title}</h1>
        </div>
        <Tabs dark tabs={tabsWithCounts} primaryCount={5} value={tab} onChange={setTab} />
      </header>

      <div className="page">
        {liveSession && (() => {
          const mat = data.materials.find((m) => m.id === liveSession.materialId);
          if (!mat) return null;
          return (
            <div className="live-sync-strip" style={{ marginBottom: 14 }}>
              <div className="row" style={{ gap: 10 }}>
                <span className="badge badge-teal">LIVE SLIDES</span>
                <span className="small">
                  <strong>{mat.title}</strong> · Lecturer is on Slide {liveSession.page || 1}
                </span>
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setLiveModalOpen(true)}>
                <Icon name="play" size={14} /> Follow live slides
              </button>
            </div>
          );
        })()}
        {tab !== 'polls' && <LivePollBanner courseId={course.id} onOpenTab={() => setTab('polls')} />}
        <ErrorBoundary key={tab}>
          {tab === 'materials' && <Materials data={data} course={course} profile={profile} onQuizzes={() => setTab('quizzes')} graded={graded} />}
          {tab === 'quizzes' && <Quizzes quizzes={data.quizzes} seats={data.seats} reload={reload} />}
          {tab === 'assignments' && <Assignments assignments={visibleAssignments} exemplars={data.exemplars} course={course} profile={profile} cohort={data.cohort} reviewBySubmission={reviewBySubmission} reload={reload} />}
          {tab === 'labs' && (
            <Suspense fallback={<Loading label="Loading software labs…" />}>
              <StudentCourseLabs course={course} assignments={visibleAssignments} quizzes={data.quizzes || []} reload={reload} />
            </Suspense>
          )}
          {tab === 'slots' && <SlotsPanel course={course} />}
          {tab === 'attendance' && (
            <StudentAttendanceView attendance={data.attendance} course={course} excuses={data.excuses} onCheckIn={() => setCheckingIn(true)} reload={reload} />
          )}
          {tab === 'polls' && <StudentPollsFeedback course={course} />}
          {tab === 'grades' && (
            <div className="stack-lg" style={{ maxWidth: 900 }}>
              {data.ca && <CACard ca={data.ca} course={course} profile={profile} />}
              <GradesTable quizzes={graded} assignments={visibleAssignments} />
              <TargetGradeCalculator course={course} quizzes={graded} assignments={visibleAssignments} />
              <AttendanceCard attendance={data.attendance} />
            </div>
          )}
          {tab === 'qa' && <Forum course={course} />}
          {tab === 'messages' && <Messages course={course} />}
          {tab === 'announcements' && <Announcements news={visibleNews} readIds={data.readAnnIds} onMarkedRead={reload} />}
        </ErrorBoundary>
      </div>
      {checkingIn && <CheckInModal courseId={course.id} courseCode={course.code} askRow={data.attendance?.ask_row} onClose={() => setCheckingIn(false)} onDone={reload} />}
      {liveModalOpen && liveSession && (() => {
        const mat = data.materials.find((m) => m.id === liveSession.materialId);
        if (!mat) return null;
        return (
          <LiveSlideSyncModal
            course={course}
            material={mat}
            isPresenter={false}
            initialPage={liveSession.page || 1}
            onClose={() => setLiveModalOpen(false)}
          />
        );
      })()}
    </>
  );
}

// ---------------- materials ----------------
function Materials({ data, course, profile, onQuizzes, graded }) {
  const toast = useToast();
  const [act] = useAction();
  const [viewedSet, setViewedSet] = useState(() => new Set(data.viewedIds || []));
  const [reading, setReading] = useState(null);
  const [savingOffline, setSavingOffline] = useState(false);
  const [offlineIds, setOfflineIds] = useState(() => new Set());
  const [toolkitOpen, setToolkitOpen] = useState(false);
  const [socialMat, setSocialMat] = useState(null);
  const groups = useMemo(() => {
    const g = data.modules.map((m) => ({ ...m, items: data.materials.filter((x) => x.module_id === m.id) }));
    const loose = data.materials.filter((x) => !x.module_id);
    if (loose.length) g.unshift({ id: 'general', title: 'General', week_no: null, summary: '', items: loose });
    return g;
  }, [data]);
  const gatesMap = data.gatesMap || {};
  const totalMaterials = data.materials.length;
  const totalViewed = data.materials.filter((m) => viewedSet.has(m.id)).length;
  const progressPct = totalMaterials > 0 ? Math.round((totalViewed / totalMaterials) * 100) : 0;
  const latest = [...groups].reverse().find((g) => g.items.length) || groups[0];
  const [selected, setSelected] = useState(latest?.id);
  const current = groups.find((g) => g.id === selected) || latest;
  const currentGate = current ? gatesMap[current.id] : null;
  const currentPrereqLocked = Boolean(currentGate && currentGate.unlocked === false);
  const nextQuiz = graded.find((q) => !q.best && (!q.closes_at || new Date(q.closes_at) > new Date()));

  useEffect(() => {
    if (typeof caches === 'undefined') return;
    caches.open('pscm-offline-materials').then(async (cache) => {
      const keys = await cache.keys();
      const ids = new Set();
      for (const req of keys) {
        const m = req.url.match(/\/offline-material\/([^/?#]+)/);
        if (m) ids.add(m[1]);
      }
      setOfflineIds(ids);
    }).catch(() => {});
  }, [current?.id]);

  async function saveWeekOffline() {
    if (!current || typeof caches === 'undefined') return;
    const files = current.items.filter((m) => !m.url && m.storage_path && !isItemLocked(m.unlock_at) && !isViewOnlyPath(m.storage_path));
    if (!files.length) return;
    setSavingOffline(true);
    try {
      const cache = await caches.open('pscm-offline-materials');
      let saved = 0;
      const next = new Set(offlineIds);
      for (const m of files) {
        const signed = await getSignedFileUrl('materials', stripViewOnly(m.storage_path));
        const resp = await fetch(signed);
        if (resp.ok) {
          await cache.put(`/offline-material/${m.id}`, resp.clone());
          next.add(m.id);
          saved++;
        }
      }
      setOfflineIds(next);
      toast(`Saved ${saved} file${saved === 1 ? '' : 's'} for offline reading.`);
    } catch {
      toast('Could not cache some files offline. Check your connection.', 'error');
    } finally {
      setSavingOffline(false);
    }
  }

  function open(m) {
    setViewedSet((prev) => {
      const next = new Set(prev);
      next.add(m.id);
      return next;
    });
    supabase.rpc('record_material_view', { p_material: m.id }).then(() => {}, () => {});
    if (m.url) {
      window.open(m.url, '_blank', 'noopener');
    } else if (isViewOnlyPath(m.storage_path)) {
      setReading(m);
    } else if (m.storage_path) {
      if (!navigator.onLine && typeof caches !== 'undefined') {
        act(async () => {
          const cache = await caches.open('pscm-offline-materials');
          const cached = await cache.match(`/offline-material/${m.id}`);
          if (cached) {
            const blobUrl = URL.createObjectURL(await cached.blob());
            window.open(blobUrl, '_blank', 'noopener');
            return;
          }
          throw new Error('You are offline and this file was not saved offline yet.');
        });
      } else {
        act(() => openStoredFile('materials', m.storage_path));
      }
    }
  }

  if (!groups.length) {
    return (
      <div className="stack">
        <div className="card"><Empty icon="book" title="No materials yet">Your lecturer has not posted anything for this course yet.</Empty></div>
        <div className="card between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="row" style={{ gap: 10 }}>
            <Icon name="calculator" size={18} style={{ color: 'var(--teal)' }} />
            <div>
              <strong>PSCM Formula &amp; Scenario Toolkit</strong>
              <p className="tiny muted" style={{ margin: 0 }}>Practice EOQ, Reorder Point, ABC Pareto, Total Landed Cost &amp; Cash Cycle calculations.</p>
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setToolkitOpen(true)}>Open PSCM Toolkit</button>
        </div>
        {toolkitOpen && <PscmToolkitModal courseCode={course?.code} onClose={() => setToolkitOpen(false)} />}
      </div>
    );
  }

  return (
    <div className="three-col">
      <nav aria-label="Course outline" className="week-rail">
        {totalMaterials > 0 && (
          <div className="card-soft stack-sm" style={{ padding: '10px 12px', marginBottom: 10 }}>
            <div className="between tiny">
              <strong style={{ color: 'var(--text)' }}>Course Progress</strong>
              <span className="mono">{progressPct}%</span>
            </div>
            <Bar value={progressPct} />
            <span className="tiny muted">{totalViewed} of {totalMaterials} item{totalMaterials === 1 ? '' : 's'} opened</span>
          </div>
        )}
        <span className="eyebrow" style={{ padding: '0 10px 6px' }}>Course Outline</span>
        {groups.map((g) => {
          const viewedCount = g.items.filter((m) => viewedSet.has(m.id)).length;
          const gate = gatesMap[g.id];
          const gateLocked = Boolean(gate && gate.unlocked === false);
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => setSelected(g.id)}
              className={`week-item ${g.id === current?.id ? 'active' : ''}`}
            >
              <span className="week-badge">{g.week_no ? `W${g.week_no}` : 'GEN'}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 5, alignItems: 'center' }}>
                  {(isItemLocked(g.unlock_at) || gateLocked) && <Icon name="lock" size={12} style={{ color: 'var(--amber-ink)', flexShrink: 0 }} />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }}>
                    {g.week_no ? g.title || `Week ${g.week_no}` : g.title}
                  </span>
                </div>
                <div className="tiny muted">
                  {isItemLocked(g.unlock_at)
                    ? `Unlocks ${fmtDateTime(g.unlock_at)}`
                    : gateLocked
                      ? 'Prerequisite locked'
                      : `${g.items.length} ${g.items.length === 1 ? 'item' : 'items'}${viewedCount > 0 ? ` · ${viewedCount} viewed` : ''}`}
                </div>
              </span>
            </button>
          );
        })}
      </nav>

      <main className="stack" style={{ minWidth: 0 }}>
        {current && (
          <>
            <div className="stack-sm">
              <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h2 style={{ fontSize: 20 }}>{current.week_no ? `Week ${current.week_no} · ${current.title}` : current.title}</h2>
                {!isItemLocked(current.unlock_at) && !currentPrereqLocked && current.items.some((m) => !m.url && m.storage_path && !isItemLocked(m.unlock_at) && !isViewOnlyPath(m.storage_path)) && typeof caches !== 'undefined' && (
                  <button type="button" className="btn btn-sm" onClick={saveWeekOffline} disabled={savingOffline}>
                    <Icon name="download" size={14} /> {savingOffline ? 'Saving offline…' : current.items.every((m) => !m.storage_path || m.url || isViewOnlyPath(m.storage_path) || offlineIds.has(m.id)) ? 'Saved offline ✓' : 'Save week offline'}
                  </button>
                )}
              </div>
              {current.summary && <p className="pre" style={{ color: 'var(--text-2)', maxWidth: 680 }}>{current.summary}</p>}
            </div>
            {isItemLocked(current.unlock_at) ? (
              <div className="card stack-sm" style={{ background: 'var(--surface-2)', textAlign: 'center', padding: '28px 20px' }}>
                <div style={{ margin: '0 auto', width: 40, height: 40, borderRadius: '50%', background: 'var(--amber-50)', color: 'var(--amber-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="clock" size={20} />
                </div>
                <strong>This week is scheduled to unlock later</strong>
                <span className="small muted">Materials for this week open on <strong>{fmtDateTime(current.unlock_at)}</strong>.</span>
              </div>
            ) : currentPrereqLocked ? (
              <div className="card stack-sm" style={{ background: 'var(--surface-2)', textAlign: 'center', padding: '28px 20px' }}>
                <div style={{ margin: '0 auto', width: 40, height: 40, borderRadius: '50%', background: 'var(--amber-50)', color: 'var(--amber-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="lock" size={20} />
                </div>
                <strong>Mastery prerequisite required to unlock this week</strong>
                <div className="small muted stack-sm" style={{ gap: 4 }}>
                  {currentGate.prereq_module_id && (
                    <span>Open all materials in <strong>{currentGate.prereq_module_title || 'the prerequisite week'}</strong></span>
                  )}
                  {currentGate.prereq_quiz_id && (
                    <span>Score at least <strong>{currentGate.prereq_min_pct || 50}%</strong> in quiz <strong>{currentGate.prereq_quiz_title || 'prerequisite quiz'}</strong></span>
                  )}
                </div>
                {currentGate.prereq_quiz_id && (
                  <div style={{ marginTop: 6 }}>
                    <button type="button" className="btn btn-sm btn-primary" onClick={onQuizzes}>
                      Go to Quizzes
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="card-flush">
                {current.items.length === 0 && <Empty icon="file">Nothing posted for this week yet.</Empty>}
                {current.items.map((m) => {
                  const seen = viewedSet.has(m.id);
                  const matLocked = isItemLocked(m.unlock_at);
                  if (matLocked) {
                    return (
                      <div key={m.id} className="list-row" style={{ opacity: 0.72, background: 'var(--surface-2)', cursor: 'not-allowed' }}>
                        <KindTag kind={m.kind} />
                        <span className="list-main">
                          <span className="title">{m.title}</span>
                          <span className="tiny muted">Scheduled to unlock {fmtDateTime(m.unlock_at)}</span>
                        </span>
                        <span className="badge badge-amber"><Icon name="clock" size={12} /> Locked</span>
                      </div>
                    );
                  }
                  return (
                    <div key={m.id} className="list-row" style={{ alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={() => open(m)}
                        style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, background: 'transparent', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', color: 'inherit' }}
                      >
                        <KindTag kind={m.kind} />
                        <span className="list-main">
                          <span className="title">{m.title}</span>
                          <span className="tiny muted">
                            {m.url ? hostOf(m.url) : fmtBytes(m.size_bytes)} · added {relative(m.created_at)}
                          </span>
                        </span>
                      </button>
                      <span className="list-actions" style={{ borderTop: 0, width: 'auto', paddingTop: 0, gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setSocialMat(m)}
                          title="Read peer notes, ask page-linked questions, or flag confusing slides"
                        >
                          <Icon name="chat" size={13} /> Notes
                        </button>
                        {offlineIds.has(m.id) && <span className="badge badge-teal">Offline</span>}
                        {seen && (
                          <span className="viewed-tag">
                            <Icon name="check" size={14} /> Viewed
                          </span>
                        )}
                        <button
                          type="button"
                          className="icon-btn plain"
                          onClick={() => open(m)}
                          aria-label={`Open ${m.title}`}
                        >
                          {isViewOnlyPath(m.storage_path) ? (
                            <Icon name="lock" size={15} />
                          ) : (
                            <Icon name={m.url ? 'link' : 'download'} size={16} />
                          )}
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      <aside className="stack">
        <CourseInfoCard course={course} />
        <div className="card stack-sm" style={{ borderColor: 'var(--teal)' }}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="calculator" size={17} style={{ color: 'var(--teal)' }} />
            <strong>PSCM Formula &amp; Scenario Toolkit</strong>
          </div>
          <span className="tiny muted">Interactive EOQ, Safety Stock, ABC Pareto, Landed Cost &amp; Cash Cycle calculators.</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setToolkitOpen(true)}>
            <Icon name="calculator" size={14} /> Open PSCM Toolkit
          </button>
        </div>
        {nextQuiz && (
          <div className="card stack-sm">
            <span className="badge badge-amber" style={{ alignSelf: 'flex-start' }}>
              {nextQuiz.opens_at && new Date(nextQuiz.opens_at) > new Date() ? `Opens ${fmtDateTime(nextQuiz.opens_at)}` : 'Open now'}
            </span>
            <strong style={{ fontSize: 17 }}>{nextQuiz.title}</strong>
            <div className="grid-3" style={{ gap: 8, padding: '6px 0' }}>
              <Stat v={nextQuiz.question_count} l="questions" />
              <Stat v={nextQuiz.duration_minutes} l="minutes" />
              <Stat v={nextQuiz.max_attempts} l={nextQuiz.max_attempts === 1 ? 'attempt' : 'attempts'} />
            </div>
            <button type="button" className="btn btn-dark" onClick={onQuizzes}>View quiz</button>
          </div>
        )}
        <div className="card stack-sm">
          <strong>Quizzes so far</strong>
          {graded.length === 0 && <span className="small muted">No graded quizzes yet.</span>}
          {graded.map((q) => (
            <div key={q.id} className="between small" style={{ padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
              <span>{q.title}</span>
              <span className="mono">
                {q.best ? (q.best.score !== null ? `${fmtNumber(q.best.score)} / ${fmtNumber(q.best.max_score)}` : 'Submitted') : '—'}
              </span>
            </div>
          ))}
        </div>
      </aside>
      {toolkitOpen && <PscmToolkitModal courseCode={course?.code} onClose={() => setToolkitOpen(false)} />}
      {reading && (
        <Suspense fallback={<div className="secure-reader-backdrop" style={{ alignItems: 'center', justifyContent: 'center' }}><div className="spinner" /></div>}>
          <SecureSlideViewer
            material={reading}
            courseCode={course?.code}
            watermarkText={[profile?.full_name, profile?.index_no].filter(Boolean).join(' · ')}
            onAskSlide={async (slideNo, qText, anonymous) => {
              await rpc('forum_post', {
                p_course: course.id,
                p_body: `[${reading.title} · Slide ${slideNo}]\n${qText}`,
                p_anonymous: anonymous,
              });
              toast('Question posted to Course Q&A.');
            }}
            onClose={() => setReading(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

function Stat({ v, l }) {
  return (
    <div className="stack-sm" style={{ gap: 0 }}>
      <span className="mono" style={{ fontSize: 18 }}>{v}</span>
      <span className="tiny muted">{l}</span>
    </div>
  );
}

// ---------------- quizzes ----------------
function quizState(q) {
  const now = Date.now();
  if (q.in_progress) return 'in_progress';
  if (q.opens_at && new Date(q.opens_at).getTime() > now) return 'not_open';
  const used = q.attempts_used || 0;
  const closed = q.closes_at && new Date(q.closes_at).getTime() < now;
  if (!q.is_practice && used >= q.max_attempts) return 'done';
  if (closed) return used ? 'done' : 'missed';
  return 'open';
}

function Quizzes({ quizzes, seats = [] }) {
  const navigate = useNavigate();
  const [act, busy] = useAction();
  const [starting, setStarting] = useState(null);
  const [hallPin, setHallPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [flashcardQuiz, setFlashcardQuiz] = useState(null);

  async function begin(q, pinValue) {
    setPinError('');
    if (q.requires_pin && !q.in_progress) {
      const cleanPin = String(pinValue || '').trim().toUpperCase();
      if (!cleanPin) {
        setPinError('Enter the Hall Access PIN given by your invigilator.');
        return;
      }
      setPinBusy(true);
      try {
        const id = await rpc('start_attempt', { p_quiz: q.id, p_pin: cleanPin });
        if (id) navigate(`/quiz/${id}`);
      } catch (e) {
        setPinError(e.message || 'Invalid Hall Access PIN.');
      } finally {
        setPinBusy(false);
      }
      return;
    }
    const id = await act(() => rpc('start_attempt', { p_quiz: q.id }));
    if (id) navigate(`/quiz/${id}`);
  }

  if (!quizzes.length) return <div className="card"><Empty icon="quiz" title="No quizzes yet">Quizzes will appear here when your lecturer publishes them.</Empty></div>;

  const revisableQuizzes = quizzes.filter((q) => q.is_practice || (q.released && q.best));
  const revisableCount = revisableQuizzes.length;

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      {revisableCount > 0 && (
        <div className="card-soft between" style={{ padding: "14px 18px", background: "var(--teal-50)", border: "1px solid var(--teal-200)", flexWrap: "wrap", gap: 12 }}>
          <div className="row" style={{ gap: 12 }}>
            <div style={{ width: 36, height: 36, borderRadius: 8, background: "var(--teal)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <Icon name="layers" size={20} />
            </div>
            <div>
              <strong style={{ color: "var(--teal-dark)" }}>Active Recall & Flashcard Revision Mode</strong>
              <p className="tiny muted" style={{ margin: 0 }}>Reinforce key formulas and concepts using active recall flip-cards before your exams.</p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              const target = revisableQuizzes[0];
              if (target) setFlashcardQuiz(target);
            }}
          >
            Launch Study Deck
          </button>
        </div>
      )}
      {seats.filter((st) => !st.quiz_id).map((st) => (
        <div key={st.plan_id || st.room_name} className="notice notice-info row-wrap" style={{ justifyContent: 'space-between', gap: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="grid" size={16} />
            <span className="small">
              <strong>{st.title || 'Course Exam Venue'}:</strong> {st.room_name} · Seat <strong className="mono">#{st.seat_no}</strong>
              {st.exam_date ? ` · ${fmtFull(st.exam_date)}` : ''}
            </span>
          </div>
        </div>
      ))}
      {quizzes.map((q) => {
        const st = quizState(q);
        const released = q.released;
        const mySeat = seats.find((x) => x.quiz_id === q.id);
        return (
          <div key={q.id} className="card">
            <div className="between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div className="stack-sm" style={{ flex: 1, minWidth: 240 }}>
                <div className="row-wrap">
                  <h2>{q.title}</h2>
                  {q.is_practice && <span className="badge badge-blue">Practice · not graded</span>}
                  {q.lockdown && <span className="badge badge-red">Strict mode</span>}
                  {q.requires_pin && <span className="badge badge-amber">Hall PIN</span>}
                </div>
                <span className="small muted">
                  {q.question_count} questions{q.total_marks !== null && q.total_marks !== undefined ? ` · ${fmtNumber(q.total_marks)} marks` : ''} · {q.duration_minutes} minutes ·{' '}
                  {q.is_practice ? 'unlimited attempts' : `${q.max_attempts} attempt${q.max_attempts > 1 ? 's' : ''}`}
                </span>
                <span className="small muted">
                  {q.opens_at ? `Opens ${fmtFull(q.opens_at)}` : 'Open now'}
                  {q.closes_at ? ` · closes ${fmtFull(q.closes_at)}` : ''}
                </span>
                {mySeat && (
                  <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
                    <span className="badge badge-plum">
                      <Icon name="grid" size={12} /> Exam Venue: {mySeat.room_name} · Seat #{mySeat.seat_no}
                    </span>
                  </div>
                )}
              </div>
              <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
                {st === 'in_progress' && (
                  <button type="button" className="btn btn-primary" onClick={() => begin(q)} disabled={busy}>Resume quiz</button>
                )}
                {st === 'open' && (
                  <button type="button" className="btn btn-dark" onClick={() => { setHallPin(''); setPinError(''); setStarting(q); }}>
                    {q.attempts_used ? 'Try again' : 'Start quiz'}
                  </button>
                )}
                {st === 'not_open' && <span className="badge badge-amber">Opens {relative(q.opens_at)}</span>}
                {st === 'missed' && <span className="badge badge-red">Closed — not attempted</span>}
                {q.best && (
                  <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                    {released && q.best.score !== null ? (
                      <span className="badge badge-teal mono">
                        {fmtNumber(q.best.score)} / {fmtNumber(q.best.max_score)} ({pct(q.best.score, q.best.max_score)}%)
                      </span>
                    ) : (
                      <span className="badge">Submitted {relative(q.best.submitted_at)} · results pending</span>
                    )}
                    {released && (
                      <Link to={`/review/${q.best.attempt_id}`} className="btn btn-sm btn-ghost">Review answers</Link>
                    )}
                  </div>
                )}
              </div>
            </div>
            {cleanText(q.instructions) && <p className="small pre" style={{ marginTop: 12, color: 'var(--text-2)' }}>{cleanText(q.instructions)}</p>}
          </div>
        );
      })}

      {starting && (
        <Modal
          title={`Start: ${starting.title}`}
          onClose={() => setStarting(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setStarting(null)}>Not yet</button>
              <button type="button" className="btn btn-dark" disabled={busy || pinBusy} onClick={() => begin(starting, hallPin)}>
                {(busy || pinBusy) ? 'Starting…' : 'Start now'}
              </button>
            </>
          }
        >
          <div className="notice notice-warn">
            The timer starts as soon as you press <strong>Start now</strong> and keeps running even if you close the page.
            You have <strong>{starting.duration_minutes} minutes</strong>
            {starting.closes_at ? <> (or until {fmtDateTime(starting.closes_at)}, whichever comes first)</> : null}.
          </div>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            <li>{starting.question_count} questions{starting.total_marks !== null && starting.total_marks !== undefined ? `, ${fmtNumber(starting.total_marks)} marks in total` : ''}.</li>
            <li>Your answers save automatically as you go.</li>
            <li>Calculation questions use figures unique to you.</li>
            <li>When time runs out, your saved answers are submitted for you.</li>
            {starting.no_backtrack && <li><strong>You cannot go back</strong> to a question once you move to the next one.</li>}
          </ul>
          {starting.lockdown && (
            <div className="notice notice-error small">
              <strong>Strict mode.</strong> The quiz opens full screen. Switching tabs or apps, leaving full screen or
              copying and pasting is blocked or recorded, and your lecturer sees every exit
              {starting.max_exits ? <>. After <strong>{starting.max_exits}</strong> exits your quiz is submitted automatically</> : ''}.
              Close other apps and turn off notifications before you start.
            </div>
          )}
          {cleanText(starting.instructions) && <p className="small pre">{cleanText(starting.instructions)}</p>}
          {starting.requires_pin && (
            <div className="card-soft stack-sm" style={{ padding: 12, marginTop: 10, border: '1.5px solid var(--teal)' }}>
              <label className="field" style={{ margin: 0 }}>
                <span className="strong small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="lock" size={14} /> Hall Access PIN required
                </span>
                <input
                  className="input mono"
                  style={{ fontSize: 18, letterSpacing: '0.16em', textTransform: 'uppercase' }}
                  placeholder="Enter PIN from exam hall board"
                  value={hallPin}
                  autoFocus
                  onChange={(e) => { setHallPin(e.target.value.toUpperCase()); setPinError(''); }}
                  onKeyDown={(e) => e.key === 'Enter' && begin(starting, hallPin)}
                />
              </label>
              {pinError && <span className="tiny" style={{ color: 'var(--red-ink)' }}>{pinError}</span>}
            </div>
          )}
        </Modal>
      )}
      {flashcardQuiz && (
        <FlashcardDeckModal
          quiz={flashcardQuiz}
          quizzes={revisableQuizzes}
          onClose={() => setFlashcardQuiz(null)}
        />
      )}
    </div>
  );
}

// ---------------- assignments ----------------
function Assignments({ assignments, exemplars = [], course, profile, cohort, reviewBySubmission, reload }) {
  const toast = useToast();
  const [readingDoc, setReadingDoc] = useState(null);
  const [launchingLab, setLaunchingLab] = useState(null);
  const labByAssignmentId = useMemo(() => {
    const map = new Map();
    (parseCourseMeta(course).labs_config || []).forEach((cfg) => {
      if (cfg.enabled !== false && cfg.linkedAssignmentId) map.set(cfg.linkedAssignmentId, cfg);
    });
    return map;
  }, [course]);
  if (!assignments.length) return <div className="card"><Empty icon="clipboard" title="No assignments yet">Assignments will appear here when your lecturer posts them.</Empty></div>;
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      {assignments.map((a) => (
        <AssignmentCard
          key={a.id}
          a={a}
          courseId={course?.id}
          exemplars={exemplars.filter((ex) => ex.assignment_id === a.id)}
          cohort={cohort}
          review={a.submission?.id ? reviewBySubmission?.get(a.submission.id) : null}
          onReadDoc={(doc, item, bucket = 'materials') => setReadingDoc({
            id: item.id,
            title: doc.name || item.title,
            storage_path: setViewOnlyFlag(doc.path, true),
            bucket,
          })}
          linkedLab={labByAssignmentId.get(a.id) || null}
          onOpenLab={(cfg) => setLaunchingLab({ cfg, assignment: a })}
          reload={reload}
        />
      ))}
      {launchingLab && (
        <Suspense fallback={<Loading label="Opening interactive lab…" />}>
          <LabRunnerModal
            labConfig={launchingLab.cfg}
            course={course}
            assignment={launchingLab.assignment}
            onSubmitted={reload}
            onClose={() => setLaunchingLab(null)}
          />
        </Suspense>
      )}
      {readingDoc && (
        <Suspense fallback={<div className="secure-reader-backdrop" style={{ alignItems: 'center', justifyContent: 'center' }}><div className="spinner" /></div>}>
          <SecureSlideViewer
            material={readingDoc}
            courseCode={course?.code}
            watermarkText={[profile?.full_name, profile?.index_no].filter(Boolean).join(' · ')}
            onAskSlide={async (slideNo, qText, anonymous) => {
              await rpc('forum_post', {
                p_course: course.id,
                p_body: `[${readingDoc.title} · Page ${slideNo}]\n${qText}`,
                p_anonymous: anonymous,
              });
              toast('Question posted to Course Q&A.');
            }}
            onClose={() => setReadingDoc(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

const MAX_BYTES = 5 * 1024 * 1024;

function AssignmentCard({ a, courseId, exemplars = [], cohort, review, onReadDoc, linkedLab = null, onOpenLab = null, reload }) {
  const { session, profile } = useAuth();
  const toast = useToast();
  const [act] = useAction();
  const fileRef = useRef(null);
  const assignMeta = useMemo(() => parseAssignmentMeta(a), [a]);
  const mySyndicate = useMemo(() => findStudentSyndicate(assignMeta, profile?.index_no), [assignMeta, profile?.index_no]);
  const subCfg = assignMeta.submission || { mode: 'file', fileFormat: 'all', allowPaste: true };
  const needsTyped = subCfg.mode === 'typed' || subCfg.mode === 'both';
  const needsFile = subCfg.mode === 'file' || subCfg.mode === 'both';
  const formatPreset = SUBMISSION_FORMATS[subCfg.fileFormat] || SUBMISSION_FORMATS.all;
  const subRuleLabel = formatSubmissionRules(assignMeta);
  const s = a.submission;
  const draftKey = `assign_draft:${a.id}:${session?.user?.id || 'anon'}`;

  const [file, setFile] = useState(null);
  const [topicStatus, setTopicStatus] = useState(null);
  const [note, setNote] = useState('');
  const [typedText, setTypedText] = useState(() => {
    try {
      const savedDraft = localStorage.getItem(draftKey);
      if (savedDraft) return savedDraft;
    } catch { /* ignore */ }
    return s?.response_text || '';
  });
  const [pasteNotice, setPasteNotice] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewReason, setReviewReason] = useState('');
  const [annModal, setAnnModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  async function openAnnotatedPdf() {
    if (!s?.id) return;
    try {
      const pins = await rpc('my_submission_annotations', { p_submission: s.id });
      setAnnModal(Array.isArray(pins) ? pins : []);
    } catch {
      setAnnModal([]);
    }
  }

  const typingRef = useRef({
    firstAt: Date.now(),
    lastAt: Date.now(),
    lastLen: typedText.length,
    activeMs: 0,
    maxBurstChars: 0,
    burstEvents: 0,
    pasteAttempts: 0,
    editCount: 0,
  });

  useEffect(() => {
    if (!needsTyped) return;
    try {
      if (typedText) localStorage.setItem(draftKey, typedText);
      else localStorage.removeItem(draftKey);
    } catch { /* ignore */ }
  }, [draftKey, needsTyped, typedText]);

  const effectiveDue = useMemo(
    () => resolveEffectiveDue(a, assignMeta, {
      index_no: cohort?.index_no || profile?.index_no,
      programme: cohort?.programme,
      stream: cohort?.stream,
    }),
    [a, assignMeta, cohort?.index_no, cohort?.programme, cohort?.stream, profile?.index_no],
  );
  const dueAt = effectiveDue.dueAt;
  const now = Date.now();
  const overdue = dueAt && new Date(dueAt).getTime() < now;
  const canSubmit = (!overdue || a.allow_late) && !(s && s.marked);
  const wordCount = typedText.trim() ? typedText.trim().split(/\s+/).length : 0;

  function onTypedChange(val) {
    const nowTs = Date.now();
    const prev = typingRef.current;
    const dt = Math.max(0, nowTs - prev.lastAt);
    const delta = Math.max(0, val.length - prev.lastLen);
    const isBurst = dt <= 1400 && delta >= 35;
    typingRef.current = {
      ...prev,
      lastAt: nowTs,
      lastLen: val.length,
      activeMs: prev.activeMs + (prev.editCount === 0 ? 0 : Math.min(12000, dt)),
      maxBurstChars: Math.max(prev.maxBurstChars, isBurst ? delta : 0),
      burstEvents: prev.burstEvents + (isBurst ? 1 : 0),
      editCount: prev.editCount + 1,
    };
    setTypedText(val);
  }

  function handleBlockedClipboard(e) {
    if (subCfg.allowPaste) return;
    e.preventDefault();
    typingRef.current = {
      ...typingRef.current,
      pasteAttempts: (typingRef.current.pasteAttempts || 0) + 1,
    };
    setPasteNotice('Copy & paste is disabled for this assignment. Please type your response directly.');
  }

  function onPickFile(e) {
    const picked = e.target.files?.[0] || null;
    if (!picked) {
      setFile(null);
      return;
    }
    const fmtErr = validateSubmissionFile(picked.name, subCfg.fileFormat);
    if (fmtErr) {
      toast(fmtErr, 'error');
      if (fileRef.current) fileRef.current.value = '';
      setFile(null);
      return;
    }
    if (picked.size > MAX_BYTES) {
      toast('That file is larger than 5 MB. Compress it, then try again.', 'error');
      if (fileRef.current) fileRef.current.value = '';
      setFile(null);
      return;
    }
    setFile(picked);
  }

  async function callSubmitRpc({ path, name, responseText, typingMeta }) {
    const useGroup = Boolean(mySyndicate?.members?.length);
    const baseArgs = {
      p_assignment: a.id,
      p_path: path,
      p_name: name,
      p_note: note,
    };
    const extendedArgs = {
      ...baseArgs,
      p_response_text: responseText || '',
      p_typing_meta: typingMeta || {},
    };
    try {
      if (useGroup) {
        await rpc('submit_group_assignment', { ...extendedArgs, p_member_indexes: mySyndicate.members });
      } else {
        await rpc('submit_assignment', extendedArgs);
      }
      return true;
    } catch (err) {
      const msg = err?.message || '';
      if (/p_response_text|p_typing_meta|Could not find|does not exist|schema cache/i.test(msg)) {
        return false;
      }
      throw err;
    }
  }

  async function upload() {
    if (needsTyped && !typedText.trim()) {
      toast('Please type your response before submitting.', 'error');
      return;
    }
    if (needsFile) {
      if (!file) {
        toast('Please select a file to upload.', 'error');
        return;
      }
      const fmtErr = validateSubmissionFile(file.name, subCfg.fileFormat);
      if (fmtErr) {
        toast(fmtErr, 'error');
        return;
      }
      if (file.size > MAX_BYTES) {
        toast('That file is larger than 5 MB. Save it as a PDF or compress it, then try again.', 'error');
        return;
      }
    }

    setBusy(true);
    try {
      let storedPath = 'typed:online';
      let uploadName = 'Typed online response';

      if (needsFile && file) {
        const path = `${a.id}/${session.user.id}/${Date.now()}-${safeFileName(file.name)}`;
        storedPath = await uploadFile('submissions', path, file);
        uploadName = file.name;
      }

      const typingMeta = needsTyped ? {
        words: wordCount,
        chars: typedText.length,
        activeMs: typingRef.current.activeMs,
        burstEvents: typingRef.current.burstEvents,
        pasteAttempts: typingRef.current.pasteAttempts,
        allowPaste: subCfg.allowPaste,
      } : {};

      const okExtended = await callSubmitRpc({
        path: storedPath,
        name: uploadName,
        responseText: needsTyped ? typedText.trim() : '',
        typingMeta,
      });

      if (!okExtended) {
        // Legacy DB fallback: if pure typed mode, convert typed response to a clean PDF so it saves cleanly
        let legacyPath = storedPath;
        let legacyName = uploadName;
        let legacyNote = note;
        if (subCfg.mode === 'typed') {
          const pdfBlob = buildTypedResponsePdfBlob({
            title: a.title,
            studentLine: [profile?.full_name, profile?.index_no].filter(Boolean).join(' · '),
            submittedAt: new Date().toLocaleString(),
            body: typedText.trim(),
          });
          const pdfFile = new File([pdfBlob], 'typed-response.pdf', { type: 'application/pdf' });
          const fallbackPath = `${a.id}/${session.user.id}/${Date.now()}-typed-response.pdf`;
          legacyPath = await uploadFile('submissions', fallbackPath, pdfFile);
          legacyName = 'typed-response.pdf';
          legacyNote = note || typedText.trim().slice(0, 280);
        } else if (!legacyNote && needsTyped) {
          legacyNote = typedText.trim().slice(0, 280);
        }

        if (mySyndicate?.members?.length) {
          try {
            await rpc('submit_group_assignment', {
              p_assignment: a.id,
              p_path: legacyPath,
              p_name: legacyName,
              p_note: legacyNote,
              p_member_indexes: mySyndicate.members,
            });
          } catch (groupErr) {
            if (/submit_group_assignment|Could not find|does not exist|schema cache/i.test(groupErr.message || '')) {
              await rpc('submit_assignment', { p_assignment: a.id, p_path: legacyPath, p_name: legacyName, p_note: legacyNote });
            } else {
              throw groupErr;
            }
          }
        } else {
          await rpc('submit_assignment', { p_assignment: a.id, p_path: legacyPath, p_name: legacyName, p_note: legacyNote });
        }
      }

      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      toast('Submitted. Well done!');
      setFile(null);
      setNote('');
      setPasteNotice('');
      if (fileRef.current) fileRef.current.value = '';
      reload();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const topicCfg = assignMeta.topicRegistration || { enabled: false };
  const topicRequiredBlocking = Boolean(
    topicCfg.enabled &&
    topicCfg.requireBeforeSubmit &&
    !topicStatus?.unavailable &&
    topicStatus?.my_claim?.status !== 'approved'
  );
  const submitDisabled = busy || topicRequiredBlocking || (needsTyped && !typedText.trim()) || (needsFile && !file);

  return (
    <div className="card stack">
      <div className="between" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <div className="stack-sm" style={{ flex: 1, minWidth: 240 }}>
          <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>{a.title}</h2>
            {subRuleLabel && <span className="badge">{subRuleLabel}</span>}
            {effectiveDue.source !== 'default' && effectiveDue.dueAt && <span className="badge badge-plum">{effectiveDue.label}</span>}
          </div>
          <span className="small muted">
            {dueAt ? `Due ${fmtFull(dueAt)} (${relative(dueAt)})` : 'No deadline'} · {fmtNumber(a.max_marks)} marks
            {a.allow_late ? ' · late work accepted' : ''}
          </span>
        </div>
        {s ? (
          s.marked && a.released ? (
            <span className="badge badge-teal mono">{fmtNumber(s.marks)} / {fmtNumber(a.max_marks)}</span>
          ) : (
            <span className={`badge ${s.is_late ? 'badge-amber' : 'badge-teal'}`}>
              <Icon name="check" size={14} /> Submitted{s.is_late ? ' late' : ''}
            </span>
          )
        ) : overdue && !a.allow_late ? (
          <span className="badge badge-red">Closed</span>
        ) : (
          <span className="badge badge-amber">Not submitted</span>
        )}
      </div>

      {linkedLab && (
        <div className="lab-assign-cta small">
          <div className="stack-xs" style={{ flex: 1, minWidth: 220 }}>
            <div className="tiny mono" style={{ color: 'var(--teal-700)', fontWeight: 700 }}>
              ● INTERACTIVE SOFTWARE LAB ASSIGNMENT
            </div>
            <div>
              Launch <strong>{linkedLab.title || 'the interactive lab workbench'}</strong> to run your analysis and submit your auto-verified PDF report directly into this assignment (no manual PDF upload needed).
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => onOpenLab?.(linkedLab)}>
            <Icon name="flask" size={15} /> {s ? 'Open Lab / View Draft' : 'Launch Interactive Lab'}
          </button>
        </div>
      )}

      {mySyndicate && (
        <div className="notice notice-info small stack-sm" style={{ gap: 8 }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="row" style={{ gap: 8 }}>
              <Icon name="users" size={16} />
              <span>
                <strong>{mySyndicate.name}</strong> · {mySyndicate.members.length} member{mySyndicate.members.length === 1 ? '' : 's'}
              </span>
            </div>
            <span className="tiny muted">One submission &amp; mark applies to your group</span>
          </div>
          <div className="row-wrap" style={{ gap: 6 }}>
            {mySyndicate.members.map((idx) => {
              const normIdx = normalizeIndexNo(idx);
              const isSelf = normIdx === normalizeIndexNo(profile?.index_no);
              const fullName = mySyndicate.memberNames?.[normIdx] || (isSelf ? String(profile?.full_name || '').trim() : '');
              const showName = fullName && normalizeIndexNo(fullName) !== normIdx;
              return (
                <span key={normIdx} className={`badge ${isSelf ? 'badge-teal' : ''}`} style={{ gap: 5 }}>
                  {showName ? (
                    <>
                      <span>{fullName}</span>
                      <span className="mono tiny muted">{normIdx}</span>
                    </>
                  ) : (
                    <span className="mono">{normIdx}</span>
                  )}
                  {isSelf && <span className="tiny">(You)</span>}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {assignMeta.cleanInstructions && <p className="pre small" style={{ color: 'var(--text-2)' }}>{assignMeta.cleanInstructions}</p>}
      {topicCfg.enabled && (
        <StudentTopicClaimBox
          assignment={a}
          courseId={courseId}
          topicCfg={topicCfg}
          mySyndicate={mySyndicate}
          hasSubmitted={Boolean(s)}
          onStatusChange={setTopicStatus}
        />
      )}
      {assignMeta.doc?.path && (
        <div className="notice row-wrap" style={{ justifyContent: 'space-between', gap: 10, padding: '10px 14px', background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
            <Icon name={assignMeta.doc.viewOnly || isViewOnlyPath(assignMeta.doc.path) ? 'lock' : 'file'} size={16} />
            <div style={{ minWidth: 0 }}>
              <div className="small strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {assignMeta.doc.name || 'Assignment brief'}
              </div>
              <div className="tiny muted">
                {assignMeta.doc.sizeBytes ? `${fmtBytes(assignMeta.doc.sizeBytes)} · ` : ''}
                {assignMeta.doc.viewOnly || isViewOnlyPath(assignMeta.doc.path)
                  ? 'Read online only (watermarked · download disabled)'
                  : 'Assignment brief document'}
              </div>
            </div>
          </div>
          {assignMeta.doc.viewOnly || isViewOnlyPath(assignMeta.doc.path) ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onReadDoc(assignMeta.doc, a)}>
              <Icon name="eye" size={14} /> Read online
            </button>
          ) : (
            <button type="button" className="btn btn-sm" onClick={() => act(() => openStoredFile('materials', assignMeta.doc.path))}>
              <Icon name="download" size={14} /> Download brief
            </button>
          )}
        </div>
      )}
      {assignMeta.rubric.length > 0 && (
        <div className="row-wrap tiny muted" style={{ gap: 6 }}>
          <span className="eyebrow">Marking criteria:</span>
          {assignMeta.rubric.map((c) => (
            <span key={c.id} className="badge">{c.title} ({fmtNumber(c.maxMarks)})</span>
          ))}
        </div>
      )}

      {s && (
        <div className="stack-sm" style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--teal-50)', border: '1px solid var(--teal)' }}>
          <div className="row-wrap" style={{ gap: 10 }}>
            <Icon name={s.file_path === 'typed:online' ? 'edit' : 'file'} />
            <span style={{ flex: 1 }}>
              <strong>{s.file_path === 'typed:online' ? 'Typed online response' : s.file_name}</strong> · submitted {fmtFull(s.submitted_at)}
            </span>
            {a.released && s.file_path && !['presentation:in-class', 'typed:online'].includes(s.file_path) && /\.pdf(?:$|\?|#)/i.test(s.file_name || s.file_path) && (
              <button type="button" className="btn btn-sm btn-primary" onClick={openAnnotatedPdf}>
                <Icon name="pin" size={14} /> Annotated PDF
              </button>
            )}
            {s.file_path === 'presentation:in-class' ? (
              <span className="badge badge-teal">Graded live</span>
            ) : s.file_path && s.file_path !== 'typed:online' ? (
              <button type="button" className="btn btn-sm" onClick={() => act(() => openStoredFile('submissions', s.file_path))}>View file</button>
            ) : null}
            {canSubmit && s.file_path !== 'presentation:in-class' && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ color: 'var(--red)' }}
                onClick={() => setWithdrawOpen(true)}
              >
                <Icon name="trash" size={14} /> Withdraw
              </button>
            )}
          </div>
          {s.response_text && (
            <div className="pre small" style={{ maxHeight: 180, overflowY: 'auto', padding: '8px 10px', background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--line-2)' }}>
              {s.response_text}
            </div>
          )}
        </div>
      )}

      {withdrawOpen && s && (
        <Confirm
          title="Withdraw your submission?"
          message="This removes your current submission so you can upload a corrected file before the deadline. You can also replace your file directly below without withdrawing."
          confirmLabel={withdrawing ? 'Withdrawing…' : 'Withdraw submission'}
          danger
          busy={withdrawing}
          onConfirm={async () => {
            setWithdrawing(true);
            try {
              const res = await rpc('withdraw_my_submission', { p_assignment: a.id });
              const oldPath = res?.file_path || s.file_path;
              if (oldPath && !['typed:online', 'presentation:in-class'].includes(oldPath)) {
                await removeFiles('submissions', [oldPath]).catch(() => {});
              }
              setFile(null);
              if (fileRef.current) fileRef.current.value = '';
              toast('Submission withdrawn. You can now upload a new file before the deadline.');
              setWithdrawOpen(false);
              reload();
            } catch (e) {
              if (/Could not find the function|does not exist|42883/i.test(e.message || '')) {
                toast('Withdrawal SQL is not enabled yet — upload your corrected file under "Replace your file" below to overwrite it directly.', 'error');
              } else {
                toast(e.message || 'Could not withdraw submission.', 'error');
              }
            } finally {
              setWithdrawing(false);
            }
          }}
          onClose={() => { if (!withdrawing) setWithdrawOpen(false); }}
        />
      )}

      {annModal !== null && s?.file_path && (
        <PdfAnnotatorModal
          submissionId={s.id}
          filePath={s.file_path}
          fileName={s.file_name}
          studentLabel={profile?.full_name || 'Your submission'}
          initialAnnotations={annModal}
          readOnly
          onClose={() => setAnnModal(null)}
        />
      )}
      {s?.marked && a.released && s.feedback && (
        <div className="stack-sm">
          <span className="eyebrow">Lecturer feedback</span>
          <p className="pre">{s.feedback}</p>
        </div>
      )}
      {s?.marked && !a.released && <p className="small muted">Your work has been marked. Marks will show here when your lecturer releases them.</p>}
      {a.released && exemplars.length > 0 && (
        <div className="stack-sm" style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="award" size={16} style={{ color: 'var(--teal)' }} />
            <strong className="small">Anonymized Model Answer Exemplar{exemplars.length === 1 ? '' : 's'}</strong>
          </div>
          {exemplars.map((ex) => (
            <div key={ex.id} className="stack-sm" style={{ padding: '10px 12px', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--line-2)' }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <strong className="small">{ex.title}</strong>
                  {ex.marks !== null && ex.marks !== undefined && (
                    <span className="badge badge-teal mono">{fmtNumber(ex.marks)} / {fmtNumber(ex.max_marks || a.max_marks)}</span>
                  )}
                </div>
                {ex.file_path && (
                  isViewOnlyPath(ex.file_path) ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => onReadDoc({ path: ex.file_path, name: ex.title }, a, 'submissions')}
                    >
                      <Icon name="eye" size={14} /> Read exemplar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => act(() => openStoredFile('submissions', ex.file_path))}
                    >
                      <Icon name="download" size={14} /> {ex.file_name || 'Open exemplar file'}
                    </button>
                  )
                )}
              </div>
              {ex.note && <p className="tiny muted" style={{ margin: 0 }}>{ex.note}</p>}
              {ex.response_text && (
                <details className="small">
                  <summary style={{ cursor: 'pointer', color: 'var(--teal-dark)', fontWeight: 500 }}>Read anonymized response text</summary>
                  <div className="pre small" style={{ marginTop: 8, maxHeight: 240, overflowY: 'auto', padding: '10px 12px', background: 'var(--surface-2)', borderRadius: 8, border: '1px solid var(--line-2)' }}>
                    {ex.response_text}
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      )}
      {s?.marked && a.released && (
        <div className="between" style={{ paddingTop: 8, borderTop: '1px solid var(--line-2)', flexWrap: 'wrap', gap: 8 }}>
          {review ? (
            <div className="stack-sm" style={{ gap: 2 }}>
              <span className={`badge ${review.status === 'pending' ? 'badge-amber' : review.status === 'approved' ? 'badge-teal' : 'badge-red'}`}>
                {review.status === 'pending'
                  ? 'Mark review pending'
                  : review.status === 'approved'
                  ? `Mark adjusted to ${fmtNumber(review.updated_marks)} / ${fmtNumber(a.max_marks)}`
                  : 'Mark review declined'}
              </span>
              {review.reviewer_note && <span className="tiny muted"><strong>Staff note:</strong> {review.reviewer_note}</span>}
            </div>
          ) : (
            <>
              <span className="tiny muted">Need clarification or a re-check of your mark?</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => { setReviewReason(''); setReviewOpen(true); }}
              >
                <Icon name="flag" size={13} /> Request mark review
              </button>
            </>
          )}
        </div>
      )}
      {reviewOpen && (
        <Modal
          title={`Request mark review · ${a.title}`}
          onClose={() => setReviewOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setReviewOpen(false)} disabled={busy}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || reviewReason.trim().length < 5}
                onClick={async () => {
                  const ok = await act(
                    () => rpc('request_mark_review', { p_kind: 'assignment', p_target_id: s.id, p_reason: reviewReason.trim() }),
                    'Mark review request sent to your lecturer.'
                  );
                  if (ok !== undefined) {
                    setReviewOpen(false);
                    reload();
                  }
                }}
              >
                {busy ? 'Sending…' : 'Submit request'}
              </button>
            </>
          }
        >
          <div className="small muted">
            Current mark: <strong className="mono">{fmtNumber(s.marks)} / {fmtNumber(a.max_marks)}</strong>
          </div>
          <Field label="Reason for review" hint="explain specifically what should be re-checked">
            <textarea
              className="textarea"
              style={{ minHeight: 100 }}
              value={reviewReason}
              onChange={(e) => setReviewReason(e.target.value)}
              placeholder="Explain why you think this submission should be re-marked…"
              autoFocus
            />
          </Field>
        </Modal>
      )}

      {canSubmit && (
        <div className="stack" style={{ borderTop: '1px solid var(--line-2)', paddingTop: 16 }}>
          {needsTyped && (
            <div className="stack-sm">
              {!subCfg.allowPaste && (
                <div className="notice notice-warn small row" style={{ gap: 8 }}>
                  <Icon name="shield" size={16} />
                  <span>
                    <strong>Copy &amp; paste is blocked</strong> — type your response directly in the editor below.
                  </span>
                </div>
              )}
              <Field
                label={s ? 'Update your typed response' : 'Your typed response'}
                hint={`${wordCount} word${wordCount === 1 ? '' : 's'} · auto-saved locally`}
              >
                <textarea
                  className="textarea"
                  style={{ minHeight: 200 }}
                  value={typedText}
                  onChange={(e) => onTypedChange(e.target.value)}
                  onPaste={handleBlockedClipboard}
                  onDrop={handleBlockedClipboard}
                  onCopy={handleBlockedClipboard}
                  onCut={handleBlockedClipboard}
                  onContextMenu={handleBlockedClipboard}
                  placeholder={subCfg.allowPaste ? 'Type or paste your assignment response here…' : 'Type your assignment response directly here (copy & paste is disabled)…'}
                />
              </Field>
              {pasteNotice && <span className="tiny" style={{ color: 'var(--amber-ink)' }}>{pasteNotice}</span>}
            </div>
          )}

          {needsFile && (
            <Field
              label={s ? 'Replace your file' : 'Your file'}
              hint={`${formatPreset.shortLabel} · max 5 MB`}
            >
              <input
                ref={fileRef}
                type="file"
                accept={formatPreset.accept || SUBMISSION_ACCEPT}
                className="input"
                style={{ paddingTop: 9 }}
                onChange={onPickFile}
              />
            </Field>
          )}

          <Field label="Note to your lecturer" hint="optional">
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
          <div className="stack-sm">
            {topicRequiredBlocking && (
              <span className="tiny" style={{ color: 'var(--amber-ink)' }}>
                Register your unique {topicCfg.uniqueness === 'firm' ? 'firm' : 'product & firm'} above before submitting this assignment.
              </span>
            )}
            <div>
              <button type="button" className="btn btn-primary" disabled={submitDisabled} onClick={upload}>
                <Icon name="upload" /> {busy ? 'Submitting…' : s ? 'Update submission' : 'Submit assignment'}
              </button>
            </div>
          </div>
        </div>
      )}
      {mySyndicate && assignMeta.syndicate.peerCheck !== false && (
        <SyndicatePeerCheck
          assignmentId={a.id}
          syndicate={mySyndicate}
          selfIndex={profile?.index_no}
          locked={Boolean(s?.marked && a.released)}
        />
      )}
    </div>
  );
}

function SyndicatePeerCheck({ assignmentId, syndicate, selfIndex, locked }) {
  const toast = useToast();
  const selfNorm = normalizeIndexNo(selfIndex);
  const peers = useMemo(
    () => (syndicate?.members || []).filter((idx) => normalizeIndexNo(idx) !== selfNorm),
    [syndicate, selfNorm],
  );
  const [open, setOpen] = useState(false);
  const [ratings, setRatings] = useState({});
  const [notes, setNotes] = useState({});
  const [savedAt, setSavedAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!peers.length) return;
    let alive = true;
    rpc('my_syndicate_peer_review', { p_assignment: assignmentId })
      .then((res) => {
        if (!alive || !res) return;
        const rMap = {};
        const nMap = {};
        (res.ratings || []).forEach((item) => {
          const k = normalizeIndexNo(item.index_no);
          if (item.score) rMap[k] = Number(item.score);
          if (item.note) nMap[k] = String(item.note);
        });
        setRatings(rMap);
        setNotes(nMap);
        setSavedAt(res.submitted_at || null);
      })
      .catch((err) => {
        if (/my_syndicate_peer_review|Could not find|does not exist|schema cache/i.test(err?.message || '')) {
          if (alive) setUnavailable(true);
        }
      });
    return () => { alive = false; };
  }, [assignmentId, peers.length]);

  if (!peers.length) return null;

  async function savePeerCheck() {
    const missing = peers.filter((idx) => !ratings[normalizeIndexNo(idx)]);
    if (missing.length) {
      toast(`Please rate all ${peers.length} teammate${peers.length === 1 ? '' : 's'} before submitting.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = peers.map((idx) => {
        const k = normalizeIndexNo(idx);
        return {
          index_no: k,
          score: Number(ratings[k]),
          note: String(notes[k] || '').trim(),
        };
      });
      const ts = await rpc('save_syndicate_peer_review', { p_assignment: assignmentId, p_ratings: payload });
      setSavedAt(ts || new Date().toISOString());
      setOpen(false);
      toast('Confidential teammate check saved.');
    } catch (err) {
      if (/save_syndicate_peer_review|Could not find|does not exist|schema cache/i.test(err?.message || '')) {
        setUnavailable(true);
        toast('Peer check sync is not enabled on the database yet.', 'error');
      } else {
        toast(err.message || 'Could not save peer check.', 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ borderTop: '1px solid var(--line-2)', paddingTop: 14 }}>
      <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <Icon name="lock" size={14} style={{ color: 'var(--teal-dark)' }} />
          <span className="small strong">Confidential Peer-Contribution Check</span>
          {savedAt ? (
            <span className="badge badge-teal"><Icon name="check" size={12} /> Submitted</span>
          ) : (
            <span className="badge badge-amber">Pending ({peers.length} teammate{peers.length === 1 ? '' : 's'})</span>
          )}
        </div>
        {!unavailable && !locked && (
          <button type="button" className="btn btn-sm" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide' : savedAt ? 'Update ratings' : 'Rate teammates (1–5)'}
          </button>
        )}
      </div>
      <p className="tiny muted" style={{ marginTop: 4 }}>
        Your ratings &amp; notes are strictly confidential — only your lecturer and TA can see them.
      </p>
      {unavailable && (
        <p className="tiny muted">Confidential peer check will appear here once your lecturer enables Syndicate Peer Review SQL.</p>
      )}
      {open && !unavailable && !locked && (
        <div className="stack-sm" style={{ marginTop: 10, padding: '12px 14px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          {peers.map((idx) => {
            const k = normalizeIndexNo(idx);
            const cur = ratings[k] || 0;
            return (
              <div key={k} className="stack-sm" style={{ paddingBottom: 10, borderBottom: '1px solid var(--line-2)' }}>
                <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <span className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                    {syndicate?.memberNames?.[k] ? (
                      <>
                        <span className="strong small">{syndicate.memberNames[k]}</span>
                        <span className="mono tiny muted">{k}</span>
                      </>
                    ) : (
                      <span className="mono strong small">{k}</span>
                    )}
                  </span>
                  <div className="row" style={{ gap: 4 }}>
                    {[
                      { v: 1, label: '1 · Minimal' },
                      { v: 2, label: '2 · Low' },
                      { v: 3, label: '3 · Fair' },
                      { v: 4, label: '4 · Strong' },
                      { v: 5, label: '5 · Led' },
                    ].map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        className={`btn btn-sm ${cur === opt.v ? 'btn-primary' : ''}`}
                        style={{ minHeight: 30, padding: '0 8px', fontSize: 12 }}
                        onClick={() => setRatings((prev) => ({ ...prev, [k]: opt.v }))}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  className="input"
                  style={{ minHeight: 34, fontSize: 13 }}
                  maxLength={200}
                  value={notes[k] || ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [k]: e.target.value }))}
                  placeholder={`Optional private note on ${k}'s contribution (lecturer eyes only)`}
                />
              </div>
            );
          })}
          <div className="between" style={{ paddingTop: 4 }}>
            <span className="tiny muted">1 = little/no work · 5 = led or exceeded share</span>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={savePeerCheck}>
              {busy ? 'Saving…' : 'Save confidential check'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- announcements ----------------
function Announcements({ news, readIds, onMarkedRead }) {
  const [act, busy] = useAction();
  const [localRead, setLocalRead] = useState(() => new Set());
  if (!news.length) return <div className="card"><Empty icon="megaphone" title="No announcements yet" /></div>;

  async function markRead(id) {
    setLocalRead((prev) => new Set(prev).add(id));
    await act(() => rpc('mark_announcement_read', { p_announcement: id }), 'Marked as read.');
    onMarkedRead?.();
  }

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      {news.map((n) => {
        const isRead = Boolean(readIds?.has(n.id) || localRead.has(n.id));
        const audLabel = formatAnnouncementAudience(n);
        return (
          <article key={n.id} className="card stack-sm" style={n.pinned ? { borderColor: 'var(--teal)' } : undefined}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                {n.pinned && (
                  <span className="badge badge-teal">
                    <Icon name="pin" size={11} /> Pinned
                  </span>
                )}
                {audLabel && <span className="badge badge-plum">For: {audLabel}</span>}
                <span className="tiny muted">{fmtFull(n.created_at)}</span>
              </div>
              {isRead ? (
                <span className="viewed-tag">
                  <Icon name="check" size={14} /> Acknowledged
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => markRead(n.id)}
                >
                  <Icon name="check" size={14} /> Mark as read
                </button>
              )}
            </div>
            <h2>{n.title}</h2>
            {n.body && <p className="pre">{n.body}</p>}
          </article>
        );
      })}
    </div>
  );
}

function CACard({ ca, course, profile }) {
  const meta = parseCourseMeta(course);
  const caCfg = meta.ca_config || { ca1_weight: 20, ca2_weight: 20 };
  const w1 = Number(caCfg.ca1_weight || 20);
  const w2 = Number(caCfg.ca2_weight || 20);
  const totalOutOf = Number(ca.out_of || 40);

  const rawTotal = Number(ca.total || 0);
  const total40 = totalOutOf === 40 ? rawTotal : (rawTotal / (totalOutOf || 40)) * 40;

  // Split into CA 1 and CA 2 columns
  const ca1 = Number(((total40 / 40) * w1).toFixed(1));
  const ca2 = Number(((total40 / 40) * w2).toFixed(1));

  // Check if instructor has released final exam scores
  const isExamReleased = Boolean(meta.exam_config?.released);
  const studentIndex = profile?.index_no;
  const examScore = (isExamReleased && studentIndex && meta.exam_config?.scores?.[studentIndex] !== undefined && meta.exam_config.scores[studentIndex] !== '')
    ? Number(meta.exam_config.scores[studentIndex])
    : null;

  const finalTotal = examScore !== null ? Number((total40 + examScore).toFixed(1)) : null;
  const letterGrade = finalTotal !== null ? getLetter(finalTotal) : null;
  const remarks = finalTotal !== null ? getRemarks(finalTotal) : null;

  return (
    <div className="stack">
      {/* Official Released Final Results Banner */}
      {isExamReleased && (
        <section className="card stack" style={{ background: 'linear-gradient(135deg, var(--teal-50), var(--surface))', border: '1px solid var(--teal)' }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div className="stack-sm" style={{ gap: 2 }}>
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <span className="badge badge-teal" style={{ fontWeight: 700 }}>Official Semester Examination Results</span>
                <span className="tiny muted">Released by Department</span>
              </div>
              <h2 style={{ fontSize: 24, margin: '4px 0 0', color: 'var(--text)' }}>
                Final Grade: <strong style={{ color: 'var(--teal-dark)' }}>{letterGrade}</strong> {remarks && <span className="small muted">· {remarks}</span>}
              </h2>
            </div>
            <div className="right">
              <span className="eyebrow">Overall Course Score</span>
              <div className="mono strong" style={{ fontSize: 28, color: 'var(--teal-dark)' }}>
                {finalTotal !== null ? finalTotal.toFixed(1) : '—'} <span className="muted" style={{ fontSize: 16 }}>/ 100</span>
              </div>
            </div>
          </div>

          <div className="grid-4" style={{ gap: 10, marginTop: 10 }}>
            <div className="kpi" style={{ padding: '10px 14px' }}>
              <span className="l">CA 1 (/{w1})</span>
              <span className="v mono" style={{ fontSize: 20, color: 'var(--teal-dark)' }}>{ca1.toFixed(1)}</span>
            </div>
            <div className="kpi" style={{ padding: '10px 14px' }}>
              <span className="l">CA 2 (/{w2})</span>
              <span className="v mono" style={{ fontSize: 20, color: 'var(--blue-ink)' }}>{ca2.toFixed(1)}</span>
            </div>
            <div className="kpi" style={{ padding: '10px 14px' }}>
              <span className="l">Total CA (/40)</span>
              <span className="v mono strong" style={{ fontSize: 20, color: 'var(--teal)' }}>{total40.toFixed(1)}</span>
            </div>
            <div className="kpi" style={{ padding: '10px 14px' }}>
              <span className="l">Final Exam (/60)</span>
              <span className="v mono strong" style={{ fontSize: 20, color: examScore !== null ? 'var(--blue-ink)' : 'inherit' }}>
                {examScore !== null ? examScore.toFixed(1) : '—'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Continuous Assessment Component Card */}
      <section className="card stack">
        <div className="between" style={{ flexWrap: 'wrap' }}>
          <div className="stack-sm" style={{ gap: 2 }}>
            <span className="eyebrow">Continuous Assessment (CA)</span>
            <div className="mono" style={{ fontSize: 30, fontWeight: 700 }}>
              {fmtNumber(total40, 1)} <span className="muted" style={{ fontSize: 18, fontWeight: 400 }}>/ 40</span>
            </div>
            <div className="small muted" style={{ marginTop: 2 }}>
              Sum of <strong>CA 1 ({ca1.toFixed(1)} / {w1})</strong> + <strong>CA 2 ({ca2.toFixed(1)} / {w2})</strong>
            </div>
          </div>
          <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
            <span className="small muted">
              {isExamReleased
                ? `Final Exam (60%): ${examScore !== null ? `${examScore.toFixed(1)} / 60` : 'Not recorded'}`
                : 'Final Exam (60%): Pending examination release'}
            </span>
            <span className="badge badge-teal">
              {Math.round((total40 / 40) * 100)}% CA Standing
            </span>
          </div>
        </div>

        <div className="stack-sm">
          {ca.components.map((c) => (
            <div key={c.name} className="row small" style={{ gap: 12 }}>
              <span style={{ width: 170 }}>{c.name}</span>
              <div className="bar-track" style={{ flex: 1 }}>
                <div className="bar-fill" style={{ width: `${Math.min(100, Number(c.pct) || 0)}%`, background: 'var(--teal)' }} />
              </div>
              <span className="mono" style={{ width: 90, textAlign: 'right' }}>
                {fmtNumber(c.points)} / {fmtNumber(c.weight)}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function AttendanceCard({ attendance }) {
  if (!attendance || !attendance.total) return null;
  const pctv = Math.round((attendance.attended / attendance.total) * 100);
  return (
    <section className="card-flush">
      <div className="card-head">
        <h2>Attendance</h2>
        <span className={`badge ${pctv < 50 ? 'badge-amber' : 'badge-teal'}`}>{attendance.attended} of {attendance.total} · {pctv}%</span>
      </div>
      {attendance.sessions.slice(0, 30).map((x) => (
        <div key={x.id} className="list-row small">
          <span className="list-main"><span className="title">{x.title}</span><span className="tiny muted">{fmtDateTime(x.opens_at)}</span></span>
          {x.status === 'ok' ? <span className="badge badge-teal">Present</span>
            : x.status === 'review' ? <span className="badge badge-amber" title="Your lecturer is checking this check-in">Being checked</span>
            : x.status === 'rejected' ? <span className="badge badge-red" title="Your check-in was not accepted">Not accepted</span>
            : <span className="badge">Absent</span>}
        </div>
      ))}
    </section>
  );
}


function StudentAttendanceView({ attendance, course, excuses = [], onCheckIn, reload }) {
  const { session } = useAuth();
  const toast = useToast();
  const openNow = attendance?.open_now;
  const sessions = attendance?.sessions || [];
  const attended = attendance?.attended || 0;
  const total = attendance?.total || 0;
  const pctv = total > 0 ? Math.round((attended / total) * 100) : 100;

  const excuseBySession = useMemo(() => new Map((excuses || []).map((e) => [e.session_id, e])), [excuses]);
  const missedSessions = useMemo(
    () => sessions.filter((x) => x.status !== 'ok' && x.status !== 'review'),
    [sessions]
  );

  const [excuseOpen, setExcuseOpen] = useState(false);
  const [excuseSessionId, setExcuseSessionId] = useState('');
  const [excuseReason, setExcuseReason] = useState('');
  const [excuseFile, setExcuseFile] = useState(null);
  const [uploadingExcuse, setUploadingExcuse] = useState(false);

  function openExcuseModal(preselectSessionId = '') {
    const firstId = preselectSessionId || missedSessions[0]?.id || '';
    const existing = excuseBySession.get(firstId);
    setExcuseSessionId(firstId);
    setExcuseReason(existing?.status === 'rejected' ? '' : existing?.reason || '');
    setExcuseFile(null);
    setExcuseOpen(true);
  }

  async function submitExcuse() {
    if (!excuseSessionId) {
      toast('Select the session you missed.', 'error');
      return;
    }
    if (excuseReason.trim().length < 3) {
      toast('Enter a brief reason (at least 3 characters).', 'error');
      return;
    }
    if (excuseFile && excuseFile.size > 5 * 1024 * 1024) {
      toast('Supporting file must be 5 MB or smaller.', 'error');
      return;
    }
    setUploadingExcuse(true);
    try {
      let evPath = null;
      let evName = null;
      if (excuseFile && session?.user?.id) {
        const dest = `excuses/${course.id}/${session.user.id}/${Date.now()}-${safeFileName(excuseFile.name)}`;
        evPath = await uploadFile('submissions', dest, excuseFile);
        evName = excuseFile.name;
      }
      await rpc('submit_attendance_excuse', {
        p_session: excuseSessionId,
        p_reason: excuseReason.trim(),
        p_evidence_path: evPath,
        p_evidence_name: evName,
      });
      toast('Excuse request submitted for lecturer review.');
      setExcuseOpen(false);
      reload?.();
    } catch (e) {
      toast(e.message || 'Could not submit excuse request.', 'error');
    } finally {
      setUploadingExcuse(false);
    }
  }

  return (
    <div className="stack-lg" style={{ maxWidth: 860 }}>
      {openNow ? (
        <section className="card" style={{ background: "var(--teal-50, #f0fdfa)", border: "2px solid var(--teal, #0d9488)", padding: "20px 24px" }}>
          <div className="between" style={{ flexWrap: "wrap", gap: 16 }}>
            <div className="stack-sm" style={{ flex: 1, minWidth: 260 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: "#10b981", boxShadow: "0 0 0 4px rgba(16, 185, 129, 0.2)" }} />
                <span className="eyebrow" style={{ color: "var(--teal-800, #115e59)" }}>Live Attendance Session In Progress</span>
              </div>
              <h2 style={{ margin: "4px 0", fontSize: 22 }}>Attendance is Open for {course.code}</h2>
              <p className="small muted" style={{ margin: 0 }}>
                Your lecturer has opened attendance with GPS Geofence and rotating code. Tap below to verify your location and submit.
              </p>
            </div>
            <button type="button" className="btn btn-primary" style={{ fontSize: 16, padding: "10px 24px" }} onClick={onCheckIn}>
              <Icon name="check" size={18} /> Check In Now
            </button>
          </div>
        </section>
      ) : (
        <section className="card-soft between" style={{ padding: "16px 20px", flexWrap: "wrap", gap: 12 }}>
          <div className="row" style={{ gap: 10 }}>
            <Icon name="clock" size={20} className="muted" />
            <div>
              <strong>No live attendance session right now</strong>
              <div className="tiny muted">When your lecturer starts attendance in class, the check-in prompt will activate here automatically.</div>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onCheckIn}>
            <Icon name="check" size={14} /> Enter code
          </button>
        </section>
      )}

      <section className="card stack">
        <div className="between" style={{ flexWrap: "wrap" }}>
          <div>
            <span className="eyebrow">My Attendance Record</span>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 4 }}>
              <span className="mono" style={{ fontSize: 32, fontWeight: 700 }}>{pctv}%</span>
              <span className="muted">({attended} of {total} lectures attended)</span>
            </div>
          </div>
          <span className={`badge ${pctv >= 75 ? "badge-teal" : pctv >= 50 ? "badge-amber" : "badge-red"}`} style={{ fontSize: 13, alignSelf: "center" }}>
            {pctv >= 75 ? "Good standing" : pctv >= 50 ? "Attendance Warning" : "At Risk (<50%)"}
          </span>
        </div>
        <div className="bar-track" style={{ height: 8, background: "var(--line-2)" }}>
          <div className="bar-fill" style={{ width: `${Math.min(100, pctv)}%`, background: pctv >= 75 ? "var(--teal, #0d9488)" : pctv >= 50 ? "var(--amber, #f59e0b)" : "var(--red, #ef4444)" }} />
        </div>
      </section>

      <section className="card-flush">
        <div className="card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <h2>Attendance Log</h2>
            <span className="small muted">{sessions.length} sessions</span>
          </div>
          {missedSessions.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => openExcuseModal()}>
              <Icon name="clipboard" size={14} /> Submit absence / medical excuse
            </button>
          )}
        </div>
        {sessions.length === 0 ? (
          <div style={{ padding: "32px 20px", textAlign: "center" }} className="muted small">
            No attendance sessions held yet for this course.
          </div>
        ) : (
          sessions.map((x) => {
            const ex = excuseBySession.get(x.id);
            const canRequest = x.status !== 'ok' && x.status !== 'review' && ex?.status !== 'approved';
            return (
              <div key={x.id} className="list-row small" style={{ padding: "12px 18px", flexWrap: 'wrap', gap: 10 }}>
                <span className="list-main">
                  <span className="title" style={{ fontWeight: 600 }}>{x.title}</span>
                  <span className="tiny muted">{fmtDateTime(x.opens_at)}</span>
                  {ex && (
                    <span className="tiny muted" style={{ marginTop: 2 }}>
                      Excuse ({ex.status === 'pending' ? 'Pending review' : ex.status === 'approved' ? 'Approved' : 'Declined'})
                      {ex.reviewer_note ? ` — ${ex.reviewer_note}` : ''}
                    </span>
                  )}
                </span>
                <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
                  {x.status === "ok" ? (
                    <span className="badge badge-teal"><Icon name="check" size={13} /> Present{ex?.status === 'approved' ? ' · Excused' : ''}</span>
                  ) : x.status === "review" ? (
                    <span className="badge badge-amber" title="Your lecturer is checking this check-in">Being checked</span>
                  ) : x.status === "rejected" ? (
                    <span className="badge badge-red" title="Your check-in was not accepted">Not accepted</span>
                  ) : (
                    <span className="badge badge-subtle">Absent</span>
                  )}
                  {canRequest && (!ex || ex.status === 'rejected') && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => openExcuseModal(x.id)}
                    >
                      {ex?.status === 'rejected' ? 'Resubmit excuse' : 'Submit excuse'}
                    </button>
                  )}
                  {ex?.status === 'pending' && <span className="badge badge-amber">Excuse pending</span>}
                </div>
              </div>
            );
          })
        )}
      </section>

      {excuseOpen && (
        <Modal
          title="Submit absence / medical excuse"
          onClose={() => !uploadingExcuse && setExcuseOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setExcuseOpen(false)} disabled={uploadingExcuse}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={uploadingExcuse || !excuseSessionId || excuseReason.trim().length < 3}
                onClick={submitExcuse}
              >
                {uploadingExcuse ? 'Submitting…' : 'Submit excuse'}
              </button>
            </>
          }
        >
          <Field label="Session missed">
            <select
              className="select"
              value={excuseSessionId}
              onChange={(e) => setExcuseSessionId(e.target.value)}
            >
              {missedSessions.map((ms) => (
                <option key={ms.id} value={ms.id}>
                  {ms.title} ({fmtDateTime(ms.opens_at)})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reason for absence" hint="medical, bereavement, official duty, technical issue">
            <textarea
              className="textarea"
              style={{ minHeight: 96 }}
              value={excuseReason}
              onChange={(e) => setExcuseReason(e.target.value)}
              placeholder="Explain why you missed this lecture…"
              autoFocus
            />
          </Field>
          <Field label="Supporting document" hint="optional · PDF or image up to 5 MB (hospital note, exeat)">
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
              className="input"
              style={{ paddingTop: 9 }}
              onChange={(e) => setExcuseFile(e.target.files?.[0] || null)}
            />
          </Field>
        </Modal>
      )}
    </div>
  );
}
