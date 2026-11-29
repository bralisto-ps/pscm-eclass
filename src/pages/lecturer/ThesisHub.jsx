import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Topbar } from '../../components/Layout.jsx';
import Icon from '../../components/Icon.jsx';
import { Confirm, Empty, Loading, Modal, useToast } from '../../components/ui.jsx';
import {
  ThesisChapterJourney,
  ThesisEditorialTabs,
  ThesisMonogramAvatar,
  ThesisProgressRing,
  ThesisVivaBanner,
  thesisStageNodeState,
} from '../../components/ThesisVisualChrome.jsx';
import PdfAnnotatorModal from '../../components/PdfAnnotatorModal.jsx';
import DocxAnnotatorModal from '../../components/DocxAnnotatorModal.jsx';
import ThesisScoreSheetModal from '../../components/ThesisScoreSheetModal.jsx';
import ThesisDiffModal from '../../components/ThesisDiffModal.jsx';
import ThesisSimilarityModal from '../../components/ThesisSimilarityModal.jsx';
import ThesisDefenceModal from '../../components/ThesisDefenceModal.jsx';
const ExternalExaminerModal = lazy(() => import('../../components/ExternalExaminerModal.jsx'));
const ThesisKanbanPanel = lazy(() => import('../../components/ThesisKanbanPanel.jsx'));
const ConsultationBookerModal = lazy(() => import('../../components/ConsultationBookerModal.jsx'));
const ThesisArchiveModal = lazy(() => import('../../components/ThesisArchiveModal.jsx'));
import { useAuth } from '../../lib/auth.jsx';
import { openStoredFile, uploadFile } from '../../lib/files.js';
import { fmtBytes, fmtDate, fmtDateTime, relative } from '../../lib/format.js';
import { downloadText, downloadWorkbook } from '../../lib/sheets.js';
import { rpc, safeFileName, supabase } from '../../lib/supabase.js';
import { buildTypedResponsePdfBlob } from '../../lib/textPdf.js';
import { NEXTGEN_11_SQL, THESIS_GROUP_SQL, THESIS_PORTAL_SQL, WORLDCLASS_SUITE_SQL } from '../../lib/allFeaturesSql.js';
import { computePeerContributionSummary } from '../../lib/thesisWorldClassEngine.js';
import {
  DEGREE_LEVELS,
  ETHICS_STATUS_META,
  MILESTONE_STATUS_META,
  PROJECT_STATUS_META,
  THESIS_ANNOTATION_SNIPPETS,
  THESIS_RUBRIC_CRITERIA,
  VIVA_RUBRIC_MAX,
  WRITTEN_RUBRIC_MAX,
  buildSupervisionDossierLines,
  buildSupervisionRegisterSheets,
  computeCohortSummary,
  computeStudentThesisScore,
  computeThesisRubricTotal,
  detectThesisFileKind,
  formatProjectDisplayLabel,
  getMilestonesForDegree,
  getProjectMembersList,
  parseBulkSuperviseesText,
  parseGroupMembersText,
  validateThesisUploadFile,
} from '../../lib/thesisEngine.js';

function defaultAcademicYear() {
  const y = new Date().getFullYear();
  return `${y}/${y + 1}`;
}

