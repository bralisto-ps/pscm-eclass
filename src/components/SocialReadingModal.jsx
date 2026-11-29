import { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Empty, Loading, Modal, useToast } from './ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { rpc, supabase } from '../lib/supabase.js';
import { fmtDateTime } from '../lib/format.js';
import { buildConfusionHeatmap } from '../lib/nextGenCourseEngine.js';

export default function SocialReadingModal({ courseId, material, isLecturer = false, onClose }) {
  const { session, profile } = useAuth();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState([]);
  const [pageFilter, setPageFilter] = useState('all');
  const [form, setForm] = useState({ page_ref: 1, kind: 'question', quote_text: '', comment_text: '' });
  const [posting, setPosting] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [replyBusyId, setReplyBusyId] = useState(null);

  const loadAnnotations = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('material_annotations')
        .select('*')
        .eq('material_id', material.id)
        .order('upvotes', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      setRows(data || []);
    } catch (err) {
      toast(err.message || 'Run the Next-Gen 11 SQL script in Supabase to activate Social Reading.', 'error');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [material.id, toast]);

  useEffect(() => {
    loadAnnotations();
  }, [loadAnnotations]);

  const heatmap = useMemo(() => buildConfusionHeatmap(rows), [rows]);

  const visibleRows = useMemo(() => {
    if (pageFilter === 'all') return rows;
    return rows.filter((r) => Number(r.page_ref || 1) === Number(pageFilter));
  }, [rows, pageFilter]);

  async function handlePost(e) {
    e.preventDefault();
    if (!form.comment_text.trim()) return;
    setPosting(true);
    try {
      const { error } = await supabase.from('material_annotations').insert({
        course_id: courseId,
        material_id: material.id,
        author_id: session?.user?.id,
        author_name: profile?.full_name || 'Student',
        author_role: isLecturer ? 'lecturer' : 'student',
        page_ref: Math.max(1, Number(form.page_ref || 1)),
        quote_text: form.quote_text.trim().slice(0, 300),
        comment_text: form.comment_text.trim().slice(0, 1500),
        kind: form.kind,
      });
      if (error) throw error;
      setForm((f) => ({ ...f, quote_text: '', comment_text: '' }));
      toast('Posted to Social Reading margin!');
      await loadAnnotations();
    } catch (err) {
      toast(err.message || 'Could not post comment.', 'error');
    } finally {
      setPosting(false);
    }
  }

  async function handleUpvote(id) {
    try {
      await rpc('toggle_material_annotation_upvote', { p_annotation_id: id });
      await loadAnnotations();
    } catch (err) {
      toast(err.message || 'Could not toggle upvote.', 'error');
    }
  }

  async function handleReply(id) {
    const reply = (replyDrafts[id] || '').trim();
    if (!reply) return;
    setReplyBusyId(id);
    try {
      await rpc('reply_material_annotation', { p_annotation_id: id, p_reply: reply, p_resolved: true });
      setReplyDrafts((p) => ({ ...p, [id]: '' }));
      toast('Official lecturer clarification posted.');
      await loadAnnotations();
    } catch (err) {
      toast(err.message || 'Could not post reply.', 'error');
    } finally {
      setReplyBusyId(null);
    }
  }

  return (
    <Modal title={`Social Reading & Confusion Heatmap — ${material?.title || 'Material'}`} wide onClose={onClose}>
      <div className="stack">
        {/* Confusion Heatmap Strip */}
        <div className="card-soft stack-sm" style={{ padding: 14 }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong className="small">Pre-Lecture Slide / Page Confusion Heatmap</strong>
              <div className="tiny muted">
                {heatmap.totals.all} notes · {heatmap.totals.confused} confused flags · {heatmap.totals.questions} questions · {heatmap.totals.unresolved} unresolved
              </div>
            </div>
            {heatmap.hotspots.length > 0 && (
              <span className="tiny mono" style={{ color: '#b45309', fontWeight: 700 }}>
                Top Hotspots: {heatmap.hotspots.map((h) => `Slide/p.${h.page}`).join(' · ')}
              </span>
            )}
          </div>

          {heatmap.pages.length > 0 && (
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${pageFilter === 'all' ? 'btn-primary' : ''}`}
                onClick={() => setPageFilter('all')}
              >
                All Pages ({rows.length})
              </button>
              {heatmap.pages.map((p) => {
                const hot = p.confused > 0 || p.intensityPct >= 70;
                return (
                  <button
                    key={p.page}
                    type="button"
                    className={`btn btn-sm ${Number(pageFilter) === p.page ? 'btn-primary' : ''}`}
                    style={
                      Number(pageFilter) !== p.page && hot
                        ? { borderColor: '#d97706', color: '#b45309' }
                        : undefined
                    }
                    onClick={() => setPageFilter(p.page)}
                    title={`${p.confused} confused · ${p.questions} questions · ${p.insights} insights`}
                  >
                    p.{p.page} ({p.total}{p.confused ? ` · ${p.confused}!` : ''})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Composer */}
        <form onSubmit={handlePost} className="card stack-sm" style={{ padding: 14 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <label className="row tiny muted" style={{ gap: 6 }}>
              <span>Slide / Page #</span>
              <input
                type="number"
                min={1}
                max={999}
                className="input mono"
                style={{ width: 72, minHeight: 34, fontSize: 13 }}
                value={form.page_ref}
                onChange={(e) => setForm((f) => ({ ...f, page_ref: Number(e.target.value) || 1 }))}
              />
            </label>
            <select
              className="select"
              style={{ width: 185, minHeight: 34, fontSize: 13 }}
              value={form.kind}
              onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}
            >
              <option value="confused">Confused / Needs Clarification</option>
              <option value="question">Concept Question</option>
              <option value="insight">Helpful Note / Insight</option>
            </select>
            <input
              className="input"
              style={{ flex: 1, minWidth: 180, minHeight: 34, fontSize: 13 }}
              placeholder="Optional short quote or formula from this slide…"
              value={form.quote_text}
              onChange={(e) => setForm((f) => ({ ...f, quote_text: e.target.value }))}
            />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input
              className="input"
              style={{ flex: 1, minHeight: 36, fontSize: 13 }}
              placeholder="Ask a question, flag a confusing step, or share a real-world example with classmates…"
              value={form.comment_text}
              onChange={(e) => setForm((f) => ({ ...f, comment_text: e.target.value }))}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={posting || !form.comment_text.trim()}>
              {posting ? 'Posting…' : 'Post Note'}
            </button>
          </div>
        </form>

        {/* Thread Feed */}
        {loading ? (
          <Loading label="Loading social reading annotations…" />
        ) : visibleRows.length === 0 ? (
          <Empty icon="book" title="No margin notes on this material yet">
            Students can highlight confusing formulas or case paragraphs before class so you know exactly which slides need extra explanation.
          </Empty>
        ) : (
          <div className="stack-sm" style={{ maxHeight: 360, overflowY: 'auto' }}>
            {visibleRows.map((a) => {
              const kindLabel = a.kind === 'confused' ? 'Confused' : a.kind === 'insight' ? 'Insight' : 'Question';
              const kindColor = a.kind === 'confused' ? 'var(--red)' : a.kind === 'insight' ? 'var(--teal-700)' : '#1d4ed8';
              const iUpvoted = Array.isArray(a.upvoter_ids) && a.upvoter_ids.includes(session?.user?.id);
              return (
                <div key={a.id} className="card stack-xs" style={{ padding: 12 }}>
                  <div className="between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div className="thesis-meta-row">
                      <strong className="mono" style={{ color: 'var(--teal-700)' }}>Slide/p.{a.page_ref}</strong>
                      <span style={{ color: kindColor, fontWeight: 700 }}>· {kindLabel}</span>
                      <span>· {a.author_name}</span>
                      <span>· {fmtDateTime(a.created_at)}</span>
                    </div>
                    <button
                      type="button"
                      className={`btn btn-sm ${iUpvoted ? 'btn-primary' : ''}`}
                      onClick={() => handleUpvote(a.id)}
                      title="Upvote if you also have this question or found this helpful"
                    >
                      ▲ Me too ({a.upvotes || 0})
                    </button>
                  </div>
                  {a.quote_text && (
                    <div className="tiny muted" style={{ fontStyle: 'italic' }}>“{a.quote_text}”</div>
                  )}
                  <div className="small">{a.comment_text}</div>
                  {a.lecturer_reply && (
                    <div className="small card-soft" style={{ padding: '8px 10px' }}>
                      <strong className="tiny" style={{ color: 'var(--teal-700)' }}>Lecturer Clarification: </strong>
                      {a.lecturer_reply}
                    </div>
                  )}
                  {isLecturer && (
                    <div className="row" style={{ gap: 6, marginTop: 4 }}>
                      <input
                        className="input"
                        style={{ flex: 1, minHeight: 32, fontSize: 12.5 }}
                        placeholder="Write official clarification for the whole class…"
                        value={replyDrafts[a.id] || ''}
                        onChange={(e) => setReplyDrafts((p) => ({ ...p, [a.id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={replyBusyId === a.id || !(replyDrafts[a.id] || '').trim()}
                        onClick={() => handleReply(a.id)}
                      >
                        <Icon name="check" size={13} /> Clarify
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
