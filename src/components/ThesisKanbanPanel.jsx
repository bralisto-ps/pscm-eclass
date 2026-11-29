import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Empty, Loading, useToast } from './ui.jsx';
import { supabase } from '../lib/supabase.js';

const COLUMNS = [
  { id: 'todo', label: 'To Do', hint: 'Planned chapters & data tasks' },
  { id: 'in_progress', label: 'In Progress', hint: 'Active drafting or fieldwork' },
  { id: 'review', label: 'Ready for Review', hint: 'Awaiting group/supervisor check' },
  { id: 'done', label: 'Completed', hint: 'Verified & signed off' },
];

const STAGE_PRESETS = [
  'Proposal',
  'Ch. 1 Intro',
  'Ch. 2 Literature',
  'Ch. 3 Methodology',
  'Fieldwork / Data',
  'Ch. 4 Analysis',
  'Ch. 5 Conclusion',
  'Viva Prep',
];

export default function ThesisKanbanPanel({ project, members = [], currentUserId }) {
  const toast = useToast();
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);

  const [title, setTitle] = useState('');
  const [stageLabel, setStageLabel] = useState('Ch. 2 Literature');
  const [assignee, setAssignee] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [saving, setSaving] = useState(false);

  const assigneeOptions = members.length > 0
    ? members.map((m) => ({ name: m.student_name, indexNo: m.index_no || '' }))
    : project?.student_name
      ? [{ name: project.student_name, indexNo: project.index_no || '' }]
      : [];

  async function loadTasks() {
    if (!project?.id) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('thesis_tasks')
        .select('*')
        .eq('project_id', project.id)
        .order('created_at', { ascending: true });
      if (error) {
        if (/thesis_tasks|does not exist|relation/i.test(error.message || '')) {
          setMissingTable(true);
        } else {
          toast(error.message, 'error');
        }
        setTasks([]);
      } else {
        setMissingTable(false);
        setTasks(data || []);
      }
    } catch (err) {
      toast(err.message || 'Could not load task board.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  async function addTask(e) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const picked = assigneeOptions.find((a) => a.name === assignee);
      const { error } = await supabase.from('thesis_tasks').insert({
        project_id: project.id,
        title: title.trim(),
        stage_label: stageLabel,
        status: 'todo',
        assignee_name: picked ? picked.name : assignee.trim(),
        assignee_index_no: picked ? picked.indexNo : '',
        due_date: dueDate || null,
        created_by: currentUserId || null,
      });
      if (error) throw error;
      setTitle('');
      setDueDate('');
      toast('Task added to board.');
      await loadTasks();
    } catch (err) {
      toast(err.message || 'Could not add task.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function moveTask(task, direction) {
    const idx = COLUMNS.findIndex((c) => c.id === task.status);
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= COLUMNS.length) return;
    const nextStatus = COLUMNS[nextIdx].id;
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    const { error } = await supabase
      .from('thesis_tasks')
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', task.id);
    if (error) {
      toast(error.message, 'error');
      loadTasks();
    }
  }

  async function deleteTask(taskId) {
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    const { error } = await supabase.from('thesis_tasks').delete().eq('id', taskId);
    if (error) {
      toast(error.message, 'error');
      loadTasks();
    }
  }

  if (missingTable) {
    return (
      <div className="rounded-xl p-4 text-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
        <strong>Kanban Task Board pending database update:</strong> Run the <em>Next-Gen 11 Suite SQL</em> in Supabase SQL Editor to activate shared group task tracking.
      </div>
    );
  }

  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const pct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
            Shared Research Task Board
          </h4>
          <div className="text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
            {doneCount} of {tasks.length} tasks completed ({pct}%) · Visible to all group members & supervisor
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={loadTasks}>
          <Icon name="refresh" size={14} /> Refresh
        </button>
      </div>

      <form onSubmit={addTask} className="rounded-xl p-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-end" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
        <div className="md:col-span-4">
          <label className="label">Task Deliverable</label>
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Draft 2022–2025 empirical review table"
            required
          />
        </div>
        <div className="md:col-span-3">
          <label className="label">Chapter / Stage</label>
          <select className="select" value={stageLabel} onChange={(e) => setStageLabel(e.target.value)}>
            {STAGE_PRESETS.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="label">Owner</label>
          {assigneeOptions.length > 0 ? (
            <select className="select" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Unassigned</option>
              {assigneeOptions.map((a) => (
                <option key={a.name} value={a.name}>{a.name}</option>
              ))}
            </select>
          ) : (
            <input
              className="input"
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              placeholder="Member name"
            />
          )}
        </div>
        <div className="md:col-span-2">
          <label className="label">Due Date</label>
          <input type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div className="md:col-span-1">
          <button type="submit" className="btn btn-primary w-full" disabled={saving} title="Add task">
            <Icon name="plus" size={15} />
          </button>
        </div>
      </form>

      {loading ? (
        <Loading label="Loading research tasks..." />
      ) : tasks.length === 0 ? (
        <Empty
          icon="clipboard"
          title="No tasks on the board yet"
          body="Break chapters, questionnaire design, SPSS/R analysis, and proofreading into clear deliverables so every member knows who owns what."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {COLUMNS.map((col, colIdx) => {
            const colTasks = tasks.filter((t) => t.status === col.id);
            return (
              <div
                key={col.id}
                className="rounded-xl p-3 flex flex-col gap-2.5 min-h-[220px]"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
              >
                <div className="flex items-center justify-between pb-1.5" style={{ borderBottom: '1px solid var(--line)' }}>
                  <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text)' }}>
                    {col.label}
                  </span>
                  <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--muted)' }}>
                    {colTasks.length}
                  </span>
                </div>

                <div className="space-y-2 flex-1">
                  {colTasks.map((task) => {
                    const overdue = task.due_date && task.status !== 'done' && new Date(task.due_date) < new Date(new Date().toDateString());
                    return (
                      <div
                        key={task.id}
                        className="rounded-lg p-2.5 space-y-2"
                        style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
                      >
                        <div className="text-xs font-medium leading-snug" style={{ color: 'var(--text)' }}>
                          {task.title}
                        </div>
                        <div className="text-[11px] leading-tight" style={{ color: 'var(--muted)' }}>
                          {task.stage_label}
                          {task.assignee_name ? ` · ${task.assignee_name}` : ''}
                          {task.due_date ? (
                            <span style={{ color: overdue ? '#dc2626' : 'var(--muted)' }}>
                              {' '}· {overdue ? 'Overdue ' : 'Due '}{task.due_date}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center justify-between pt-1" style={{ borderTop: '1px solid var(--line)' }}>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px 6px' }}
                              disabled={colIdx === 0}
                              onClick={() => moveTask(task, -1)}
                              title="Move left"
                            >
                              <Icon name="chevronLeft" size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px 6px' }}
                              disabled={colIdx === COLUMNS.length - 1}
                              onClick={() => moveTask(task, 1)}
                              title="Move right"
                            >
                              <Icon name="chevronRight" size={13} />
                            </button>
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '2px 6px' }}
                            onClick={() => deleteTask(task.id)}
                            title="Delete task"
                          >
                            <Icon name="trash" size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
