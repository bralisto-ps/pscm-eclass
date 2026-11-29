import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Empty, Loading, Modal, useToast } from './ui.jsx';
import { rpc } from '../lib/supabase.js';
import { DEGREE_LEVELS } from '../lib/thesisEngine.js';

export default function ThesisArchiveModal({
  isLecturer = false,
  activeProject = null,
  onArchiveUpdated,
  onClose,
}) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [degree, setDegree] = useState('ALL');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [missingRpc, setMissingRpc] = useState(false);

  const [keywords, setKeywords] = useState(activeProject?.archive_keywords || '');
  const [publishing, setPublishing] = useState(false);
  const [isPublished, setIsPublished] = useState(Boolean(activeProject?.published_to_archive));

  async function loadArchive(searchQ = query, degFilter = degree) {
    setLoading(true);
    try {
      const res = await rpc('list_thesis_research_archive', {
        p_query: searchQ,
        p_degree: degFilter,
      });
      setMissingRpc(false);
      setRows(Array.isArray(res) ? res : []);
    } catch (err) {
      if (/list_thesis_research_archive|does not exist|function/i.test(err.message || '')) {
        setMissingRpc(true);
      } else {
        toast(err.message || 'Could not load research archive.', 'error');
      }
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadArchive('', 'ALL');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function togglePublish(nextState) {
    if (!activeProject?.id) return;
    setPublishing(true);
    try {
      await rpc('publish_thesis_to_archive', {
        p_project_id: activeProject.id,
        p_publish: nextState,
        p_keywords: keywords.trim(),
      });
      setIsPublished(nextState);
      toast(
        nextState
          ? 'Published to Departmental Thesis & Capstone Research Archive.'
          : 'Removed from Departmental Research Archive.'
      );
      await loadArchive(query, degree);
      if (onArchiveUpdated) onArchiveUpdated();
    } catch (err) {
      toast(err.message || 'Could not update archive status.', 'error');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Departmental Thesis & Capstone Research Archive"
      subtitle="Searchable institutional repository of approved PSCM theses and capstone studies"
      width={840}
    >
      {missingRpc ? (
        <div className="rounded-xl p-4 text-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <strong>Database step required:</strong> Run the <em>Next-Gen 11 Suite SQL</em> in Supabase SQL Editor to enable the Departmental Research Archive.
        </div>
      ) : (
        <div className="space-y-5">
          {isLecturer && activeProject && (
            <div
              className="rounded-xl p-4 space-y-2.5"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--teal-700)' }}>
                    Active Thesis Publishing Control
                  </div>
                  <div className="text-sm font-semibold mt-0.5" style={{ color: 'var(--text)' }}>
                    {activeProject.title}
                  </div>
                </div>
                <span className="text-xs font-medium" style={{ color: isPublished ? '#0f766e' : 'var(--muted)' }}>
                  {isPublished ? 'Published in Archive' : 'Private (Not Archived)'}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  className="input flex-1"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="Keywords (comma-separated, e.g., Public Procurement, PPA Act 663, E-GP, Ghana)"
                />
                {isPublished ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={publishing}
                      onClick={() => togglePublish(true)}
                    >
                      Save Keywords
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={publishing}
                      onClick={() => togglePublish(false)}
                    >
                      Unpublish
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={publishing}
                    onClick={() => togglePublish(true)}
                  >
                    <Icon name="book" size={14} /> Publish to Archive
                  </button>
                )}
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadArchive(query, degree);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative flex-1 min-w-[220px]">
              <input
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by topic, keyword, abstract, or research area..."
              />
            </div>
            <select
              className="select w-36"
              value={degree}
              onChange={(e) => {
                setDegree(e.target.value);
                loadArchive(query, e.target.value);
              }}
            >
              <option value="ALL">All Degrees</option>
              {DEGREE_LEVELS.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <button type="submit" className="btn btn-primary btn-sm">
              <Icon name="search" size={14} /> Search
            </button>
          </form>

          {loading ? (
            <Loading label="Searching institutional archive..." />
          ) : rows.length === 0 ? (
            <Empty
              icon="book"
              title="No archived research matched your search"
              body="Lecturers can publish completed exemplar theses to build an institutional library that helps future cohorts avoid duplicate topics."
            />
          ) : (
            <div className="space-y-3 max-h-[52vh] overflow-y-auto pr-1">
              {rows.map((item) => (
                <article
                  key={item.id}
                  className="rounded-xl p-4 space-y-2"
                  style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-sm font-semibold leading-snug" style={{ color: 'var(--text)' }}>
                      {item.title}
                    </h4>
                    <span className="text-xs font-medium tabular-nums shrink-0" style={{ color: 'var(--teal-700)' }}>
                      {item.degree_level} · {item.academic_year || 'Archived'}
                    </span>
                  </div>
                  <div className="text-xs" style={{ color: 'var(--muted)' }}>
                    {item.author_label || 'Departmental Candidate'}
                    {item.programme ? ` · ${item.programme}` : ''}
                    {item.research_area ? ` · ${item.research_area}` : ''}
                  </div>
                  {item.abstract && (
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--text)' }}>
                      {item.abstract}
                    </p>
                  )}
                  {item.keywords && (
                    <div className="text-[11px] pt-1" style={{ color: 'var(--muted)', borderTop: '1px solid var(--line)' }}>
                      Keywords: {item.keywords}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
