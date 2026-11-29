import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Empty, Loading, Modal, useToast } from './ui.jsx';
import { rpc, supabase } from '../lib/supabase.js';
import { THESIS_RUBRIC_CRITERIA } from '../lib/thesisEngine.js';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';

function isSafeHttpUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\//i.test(url.trim());
}

export default function ExternalExaminerModal({ project, submissions = [], onClose }) {
  const toast = useToast();
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [missingTable, setMissingTable] = useState(false);

  const [examinerName, setExaminerName] = useState('');
  const [institution, setInstitution] = useState('');
  const [email, setEmail] = useState('');
  const [daysValid, setDaysValid] = useState(14);
  const [selectedSubId, setSelectedSubId] = useState(submissions[0]?.id || '');

  async function loadInvites() {
    if (!project?.id) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('thesis_external_invites')
        .select('*')
        .eq('project_id', project.id)
        .order('created_at', { ascending: false });
      if (error) {
        if (/thesis_external_invites|does not exist|relation/i.test(error.message || '')) {
          setMissingTable(true);
        } else {
          toast(error.message, 'error');
        }
        setInvites([]);
      } else {
        setMissingTable(false);
        setInvites(data || []);
      }
    } catch (e) {
      toast(e.message || 'Could not load examiner invites.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInvites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  async function handleCreate(e) {
    e.preventDefault();
    if (!examinerName.trim()) {
      toast('Enter the External Examiner name.', 'error');
      return;
    }
    setCreating(true);
    try {
      const chosenSub = submissions.find((s) => s.id === selectedSubId) || submissions[0] || null;
      let signedUrl = '';
      let docName = '';
      const validDays = Math.max(1, Math.min(60, Number(daysValid) || 14));

      if (chosenSub?.file_path) {
        const { data: signedData } = await supabase.storage
          .from('theses')
          .createSignedUrl(chosenSub.file_path, 60 * 60 * 24 * validDays);
        if (signedData?.signedUrl && isSafeHttpUrl(signedData.signedUrl)) {
          signedUrl = signedData.signedUrl;
          docName = chosenSub.file_name || `${chosenSub.chapter_label || 'Manuscript'} (v${chosenSub.version_no || 1})`;
        }
      }

      const created = await rpc('create_external_examiner_invite', {
        p_project_id: project.id,
        p_examiner_name: examinerName.trim(),
        p_institution: institution.trim(),
        p_email: email.trim(),
        p_days_valid: validDays,
        p_document_signed_url: signedUrl,
        p_document_name: docName,
      });

      const shareUrl = `${window.location.origin}/examine/${created.token}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast('External Examiner magic link created and copied to clipboard.');
      } catch {
        toast('External Examiner magic link created.');
      }
      setExaminerName('');
      setInstitution('');
      setEmail('');
      await loadInvites();
    } catch (err) {
      toast(err.message || 'Could not create invite. Ensure the Next-Gen 11 SQL has been run.', 'error');
    } finally {
      setCreating(false);
    }
  }

  async function copyLink(token) {
    const url = `${window.location.origin}/examine/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Magic link copied.');
    } catch {
      toast(url);
    }
  }

  async function deleteInvite(id) {
    try {
      const { error } = await supabase.from('thesis_external_invites').delete().eq('id', id);
      if (error) throw error;
      toast('Invite revoked.');
      await loadInvites();
    } catch (err) {
      toast(err.message || 'Could not revoke invite.', 'error');
    }
  }

  function downloadExaminerReportPdf(inv) {
    const lines = [
      'EXTERNAL EXAMINER ASSESSMENT REPORT',
      '====================================================================',
      `Thesis Title: ${project.title}`,
      `Degree / Programme: ${project.degree_level} · ${project.programme || 'PSCM'} · ${project.academic_year || ''}`,
      `Candidate / Group: ${project.is_group && project.group_name ? project.group_name : project.student_name}`,
      '',
      `External Examiner: ${inv.examiner_name}`,
      `Institution: ${inv.examiner_institution || 'External Panel'}`,
      `Submitted On: ${inv.submitted_at ? new Date(inv.submitted_at).toLocaleString() : 'Pending'}`,
      `Overall Score: ${inv.overall_score != null ? `${inv.overall_score} / 100` : '—'}`,
      `Formal Recommendation: ${inv.recommendation || '—'}`,
      '',
      'RUBRIC BREAKDOWN',
      '--------------------------------------------------------------------',
      ...THESIS_RUBRIC_CRITERIA.map((c) => {
        const val = inv.rubric_scores?.[c.id];
        return `${c.label}: ${val != null ? val : '—'} / ${c.max}`;
      }),
      '',
      'EXAMINER NARRATIVE REPORT & CORRECTIONS',
      '--------------------------------------------------------------------',
      inv.report_text || '(No narrative comments entered)',
    ];
    const blob = buildTypedResponsePdfBlob({
      title: `External Examiner Report — ${project.title}`,
      subtitle: `${inv.examiner_name} (${inv.examiner_institution || 'External'})`,
      lines,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `External_Examiner_${(inv.examiner_name || 'Report').replace(/[^a-z0-9]+/gi, '_')}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="External Examiner Portal"
      subtitle={`Zero-account magic links · ${project?.title || ''}`}
      width={780}
    >
      {missingTable ? (
        <div className="rounded-xl p-4 text-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <strong>Database step required:</strong> Run the <em>Next-Gen 11 Suite SQL</em> in Supabase SQL Editor (click <strong>SQL Setup</strong> in the Thesis Hub top bar) to activate External Examiner magic links.
        </div>
      ) : (
        <div className="space-y-5">
          <form onSubmit={handleCreate} className="rounded-xl p-4 space-y-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                Generate Secure Examiner Magic Link
              </h4>
              <span className="text-xs" style={{ color: 'var(--muted)' }}>
                No examiner login required · Time-limited signed access
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="label">Examiner Full Name *</label>
                <input
                  className="input"
                  value={examinerName}
                  onChange={(e) => setExaminerName(e.target.value)}
                  placeholder="e.g., Prof. Kwame Mensah"
                  required
                />
              </div>
              <div>
                <label className="label">Institution / University</label>
                <input
                  className="input"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="e.g., KNUST Business School"
                />
              </div>
              <div>
                <label className="label">Examiner Email (for records)</label>
                <input
                  type="email"
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="examiner@university.edu.gh"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="label">Valid For (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    className="input"
                    value={daysValid}
                    onChange={(e) => setDaysValid(e.target.value)}
                  />
                </div>
                <div>
                  <label className="label">Attach Manuscript</label>
                  <select
                    className="select"
                    value={selectedSubId}
                    onChange={(e) => setSelectedSubId(e.target.value)}
                  >
                    {submissions.length === 0 && <option value="">No file uploaded yet</option>}
                    {submissions.map((s) => (
                      <option key={s.id} value={s.id}>
                        v{s.version_no} · {s.chapter_label || s.file_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button type="submit" className="btn btn-primary btn-sm" disabled={creating}>
                <Icon name="link" size={14} />
                {creating ? 'Generating Link...' : 'Create & Copy Magic Link'}
              </button>
            </div>
          </form>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                Active & Completed Invites ({invites.length})
              </h4>
              <button type="button" className="btn btn-ghost btn-sm" onClick={loadInvites}>
                <Icon name="refresh" size={14} /> Refresh
              </button>
            </div>

            {loading ? (
              <Loading label="Loading examiner invites..." />
            ) : invites.length === 0 ? (
              <Empty
                icon="shield"
                title="No external examiners invited yet"
                body="Create a secure link above to share this thesis and official rubric with an external assessor without requiring them to register an account."
              />
            ) : (
              <div className="space-y-3">
                {invites.map((inv) => {
                  const expired = new Date(inv.expires_at).getTime() < Date.now();
                  const submitted = Boolean(inv.submitted_at);
                  return (
                    <div
                      key={inv.id}
                      className="rounded-xl p-4 space-y-2.5"
                      style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
                            {inv.examiner_name}
                            {inv.examiner_institution ? (
                              <span className="font-normal" style={{ color: 'var(--muted)' }}>
                                {' '}· {inv.examiner_institution}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                            {submitted
                              ? `Submitted ${new Date(inv.submitted_at).toLocaleString()} · Score ${inv.overall_score ?? '—'}/100`
                              : expired
                                ? `Expired on ${new Date(inv.expires_at).toLocaleDateString()}`
                                : `Awaiting review · Expires ${new Date(inv.expires_at).toLocaleDateString()}`}
                            {inv.document_name ? ` · File: ${inv.document_name}` : ''}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button type="button" className="btn btn-sm" onClick={() => copyLink(inv.token)}>
                            <Icon name="copy" size={13} /> Copy Link
                          </button>
                          {submitted && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => downloadExaminerReportPdf(inv)}
                            >
                              <Icon name="download" size={13} /> Report PDF
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => deleteInvite(inv.id)}
                            title="Revoke invite"
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      </div>

                      {submitted && (
                        <div
                          className="rounded-lg p-3 text-xs space-y-1.5"
                          style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold" style={{ color: 'var(--text)' }}>
                              Recommendation: {inv.recommendation || 'Submitted'}
                            </span>
                            <span className="font-semibold tabular-nums" style={{ color: 'var(--teal-700)' }}>
                              Total: {inv.overall_score} / 100
                            </span>
                          </div>
                          {inv.report_text && (
                            <p className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--muted)' }}>
                              {inv.report_text}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
