import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Topbar } from '../../components/Layout.jsx';
import Icon from '../../components/Icon.jsx';
import { Bar, Empty, Loading, Tabs, useToast } from '../../components/ui.jsx';
import PdfAnnotatorModal from '../../components/PdfAnnotatorModal.jsx';
import DocxAnnotatorModal from '../../components/DocxAnnotatorModal.jsx';
import ThesisDiffModal from '../../components/ThesisDiffModal.jsx';
import { PEER_CRITERIA } from '../../lib/thesisWorldClassEngine.js';
import { useAuth } from '../../lib/auth.jsx';
import { openStoredFile, uploadFile } from '../../lib/files.js';
import { fmtBytes, fmtDate, fmtDateTime } from '../../lib/format.js';
import { rpc, safeFileName, supabase } from '../../lib/supabase.js';
import {
  ETHICS_STATUS_META,
  MILESTONE_STATUS_META,
  PROJECT_STATUS_META,
  THESIS_RUBRIC_CRITERIA,
  WRITTEN_RUBRIC_IDS,
  analyzeProjectHealth,
  computeStudentThesisScore,
  computeThesisRubricTotal,
  detectThesisFileKind,
  validateThesisUploadFile,
} from '../../lib/thesisEngine.js';

export default function ThesisPortal() {
  const { session, profile } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [notSetup, setNotSetup] = useState(false);
  const [projects, setProjects] = useState([]);
  const [selectedId, setSelectedId] = useState(() => searchParams.get('project') || '');
  const [milestones, setMilestones] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [meetings, setMeetings] = useState([]);
  const [messages, setMessages] = useState([]);
  const [members, setMembers] = useState([]);
  const [myScoreRow, setMyScoreRow] = useState(null);
  const [tab, setTab] = useState('chapters'); // chapters | messages | meetings

  // Per-milestone upload draft state
  const [noteByMilestone, setNoteByMilestone] = useState({});
  const [uploadingMilestoneId, setUploadingMilestoneId] = useState(null);

  // Message composer
  const [msgText, setMsgText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [ackBusyId, setAckBusyId] = useState(null);

  // Viewer & Diff modals + Viva schedule + Confidential Peer Check
  const [viewerSub, setViewerSub] = useState(null); // { sub, milestone, kind }
  const [diffTarget, setDiffTarget] = useState(null); // { milestone, subs }
  const [defenceSchedule, setDefenceSchedule] = useState(null);
  const [myPeerReviews, setMyPeerReviews] = useState([]);
  const [peerDrafts, setPeerDrafts] = useState({});
  const [savingPeer, setSavingPeer] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      // Auto-link any thesis project / group membership assigned to this student's index number
      await rpc('claim_my_thesis_projects').catch(() => {});

      const { data: projs, error: pErr } = await supabase
        .from('thesis_projects')
        .select('*')
        .order('created_at', { ascending: false });

      if (pErr) {
        if (/relation .* does not exist|schema cache|42P01/i.test(pErr.message || '')) {
          setNotSetup(true);
          setLoading(false);
          return;
        }
        throw pErr;
      }

      setNotSetup(false);
      const list = projs || [];
      setProjects(list);
      if (!list.length) {
        setMilestones([]);
        setSubmissions([]);
        setMeetings([]);
        setMessages([]);
        setMembers([]);
        setMyScoreRow(null);
        setLoading(false);
        return;
      }

      const qp = searchParams.get('project');
      const targetId = (qp && list.some((p) => p.id === qp))
        ? qp
        : (selectedId && list.some((p) => p.id === selectedId) ? selectedId : list[0].id);
      setSelectedId(targetId);

      const [mRes, sRes, mtRes, msgRes, memRes, scoreRes, defRes, peerRes] = await Promise.all([
        supabase.from('thesis_milestones').select('*').eq('project_id', targetId).order('sort_order', { ascending: true }),
        supabase.from('thesis_submissions').select('*').eq('project_id', targetId).order('version_no', { ascending: false }),
        supabase.from('thesis_meetings').select('*').eq('project_id', targetId).order('meeting_date', { ascending: false }),
        supabase.from('thesis_messages').select('*').eq('project_id', targetId).order('created_at', { ascending: true }),
        supabase.from('thesis_members').select('*').eq('project_id', targetId).order('is_leader', { ascending: false }).then((r) => (r.error ? { data: [] } : r)),
        supabase.from('thesis_member_scores').select('*').eq('project_id', targetId).then((r) => (r.error ? { data: [] } : r)),
        supabase.from('thesis_defence_schedules').select('*').eq('project_id', targetId).maybeSingle().then((r) => (r.error ? { data: null } : r)),
        supabase.from('thesis_peer_reviews').select('*').eq('project_id', targetId).then((r) => (r.error ? { data: [] } : r)),
      ]);

      setMilestones(mRes.data || []);
      setSubmissions(sRes.data || []);
      setMeetings(mtRes.data || []);
      setMessages(msgRes.data || []);
      const memList = memRes.data || [];
      setMembers(memList);
      // RLS ensures thesis_member_scores only returns this student's own private score row
      setMyScoreRow((scoreRes.data || [])[0] || null);
      setDefenceSchedule(defRes.data || null);
      const myRevs = peerRes.data || [];
      setMyPeerReviews(myRevs);
      const draftInit = {};
      for (const rev of myRevs) {
        const k = String(rev.ratee_index_no || '').toUpperCase();
        draftInit[k] = {
          research_score: Number(rev.research_score || 4),
          writing_score: Number(rev.writing_score || 4),
          reliability_score: Number(rev.reliability_score || 4),
          teamwork_score: Number(rev.teamwork_score || 4),
          comment: rev.comment || '',
        };
      }
      setPeerDrafts(draftInit);
    } catch (err) {
      toast(err.message || 'Could not load your thesis workspace.', 'error');
    } finally {
      setLoading(false);
    }
  }, [searchParams, selectedId, toast]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedId) || projects[0] || null,
    [projects, selectedId],
  );

  const isGroupProject = Boolean(activeProject?.is_group || members.length > 1);

  const health = useMemo(
    () => (activeProject ? analyzeProjectHealth(activeProject, milestones, submissions, meetings) : null),
    [activeProject, milestones, submissions, meetings],
  );

  const rubric = useMemo(
    () => computeThesisRubricTotal(activeProject?.rubric_scores || {}),
    [activeProject?.rubric_scores],
  );

  const myComputedScore = useMemo(
    () => (activeProject ? computeStudentThesisScore(activeProject, myScoreRow) : null),
    [activeProject, myScoreRow],
  );

  const teammates = useMemo(() => {
    const myIdx = String(profile?.index_no || '').toUpperCase();
    return (members || []).filter((m) => {
      const idx = String(m.student_index_no || '').toUpperCase();
      if (m.student_id && session?.user?.id && m.student_id === session.user.id) return false;
      if (myIdx && idx === myIdx) return false;
      return true;
    });
  }, [members, profile?.index_no, session?.user?.id]);

  async function handleSubmitPeerReviews(e) {
    e.preventDefault();
    if (!activeProject || !teammates.length) return;
    setSavingPeer(true);
    try {
      const payload = teammates.map((tm) => {
        const k = String(tm.student_index_no || '').toUpperCase();
        const d = peerDrafts[k] || { research_score: 4, writing_score: 4, reliability_score: 4, teamwork_score: 4, comment: '' };
        return {
          ratee_index_no: tm.student_index_no,
          research_score: Number(d.research_score || 4),
          writing_score: Number(d.writing_score || 4),
          reliability_score: Number(d.reliability_score || 4),
          teamwork_score: Number(d.teamwork_score || 4),
          comment: String(d.comment || '').trim(),
        };
      });
      await rpc('submit_thesis_peer_review', {
        p_project_id: activeProject.id,
        p_ratings: payload,
      });
      toast('Confidential peer evaluation saved — only your supervisor can view it.');
      await loadWorkspace();
    } catch (err) {
      toast(err.message || 'Could not save peer evaluation (ensure World-Class Suite SQL has been run).', 'error');
    } finally {
      setSavingPeer(false);
    }
  }

  async function handleUploadDraft(milestone, file) {
    if (!activeProject || !session?.user?.id) return;
    const check = validateThesisUploadFile(file);
    if (!check.ok) {
      toast(check.error, 'error');
      return;
    }
    setUploadingMilestoneId(milestone.id);
    try {
      const storagePath = `${activeProject.id}/${milestone.id}/${session.user.id}/${Date.now()}_${safeFileName(file.name)}`;
      await uploadFile('theses', storagePath, file);
      const res = await rpc('submit_thesis_version', {
        p_project_id: activeProject.id,
        p_milestone_id: milestone.id,
        p_file_path: storagePath,
        p_file_name: file.name,
        p_file_size: file.size || 0,
        p_mime_type: file.type || '',
        p_student_note: (noteByMilestone[milestone.id] || '').trim(),
      });
      setNoteByMilestone((prev) => ({ ...prev, [milestone.id]: '' }));
      toast(
        isGroupProject
          ? `Uploaded v${res?.version_no || ''} for ${milestone.title}! Your supervisor and group teammates have been notified.`
          : `Uploaded v${res?.version_no || ''} for ${milestone.title}! Your supervisor has been notified.`,
      );
      await loadWorkspace();
    } catch (err) {
      toast(err.message || 'Could not upload chapter draft.', 'error');
    } finally {
      setUploadingMilestoneId(null);
    }
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    if (!activeProject || !msgText.trim()) return;
    setSendingMsg(true);
    try {
      await rpc('post_thesis_message', {
        p_project_id: activeProject.id,
        p_body: msgText.trim(),
        p_milestone_id: null,
      });
      setMsgText('');
      toast(isGroupProject ? 'Message sent to your supervisor & group.' : 'Message sent to your supervisor.');
      await loadWorkspace();
    } catch (err) {
      toast(err.message || 'Could not send message.', 'error');
    } finally {
      setSendingMsg(false);
    }
  }

  async function handleAcknowledgeMeeting(meetingId) {
    setAckBusyId(meetingId);
    try {
      await rpc('acknowledge_thesis_meeting', { p_meeting_id: meetingId });
      toast('Meeting minutes acknowledged.');
      await loadWorkspace();
    } catch (err) {
      toast(err.message || 'Could not acknowledge meeting.', 'error');
    } finally {
      setAckBusyId(null);
    }
  }

  if (loading) {
    return (
      <>
        <Topbar title="My Thesis Supervision" sub="Chapters, inline supervisor feedback & meeting logs" />
        <div className="page"><Loading label="Opening your thesis workspace…" /></div>
      </>
    );
  }

  if (notSetup || !activeProject) {
    return (
      <>
        <Topbar title="My Thesis Supervision" sub="Standalone dissertation & project supervision portal" />
        <div className="page">
          <Empty icon="award" title="No active thesis supervision assigned yet">
            Once your thesis supervisor adds your index number (individually or as part of an undergraduate research group) to the Thesis Supervision Portal, your chapter milestones, annotated drafts, and meeting logs will appear here automatically.
          </Empty>
        </div>
      </>
    );
  }

  return (
    <>
      <Topbar
        title="My Thesis Supervision"
        sub={`${activeProject.degree_level} · ${activeProject.programme || 'Research Supervision'}`}
      >
        {projects.length > 1 && (
          <select
            className="select"
            style={{ width: 230 }}
            value={activeProject.id}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setSearchParams({ project: e.target.value }, { replace: true });
            }}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.is_group && p.group_name ? `${p.group_name}: ` : `${p.degree_level}: `}
                {p.title.slice(0, 38)}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn btn-sm" onClick={loadWorkspace}>
          <Icon name="refresh" size={14} /> Refresh
        </button>
      </Topbar>

      <div className="page stack">
        {/* Editorial Thesis Executive Overview */}
        <div className="card stack" style={{ padding: 22 }}>
          <div className="thesis-exec-header" style={{ paddingBottom: 14 }}>
            <div className="stack-xs" style={{ flex: 1, minWidth: 240 }}>
              <div className="thesis-meta-row">
                <strong className="mono" style={{ color: 'var(--teal-700)' }}>{activeProject.degree_level}</strong>
                {isGroupProject && (
                  <span>· Group: <strong>{activeProject.group_name || 'Research Team'}</strong> ({members.length} members)</span>
                )}
                <span>· {PROJECT_STATUS_META[activeProject.status]?.label || activeProject.status}</span>
                <span>· {ETHICS_STATUS_META[activeProject.ethics_status]?.label || activeProject.ethics_status}</span>
                {activeProject.academic_year && <span className="mono">· {activeProject.academic_year}</span>}
              </div>
              <h2 style={{ margin: '2px 0 0', fontSize: 20, lineHeight: 1.3, letterSpacing: '-0.02em' }}>{activeProject.title}</h2>
              {activeProject.target_defence_date && (
                <div className="tiny muted">Target Defence Date: <strong>{fmtDate(activeProject.target_defence_date)}</strong></div>
              )}
            </div>
            <div className="row" style={{ gap: 12, alignItems: 'center' }}>
              <svg width="60" height="60" viewBox="0 0 60 60" aria-hidden="true">
                <circle cx="30" cy="30" r="24" fill="none" stroke="var(--line)" strokeWidth="5" />
                <circle
                  cx="30"
                  cy="30"
                  r="24"
                  fill="none"
                  stroke="var(--teal-700)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 24}
                  strokeDashoffset={(2 * Math.PI * 24) * (1 - (health?.progressPct || 0) / 100)}
                  transform="rotate(-90 30 30)"
                />
                <text x="30" y="34" textAnchor="middle" fontSize="13" fontWeight="700" fontFamily="var(--mono)" fill="var(--text)">
                  {health?.progressPct || 0}%
                </text>
              </svg>
              <div>
                <div className="tiny muted">Chapter Progress</div>
                <strong className="small mono">{health?.approvedCount || 0} / {health?.totalMilestones || 0} approved</strong>
              </div>
            </div>
          </div>

          {defenceSchedule && (
            <div className="card-soft between" style={{ padding: '12px 14px', flexWrap: 'wrap', gap: 10 }}>
              <div className="stack-xs" style={{ gap: 2 }}>
                <span className="tiny mono" style={{ color: 'var(--teal-700)', fontWeight: 700 }}>
                  SCHEDULED VIVA / ORAL DEFENCE
                </span>
                <div className="small">
                  <strong>{fmtDate(defenceSchedule.defence_date)}</strong> ·{' '}
                  <span className="mono">{String(defenceSchedule.start_time || '').slice(0, 5)} – {String(defenceSchedule.end_time || '').slice(0, 5)}</span>
                  {defenceSchedule.venue ? ` · ${defenceSchedule.venue}` : ''}
                </div>
                {(defenceSchedule.panel_chair || defenceSchedule.external_examiner) && (
                  <div className="tiny muted">
                    {defenceSchedule.panel_chair ? `Chair: ${defenceSchedule.panel_chair}` : ''}
                    {defenceSchedule.panel_chair && defenceSchedule.external_examiner ? ' · ' : ''}
                    {defenceSchedule.external_examiner ? `External Examiner: ${defenceSchedule.external_examiner}` : ''}
                  </div>
                )}
              </div>
              {defenceSchedule.meeting_link && (
                <a href={defenceSchedule.meeting_link} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">
                  Join Defence Link
                </a>
              )}
            </div>
          )}

          {isGroupProject && members.length > 0 && (
            <div className="card-soft stack-sm" style={{ padding: '10px 12px', gap: 6 }}>
              <div className="tiny muted"><strong>Research Group Members</strong> — any member can upload drafts, read annotations & reply</div>
              <div className="row-wrap" style={{ gap: 6 }}>
                {members.map((m) => {
                  const isMe = m.student_id === session?.user?.id || (profile?.index_no && m.student_index_no === profile.index_no);
                  return (
                    <span
                      key={m.id || m.student_index_no}
                      className={`badge ${isMe ? 'badge-teal' : 'badge-muted'}`}
                      style={{ fontSize: 11 }}
                    >
                      {m.student_name} ({m.student_index_no}){m.is_leader ? ' · Lead' : ''}{isMe ? ' · You' : ''}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          <Bar value={health?.progressPct || 0} color="var(--teal)" />
          <div className="notice notice-info tiny">
            <strong>Best Practice:</strong> Upload chapter drafts as <strong>PDF</strong> (or Word <code>.docx</code>) so your supervisor can pin comments directly onto specific pages/paragraphs — {isGroupProject ? 'every member of your group' : 'you'} will get an instant notification and can reply to each comment right inside this portal.
          </div>
        </div>

        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'chapters', label: `Chapters & Drafts (${milestones.length})` },
            { id: 'messages', label: `Supervisor Messages (${messages.length})` },
            { id: 'meetings', label: `Meeting Log (${meetings.length})` },
            ...(isGroupProject ? [{ id: 'peer', label: `Peer Check${myPeerReviews.length > 0 ? ' ✓' : ''}` }] : []),
          ]}
        />

        {/* TAB 1: CHAPTERS & SUBMISSIONS */}
        {tab === 'chapters' && (
          <div className="thesis-timeline">
            {milestones.map((m, idx) => {
              const mSubs = submissions.filter((s) => s.milestone_id === m.id);
              const st = MILESTONE_STATUS_META[m.status] || MILESTONE_STATUS_META.not_started;
              const isUploading = uploadingMilestoneId === m.id;
              const isDone = m.status === 'approved';
              const isActive = m.status === 'submitted' || m.status === 'under_review' || m.status === 'revisions_requested';
              return (
                <div key={m.id} className="thesis-stage-card stack-sm">
                  <span className={`thesis-stage-node ${isDone ? 'is-done' : isActive ? 'is-active' : ''}`} aria-hidden="true" />
                  <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div className="thesis-meta-row">
                      <span className="mono tiny muted">Stage {idx + 1}</span>
                      <strong className="small" style={{ color: 'var(--text)' }}>{m.title}</strong>
                      <span className="tiny mono" style={{ color: st.color, fontWeight: 700 }}>· {st.label}</span>
                    </div>
                    <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
                      {mSubs.length >= 2 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setDiffTarget({ milestone: m, subs: mSubs })}
                        >
                          <Icon name="layers" size={13} /> Compare Versions
                        </button>
                      )}
                      {m.due_date && <span className="tiny muted">Target: <strong>{fmtDate(m.due_date)}</strong></span>}
                    </div>
                  </div>

                  {/* Upload new draft version */}
                  <div className="card-soft row-wrap" style={{ padding: 10, gap: 8, alignItems: 'center' }}>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 200, minHeight: 34, fontSize: 13 }}
                      placeholder={mSubs.length ? 'Note what you revised in this new version (e.g., Added 2024 citations & fixed Table 4.2)…' : 'Optional note to your supervisor with this draft…'}
                      value={noteByMilestone[m.id] || ''}
                      onChange={(e) => setNoteByMilestone((prev) => ({ ...prev, [m.id]: e.target.value }))}
                    />
                    <label className="btn btn-sm btn-primary" style={{ cursor: isUploading ? 'wait' : 'pointer' }}>
                      <Icon name="upload" size={14} /> {isUploading ? 'Uploading…' : mSubs.length ? `Upload v${(m.latest_version_no || mSubs.length) + 1}` : 'Upload Draft (PDF / DOCX)'}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.xlsx,.pptx,.zip"
                        style={{ display: 'none' }}
                        disabled={isUploading}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) handleUploadDraft(m, f);
                        }}
                      />
                    </label>
                  </div>

                  {/* Version History & Supervisor Feedback */}
                  {mSubs.length > 0 && (
                    <div className="stack-sm">
                      {mSubs.map((sub) => {
                        const fileKind = detectThesisFileKind(sub.file_name, sub.mime_type);
                        const anns = Array.isArray(sub.annotations) ? sub.annotations : [];
                        const openCount = anns.filter((a) => !a.studentResolved).length;
                        const revMeta = MILESTONE_STATUS_META[sub.review_status === 'pending' ? 'submitted' : sub.review_status] || MILESTONE_STATUS_META.submitted;
                        return (
                          <div key={sub.id} className="card-soft stack-sm" style={{ padding: 12, background: 'var(--surface)' }}>
                            <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                              <div className="row-wrap" style={{ gap: 8 }}>
                                <span className="badge badge-blue mono">v{sub.version_no}</span>
                                <strong className="small">{sub.file_name}</strong>
                                <span className={`badge ${revMeta.cls}`}>{revMeta.label}</span>
                                <span className="tiny muted">
                                  {sub.uploaded_by_name ? `by ${sub.uploaded_by_name} · ` : ''}
                                  {fmtBytes(sub.file_size)} · {fmtDateTime(sub.submitted_at)}
                                </span>
                              </div>
                              <div className="row-wrap" style={{ gap: 6 }}>
                                {(fileKind === 'pdf' || fileKind === 'docx') && (
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${anns.length > 0 ? 'btn-primary' : ''}`}
                                    onClick={() => setViewerSub({ sub, milestone: m, kind: fileKind })}
                                  >
                                    <Icon name="eye" size={14} />{' '}
                                    {anns.length > 0
                                      ? `View Annotated ${fileKind.toUpperCase()} (${anns.length} comment${anns.length === 1 ? '' : 's'}${openCount ? ` · ${openCount} open` : ' ✓'})`
                                      : `Preview ${fileKind.toUpperCase()}`}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => openStoredFile('theses', sub.file_path).catch((e) => toast(e.message, 'error'))}
                                >
                                  <Icon name="download" size={14} /> {isGroupProject ? 'Group File' : 'My File'}
                                </button>
                                {sub.reviewed_file_path && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    onClick={() => openStoredFile('theses', sub.reviewed_file_path).catch((e) => toast(e.message, 'error'))}
                                  >
                                    <Icon name="download" size={14} /> Supervisor’s Track-Changes Copy
                                  </button>
                                )}
                              </div>
                            </div>

                            {sub.student_note && (
                              <div className="tiny muted">
                                <strong>{sub.uploaded_by_name ? `${sub.uploaded_by_name}’s Note:` : 'Student Note:'}</strong> {sub.student_note}
                              </div>
                            )}

                            {sub.supervisor_feedback && (
                              <div className="small" style={{ padding: '10px 12px', borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                                <div className="tiny muted" style={{ marginBottom: 4 }}>
                                  <strong>Supervisor Feedback</strong> {sub.reviewed_at ? `· ${fmtDateTime(sub.reviewed_at)}` : ''}
                                </div>
                                <div className="pre">{sub.supervisor_feedback}</div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {(rubric.filled > 0 || myComputedScore?.hasScore) && (
              <div className="card stack-sm" style={{ padding: 16 }}>
                <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <strong className="small">
                    {isGroupProject ? 'Thesis Evaluation & Your Individual Score' : 'Supervisor Readiness Evaluation'}
                  </strong>
                  {myComputedScore?.hasScore ? (
                    <span className="badge badge-teal mono">
                      Your Final: {myComputedScore.finalScore} / 100 ({myComputedScore.grade} · {myComputedScore.classification})
                    </span>
                  ) : (
                    <span className="badge badge-teal mono">{rubric.earned} / {rubric.maxTotal} ({rubric.gradeBand})</span>
                  )}
                </div>

                <div className="stack-sm">
                  {THESIS_RUBRIC_CRITERIA.filter((c) => WRITTEN_RUBRIC_IDS.includes(c.id)).map((c) => {
                    const val = activeProject.rubric_scores?.[c.id];
                    if (val === undefined || val === '') return null;
                    return (
                      <div key={c.id} className="between small" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
                        <span>{c.label}</span>
                        <strong className="mono">{val} / {c.max}</strong>
                      </div>
                    );
                  })}
                  {myComputedScore?.viva !== null && (
                    <div className="between small" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
                      <span>{isGroupProject ? 'Your Individual Viva / Defence Score (Private)' : 'Originality, Practical Impact & Viva'}</span>
                      <strong className="mono">{myComputedScore.viva} / 10</strong>
                    </div>
                  )}
                  {myComputedScore?.adj !== 0 && myComputedScore?.adj !== undefined && (
                    <div className="between small" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
                      <span>Individual Contribution Adjustment</span>
                      <strong className="mono">{myComputedScore.adj > 0 ? `+${myComputedScore.adj}` : myComputedScore.adj}</strong>
                    </div>
                  )}
                </div>
                {myComputedScore?.remarks && (
                  <div className="tiny" style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--surface-2)' }}>
                    <strong>Examiner Remark:</strong> {myComputedScore.remarks}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: MESSAGES */}
        {tab === 'messages' && (
          <div className="card stack-sm" style={{ padding: 16 }}>
            <div className="stack-sm" style={{ maxHeight: 380, overflowY: 'auto', padding: 8, background: 'var(--surface-2)', borderRadius: 10 }}>
              {messages.length === 0 ? (
                <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>
                  No messages yet. Ask your supervisor a question here instead of sending scattered emails.
                </div>
              ) : (
                messages.map((m) => {
                  const mine = m.sender_id === session?.user?.id || (!isGroupProject && m.sender_role === 'student');
                  return (
                    <div
                      key={m.id}
                      className="card stack-sm"
                      style={{
                        padding: '10px 14px',
                        maxWidth: '86%',
                        alignSelf: mine ? 'flex-end' : 'flex-start',
                        borderColor: mine ? 'var(--teal)' : m.sender_role === 'lecturer' ? 'var(--blue, #2563eb)' : 'var(--line)',
                      }}
                    >
                      <div className="between tiny muted" style={{ gap: 12 }}>
                        <strong>
                          {m.sender_name}
                          {m.sender_role === 'lecturer' ? ' · Supervisor' : mine ? ' · You' : ' · Teammate'}
                        </strong>
                        <span>{fmtDateTime(m.created_at)}</span>
                      </div>
                      <div className="small pre">{m.body}</div>
                    </div>
                  );
                })
              )}
            </div>
            <form onSubmit={handleSendMessage} className="row" style={{ gap: 8 }}>
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder={isGroupProject ? 'Write a message to your supervisor & group…' : 'Write a message to your supervisor…'}
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={sendingMsg || !msgText.trim()}>
                {sendingMsg ? 'Sending…' : 'Send'}
              </button>
            </form>
          </div>
        )}

        {/* TAB 4: CONFIDENTIAL PEER CONTRIBUTION CHECK (GROUPS) */}
        {tab === 'peer' && isGroupProject && (
          <form onSubmit={handleSubmitPeerReviews} className="card stack" style={{ padding: 20 }}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0 }}>Confidential Teammate Contribution Evaluation</h3>
                <div className="tiny muted" style={{ marginTop: 4 }}>
                  Rate each teammate honestly (1 = Minimal/None, 5 = Outstanding). Your ratings and notes are strictly confidential — teammates never see your submission; only your thesis supervisor can view aggregated factors.
                </div>
              </div>
              {myPeerReviews.length > 0 && (
                <span className="tiny mono" style={{ color: 'var(--teal-700)', fontWeight: 700 }}>
                  Submitted · You may update before final defence
                </span>
              )}
            </div>

            {teammates.length === 0 ? (
              <div className="small muted">No other group members found to evaluate yet.</div>
            ) : (
              <div className="stack">
                {teammates.map((tm) => {
                  const k = String(tm.student_index_no || '').toUpperCase();
                  const cur = peerDrafts[k] || { research_score: 4, writing_score: 4, reliability_score: 4, teamwork_score: 4, comment: '' };
                  const setField = (f, v) => setPeerDrafts((prev) => ({ ...prev, [k]: { ...cur, [f]: v } }));
                  return (
                    <div key={k} className="card-soft stack-sm" style={{ padding: 14 }}>
                      <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <div>
                          <strong className="small">{tm.student_name}</strong>{' '}
                          <span className="mono tiny muted">({tm.student_index_no}){tm.is_leader ? ' · Group Lead' : ''}</span>
                        </div>
                        <span className="mono tiny" style={{ color: 'var(--teal-700)', fontWeight: 700 }}>
                          Avg: {((Number(cur.research_score) + Number(cur.writing_score) + Number(cur.reliability_score) + Number(cur.teamwork_score)) / 4).toFixed(2)} / 5
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
                        {PEER_CRITERIA.map((c) => (
                          <label key={c.id} className="stack-xs" style={{ gap: 4 }}>
                            <span className="tiny"><strong>{c.label}</strong></span>
                            <span className="tiny muted">{c.hint}</span>
                            <select
                              className="select"
                              style={{ minHeight: 34, fontSize: 13 }}
                              value={cur[c.id]}
                              onChange={(e) => setField(c.id, Number(e.target.value))}
                            >
                              <option value={5}>5 — Outstanding</option>
                              <option value={4}>4 — Strong &amp; Reliable</option>
                              <option value={3}>3 — Satisfactory</option>
                              <option value={2}>2 — Below Expectations</option>
                              <option value={1}>1 — Minimal / Absent</option>
                            </select>
                          </label>
                        ))}
                      </div>
                      <input
                        className="input"
                        style={{ minHeight: 36, fontSize: 13 }}
                        placeholder="Optional private remark to supervisor about this teammate’s contribution…"
                        value={cur.comment}
                        onChange={(e) => setField('comment', e.target.value)}
                      />
                    </div>
                  );
                })}
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary" disabled={savingPeer}>
                    <Icon name="check" size={15} /> {savingPeer ? 'Saving…' : 'Submit Confidential Peer Evaluation'}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}

        {/* TAB 3: MEETING LOG */}
        {tab === 'meetings' && (
          <div className="stack-sm">
            {meetings.length === 0 ? (
              <Empty icon="calendar" title="No supervision meetings logged yet">
                When your supervisor records supervision meeting notes and agreed action items, they will appear here for you to review and acknowledge.
              </Empty>
            ) : (
              meetings.map((mt) => {
                const ackList = Array.isArray(mt.acknowledged_by) ? mt.acknowledged_by : [];
                const myAck = ackList.find((a) => a.user_id === session?.user?.id)
                  || (!isGroupProject && mt.student_acknowledged_at ? { at: mt.student_acknowledged_at } : null);
                return (
                  <div key={mt.id} className="card stack-sm" style={{ padding: 16 }}>
                    <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <strong className="small">{fmtDateTime(mt.meeting_date)}</strong>
                        <span className="badge badge-blue">{mt.mode === 'in_person' ? 'In-Person' : mt.mode === 'online' ? 'Online' : 'Phone'}</span>
                        {mt.next_meeting_date && <span className="tiny muted">Next Meeting: <strong>{fmtDate(mt.next_meeting_date)}</strong></span>}
                        {isGroupProject && members.length > 0 && (
                          <span className="tiny muted">
                            ({ackList.length}/{members.length} members acknowledged)
                          </span>
                        )}
                      </div>
                      {myAck ? (
                        <span className="badge badge-teal">You Acknowledged ✓ ({fmtDate(myAck.at)})</span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={ackBusyId === mt.id}
                          onClick={() => handleAcknowledgeMeeting(mt.id)}
                        >
                          {ackBusyId === mt.id ? 'Confirming…' : 'Acknowledge Minutes ✓'}
                        </button>
                      )}
                    </div>
                    <div className="small pre">{mt.summary}</div>
                    {Array.isArray(mt.action_items) && mt.action_items.length > 0 && (
                      <div className="stack-sm" style={{ gap: 4 }}>
                        <div className="tiny muted"><strong>Agreed Action Items:</strong></div>
                        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                          {mt.action_items.map((it, i) => (
                            <li key={i}>{typeof it === 'string' ? it : it.text}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Student Read-Only + Reply PDF Annotator */}
      {viewerSub && viewerSub.kind === 'pdf' && (
        <PdfAnnotatorModal
          bucket="theses"
          submissionId={viewerSub.sub.id}
          filePath={viewerSub.sub.file_path}
          fileName={viewerSub.sub.file_name}
          studentLabel={`${viewerSub.milestone.title} · v${viewerSub.sub.version_no}`}
          titleLabel={`Supervisor Annotations — ${viewerSub.milestone.title} v${viewerSub.sub.version_no}`}
          initialAnnotations={viewerSub.sub.annotations || []}
          readOnly
          allowStudentReplies
          onReplyAnnotation={async (pinId, replyText, resolved) => {
            const updated = await rpc('reply_thesis_annotation', {
              p_submission_id: viewerSub.sub.id,
              p_annotation_id: pinId,
              p_reply: replyText,
              p_resolved: resolved,
            });
            await loadWorkspace();
            return updated;
          }}
          onClose={() => setViewerSub(null)}
        />
      )}

      {/* Thesis Draft Diff Viewer (v1 -> v2) */}
      {diffTarget && (
        <ThesisDiffModal
          projectLabel={activeProject?.title || 'My Thesis'}
          milestoneTitle={diffTarget.milestone.title}
          submissions={diffTarget.subs}
          onClose={() => setDiffTarget(null)}
        />
      )}

      {/* Student Read-Only + Reply DOCX Annotator */}
      {viewerSub && viewerSub.kind === 'docx' && (
        <DocxAnnotatorModal
          bucket="theses"
          filePath={viewerSub.sub.file_path}
          fileName={viewerSub.sub.file_name}
          reviewedFilePath={viewerSub.sub.reviewed_file_path}
          reviewedFileName={viewerSub.sub.reviewed_file_name}
          studentLabel={`${viewerSub.milestone.title} · v${viewerSub.sub.version_no}`}
          titleLabel={`Supervisor Comments — ${viewerSub.milestone.title} v${viewerSub.sub.version_no}`}
          initialAnnotations={viewerSub.sub.annotations || []}
          readOnly
          allowStudentReplies
          onReplyAnnotation={async (pinId, replyText, resolved) => {
            const updated = await rpc('reply_thesis_annotation', {
              p_submission_id: viewerSub.sub.id,
              p_annotation_id: pinId,
              p_reply: replyText,
              p_resolved: resolved,
            });
            await loadWorkspace();
            return updated;
          }}
          onClose={() => setViewerSub(null)}
        />
      )}
    </>
  );
}