export default function ThesisHub() {
  const { session, profile } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [needsSql, setNeedsSql] = useState(false);
  const [sqlModalOpen, setSqlModalOpen] = useState(false);

  const [projects, setProjects] = useState([]);
  const [milestonesByProj, setMilestonesByProj] = useState({});
  const [subsByProj, setSubsByProj] = useState({});
  const [meetingsByProj, setMeetingsByProj] = useState({});
  const [messagesByProj, setMessagesByProj] = useState({});
  const [membersByProj, setMembersByProj] = useState({});
  const [memberScoresByProj, setMemberScoresByProj] = useState({});
  const [peerReviewsByProj, setPeerReviewsByProj] = useState({});
  const [schedulesByProj, setSchedulesByProj] = useState({});

  // Filters & selection
  const [filterMode, setFilterMode] = useState('all'); // all | pending | silent | defence
  const [degreeFilter, setDegreeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(() => searchParams.get('project') || '');
  const [detailTab, setDetailTab] = useState('chapters'); // chapters | messages | meetings | rubric

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [scoreSheetOpen, setScoreSheetOpen] = useState(false);
  const [defenceOpen, setDefenceOpen] = useState(false);
  const [diffTarget, setDiffTarget] = useState(null); // { milestone, subs }
  const [similarityTarget, setSimilarityTarget] = useState(null); // { sub, milestone }
  const [sqlTab, setSqlTab] = useState('nextgen11'); // nextgen11 | worldclass | group | base
  const [examinerOpen, setExaminerOpen] = useState(false);
  const [consultOpen, setConsultOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [annotatorSub, setAnnotatorSub] = useState(null); // { sub, milestone, kind }

  // Add Supervisee / Group form
  const [addMode, setAddMode] = useState('individual'); // individual | group
  const [newForm, setNewForm] = useState({
    index_no: '',
    student_name: '',
    group_name: '',
    programme: 'BSc Procurement & Supply Chain Management',
    degree_level: 'BSc',
    academic_year: defaultAcademicYear(),
    title: '',
    research_area: '',
    target_defence_date: '',
  });
  const [groupMembersDraft, setGroupMembersDraft] = useState([
    { index_no: '', student_name: '', is_leader: true },
    { index_no: '', student_name: '', is_leader: false },
    { index_no: '', student_name: '', is_leader: false },
  ]);
  const [groupPasteText, setGroupPasteText] = useState('');
  const [adding, setAdding] = useState(false);

  // Manage members inside an existing project
  const [newMemberIdx, setNewMemberIdx] = useState('');
  const [newMemberName, setNewMemberName] = useState('');
  const [addingMember, setAddingMember] = useState(false);
  const [removingMemberId, setRemovingMemberId] = useState(null);

  // Per-member individual scores draft inside Rubric tab
  const [memberScoreDrafts, setMemberScoreDrafts] = useState({});

  // Bulk import
  const [bulkText, setBulkText] = useState('');
  const [bulkDegree, setBulkDegree] = useState('BSc');
  const [bulkYear, setBulkYear] = useState(defaultAcademicYear());
  const [bulkBusy, setBulkBusy] = useState(false);

  // Review editor state per submission
  const [reviewDrafts, setReviewDrafts] = useState({});
  const [reviewBusyId, setReviewBusyId] = useState(null);
  const [reviewedUploadBusyId, setReviewedUploadBusyId] = useState(null);

  // Add custom milestone
  const [customMilestoneTitle, setCustomMilestoneTitle] = useState('');
  const [addingMilestone, setAddingMilestone] = useState(false);

  // Message composer
  const [msgText, setMsgText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  // Meeting logger
  const [meetingForm, setMeetingForm] = useState({
    meeting_date: new Date().toISOString().slice(0, 16),
    mode: 'in_person',
    summary: '',
    action_items_text: '',
    next_meeting_date: '',
  });
  const [loggingMeeting, setLoggingMeeting] = useState(false);

  // Project metadata & rubric editing
  const [metaDraft, setMetaDraft] = useState(null);
  const [savingMeta, setSavingMeta] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const { data: projs, error: pErr } = await supabase
        .from('thesis_projects')
        .select('*')
        .order('updated_at', { ascending: false });

      if (pErr) {
        if (/relation .* does not exist|schema cache|42P01/i.test(pErr.message || '')) {
          setNeedsSql(true);
          setLoading(false);
          return;
        }
        throw pErr;
      }

      setNeedsSql(false);
      const list = projs || [];
      setProjects(list);

      if (!list.length) {
        setMilestonesByProj({});
        setSubsByProj({});
        setMeetingsByProj({});
        setMessagesByProj({});
        setMembersByProj({});
        setMemberScoresByProj({});
        setPeerReviewsByProj({});
        setSchedulesByProj({});
        setLoading(false);
        return;
      }

      const ids = list.map((p) => p.id);
      const [mRes, sRes, mtRes, msgRes, memRes, scoreRes, peerRes, schedRes] = await Promise.all([
        supabase.from('thesis_milestones').select('*').in('project_id', ids).order('sort_order', { ascending: true }),
        supabase.from('thesis_submissions').select('*').in('project_id', ids).order('version_no', { ascending: false }),
        supabase.from('thesis_meetings').select('*').in('project_id', ids).order('meeting_date', { ascending: false }),
        supabase.from('thesis_messages').select('*').in('project_id', ids).order('created_at', { ascending: true }),
        supabase.from('thesis_members').select('*').in('project_id', ids).order('is_leader', { ascending: false }).then((r) => (r.error ? { data: [] } : r)),
        supabase.from('thesis_member_scores').select('*').in('project_id', ids).then((r) => (r.error ? { data: [] } : r)),
        supabase.from('thesis_peer_reviews').select('*').in('project_id', ids).then((r) => (r.error ? { data: [] } : r)),
        supabase.from('thesis_defence_schedules').select('*').in('project_id', ids).then((r) => (r.error ? { data: [] } : r)),
      ]);

      const groupBy = (rows = []) => {
        const map = {};
        for (const r of rows || []) {
          if (!map[r.project_id]) map[r.project_id] = [];
          map[r.project_id].push(r);
        }
        return map;
      };

      const schedMap = {};
      for (const sc of schedRes.data || []) {
        schedMap[sc.project_id] = sc;
      }

      setMilestonesByProj(groupBy(mRes.data));
      setSubsByProj(groupBy(sRes.data));
      setMeetingsByProj(groupBy(mtRes.data));
      setMessagesByProj(groupBy(msgRes.data));
      setMembersByProj(groupBy(memRes.data));
      setMemberScoresByProj(groupBy(scoreRes.data));
      setPeerReviewsByProj(groupBy(peerRes.data));
      setSchedulesByProj(schedMap);

      const qp = searchParams.get('project');
      setSelectedId((prev) => {
        if (qp && list.some((p) => p.id === qp)) return qp;
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0].id;
      });
    } catch (err) {
      toast(err.message || 'Could not load Thesis Supervision Portal.', 'error');
    } finally {
      setLoading(false);
    }
  }, [searchParams, toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const cohort = useMemo(
    () => computeCohortSummary(projects, milestonesByProj, subsByProj, meetingsByProj),
    [projects, milestonesByProj, subsByProj, meetingsByProj],
  );

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      const h = cohort.healthById[p.id] || {};
      if (filterMode === 'pending' && !h.pendingReviewCount) return false;
      if (filterMode === 'silent' && !h.isSilentRisk) return false;
      if (filterMode === 'defence' && !(p.status === 'submitted_for_defence' || p.status === 'completed' || h.progressPct >= 95)) return false;
      if (degreeFilter !== 'ALL' && p.degree_level !== degreeFilter) return false;
      if (q) {
        const mems = getProjectMembersList(p, membersByProj);
        const memHay = mems.map((m) => `${m.student_name} ${m.student_index_no}`).join(' ');
        const hay = `${p.group_name || ''} ${p.student_name} ${p.student_index_no} ${memHay} ${p.title} ${p.programme} ${p.research_area}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projects, membersByProj, cohort, filterMode, degreeFilter, search]);

  const totalStudentsCount = useMemo(
    () => projects.reduce((sum, p) => sum + getProjectMembersList(p, membersByProj).length, 0),
    [projects, membersByProj],
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedId) || filteredProjects[0] || null,
    [projects, selectedId, filteredProjects],
  );

  const activeMembers = useMemo(
    () => (activeProject ? getProjectMembersList(activeProject, membersByProj) : []),
    [activeProject, membersByProj],
  );
  const activeMemberScores = useMemo(
    () => (activeProject ? memberScoresByProj[activeProject.id] || [] : []),
    [activeProject, memberScoresByProj],
  );
  const activeIsGroup = Boolean(activeProject?.is_group || activeMembers.length > 1);
  const activeDisplayLabel = activeProject ? formatProjectDisplayLabel(activeProject, activeMembers) : '';
  const activePeerSummary = useMemo(
    () => (activeProject && activeIsGroup ? computePeerContributionSummary(activeMembers, peerReviewsByProj[activeProject.id] || []) : null),
    [activeProject, activeIsGroup, activeMembers, peerReviewsByProj],
  );
  const activeSchedule = activeProject ? schedulesByProj[activeProject.id] || null : null;

  useEffect(() => {
    if (activeProject) {
      setMetaDraft({
        group_name: activeProject.group_name || '',
        title: activeProject.title || '',
        programme: activeProject.programme || '',
        degree_level: activeProject.degree_level || 'BSc',
        academic_year: activeProject.academic_year || '',
        research_area: activeProject.research_area || '',
        abstract: activeProject.abstract || '',
        ethics_status: activeProject.ethics_status || 'not_required',
        status: activeProject.status || 'active',
        target_defence_date: activeProject.target_defence_date || '',
        rubric_scores: { ...(activeProject.rubric_scores || {}) },
      });
      const existingScores = memberScoresByProj[activeProject.id] || [];
      const map = {};
      for (const m of getProjectMembersList(activeProject, membersByProj)) {
        const idx = String(m.student_index_no || '').toUpperCase();
        const found = existingScores.find((s) => String(s.student_index_no || '').toUpperCase() === idx);
        map[idx] = {
          written_score: found?.written_score ?? '',
          viva_score: found?.viva_score ?? '',
          contribution_adj: found?.contribution_adj ?? 0,
          remarks: found?.remarks ?? '',
        };
      }
      setMemberScoreDrafts(map);
    } else {
      setMetaDraft(null);
      setMemberScoreDrafts({});
    }
  }, [activeProject?.id, membersByProj, memberScoresByProj]);

  const activeMilestones = activeProject ? milestonesByProj[activeProject.id] || [] : [];
  const activeSubs = activeProject ? subsByProj[activeProject.id] || [] : [];
  const activeMeetings = activeProject ? meetingsByProj[activeProject.id] || [] : [];
  const activeMessages = activeProject ? messagesByProj[activeProject.id] || [] : [];
  const activeHealth = activeProject ? cohort.healthById[activeProject.id] || {} : {};

  function selectProject(id) {
    setSelectedId(id);
    setSearchParams(id ? { project: id } : {}, { replace: true });
  }

  async function handleAddSupervisee(e) {
    e.preventDefault();
    const milestones = getMilestonesForDegree(newForm.degree_level);

    if (addMode === 'group') {
      const cleaned = groupMembersDraft
        .map((m) => ({
          index_no: String(m.index_no || '').trim(),
          student_name: String(m.student_name || '').trim(),
          is_leader: Boolean(m.is_leader),
        }))
        .filter((m) => m.index_no);
      if (cleaned.length < 2) {
        toast('Add at least 2 students for a Thesis Group (or switch to Individual Student).', 'error');
        return;
      }
      if (!cleaned.some((m) => m.is_leader)) cleaned[0].is_leader = true;
      setAdding(true);
      try {
        const projId = await rpc('create_thesis_group_project', {
          p_group_name: newForm.group_name.trim() || `Group (${cleaned[0].student_name || cleaned[0].index_no})`,
          p_members: cleaned,
          p_programme: newForm.programme.trim(),
          p_degree_level: newForm.degree_level,
          p_academic_year: newForm.academic_year.trim(),
          p_title: newForm.title.trim() || 'Untitled Research Topic',
          p_research_area: newForm.research_area.trim(),
          p_target_defence_date: newForm.target_defence_date || null,
          p_milestones: milestones,
        });
        toast(`Created thesis group with ${cleaned.length} members!`);
        setAddOpen(false);
        setNewForm((f) => ({ ...f, index_no: '', student_name: '', group_name: '', title: '', research_area: '', target_defence_date: '' }));
        setGroupMembersDraft([
          { index_no: '', student_name: '', is_leader: true },
          { index_no: '', student_name: '', is_leader: false },
          { index_no: '', student_name: '', is_leader: false },
        ]);
        setGroupPasteText('');
        await loadAll();
        if (projId) selectProject(projId);
      } catch (err) {
        toast(
          /does not exist|schema cache|42883/i.test(err.message || '')
            ? 'Run the Group Thesis & Score Sheet SQL in Supabase first (click the SQL button).'
            : (err.message || 'Could not create thesis group.'),
          'error',
        );
      } finally {
        setAdding(false);
      }
      return;
    }

    if (!newForm.index_no.trim() || !newForm.student_name.trim()) {
      toast('Enter both student index number and full name.', 'error');
      return;
    }
    setAdding(true);
    try {
      const projId = await rpc('create_thesis_project', {
        p_index_no: newForm.index_no.trim(),
        p_student_name: newForm.student_name.trim(),
        p_programme: newForm.programme.trim(),
        p_degree_level: newForm.degree_level,
        p_academic_year: newForm.academic_year.trim(),
        p_title: newForm.title.trim() || 'Untitled Research Topic',
        p_research_area: newForm.research_area.trim(),
        p_target_defence_date: newForm.target_defence_date || null,
        p_milestones: milestones,
      });
      toast(`Added ${newForm.student_name.trim()} to Thesis Supervision.`);
      setAddOpen(false);
      setNewForm((f) => ({ ...f, index_no: '', student_name: '', title: '', research_area: '', target_defence_date: '' }));
      await loadAll();
      if (projId) selectProject(projId);
    } catch (err) {
      toast(err.message || 'Could not add supervisee.', 'error');
    } finally {
      setAdding(false);
    }
  }

  async function handleAddMemberToProject(e) {
    e.preventDefault();
    if (!activeProject || !newMemberIdx.trim()) {
      toast('Enter the student index number.', 'error');
      return;
    }
    setAddingMember(true);
    try {
      await rpc('add_thesis_member', {
        p_project_id: activeProject.id,
        p_index_no: newMemberIdx.trim(),
        p_student_name: newMemberName.trim() || newMemberIdx.trim(),
        p_is_leader: false,
      });
      setNewMemberIdx('');
      setNewMemberName('');
      toast('Added group member & notified student.');
      await loadAll();
    } catch (err) {
      toast(
        /does not exist|schema cache|42883/i.test(err.message || '')
          ? 'Run the Group Thesis & Score Sheet SQL in Supabase first (click SQL).'
          : (err.message || 'Could not add group member.'),
        'error',
      );
    } finally {
      setAddingMember(false);
    }
  }

  async function handleRemoveMember(member) {
    if (!member?.id || String(member.id).startsWith('fallback-')) return;
    setRemovingMemberId(member.id);
    try {
      await rpc('remove_thesis_member', { p_member_id: member.id });
      toast(`Removed ${member.student_name} from group.`);
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not remove member.', 'error');
    } finally {
      setRemovingMemberId(null);
    }
  }

  async function handleBulkImport() {
    const rows = parseBulkSuperviseesText(bulkText, bulkDegree, bulkYear);
    if (!rows.length) {
      toast('Paste at least one row: Index No, Student Name, Thesis Title (optional).', 'error');
      return;
    }
    setBulkBusy(true);
    let ok = 0;
    try {
      for (const r of rows) {
        await rpc('create_thesis_project', {
          p_index_no: r.index_no,
          p_student_name: r.student_name,
          p_programme: r.programme,
          p_degree_level: r.degree_level,
          p_academic_year: r.academic_year,
          p_title: r.title,
          p_research_area: '',
          p_target_defence_date: null,
          p_milestones: getMilestonesForDegree(r.degree_level),
        });
        ok += 1;
      }
      toast(`Imported ${ok} supervisee${ok === 1 ? '' : 's'} with full milestone pipelines.`);
      setBulkOpen(false);
      setBulkText('');
      await loadAll();
    } catch (err) {
      toast(`Imported ${ok}/${rows.length}. Error: ${err.message}`, 'error');
      await loadAll();
    } finally {
      setBulkBusy(false);
    }
  }

  async function saveSubmissionReview(sub) {
    const draft = reviewDrafts[sub.id] || {
      status: sub.review_status === 'pending' ? 'revisions_requested' : sub.review_status,
      feedback: sub.supervisor_feedback || '',
    };
    setReviewBusyId(sub.id);
    try {
      await rpc('review_thesis_submission', {
        p_submission_id: sub.id,
        p_review_status: draft.status,
        p_feedback: draft.feedback,
        p_reviewed_file_path: null,
        p_reviewed_file_name: null,
      });
      toast('Feedback saved & student notified!');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not save feedback.', 'error');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleUploadReviewedFile(sub, file) {
    const check = validateThesisUploadFile(file);
    if (!check.ok) {
      toast(check.error, 'error');
      return;
    }
    setReviewedUploadBusyId(sub.id);
    try {
      const storagePath = `${sub.project_id}/${sub.milestone_id}/review/${Date.now()}_${safeFileName(file.name)}`;
      await uploadFile('theses', storagePath, file);
      const draft = reviewDrafts[sub.id] || {
        status: sub.review_status === 'pending' ? 'revisions_requested' : sub.review_status,
        feedback: sub.supervisor_feedback || '',
      };
      await rpc('review_thesis_submission', {
        p_submission_id: sub.id,
        p_review_status: draft.status,
        p_feedback: draft.feedback || `Uploaded reviewed file: ${file.name}`,
        p_reviewed_file_path: storagePath,
        p_reviewed_file_name: file.name,
      });
      toast(`Uploaded reviewed copy (${file.name}) & notified student!`);
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not upload reviewed copy.', 'error');
    } finally {
      setReviewedUploadBusyId(null);
    }
  }

  async function updateMilestoneDueDate(milestoneId, dueDate) {
    try {
      const { error } = await supabase
        .from('thesis_milestones')
        .update({ due_date: dueDate || null, updated_at: new Date().toISOString() })
        .eq('id', milestoneId);
      if (error) throw error;
      setMilestonesByProj((prev) => ({
        ...prev,
        [activeProject.id]: (prev[activeProject.id] || []).map((m) => (m.id === milestoneId ? { ...m, due_date: dueDate || null } : m)),
      }));
      toast('Milestone due date updated.');
    } catch (err) {
      toast(err.message || 'Could not update due date.', 'error');
    }
  }

  async function addCustomMilestone(e) {
    e.preventDefault();
    if (!activeProject || !customMilestoneTitle.trim()) return;
    setAddingMilestone(true);
    try {
      const sortOrder = activeMilestones.length + 1;
      const stageKey = `custom_${Date.now()}`;
      const { error } = await supabase.from('thesis_milestones').insert({
        project_id: activeProject.id,
        stage_key: stageKey,
        title: customMilestoneTitle.trim(),
        sort_order: sortOrder,
      });
      if (error) throw error;
      setCustomMilestoneTitle('');
      toast('Added custom milestone.');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not add milestone.', 'error');
    } finally {
      setAddingMilestone(false);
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
      toast('Message sent & student notified.');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not send message.', 'error');
    } finally {
      setSendingMsg(false);
    }
  }

  async function handleLogMeeting(e) {
    e.preventDefault();
    if (!activeProject || !meetingForm.summary.trim()) {
      toast('Enter a short meeting summary.', 'error');
      return;
    }
    setLoggingMeeting(true);
    try {
      const actionItems = meetingForm.action_items_text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((text) => ({ text, done: false }));
      await rpc('log_thesis_meeting', {
        p_project_id: activeProject.id,
        p_meeting_date: meetingForm.meeting_date ? new Date(meetingForm.meeting_date).toISOString() : new Date().toISOString(),
        p_mode: meetingForm.mode,
        p_summary: meetingForm.summary.trim(),
        p_action_items: actionItems,
        p_next_meeting_date: meetingForm.next_meeting_date || null,
      });
      setMeetingForm({
        meeting_date: new Date().toISOString().slice(0, 16),
        mode: 'in_person',
        summary: '',
        action_items_text: '',
        next_meeting_date: '',
      });
      toast('Supervision meeting logged & student notified.');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not log meeting.', 'error');
    } finally {
      setLoggingMeeting(false);
    }
  }

  async function saveProjectMetaAndRubric() {
    if (!activeProject || !metaDraft) return;
    setSavingMeta(true);
    try {
      const updatePayload = {
        title: metaDraft.title.trim() || 'Untitled Research Topic',
        programme: metaDraft.programme.trim(),
        degree_level: metaDraft.degree_level,
        academic_year: metaDraft.academic_year.trim(),
        research_area: metaDraft.research_area.trim(),
        abstract: metaDraft.abstract.trim(),
        ethics_status: metaDraft.ethics_status,
        status: metaDraft.status,
        target_defence_date: metaDraft.target_defence_date || null,
        rubric_scores: metaDraft.rubric_scores || {},
        updated_at: new Date().toISOString(),
      };
      if (activeIsGroup || (metaDraft.group_name || '').trim()) {
        updatePayload.group_name = (metaDraft.group_name || '').trim();
      }
      const { error } = await supabase
        .from('thesis_projects')
        .update(updatePayload)
        .eq('id', activeProject.id);
      if (error) throw error;

      // Also persist per-student individual scores (viva, adj, remarks) if Group SQL is enabled
      const scoreRows = Object.entries(memberScoreDrafts).map(([student_index_no, sc]) => ({
        student_index_no,
        written_score: sc.written_score === '' ? null : sc.written_score,
        viva_score: sc.viva_score === '' ? null : sc.viva_score,
        contribution_adj: sc.contribution_adj === '' ? 0 : sc.contribution_adj,
        remarks: sc.remarks || '',
      }));
      const hasCustomMemberScores = scoreRows.some(
        (r) => r.written_score !== null || r.viva_score !== null || Number(r.contribution_adj) !== 0 || r.remarks.trim() !== '',
      );
      if (scoreRows.length > 0 && hasCustomMemberScores) {
        await rpc('save_thesis_member_scores', {
          p_project_id: activeProject.id,
          p_scores: scoreRows,
        }).catch((err) => {
          if (!/does not exist|schema cache|42883/i.test(err.message || '')) throw err;
        });
      }

      toast('Supervision record, rubric & individual scores saved.');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not save supervision record.', 'error');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleDeleteProject() {
    if (!deleteTarget) return;
    try {
      const { error } = await supabase.from('thesis_projects').delete().eq('id', deleteTarget.id);
      if (error) throw error;
      toast(`Removed ${deleteTarget.student_name} from Thesis Portal.`);
      setDeleteTarget(null);
      setSelectedId('');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Could not delete supervision record.', 'error');
    }
  }

  function exportAuditDossierPdf() {
    if (!activeProject) return;
    const lines = buildSupervisionDossierLines({
      project: activeProject,
      supervisorName: profile?.full_name || 'Supervisor',
      milestones: activeMilestones,
      submissions: activeSubs,
      meetings: activeMeetings,
      members: activeMembers,
      memberScores: activeMemberScores,
    });
    const blob = buildTypedResponsePdfBlob({
      title: `Supervision Dossier — ${activeDisplayLabel}`,
      studentLine: activeIsGroup
        ? `${activeDisplayLabel} (${activeMembers.length} members) · ${activeProject.degree_level}`
        : `${activeProject.student_name} (${activeProject.student_index_no}) · ${activeProject.degree_level}`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Supervision_Dossier_${safeFileName(activeIsGroup ? activeDisplayLabel : activeProject.student_index_no)}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  async function exportSupervisionRegisterExcel() {
    try {
      const sheets = buildSupervisionRegisterSheets(projects, milestonesByProj, subsByProj, meetingsByProj, Date.now(), membersByProj);
      await downloadWorkbook(`PSCM_Thesis_Supervision_Register_${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
      toast('Downloaded Supervision Register (.xlsx).');
    } catch (err) {
      toast(err.message || 'Could not export Excel register.', 'error');
    }
  }

  if (needsSql) {
    return (
      <>
        <Topbar title="Thesis & Dissertation Supervision" sub="Standalone research supervision hub" />
        <div className="page">
          <div className="card stack" style={{ maxWidth: 740, margin: '24px auto', padding: 28 }}>
            <div className="row" style={{ gap: 12 }}>
              <Icon name="award" size={28} />
              <div>
                <h2 style={{ margin: 0 }}>Activate Thesis Supervision Portal (1-Minute Setup)</h2>
                <div className="small muted">Run the Thesis Portal SQL once in your Supabase SQL Editor to enable private chapter storage, inline PDF/Word annotations, meeting logs, and real-time notifications.</div>
              </div>
            </div>
            <div className="row-wrap" style={{ gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  navigator.clipboard?.writeText(THESIS_PORTAL_SQL);
                  toast('Copied Thesis Portal SQL to clipboard!');
                }}
              >
                Copy Setup SQL
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => downloadText('thesis-portal.sql', THESIS_PORTAL_SQL, 'application/sql')}
              >
                <Icon name="download" size={15} /> Download thesis-portal.sql
              </button>
              <button type="button" className="btn" onClick={loadAll}>
                <Icon name="refresh" size={15} /> I Ran It — Reload Portal
              </button>
            </div>
            <pre className="mono tiny" style={{ maxHeight: 260, overflow: 'auto', padding: 12, background: 'var(--surface-2)', borderRadius: 8, border: '1px solid var(--line)' }}>
              {THESIS_PORTAL_SQL.slice(0, 1800)}
              {'\n-- ... (click Copy Setup SQL or Download for full script)'}
            </pre>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <Topbar
        title="Thesis Studio"
        sub="Academic research supervision & monograph review"
      >
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setAddOpen(true)}>
          <Icon name="plus" size={15} /> Add Supervisee / Group
        </button>
      </Topbar>

      <div className="page stack">
        {/* Architectural Academic Supervision Masthead */}
        <section className="thesis-masthead">
          <div className="thesis-masthead-top">
            <div style={{ flex: 1, minWidth: 260 }}>
              <div className="thesis-masthead-kicker">PSCM Research Supervision · {cohort.totalSupervisees} Active {cohort.totalSupervisees === 1 ? "Monograph" : "Monographs"}</div>
              <h1 className="thesis-masthead-title">Thesis &amp; Dissertation Supervision Studio</h1>
              <p className="thesis-masthead-sub">
                Review chapter manuscripts, pin inline PDF &amp; Word comments, coordinate viva panels, and issue external examiner links from one editorial workspace.
              </p>
            </div>
            <div className="thesis-masthead-actions">
              <button type="button" className="thesis-btn-glass" onClick={() => setConsultOpen(true)}>
                <Icon name="clock" size={14} /> Office Hours
              </button>
              <button type="button" className="thesis-btn-glass" onClick={() => setArchiveOpen(true)}>
                <Icon name="book" size={14} /> Research Archive
              </button>
              <button type="button" className="thesis-btn-ivory" onClick={() => setAddOpen(true)}>
                <Icon name="plus" size={14} /> Add Supervisee
              </button>
            </div>
          </div>

          <div className="thesis-masthead-metrics">
            <button
              type="button"
              className={`thesis-metric-cell ${filterMode === "all" ? "is-active" : ""}`}
              onClick={() => setFilterMode("all")}
            >
              <span className="thesis-metric-label">Supervisees &amp; Groups</span>
              <strong className="thesis-metric-val">
                {cohort.totalSupervisees} <span style={{ fontSize: 13, fontWeight: 500, opacity: 0.7 }}>({totalStudentsCount} students)</span>
              </strong>
              <span className="thesis-metric-hint">Cohort avg progress {cohort.avgProgressPct}%</span>
            </button>
            <button
              type="button"
              className={`thesis-metric-cell ${filterMode === "pending" ? "is-active" : ""}`}
              onClick={() => setFilterMode(filterMode === "pending" ? "all" : "pending")}
            >
              <span className="thesis-metric-label">Awaiting Review</span>
              <strong className="thesis-metric-val" style={{ color: cohort.pendingReviews > 0 ? "#fcd34d" : "#5eead4" }}>
                {cohort.pendingReviews}
              </strong>
              <span className="thesis-metric-hint">{cohort.pendingReviews ? "Click to filter queue" : "Queue cleared"}</span>
            </button>
            <button
              type="button"
              className={`thesis-metric-cell ${filterMode === "silent" ? "is-active" : ""}`}
              onClick={() => setFilterMode(filterMode === "silent" ? "all" : "silent")}
            >
              <span className="thesis-metric-label">Silent 14+ Days</span>
              <strong className="thesis-metric-val" style={{ color: cohort.silentCount > 0 ? "#fca5a5" : "#e2e8f0" }}>
                {cohort.silentCount}
              </strong>
              <span className="thesis-metric-hint">Requires supervisor check-in</span>
            </button>
            <div className="thesis-metric-cell" style={{ cursor: "default" }}>
              <span className="thesis-metric-label">Review Turnaround SLA</span>
              <strong className="thesis-metric-val">{cohort.avgTurnaroundDays !== null ? `${cohort.avgTurnaroundDays}d` : "—"}</strong>
              <span className="thesis-metric-hint">Draft submitted → reviewed</span>
            </div>
            <button
              type="button"
              className={`thesis-metric-cell ${filterMode === "defence" ? "is-active" : ""}`}
              onClick={() => setFilterMode(filterMode === "defence" ? "all" : "defence")}
            >
              <span className="thesis-metric-label">Defence Ready</span>
              <strong className="thesis-metric-val" style={{ color: "#5eead4" }}>{cohort.defenceReady}</strong>
              <span className="thesis-metric-hint">Completed or ≥95% cleared</span>
            </button>
          </div>
        </section>

        {/* Studio Command & Filter Ribbon */}
        <div className="thesis-command-bar">
          <div className="thesis-command-group" style={{ flex: 1, minWidth: 260 }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 210 }}
              placeholder="Search supervisee, index number, group, or dissertation topic…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select className="select" style={{ width: 136 }} value={degreeFilter} onChange={(e) => setDegreeFilter(e.target.value)}>
              <option value="ALL">All Levels</option>
              {DEGREE_LEVELS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div className="thesis-command-group">
            {projects.length > 0 && (
              <>
                <button type="button" className="btn btn-sm" onClick={() => setDefenceOpen(true)}>
                  <Icon name="calendar" size={14} /> Viva Schedule ({Object.keys(schedulesByProj).length})
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setScoreSheetOpen(true)}>
                  <Icon name="award" size={14} /> Score Sheet ({totalStudentsCount})
                </button>
                <button type="button" className="btn btn-sm" onClick={exportSupervisionRegisterExcel}>
                  <Icon name="download" size={14} /> Register .xlsx
                </button>
              </>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setBulkOpen(true)}>
              <Icon name="upload" size={14} /> Bulk Import
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={loadAll} title="Refresh">
              <Icon name="refresh" size={14} />
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSqlModalOpen(true)}>
              SQL
            </button>
          </div>
        </div>

        {loading ? (
          <Loading label="Loading thesis studio…" />
        ) : projects.length === 0 ? (
          <Empty
            icon="award"
            title="No thesis supervisees yet"
            action={
              <div className="row-wrap" style={{ gap: 8, justifyContent: "center" }}>
                <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
                  <Icon name="plus" size={15} /> Add First Supervisee
                </button>
                <button type="button" className="btn" onClick={() => setBulkOpen(true)}>
                  Bulk Paste Supervisee List
                </button>
              </div>
            }
          >
            Add your BSc, MSc, MBA, MPhil, or PhD supervisees here. Even students not enrolled in your regular courses can activate their PSCM E-Class account and submit chapters directly.
          </Empty>
        ) : (
          <div className="thesis-studio-shell">
            {/* Left: Sticky Curatorial Supervisee Directory */}
            <aside className="thesis-directory-rail">
              <div className="thesis-directory-header">
                <span>Supervisee Directory</span>
                <span className="mono">{filteredProjects.length} shown</span>
              </div>
              {filteredProjects.length === 0 ? (
                <div className="card small muted" style={{ padding: 18 }}>No supervisees match the current filter.</div>
              ) : (
                filteredProjects.map((p) => {
                  const h = cohort.healthById[p.id] || {};
                  const selected = activeProject?.id === p.id;
                  const pMembers = getProjectMembersList(p, membersByProj);
                  const isGrp = Boolean(p.is_group || pMembers.length > 1);
                  const sched = schedulesByProj[p.id];
                  const dispName = formatProjectDisplayLabel(p, pMembers);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`thesis-list-item ${selected ? "is-selected" : ""}`}
                      onClick={() => selectProject(p.id)}
                    >
                      <div className="row" style={{ gap: 11, alignItems: "center", width: "100%" }}>
                        <ThesisMonogramAvatar name={dispName} members={pMembers} isGroup={isGrp} size={36} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="between" style={{ gap: 6 }}>
                            <strong className="small" style={{ color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {dispName}
                            </strong>
                            <span className="mono tiny" style={{ color: "var(--teal-700)", fontWeight: 700, flexShrink: 0 }}>
                              {p.degree_level}
                            </span>
                          </div>
                          <div className="mono tiny muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {isGrp
                              ? `${pMembers.length} members · ${pMembers.map((m) => m.student_index_no).slice(0, 2).join(", ")}${pMembers.length > 2 ? ` +${pMembers.length - 2}` : ""}`
                              : p.student_index_no}
                          </div>
                        </div>
                      </div>

                      <div className="tiny" style={{ color: "var(--text-2)", lineHeight: 1.45, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                        {p.title}
                      </div>

                      <div className="thesis-mini-track">
                        <div className="thesis-mini-fill" style={{ width: `${h.progressPct || 0}%` }} />
                      </div>

                      <div className="between tiny" style={{ gap: 6, flexWrap: "wrap", width: "100%" }}>
                        <span className="muted mono">{h.approvedCount || 0}/{h.totalMilestones || 0} cleared · {h.progressPct || 0}%</span>
                        {h.pendingReviewCount > 0 ? (
                          <span className="mono" style={{ fontWeight: 700, color: h.slaLevel === "overdue" ? "var(--red)" : "#b45309" }}>
                            {h.pendingReviewCount} to review{h.oldestPendingDays !== null ? ` (${h.oldestPendingDays}d)` : ""}
                          </span>
                        ) : h.isSilentRisk ? (
                          <span className="mono" style={{ fontWeight: 700, color: "var(--red)" }}>Silent {h.inactiveDays}d</span>
                        ) : sched ? (
                          <span className="mono" style={{ color: "var(--teal-700)", fontWeight: 600 }}>Viva {fmtDate(sched.defence_date)}</span>
                        ) : (
                          <span className="muted">{relative(p.updated_at)}</span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </aside>

            {/* Right: Active Monograph Editorial Workstation */}
            {activeProject && (
              <section className="thesis-monograph-card">
                <div className="thesis-monograph-cover">
                  <div className="thesis-exec-header">
                    <div className="row" style={{ gap: 18, alignItems: "flex-start", flex: 1, minWidth: 260 }}>
                      <ThesisProgressRing pct={activeHealth.progressPct || 0} size={74} label="cleared" />
                      <div className="stack-xs" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                        <div className="thesis-meta-row">
                          <strong className="mono" style={{ color: "var(--teal-700)" }}>{activeProject.degree_level}</strong>
                          <span aria-hidden="true">·</span>
                          <span>{activeProject.programme || "Procurement & Supply Chain"}</span>
                          {activeProject.academic_year && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="mono">{activeProject.academic_year}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>Ethics: <strong>{ETHICS_STATUS_META[activeProject.ethics_status]?.label || activeProject.ethics_status}</strong></span>
                          {!activeIsGroup && !activeProject.student_id && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span style={{ color: "#b45309", fontWeight: 600 }}>Account Pending</span>
                            </>
                          )}
                        </div>
                        <h2 className="thesis-serif" style={{ fontSize: 23, lineHeight: 1.25, color: "var(--text)" }}>
                          {activeProject.title}
                        </h2>
                        <div className="small muted">
                          <strong style={{ color: "var(--text)" }}>{activeDisplayLabel}</strong>
                          {!activeIsGroup && activeProject.student_index_no ? <> (<span className="mono">{activeProject.student_index_no}</span>)</> : null}
                          {" · "}
                          {activeHealth.approvedCount || 0} of {activeHealth.totalMilestones || 0} milestones approved
                          {activeProject.target_defence_date ? ` · Target Defence: ${fmtDate(activeProject.target_defence_date)}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      <button type="button" className="btn btn-sm" onClick={() => setDefenceOpen(true)}>
                        <Icon name="calendar" size={14} /> {activeSchedule ? "Edit Viva" : "Schedule Viva"}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setScoreSheetOpen(true)}>
                        <Icon name="award" size={14} /> Score Sheet
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setExaminerOpen(true)} title="Generate a zero-account External Examiner magic link">
                        <Icon name="shield" size={14} /> External Examiner
                      </button>
                      <button type="button" className="btn btn-sm" onClick={exportAuditDossierPdf}>
                        <Icon name="printer" size={14} /> Dossier PDF
                      </button>
                    </div>
                  </div>

                  {activeIsGroup && activeMembers.length > 0 && (
                    <div className="thesis-team-strip">
                      <span className="tiny muted" style={{ fontWeight: 600 }}>Research Group:</span>
                      {activeMembers.map((m) => (
                        <div key={m.id || m.student_index_no} className="thesis-team-member">
                          <ThesisMonogramAvatar name={m.student_name} size={26} />
                          <div>
                            <span style={{ fontWeight: 600 }}>{m.student_name}</span>
                            <span className="mono tiny muted"> · {m.student_index_no}{m.is_leader ? " · Lead" : ""}{m.student_id ? "" : " · Pending"}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeSchedule && (
                    <ThesisVivaBanner schedule={activeSchedule} onEdit={() => setDefenceOpen(true)} />
                  )}

                  <ThesisChapterJourney
                    milestones={activeMilestones}
                    onSelectStage={(m) => {
                      setDetailTab("chapters");
                      setTimeout(() => {
                        document.getElementById(`hub-stage-${m.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }, 40);
                    }}
                  />
                </div>

                <div className="thesis-monograph-body">
                  <ThesisEditorialTabs
                    value={detailTab}
                    onChange={setDetailTab}
                    tabs={[
                      { id: "chapters", label: "Chapters & Manuscript", count: activeSubs.length },
                      { id: "tasks", label: "Task Board" },
                      { id: "messages", label: "Messages", count: activeMessages.length },
                      { id: "meetings", label: "Meeting Log", count: activeMeetings.length },
                      { id: "rubric", label: "Rubric, Team & Scores" },
                    ]}
                  />

                                {/* TAB: SHARED KANBAN TASK BOARD */}
                {detailTab === 'tasks' && (
                  <Suspense fallback={<Loading label="Loading research task board…" />}>
                    <ThesisKanbanPanel project={activeProject} members={activeMembers} currentUserId={session?.user?.id || profile?.id} />
                  </Suspense>
                )}

                {/* TAB 1: CHAPTERS & SUBMISSIONS — Editorial Milestone Rail */}
                {detailTab === 'chapters' && (
                  <div className="thesis-timeline">
                    {activeMilestones.map((m, idx) => {
                      const mSubs = activeSubs.filter((s) => s.milestone_id === m.id);
                      const st = MILESTONE_STATUS_META[m.status] || MILESTONE_STATUS_META.not_started;
                      const nodeCls = thesisStageNodeState(m.status);
                      const isDone = m.status === 'approved';
                      return (
                        <div key={m.id} id={`hub-stage-${m.id}`} className="thesis-stage-card">
                          <span className={`thesis-stage-node ${nodeCls}`} aria-hidden="true">
                            {isDone ? <Icon name="check" size={13} /> : String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
                            <div className="stack-xs" style={{ gap: 2 }}>
                              <div className="thesis-meta-row">
                                <span className="mono tiny">Stage {String(idx + 1).padStart(2, '0')}</span>
                                <span aria-hidden="true">·</span>
                                <span className="tiny mono" style={{ color: st.color, fontWeight: 700 }}>{st.label}</span>
                              </div>
                              <h3 className="thesis-stage-title">{m.title}</h3>
                            </div>
                            <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                              {mSubs.length >= 2 && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setDiffTarget({ milestone: m, subs: mSubs })}
                                  title="Compare revisions word-by-word between drafts"
                                >
                                  <Icon name="layers" size={13} /> Compare v1→v{mSubs.length}
                                </button>
                              )}
                              <span className="tiny muted">Due:</span>
                              <input
                                type="date"
                                className="input"
                                style={{ minHeight: 30, padding: '2px 8px', fontSize: 12, width: 142 }}
                                value={m.due_date || ''}
                                onChange={(e) => updateMilestoneDueDate(m.id, e.target.value)}
                              />
                            </div>
                          </div>

                          {mSubs.length === 0 ? (
                            <div className="tiny muted">No draft uploaded for this milestone yet.</div>
                          ) : (
                            <div className="thesis-draft-list">
                              {mSubs.map((sub) => {
                                const fileKind = detectThesisFileKind(sub.file_name, sub.mime_type);
                                const anns = Array.isArray(sub.annotations) ? sub.annotations : [];
                                const unresolved = anns.filter((a) => !a.studentResolved).length;
                                const draft = reviewDrafts[sub.id] || {
                                  status: sub.review_status === 'pending' ? 'revisions_requested' : sub.review_status,
                                  feedback: sub.supervisor_feedback || '',
                                };
                                return (
                                  <div key={sub.id} className="thesis-draft-row">
                                    <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                                      <div className="row-wrap" style={{ gap: 8 }}>
                                        <span className="badge badge-blue mono">v{sub.version_no}</span>
                                        <strong className="small">{sub.file_name}</strong>
                                        <span className="tiny muted">{sub.uploaded_by_name ? `by ${sub.uploaded_by_name} · ` : ''}{fmtBytes(sub.file_size)} · {fmtDateTime(sub.submitted_at)}{sub.ai_declaration?.label ? ` · AI Disclosure: ${sub.ai_declaration.label}` : ''}</span>
                                      </div>
                                      <div className="row-wrap" style={{ gap: 6 }}>
                                        {(fileKind === 'pdf' || fileKind === 'docx') && (
                                          <>
                                            <button
                                              type="button"
                                              className="btn btn-sm btn-primary"
                                              onClick={() => setAnnotatorSub({ sub, milestone: m, kind: fileKind })}
                                            >
                                              <Icon name="edit" size={14} /> {fileKind === 'pdf' ? 'Annotate PDF' : 'Annotate Word'}
                                              {anns.length > 0 ? ` (${anns.length}${unresolved ? ` · ${unresolved} open` : ' ✓'})` : ''}
                                            </button>
                                            <button
                                              type="button"
                                              className="btn btn-sm"
                                              onClick={() => setSimilarityTarget({ sub, milestone: m })}
                                              title="Scan this draft against all cohort & past theses for overlapping passages"
                                            >
                                              <Icon name="search" size={13} /> Similarity
                                            </button>
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          onClick={() => openStoredFile('theses', sub.file_path).catch((e) => toast(e.message, 'error'))}
                                        >
                                          <Icon name="download" size={14} /> Download
                                        </button>
                                      </div>
                                    </div>

                                    {sub.student_note && (
                                      <div className="tiny" style={{ padding: '6px 10px', borderRadius: 6, background: 'var(--surface-2)' }}>
                                        <strong>Student Note:</strong> {sub.student_note}
                                      </div>
                                    )}

                                    {/* Supervisor review controls */}
                                    <div className="stack-sm" style={{ gap: 8, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
                                      <div className="row-wrap" style={{ gap: 8 }}>
                                        <select
                                          className="select"
                                          style={{ width: 195, minHeight: 34, fontSize: 13 }}
                                          value={draft.status}
                                          onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [sub.id]: { ...draft, status: e.target.value } }))}
                                        >
                                          <option value="under_review">Under Review</option>
                                          <option value="revisions_requested">Revisions Requested</option>
                                          <option value="approved">Approved ✓</option>
                                        </select>
                                        <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                                          <Icon name="upload" size={14} /> {reviewedUploadBusyId === sub.id ? 'Uploading…' : 'Upload Track-Changes File'}
                                          <input
                                            type="file"
                                            accept=".pdf,.doc,.docx,.xlsx,.pptx,.zip"
                                            style={{ display: 'none' }}
                                            disabled={reviewedUploadBusyId === sub.id}
                                            onChange={(e) => {
                                              const f = e.target.files?.[0];
                                              e.target.value = '';
                                              if (f) handleUploadReviewedFile(sub, f);
                                            }}
                                          />
                                        </label>
                                        {sub.reviewed_file_path && (
                                          <button
                                            type="button"
                                            className="btn btn-sm btn-ghost"
                                            onClick={() => openStoredFile('theses', sub.reviewed_file_path).catch((e) => toast(e.message, 'error'))}
                                          >
                                            Reviewed Copy: {sub.reviewed_file_name || 'Download'}
                                          </button>
                                        )}
                                      </div>
                                      <textarea
                                        className="textarea"
                                        rows={2}
                                        placeholder="Write overall supervisor feedback for this chapter version…"
                                        value={draft.feedback}
                                        onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [sub.id]: { ...draft, feedback: e.target.value } }))}
                                      />
                                      <div className="between" style={{ gap: 8 }}>
                                        <span className="tiny muted">
                                          {sub.reviewed_at ? `Last reviewed ${fmtDateTime(sub.reviewed_at)}` : 'Awaiting supervisor review'}
                                        </span>
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-primary"
                                          disabled={reviewBusyId === sub.id}
                                          onClick={() => saveSubmissionReview(sub)}
                                        >
                                          {reviewBusyId === sub.id ? 'Saving…' : 'Save Review & Notify Student'}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <form onSubmit={addCustomMilestone} className="row" style={{ gap: 8 }}>
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        placeholder="Add custom milestone (e.g., Turnitin Similarity Check, Pilot Survey)…"
                        value={customMilestoneTitle}
                        onChange={(e) => setCustomMilestoneTitle(e.target.value)}
                      />
                      <button type="button" className="btn btn-sm" disabled={addingMilestone || !customMilestoneTitle.trim()} onClick={addCustomMilestone}>
                        + Add Stage
                      </button>
                    </form>
                  </div>
                )}

                {/* TAB 2: MESSAGES */}
                {detailTab === 'messages' && (
                  <div className="stack-sm">
                    <div className="stack-sm" style={{ maxHeight: 380, overflowY: 'auto', padding: 8, background: 'var(--surface-2)', borderRadius: 10 }}>
                      {activeMessages.length === 0 ? (
                        <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>
                          No messages yet. Send a note to {activeProject.student_name} — they receive an instant notification.
                        </div>
                      ) : (
                        activeMessages.map((m) => {
                          const mine = m.sender_role === 'lecturer';
                          return (
                            <div
                              key={m.id}
                              className="card stack-sm"
                              style={{
                                padding: '10px 14px',
                                maxWidth: '86%',
                                alignSelf: mine ? 'flex-end' : 'flex-start',
                                borderColor: mine ? 'var(--teal)' : 'var(--line)',
                              }}
                            >
                              <div className="between tiny muted" style={{ gap: 12 }}>
                                <strong>{m.sender_name}</strong>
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
                        placeholder={`Message ${activeProject.student_name}…`}
                        value={msgText}
                        onChange={(e) => setMsgText(e.target.value)}
                      />
                      <button type="submit" className="btn btn-primary" disabled={sendingMsg || !msgText.trim()}>
                        {sendingMsg ? 'Sending…' : 'Send & Notify'}
                      </button>
                    </form>
                  </div>
                )}

                {/* TAB 3: MEETING LOG */}
                {detailTab === 'meetings' && (
                  <div className="stack">
                    <form onSubmit={handleLogMeeting} className="card-soft stack-sm" style={{ padding: 14 }}>
                      <strong className="small">Log New Supervision Meeting</strong>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <input
                          type="datetime-local"
                          className="input"
                          style={{ width: 210 }}
                          value={meetingForm.meeting_date}
                          onChange={(e) => setMeetingForm((f) => ({ ...f, meeting_date: e.target.value }))}
                        />
                        <select
                          className="select"
                          style={{ width: 150 }}
                          value={meetingForm.mode}
                          onChange={(e) => setMeetingForm((f) => ({ ...f, mode: e.target.value }))}
                        >
                          <option value="in_person">In-Person Office</option>
                          <option value="online">Online (Zoom/Meet)</option>
                          <option value="phone">Phone Call</option>
                        </select>
                        <div className="row" style={{ gap: 6 }}>
                          <span className="tiny muted">Next Meeting:</span>
                          <input
                            type="date"
                            className="input"
                            style={{ width: 150 }}
                            value={meetingForm.next_meeting_date}
                            onChange={(e) => setMeetingForm((f) => ({ ...f, next_meeting_date: e.target.value }))}
                          />
                        </div>
                      </div>
                      <textarea
                        className="textarea"
                        rows={2}
                        placeholder="Discussion summary (what was reviewed, methodological decisions)…"
                        value={meetingForm.summary}
                        onChange={(e) => setMeetingForm((f) => ({ ...f, summary: e.target.value }))}
                      />
                      <textarea
                        className="textarea"
                        rows={2}
                        placeholder="Agreed student action items (one per line)…"
                        value={meetingForm.action_items_text}
                        onChange={(e) => setMeetingForm((f) => ({ ...f, action_items_text: e.target.value }))}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button type="submit" className="btn btn-sm btn-primary" disabled={loggingMeeting}>
                          {loggingMeeting ? 'Saving…' : 'Log Meeting & Notify Student'}
                        </button>
                      </div>
                    </form>

                    {activeMeetings.length === 0 ? (
                      <div className="small muted">No supervision meetings logged yet.</div>
                    ) : (
                      activeMeetings.map((mt) => (
                        <div key={mt.id} className="card stack-sm" style={{ padding: 14 }}>
                          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                            <div className="row-wrap" style={{ gap: 8 }}>
                              <strong className="small">{fmtDateTime(mt.meeting_date)}</strong>
                              <span className="badge badge-blue">{mt.mode === 'in_person' ? 'In-Person' : mt.mode === 'online' ? 'Online' : 'Phone'}</span>
                              {mt.next_meeting_date && <span className="tiny muted">Next: {fmtDate(mt.next_meeting_date)}</span>}
                            </div>
                            {(() => {
                              const acks = Array.isArray(mt.acknowledged_by) ? mt.acknowledged_by : [];
                              if (activeIsGroup) {
                                return acks.length > 0 ? (
                                  <span className="badge badge-teal" title={acks.map((a) => a.name || a.index_no).join(', ')}>
                                    Acknowledged: {acks.length}/{activeMembers.length} ({acks.map((a) => (a.name || a.index_no).split(' ')[0]).join(', ')})
                                  </span>
                                ) : (
                                  <span className="badge badge-amber">Awaiting Group Ack (0/{activeMembers.length})</span>
                                );
                              }
                              return mt.student_acknowledged_at ? (
                                <span className="badge badge-teal">Student Acknowledged ✓</span>
                              ) : (
                                <span className="badge badge-amber">Awaiting Student Ack</span>
                              );
                            })()}
                          </div>
                          <div className="small pre">{mt.summary}</div>
                          {Array.isArray(mt.action_items) && mt.action_items.length > 0 && (
                            <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                              {mt.action_items.map((it, i) => (
                                <li key={i}>{typeof it === 'string' ? it : it.text}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* TAB 4: RUBRIC & PROJECT DETAILS */}
                {detailTab === 'rubric' && metaDraft && (() => {
                  const rub = computeThesisRubricTotal(metaDraft.rubric_scores);
                  return (
                    <div className="stack">
                      {/* Group Members Manager (works for Groups AND lets you convert a solo project into a Group) */}
                      <div className="card-soft stack-sm" style={{ padding: 14 }}>
                        <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <strong className="small">
                            {activeIsGroup ? `Research Group Members (${activeMembers.length})` : 'Supervisee & Group Members'}
                          </strong>
                          <span className="tiny muted">Add a second student anytime to convert into a shared Thesis Group</span>
                        </div>
                        <div className="stack-sm" style={{ gap: 6 }}>
                          {activeMembers.map((m) => (
                            <div key={m.id || m.student_index_no} className="between card" style={{ padding: '8px 12px', gap: 8 }}>
                              <div className="row-wrap" style={{ gap: 8 }}>
                                <strong className="small">{m.student_name}</strong>
                                <span className="mono tiny muted">{m.student_index_no}</span>
                                {m.is_leader && <span className="badge badge-teal" style={{ fontSize: 10 }}>Lead</span>}
                                <span className={`badge ${m.student_id ? 'badge-blue' : 'badge-amber'}`} style={{ fontSize: 10 }}>
                                  {m.student_id ? 'Activated' : 'Not Activated Yet'}
                                </span>
                              </div>
                              {activeMembers.length > 1 && !String(m.id || '').startsWith('fallback-') && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  style={{ color: 'var(--red)' }}
                                  disabled={removingMemberId === m.id}
                                  onClick={() => handleRemoveMember(m)}
                                >
                                  <Icon name="trash" size={13} /> Remove
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                        <form onSubmit={handleAddMemberToProject} className="row-wrap" style={{ gap: 8 }}>
                          <input
                            className="input mono"
                            style={{ width: 165, minHeight: 34, fontSize: 13 }}
                            placeholder="Add Index No."
                            value={newMemberIdx}
                            onChange={(e) => setNewMemberIdx(e.target.value)}
                          />
                          <input
                            className="input"
                            style={{ flex: 1, minWidth: 180, minHeight: 34, fontSize: 13 }}
                            placeholder="Student Full Name"
                            value={newMemberName}
                            onChange={(e) => setNewMemberName(e.target.value)}
                          />
                          <button type="submit" className="btn btn-sm" disabled={addingMember || !newMemberIdx.trim()}>
                            <Icon name="plus" size={14} /> {addingMember ? 'Adding…' : 'Add Member'}
                          </button>
                        </form>
                      </div>

                      <div className="card-soft stack-sm" style={{ padding: 14 }}>
                        <strong className="small">Thesis Metadata & Clearance</strong>
                        {activeIsGroup && (
                          <input
                            className="input"
                            placeholder="Group Name (e.g., BSc Group 1)"
                            value={metaDraft.group_name || ''}
                            onChange={(e) => setMetaDraft((d) => ({ ...d, group_name: e.target.value }))}
                          />
                        )}
                        <input
                          className="input"
                          placeholder="Approved Thesis / Dissertation Title"
                          value={metaDraft.title}
                          onChange={(e) => setMetaDraft((d) => ({ ...d, title: e.target.value }))}
                        />
                        <div className="row-wrap" style={{ gap: 8 }}>
                          <input
                            className="input"
                            style={{ flex: 1, minWidth: 180 }}
                            placeholder="Programme"
                            value={metaDraft.programme}
                            onChange={(e) => setMetaDraft((d) => ({ ...d, programme: e.target.value }))}
                          />
                          <select className="select" style={{ width: 110 }} value={metaDraft.degree_level} onChange={(e) => setMetaDraft((d) => ({ ...d, degree_level: e.target.value }))}>
                            {DEGREE_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
                          </select>
                          <select className="select" style={{ width: 170 }} value={metaDraft.ethics_status} onChange={(e) => setMetaDraft((d) => ({ ...d, ethics_status: e.target.value }))}>
                            {Object.entries(ETHICS_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                          </select>
                          <select className="select" style={{ width: 180 }} value={metaDraft.status} onChange={(e) => setMetaDraft((d) => ({ ...d, status: e.target.value }))}>
                            {Object.entries(PROJECT_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                          </select>
                          <input
                            type="date"
                            className="input"
                            style={{ width: 155 }}
                            value={metaDraft.target_defence_date || ''}
                            onChange={(e) => setMetaDraft((d) => ({ ...d, target_defence_date: e.target.value }))}
                            title="Target Defence Date"
                          />
                        </div>
                        <textarea
                          className="textarea"
                          rows={2}
                          placeholder="Abstract / Research Focus Notes…"
                          value={metaDraft.abstract}
                          onChange={(e) => setMetaDraft((d) => ({ ...d, abstract: e.target.value }))}
                        />
                      </div>

                      <div className="card-soft stack-sm" style={{ padding: 14 }}>
                        <div className="between">
                          <strong className="small">Thesis Readiness & Defence Rubric</strong>
                          <span className="badge badge-teal mono">{rub.earned} / {rub.maxTotal} ({rub.gradeBand})</span>
                        </div>
                        <div className="stack-sm">
                          {THESIS_RUBRIC_CRITERIA.map((c) => (
                            <div key={c.id} className="between" style={{ gap: 12, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                              <div>
                                <div className="small" style={{ fontWeight: 600 }}>{c.label}</div>
                                <div className="tiny muted">{c.hint}</div>
                              </div>
                              <div className="row" style={{ gap: 6 }}>
                                <input
                                  type="number"
                                  min={0}
                                  max={c.max}
                                  step={0.5}
                                  className="input mono"
                                  style={{ width: 74, textAlign: 'right' }}
                                  value={metaDraft.rubric_scores?.[c.id] ?? ''}
                                  onChange={(e) =>
                                    setMetaDraft((d) => ({
                                      ...d,
                                      rubric_scores: { ...(d.rubric_scores || {}), [c.id]: e.target.value },
                                    }))
                                  }
                                />
                                <span className="mono tiny muted">/ {c.max}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Confidential Peer Contribution Summary (Group Theses) */}
                      {activeIsGroup && activePeerSummary && (
                        <div className="card-soft stack-sm" style={{ padding: 14 }}>
                          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                            <div>
                              <strong className="small">Confidential Peer Contribution Evaluation</strong>
                              <div className="tiny muted">
                                {activePeerSummary.respondedCount} of {activePeerSummary.totalMembers} teammates submitted confidential ratings
                                {activePeerSummary.groupMean !== null ? ` · Group Mean: ${activePeerSummary.groupMean}/5` : ''}
                                {activePeerSummary.freeRiderCount > 0 ? ` · ${activePeerSummary.freeRiderCount} member flagged for low contribution` : ''}
                              </div>
                            </div>
                            {activePeerSummary.respondedCount > 0 && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setMemberScoreDrafts((prev) => {
                                    const next = { ...prev };
                                    for (const pm of activePeerSummary.members) {
                                      if (pm.overallAvg === null) continue;
                                      const k = String(pm.student_index_no || '').toUpperCase();
                                      const cur = next[k] || { written_score: '', viva_score: '', contribution_adj: 0, remarks: '' };
                                      next[k] = { ...cur, contribution_adj: pm.suggestedAdj };
                                    }
                                    return next;
                                  });
                                  toast('Applied suggested peer contribution adjustments below. Click Save to persist.');
                                }}
                              >
                                <Icon name="users" size={13} /> Apply Peer Adjustments
                              </button>
                            )}
                          </div>
                          {activePeerSummary.respondedCount === 0 ? (
                            <div className="tiny muted">
                              No teammates have submitted their confidential peer check yet. Students can complete it under their <strong>Peer Check</strong> tab.
                            </div>
                          ) : (
                            <div style={{ overflowX: 'auto' }}>
                              <table className="table" style={{ width: '100%', fontSize: 12.5 }}>
                                <thead>
                                  <tr>
                                    <th style={{ textAlign: 'left', padding: '6px' }}>Member</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Research</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Writing</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Reliability</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Teamwork</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Overall</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Factor</th>
                                    <th style={{ textAlign: 'right', padding: '6px' }}>Suggested Adj.</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {activePeerSummary.members.map((pm) => (
                                    <tr key={pm.student_index_no} style={{ borderTop: '1px solid var(--line)' }}>
                                      <td style={{ padding: '6px' }}>
                                        <div style={{ fontWeight: 600 }}>
                                          {pm.student_name}{' '}
                                          {pm.isFreeRiderFlag && <span className="mono tiny" style={{ color: 'var(--red)', fontWeight: 700 }}>▲ FLAG</span>}
                                        </div>
                                        <div className="mono tiny muted">{pm.student_index_no}</div>
                                        {pm.comments.length > 0 && (
                                          <div className="tiny muted" style={{ marginTop: 2, fontStyle: 'italic' }}>
                                            “{pm.comments.join('” · “')}”
                                          </div>
                                        )}
                                      </td>
                                      <td style={{ padding: '6px', textAlign: 'right' }} className="mono">{pm.researchAvg ?? '—'}</td>
                                      <td style={{ padding: '6px', textAlign: 'right' }} className="mono">{pm.writingAvg ?? '—'}</td>
                                      <td style={{ padding: '6px', textAlign: 'right' }} className="mono">{pm.reliabilityAvg ?? '—'}</td>
                                      <td style={{ padding: '6px', textAlign: 'right' }} className="mono">{pm.teamworkAvg ?? '—'}</td>
                                      <td style={{ padding: '6px', textAlign: 'right', fontWeight: 700, color: pm.isFreeRiderFlag ? 'var(--red)' : 'var(--teal-700)' }} className="mono">
                                        {pm.overallAvg !== null ? `${pm.overallAvg}/5` : '—'}
                                      </td>
                                      <td style={{ padding: '6px', textAlign: 'right' }} className="mono">{pm.factor}x</td>
                                      <td style={{ padding: '6px', textAlign: 'right', fontWeight: 700, color: pm.suggestedAdj < 0 ? 'var(--red)' : pm.suggestedAdj > 0 ? 'var(--teal-700)' : 'var(--muted)' }} className="mono">
                                        {pm.suggestedAdj > 0 ? `+${pm.suggestedAdj}` : pm.suggestedAdj}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Per-Student Individual Viva & Final Score Breakdown */}
                      <div className="card-soft stack-sm" style={{ padding: 14 }}>
                        <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <div>
                            <strong className="small">Individual Student Score Breakdown (Viva & Contribution)</strong>
                            <div className="tiny muted">
                              Written Report (/{WRITTEN_RUBRIC_MAX}) inherits from the first 5 rubric criteria above. Enter each member’s Individual Viva (/{VIVA_RUBRIC_MAX}) & optional adjustment below.
                            </div>
                          </div>
                          <button type="button" className="btn btn-sm" onClick={() => setScoreSheetOpen(true)}>
                            <Icon name="download" size={14} /> Full Cohort Score Sheet
                          </button>
                        </div>
                        <div style={{ overflowX: 'auto' }}>
                          <table className="table" style={{ width: '100%', fontSize: 12.5 }}>
                            <thead>
                              <tr>
                                <th style={{ textAlign: 'left', padding: '6px' }}>Student</th>
                                <th style={{ textAlign: 'right', padding: '6px' }}>Written /{WRITTEN_RUBRIC_MAX}</th>
                                <th style={{ textAlign: 'right', padding: '6px' }}>Viva /{VIVA_RUBRIC_MAX}</th>
                                <th style={{ textAlign: 'right', padding: '6px' }}>Adj.</th>
                                <th style={{ textAlign: 'right', padding: '6px' }}>Final /100</th>
                                <th style={{ textAlign: 'left', padding: '6px' }}>Private Examiner Remark</th>
                              </tr>
                            </thead>
                            <tbody>
                              {activeMembers.map((m) => {
                                const idxKey = String(m.student_index_no || '').toUpperCase();
                                const sc = memberScoreDrafts[idxKey] || { written_score: '', viva_score: '', contribution_adj: 0, remarks: '' };
                                const previewProj = { ...activeProject, rubric_scores: metaDraft.rubric_scores || {} };
                                const calc = computeStudentThesisScore(previewProj, sc);
                                return (
                                  <tr key={idxKey} style={{ borderTop: '1px solid var(--line)' }}>
                                    <td style={{ padding: '6px' }}>
                                      <div style={{ fontWeight: 600 }}>{m.student_name}</div>
                                      <div className="mono tiny muted">{m.student_index_no}{m.is_leader && activeIsGroup ? ' · Lead' : ''}</div>
                                    </td>
                                    <td style={{ padding: '6px', textAlign: 'right' }}>
                                      <input
                                        type="number"
                                        min={0}
                                        max={WRITTEN_RUBRIC_MAX}
                                        step={0.5}
                                        className="input mono"
                                        style={{ width: 64, minHeight: 30, padding: '2px 6px', textAlign: 'right', fontSize: 12 }}
                                        placeholder={calc.written !== null && !calc.isIndividualWrittenOverride ? String(calc.written) : '—'}
                                        value={sc.written_score}
                                        onChange={(e) => setMemberScoreDrafts((prev) => ({ ...prev, [idxKey]: { ...sc, written_score: e.target.value } }))}
                                      />
                                    </td>
                                    <td style={{ padding: '6px', textAlign: 'right' }}>
                                      <input
                                        type="number"
                                        min={0}
                                        max={VIVA_RUBRIC_MAX}
                                        step={0.5}
                                        className="input mono"
                                        style={{ width: 58, minHeight: 30, padding: '2px 6px', textAlign: 'right', fontSize: 12 }}
                                        placeholder={calc.viva !== null && !calc.isIndividualVivaOverride ? String(calc.viva) : '—'}
                                        value={sc.viva_score}
                                        onChange={(e) => setMemberScoreDrafts((prev) => ({ ...prev, [idxKey]: { ...sc, viva_score: e.target.value } }))}
                                      />
                                    </td>
                                    <td style={{ padding: '6px', textAlign: 'right' }}>
                                      <input
                                        type="number"
                                        min={-20}
                                        max={20}
                                        step={0.5}
                                        className="input mono"
                                        style={{ width: 56, minHeight: 30, padding: '2px 6px', textAlign: 'right', fontSize: 12 }}
                                        value={sc.contribution_adj}
                                        onChange={(e) => setMemberScoreDrafts((prev) => ({ ...prev, [idxKey]: { ...sc, contribution_adj: e.target.value } }))}
                                      />
                                    </td>
                                    <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                      <strong className="mono" style={{ color: calc.finalScore !== null ? 'var(--teal)' : 'var(--muted)' }}>
                                        {calc.finalScore !== null ? `${calc.finalScore} (${calc.grade})` : '—'}
                                      </strong>
                                    </td>
                                    <td style={{ padding: '6px', minWidth: 160 }}>
                                      <input
                                        className="input"
                                        style={{ width: '100%', minHeight: 30, padding: '2px 8px', fontSize: 12 }}
                                        placeholder="Oral defence / contribution remark…"
                                        value={sc.remarks}
                                        onChange={(e) => setMemberScoreDrafts((prev) => ({ ...prev, [idxKey]: { ...sc, remarks: e.target.value } }))}
                                      />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div className="between">
                        <button type="button" className="btn btn-sm" style={{ color: 'var(--red)' }} onClick={() => setDeleteTarget(activeProject)}>
                          <Icon name="trash" size={14} /> {activeIsGroup ? 'Remove Group' : 'Remove Supervisee'}
                        </button>
                        <button type="button" className="btn btn-primary" disabled={savingMeta} onClick={saveProjectMetaAndRubric}>
                          {savingMeta ? 'Saving…' : 'Save Details, Rubric & Scores'}
                        </button>
                      </div>
                    </div>
                  );
                })()}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Add Supervisee or Group Modal */}
      {addOpen && (
        <Modal
          title={addMode === 'group' ? 'Add Undergraduate / Research Thesis Group' : 'Add Thesis Supervisee'}
          wide={addMode === 'group'}
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setAddOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={adding} onClick={handleAddSupervisee}>
                {adding ? 'Creating…' : addMode === 'group' ? 'Create Group Workspace' : 'Create Supervision Workspace'}
              </button>
            </>
          }
        >
          <form onSubmit={handleAddSupervisee} className="stack-sm">
            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className={`btn btn-sm ${addMode === 'individual' ? 'btn-primary' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setAddMode('individual')}
              >
                Individual Student (MSc / PhD / Solo)
              </button>
              <button
                type="button"
                className={`btn btn-sm ${addMode === 'group' ? 'btn-primary' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setAddMode('group')}
              >
                Undergraduate Thesis Group (2+ Students)
              </button>
            </div>

            <div className="notice notice-info tiny">
              {addMode === 'group'
                ? 'All group members share one workspace, see your inline PDF/Word comments, receive instant notifications, and get individual Viva & Final scores on the Score Sheet.'
                : 'Students are automatically added to your portal roster so even non-course supervisees can activate their account with their Index Number.'}
            </div>

            {addMode === 'individual' ? (
              <div className="row-wrap" style={{ gap: 8 }}>
                <input className="input mono" style={{ flex: 1 }} placeholder="Student Index No. *" value={newForm.index_no} onChange={(e) => setNewForm((f) => ({ ...f, index_no: e.target.value }))} required />
                <input className="input" style={{ flex: 1.5 }} placeholder="Student Full Name *" value={newForm.student_name} onChange={(e) => setNewForm((f) => ({ ...f, student_name: e.target.value }))} required />
              </div>
            ) : (
              <div className="stack-sm">
                <input
                  className="input"
                  placeholder="Group Name (e.g., BSc PSCM Group 1)"
                  value={newForm.group_name}
                  onChange={(e) => setNewForm((f) => ({ ...f, group_name: e.target.value }))}
                />
                <div className="card-soft stack-sm" style={{ padding: 10 }}>
                  <div className="between">
                    <strong className="tiny">Group Members (Index No. & Full Name)</strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setGroupMembersDraft((prev) => [...prev, { index_no: '', student_name: '', is_leader: false }])}
                    >
                      <Icon name="plus" size={13} /> Add Row
                    </button>
                  </div>
                  {groupMembersDraft.map((m, idx) => (
                    <div key={idx} className="row" style={{ gap: 6, alignItems: 'center' }}>
                      <input
                        type="radio"
                        name="group_lead"
                        checked={Boolean(m.is_leader)}
                        title="Group Leader"
                        onChange={() => setGroupMembersDraft((prev) => prev.map((x, i) => ({ ...x, is_leader: i === idx })))}
                      />
                      <input
                        className="input mono"
                        style={{ flex: 1, minHeight: 34, fontSize: 13 }}
                        placeholder={`Member ${idx + 1} Index No.`}
                        value={m.index_no}
                        onChange={(e) => setGroupMembersDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, index_no: e.target.value } : x)))}
                      />
                      <input
                        className="input"
                        style={{ flex: 1.5, minHeight: 34, fontSize: 13 }}
                        placeholder="Full Name"
                        value={m.student_name}
                        onChange={(e) => setGroupMembersDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, student_name: e.target.value } : x)))}
                      />
                      {groupMembersDraft.length > 2 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ color: 'var(--red)', padding: '4px 8px' }}
                          onClick={() => setGroupMembersDraft((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="row" style={{ gap: 6, marginTop: 4 }}>
                    <input
                      className="input mono"
                      style={{ flex: 1, minHeight: 32, fontSize: 12 }}
                      placeholder="Quick paste from Excel: PSCM/22/01, Ama Mensah (one per line via box below? Or click Paste)"
                      value={groupPasteText}
                      onChange={(e) => setGroupPasteText(e.target.value)}
                      onPaste={(e) => {
                        const pasted = e.clipboardData?.getData('text') || '';
                        if (pasted.includes('\n')) {
                          e.preventDefault();
                          const parsed = parseGroupMembersText(pasted);
                          if (parsed.length) {
                            setGroupMembersDraft(parsed);
                            setGroupPasteText('');
                            toast(`Loaded ${parsed.length} group members from clipboard.`);
                          }
                        }
                      }}
                    />
                    {groupPasteText.trim() && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          const parsed = parseGroupMembersText(groupPasteText);
                          if (parsed.length) {
                            setGroupMembersDraft(parsed);
                            setGroupPasteText('');
                          }
                        }}
                      >
                        Apply
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            <input className="input" placeholder="Working Thesis / Dissertation Title" value={newForm.title} onChange={(e) => setNewForm((f) => ({ ...f, title: e.target.value }))} />
            <div className="row-wrap" style={{ gap: 8 }}>
              <select className="select" style={{ width: 120 }} value={newForm.degree_level} onChange={(e) => setNewForm((f) => ({ ...f, degree_level: e.target.value }))}>
                {DEGREE_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
              <input className="input" style={{ flex: 1 }} placeholder="Programme" value={newForm.programme} onChange={(e) => setNewForm((f) => ({ ...f, programme: e.target.value }))} />
              <input className="input" style={{ width: 120 }} placeholder="Acad. Year" value={newForm.academic_year} onChange={(e) => setNewForm((f) => ({ ...f, academic_year: e.target.value }))} />
            </div>
            <div className="row-wrap" style={{ gap: 8 }}>
              <input className="input" style={{ flex: 1 }} placeholder="Research Area (e.g., Green Procurement, AI in SCM)" value={newForm.research_area} onChange={(e) => setNewForm((f) => ({ ...f, research_area: e.target.value }))} />
              <input type="date" className="input" style={{ width: 165 }} value={newForm.target_defence_date} onChange={(e) => setNewForm((f) => ({ ...f, target_defence_date: e.target.value }))} title="Target Defence Date" />
            </div>
            <div className="tiny muted">
              Milestone pipeline ({getMilestonesForDegree(newForm.degree_level).length} stages) will be pre-populated automatically for <strong>{newForm.degree_level}</strong>.
            </div>
          </form>
        </Modal>
      )}

      {/* Bulk Import Modal */}
      {bulkOpen && (
        <Modal
          title="Bulk Import Supervisees"
          onClose={() => setBulkOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setBulkOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={bulkBusy} onClick={handleBulkImport}>
                {bulkBusy ? 'Importing…' : 'Import Supervisees'}
              </button>
            </>
          }
        >
          <div className="stack-sm">
            <div className="small muted">
              Paste rows from Excel or CSV: <code className="mono">Index No, Full Name, Thesis Topic (optional), Programme (optional)</code>
            </div>
            <div className="row-wrap" style={{ gap: 8 }}>
              <select className="select" style={{ width: 130 }} value={bulkDegree} onChange={(e) => setBulkDegree(e.target.value)}>
                {DEGREE_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
              <input className="input" style={{ width: 150 }} value={bulkYear} onChange={(e) => setBulkYear(e.target.value)} placeholder="2026/2027" />
            </div>
            <textarea
              className="textarea mono"
              rows={8}
              placeholder={'PSCM/22/001, Ama Mensah, Sustainable Public Procurement in Ghana\nPSCM/22/014, Kwame Boateng, Inventory Resilience in Hospital Supply Chains'}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
            />
          </div>
        </Modal>
      )}

      {/* Cohort Score Sheet Modal */}
      {scoreSheetOpen && (
        <ThesisScoreSheetModal
          projects={projects}
          membersByProj={membersByProj}
          memberScoresByProj={memberScoresByProj}
          peerReviewsByProj={peerReviewsByProj}
          milestonesByProj={milestonesByProj}
          subsByProj={subsByProj}
          meetingsByProj={meetingsByProj}
          supervisorName={profile?.full_name || 'Supervisor'}
          onSaved={loadAll}
          onClose={() => setScoreSheetOpen(false)}
        />
      )}

      {/* Viva / Defence Panel Scheduler Modal */}
      {defenceOpen && (
        <ThesisDefenceModal
          projects={projects}
          membersByProj={membersByProj}
          schedulesByProj={schedulesByProj}
          supervisorName={profile?.full_name || 'Supervisor'}
          onSaved={loadAll}
          onClose={() => setDefenceOpen(false)}
        />
      )}

      {/* Thesis Draft Diff Viewer (v1 -> v2) */}
      {diffTarget && activeProject && (
        <ThesisDiffModal
          projectLabel={activeDisplayLabel}
          milestoneTitle={diffTarget.milestone.title}
          submissions={diffTarget.subs}
          onClose={() => setDiffTarget(null)}
        />
      )}

      {/* Cross-Cohort & Past-Thesis Similarity Scanner */}
      {similarityTarget && activeProject && (
        <ThesisSimilarityModal
          targetProject={activeProject}
          targetSub={similarityTarget.sub}
          targetMilestoneTitle={similarityTarget.milestone.title}
          allProjects={projects}
          allSubsByProj={subsByProj}
          milestonesByProj={milestonesByProj}
          membersByProj={membersByProj}
          onClose={() => setSimilarityTarget(null)}
        />
      )}

      {/* SQL Modal */}
      {sqlModalOpen && (
        <Modal title="Thesis & World-Class Suite Database SQL" wide onClose={() => setSqlModalOpen(false)}>
          <div className="stack-sm">
            <div className="row-wrap" style={{ gap: 8 }}>
              <button type="button" className={`btn btn-sm ${sqlTab === 'nextgen11' ? 'btn-primary' : ''}`} onClick={() => setSqlTab('nextgen11')}>
                Next-Gen 11 SQL (Latest)
              </button>
              <button type="button" className={`btn btn-sm ${sqlTab === 'worldclass' ? 'btn-primary' : ''}`} onClick={() => setSqlTab('worldclass')}>
                World-Class Suite SQL
              </button>
              <button type="button" className={`btn btn-sm ${sqlTab === 'group' ? 'btn-primary' : ''}`} onClick={() => setSqlTab('group')}>
                Group Thesis & Score Sheet SQL
              </button>
              <button type="button" className={`btn btn-sm ${sqlTab === 'base' ? 'btn-primary' : ''}`} onClick={() => setSqlTab('base')}>
                Base Thesis Portal SQL
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const sql = sqlTab === 'nextgen11' ? NEXTGEN_11_SQL : sqlTab === 'worldclass' ? WORLDCLASS_SUITE_SQL : sqlTab === 'group' ? THESIS_GROUP_SQL : THESIS_PORTAL_SQL;
                  navigator.clipboard?.writeText(sql);
                  toast('Copied SQL to clipboard!');
                }}
              >
                Copy SQL
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => downloadText(
                  sqlTab === 'nextgen11' ? 'nextgen-11-suite.sql' : sqlTab === 'worldclass' ? 'worldclass-suite.sql' : sqlTab === 'group' ? 'thesis-groups-scoresheet.sql' : 'thesis-portal.sql',
                  sqlTab === 'nextgen11' ? NEXTGEN_11_SQL : sqlTab === 'worldclass' ? WORLDCLASS_SUITE_SQL : sqlTab === 'group' ? THESIS_GROUP_SQL : THESIS_PORTAL_SQL,
                  'application/sql',
                )}
              >
                Download .sql
              </button>
            </div>
            <pre className="mono tiny" style={{ maxHeight: 360, overflow: 'auto', padding: 12, background: 'var(--surface-2)', borderRadius: 8 }}>
              {sqlTab === 'nextgen11' ? NEXTGEN_11_SQL : sqlTab === 'worldclass' ? WORLDCLASS_SUITE_SQL : sqlTab === 'group' ? THESIS_GROUP_SQL : THESIS_PORTAL_SQL}
            </pre>
          </div>
        </Modal>
      )}

      {examinerOpen && activeProject && (
        <Suspense fallback={<Loading label="Opening External Examiner portal…" />}>
          <ExternalExaminerModal
            project={activeProject}
            submissions={activeSubs}
            onClose={() => setExaminerOpen(false)}
          />
        </Suspense>
      )}
      {consultOpen && (
        <Suspense fallback={<Loading label="Opening Consultation Booker…" />}>
          <ConsultationBookerModal
            isLecturer
            profile={{ id: session?.user?.id || profile?.id, full_name: profile?.full_name || 'Supervisor' }}
            projects={projects}
            activeProject={activeProject}
            onMeetingLogged={loadAll}
            onClose={() => setConsultOpen(false)}
          />
        </Suspense>
      )}
      {archiveOpen && (
        <Suspense fallback={<Loading label="Opening Research Archive…" />}>
          <ThesisArchiveModal
            isLecturer
            activeProject={activeProject}
            onArchiveUpdated={loadAll}
            onClose={() => setArchiveOpen(false)}
          />
        </Suspense>
      )}

      {/* Confirm Delete */}
      {deleteTarget && (
        <Confirm
          title="Remove thesis supervisee?"
          message={`Remove ${deleteTarget.student_name} (${deleteTarget.student_index_no}) and their thesis milestones/logs from this portal?`}
          confirmLabel="Remove"
          danger
          onConfirm={handleDeleteProject}
          onClose={() => setDeleteTarget(null)}
        />
      )}

      {/* Inline PDF Annotator */}
      {annotatorSub && annotatorSub.kind === 'pdf' && (
        <PdfAnnotatorModal
          bucket="theses"
          submissionId={annotatorSub.sub.id}
          filePath={annotatorSub.sub.file_path}
          fileName={annotatorSub.sub.file_name}
          studentLabel={`${activeProject?.student_name || ''} · ${annotatorSub.milestone.title} (v${annotatorSub.sub.version_no})`}
          titleLabel={`Thesis PDF Review — ${annotatorSub.milestone.title} v${annotatorSub.sub.version_no}`}
          initialAnnotations={annotatorSub.sub.annotations || []}
          snippets={THESIS_ANNOTATION_SNIPPETS}
          hideDelta
          onSaveAnnotations={async (anns) => {
            await rpc('save_thesis_annotations', { p_submission_id: annotatorSub.sub.id, p_annotations: anns });
            return anns;
          }}
          onSaved={() => loadAll()}
          onClose={() => setAnnotatorSub(null)}
        />
      )}

      {/* Inline Word (.docx) Annotator */}
      {annotatorSub && annotatorSub.kind === 'docx' && (
        <DocxAnnotatorModal
          bucket="theses"
          filePath={annotatorSub.sub.file_path}
          fileName={annotatorSub.sub.file_name}
          reviewedFilePath={annotatorSub.sub.reviewed_file_path}
          reviewedFileName={annotatorSub.sub.reviewed_file_name}
          studentLabel={`${activeProject?.student_name || ''} · ${annotatorSub.milestone.title} (v${annotatorSub.sub.version_no})`}
          titleLabel={`Thesis Word Review — ${annotatorSub.milestone.title} v${annotatorSub.sub.version_no}`}
          initialAnnotations={annotatorSub.sub.annotations || []}
          snippets={THESIS_ANNOTATION_SNIPPETS}
          onSaveAnnotations={async (anns) => {
            await rpc('save_thesis_annotations', { p_submission_id: annotatorSub.sub.id, p_annotations: anns });
            return anns;
          }}
          onSaved={() => loadAll()}
          onClose={() => setAnnotatorSub(null)}
        />
      )}
    </>
  );
}
