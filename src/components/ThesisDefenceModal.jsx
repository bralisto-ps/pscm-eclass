import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Modal, useToast } from './ui.jsx';
import { downloadWorkbook } from '../lib/sheets.js';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import { rpc } from '../lib/supabase.js';
import { formatProjectDisplayLabel, getProjectMembersList } from '../lib/thesisEngine.js';
import {
  buildExaminerPacketPdfLines,
  buildExaminerPacketSheets,
  detectDefenceConflicts,
  generateDefenceSlots,
  minutesToTime,
  timeToMinutes,
} from '../lib/thesisWorldClassEngine.js';

export default function ThesisDefenceModal({
  projects = [],
  membersByProj = {},
  schedulesByProj = {},
  supervisorName = 'Supervisor',
  onSaved,
  onClose,
}) {
  const toast = useToast();
  const [tab, setTab] = useState('schedule'); // schedule | auto
  const [selectedProjId, setSelectedProjId] = useState(() => projects[0]?.id || '');
  const [saving, setSaving] = useState(false);

  // Single-project schedule editor
  const currentSaved = schedulesByProj[selectedProjId] || null;
  const [form, setForm] = useState(() => ({
    defence_date: currentSaved?.defence_date || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    start_time: currentSaved?.start_time || '09:00',
    duration_mins: currentSaved?.duration_mins || 25,
    venue: currentSaved?.venue || 'PSCM Seminar Room 1',
    panel_chair: currentSaved?.panel_chair || supervisorName,
    internal_examiner: currentSaved?.internal_examiner || '',
    external_examiner: currentSaved?.external_examiner || '',
    examiner_notes: currentSaved?.examiner_notes || '',
    status: currentSaved?.status || 'scheduled',
  }));

  // Auto-slot batch scheduler
  const [autoForm, setAutoForm] = useState({
    defence_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    start_time: '09:00',
    duration_mins: 25,
    break_mins: 5,
    venue: 'PSCM Seminar Room 1',
    panel_chair: supervisorName,
    internal_examiner: '',
    external_examiner: '',
    unscheduledOnly: true,
  });
  const [batchBusy, setBatchBusy] = useState(false);

  function pickProject(id) {
    setSelectedProjId(id);
    const s = schedulesByProj[id];
    setForm({
      defence_date: s?.defence_date || form.defence_date,
      start_time: s?.start_time || '09:00',
      duration_mins: s?.duration_mins || 25,
      venue: s?.venue || form.venue,
      panel_chair: s?.panel_chair || supervisorName,
      internal_examiner: s?.internal_examiner || '',
      external_examiner: s?.external_examiner || '',
      examiner_notes: s?.examiner_notes || '',
      status: s?.status || 'scheduled',
    });
  }

  const allSchedules = useMemo(() => Object.values(schedulesByProj || {}), [schedulesByProj]);
  const conflicts = useMemo(() => detectDefenceConflicts(allSchedules), [allSchedules]);

  const scheduledRows = useMemo(() => {
    return projects
      .filter((p) => schedulesByProj[p.id])
      .map((p) => ({ project: p, schedule: schedulesByProj[p.id], members: getProjectMembersList(p, membersByProj) }))
      .sort((a, b) => {
        const d = String(a.schedule.defence_date || '').localeCompare(String(b.schedule.defence_date || ''));
        if (d !== 0) return d;
        return String(a.schedule.start_time || '').localeCompare(String(b.schedule.start_time || ''));
      });
  }, [projects, schedulesByProj, membersByProj]);

  async function handleSaveSingle(e) {
    e.preventDefault();
    if (!selectedProjId || !form.defence_date) return;
    setSaving(true);
    try {
      await rpc('schedule_thesis_defence', {
        p_project_id: selectedProjId,
        p_defence_date: form.defence_date,
        p_start_time: form.start_time,
        p_duration_mins: Number(form.duration_mins) || 25,
        p_venue: form.venue,
        p_panel_chair: form.panel_chair,
        p_internal_examiner: form.internal_examiner,
        p_external_examiner: form.external_examiner,
        p_examiner_notes: form.examiner_notes,
        p_status: form.status,
      });
      toast('Viva defence slot saved & candidates notified!');
      if (onSaved) await onSaved();
    } catch (err) {
      toast(
        /does not exist|schema cache|42883/i.test(err.message || '')
          ? 'Run the World-Class Suite SQL in Supabase first to save defence schedules.'
          : (err.message || 'Could not save defence slot.'),
        'error',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleAutoSchedule() {
    const targets = autoForm.unscheduledOnly
      ? projects.filter((p) => !schedulesByProj[p.id])
      : projects;
    if (!targets.length) {
      toast('All projects already have scheduled defence slots.', 'error');
      return;
    }
    setBatchBusy(true);
    try {
      const slots = generateDefenceSlots({
        projects: targets,
        defenceDate: autoForm.defence_date,
        startTime: autoForm.start_time,
        durationMins: autoForm.duration_mins,
        breakMins: autoForm.break_mins,
        venue: autoForm.venue,
        panelChair: autoForm.panel_chair,
        internalExaminer: autoForm.internal_examiner,
        externalExaminer: autoForm.external_examiner,
      });
      for (const s of slots) {
        await rpc('schedule_thesis_defence', {
          p_project_id: s.project_id,
          p_defence_date: s.defence_date,
          p_start_time: s.start_time,
          p_duration_mins: s.duration_mins,
          p_venue: s.venue,
          p_panel_chair: s.panel_chair,
          p_internal_examiner: s.internal_examiner,
          p_external_examiner: s.external_examiner,
          p_examiner_notes: '',
          p_status: 'scheduled',
        });
      }
      toast(`Auto-scheduled ${slots.length} defence slot${slots.length === 1 ? '' : 's'} & notified all candidates!`);
      if (onSaved) await onSaved();
      setTab('schedule');
    } catch (err) {
      toast(
        /does not exist|schema cache|42883/i.test(err.message || '')
          ? 'Run the World-Class Suite SQL in Supabase first to save defence schedules.'
          : (err.message || 'Auto-scheduling failed.'),
        'error',
      );
    } finally {
      setBatchBusy(false);
    }
  }

  function exportExaminerPacketPdf() {
    const lines = buildExaminerPacketPdfLines({ projects, schedulesByProj, membersByProj, supervisorName });
    const blob = buildTypedResponsePdfBlob({
      title: 'Viva Voce & Defence Day Examiner Packet',
      studentLine: `Coordinator: ${supervisorName} · ${scheduledRows.length} Scheduled Slots`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PSCM_Examiner_Defence_Packet_${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
    toast('Downloaded External Examiner Packet (PDF).');
  }

  async function exportExaminerExcel() {
    const sheets = buildExaminerPacketSheets(projects, schedulesByProj, membersByProj);
    await downloadWorkbook(`PSCM_Defence_Schedule_${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
    toast('Downloaded Defence Day Schedule (.xlsx).');
  }

  return (
    <Modal
      title="Viva / Defence Panel Scheduler & Examiner Packet"
      wide
      onClose={onClose}
      footer={
        <div className="between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={!scheduledRows.length} onClick={exportExaminerPacketPdf}>
              <Icon name="printer" size={14} /> Examiner Packet (PDF)
            </button>
            <button type="button" className="btn btn-sm" disabled={!scheduledRows.length} onClick={exportExaminerExcel}>
              <Icon name="download" size={14} /> Schedule (.xlsx)
            </button>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>Done</button>
        </div>
      }
    >
      <div className="stack-sm">
        <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="lab-seg-group" style={{ background: 'var(--surface-2)', padding: 3, borderRadius: 9 }}>
            <button type="button" className={`lab-seg-btn ${tab === 'schedule' ? 'is-active' : ''}`} onClick={() => setTab('schedule')}>
              Schedule & Timeline ({scheduledRows.length})
            </button>
            <button type="button" className={`lab-seg-btn ${tab === 'auto' ? 'is-active' : ''}`} onClick={() => setTab('auto')}>
              Auto-Generate Defence Day Slots
            </button>
          </div>
          {conflicts.length > 0 && (
            <span className="small" style={{ color: 'var(--red)', fontWeight: 600 }}>
              ▲ {conflicts.length} overlapping venue/time conflict{conflicts.length === 1 ? '' : 's'} detected
            </span>
          )}
        </div>

        {tab === 'auto' ? (
          <div className="card-soft stack-sm" style={{ padding: 16 }}>
            <div className="small" style={{ fontWeight: 600 }}>Auto-Assign Back-to-Back Defence Slots</div>
            <div className="tiny muted">
              Generates conflict-free sequential slots for your thesis groups and notifies every student automatically.
            </div>
            <div className="row-wrap" style={{ gap: 8 }}>
              <input type="date" className="input" style={{ width: 155 }} value={autoForm.defence_date} onChange={(e) => setAutoForm((f) => ({ ...f, defence_date: e.target.value }))} />
              <input type="time" className="input" style={{ width: 120 }} value={autoForm.start_time} onChange={(e) => setAutoForm((f) => ({ ...f, start_time: e.target.value }))} />
              <input type="number" min={10} max={120} className="input mono" style={{ width: 115 }} value={autoForm.duration_mins} onChange={(e) => setAutoForm((f) => ({ ...f, duration_mins: e.target.value }))} title="Minutes per slot" placeholder="Mins" />
              <input type="number" min={0} max={30} className="input mono" style={{ width: 105 }} value={autoForm.break_mins} onChange={(e) => setAutoForm((f) => ({ ...f, break_mins: e.target.value }))} title="Break minutes between slots" placeholder="Break" />
              <input className="input" style={{ flex: 1, minWidth: 160 }} placeholder="Venue / Room" value={autoForm.venue} onChange={(e) => setAutoForm((f) => ({ ...f, venue: e.target.value }))} />
            </div>
            <div className="row-wrap" style={{ gap: 8 }}>
              <input className="input" style={{ flex: 1 }} placeholder="Panel Chair" value={autoForm.panel_chair} onChange={(e) => setAutoForm((f) => ({ ...f, panel_chair: e.target.value }))} />
              <input className="input" style={{ flex: 1 }} placeholder="Internal Examiner" value={autoForm.internal_examiner} onChange={(e) => setAutoForm((f) => ({ ...f, internal_examiner: e.target.value }))} />
              <input className="input" style={{ flex: 1 }} placeholder="External Examiner / HOD" value={autoForm.external_examiner} onChange={(e) => setAutoForm((f) => ({ ...f, external_examiner: e.target.value }))} />
            </div>
            <label className="row tiny" style={{ gap: 8 }}>
              <input type="checkbox" checked={autoForm.unscheduledOnly} onChange={(e) => setAutoForm((f) => ({ ...f, unscheduledOnly: e.target.checked }))} />
              Only schedule projects that do not yet have a defence slot
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary btn-sm" disabled={batchBusy} onClick={handleAutoSchedule}>
                {batchBusy ? 'Scheduling…' : 'Generate & Notify Candidates'}
              </button>
            </div>
          </div>
        ) : (
          <div className="stack-sm">
            {/* Assign / Edit individual slot */}
            <form onSubmit={handleSaveSingle} className="card-soft stack-sm" style={{ padding: 14 }}>
              <div className="row-wrap" style={{ gap: 8 }}>
                <select className="select" style={{ flex: 1.5, minWidth: 200 }} value={selectedProjId} onChange={(e) => pickProject(e.target.value)}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatProjectDisplayLabel(p, getProjectMembersList(p, membersByProj))} ({p.degree_level})
                    </option>
                  ))}
                </select>
                <input type="date" className="input" style={{ width: 150 }} value={form.defence_date} onChange={(e) => setForm((f) => ({ ...f, defence_date: e.target.value }))} required />
                <input type="time" className="input" style={{ width: 115 }} value={form.start_time} onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))} required />
                <input type="number" min={10} max={180} className="input mono" style={{ width: 84 }} value={form.duration_mins} onChange={(e) => setForm((f) => ({ ...f, duration_mins: e.target.value }))} title="Duration (mins)" />
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <input className="input" style={{ flex: 1 }} placeholder="Venue / Seminar Room" value={form.venue} onChange={(e) => setForm((f) => ({ ...f, venue: e.target.value }))} />
                <input className="input" style={{ flex: 1 }} placeholder="Panel Chair" value={form.panel_chair} onChange={(e) => setForm((f) => ({ ...f, panel_chair: e.target.value }))} />
                <input className="input" style={{ flex: 1 }} placeholder="Internal Examiner" value={form.internal_examiner} onChange={(e) => setForm((f) => ({ ...f, internal_examiner: e.target.value }))} />
                <input className="input" style={{ flex: 1 }} placeholder="External Examiner" value={form.external_examiner} onChange={(e) => setForm((f) => ({ ...f, external_examiner: e.target.value }))} />
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <input className="input" style={{ flex: 1 }} placeholder="Examiner / Panel preparation note (optional)…" value={form.examiner_notes} onChange={(e) => setForm((f) => ({ ...f, examiner_notes: e.target.value }))} />
                <select className="select" style={{ width: 130 }} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                  <option value="scheduled">Scheduled</option>
                  <option value="completed">Completed</option>
                  <option value="deferred">Deferred</option>
                </select>
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Slot & Notify'}
                </button>
              </div>
            </form>

            {/* Scheduled Defence Timeline */}
            <div className="stack-xs" style={{ maxHeight: 300, overflowY: 'auto' }}>
              {scheduledRows.length === 0 ? (
                <div className="small muted" style={{ padding: 16, textAlign: 'center' }}>
                  No viva slots scheduled yet. Assign a slot above or use <strong>Auto-Generate Defence Day Slots</strong>.
                </div>
              ) : (
                scheduledRows.map(({ project, schedule, members }) => {
                  const endTime = minutesToTime(timeToMinutes(schedule.start_time) + (Number(schedule.duration_mins) || 25));
                  return (
                    <div key={project.id} className="card between" style={{ padding: '10px 14px', gap: 10, flexWrap: 'wrap' }}>
                      <div>
                        <div className="small" style={{ fontWeight: 600 }}>
                          {formatProjectDisplayLabel(project, members)} <span className="muted">· {project.degree_level}</span>
                        </div>
                        <div className="tiny muted">{project.title}</div>
                        <div className="tiny muted">
                          Panel: {schedule.panel_chair || '—'} · Internal: {schedule.internal_examiner || '—'} · External: {schedule.external_examiner || '—'}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="mono small" style={{ fontWeight: 700, color: 'var(--teal)' }}>
                          {schedule.defence_date} · {schedule.start_time}–{endTime}
                        </div>
                        <div className="tiny muted">{schedule.venue || 'Venue TBA'} · {schedule.status}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
