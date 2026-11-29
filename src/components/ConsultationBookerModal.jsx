import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Empty, Loading, Modal, useToast } from './ui.jsx';
import { rpc, supabase } from '../lib/supabase.js';
import { generateOfficeHourSlots } from '../lib/nextGenCourseEngine.js';

function formatTimeShort(t) {
  return String(t || '').slice(0, 5);
}

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export default function ConsultationBookerModal({
  isLecturer = false,
  profile,
  projects = [],
  activeProject = null,
  onMeetingLogged,
  onClose,
}) {
  const toast = useToast();
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);

  // Lecturer slot generator state
  const todayIso = new Date().toISOString().slice(0, 10);
  const [slotDate, setSlotDate] = useState(todayIso);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('12:00');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [mode, setMode] = useState('in_person');
  const [locationOrLink, setLocationOrLink] = useState('Department Office / Room 204');
  const [topicScope, setTopicScope] = useState('thesis');
  const [publishing, setPublishing] = useState(false);

  // Student booking state
  const [bookingSlotId, setBookingSlotId] = useState(null);
  const [agendaNote, setAgendaNote] = useState('');
  const [chosenProjectId, setChosenProjectId] = useState(activeProject?.id || projects[0]?.id || '');

  // Lecturer complete & log state
  const [completingId, setCompletingId] = useState(null);
  const [completionSummary, setCompletionSummary] = useState('');

  async function loadSlots() {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('consultation_slots')
        .select('*')
        .gte('slot_date', todayIso)
        .order('slot_date', { ascending: true })
        .order('start_time', { ascending: true });
      if (error) {
        if (/consultation_slots|does not exist|relation/i.test(error.message || '')) {
          setMissingTable(true);
        } else {
          toast(error.message, 'error');
        }
        setSlots([]);
      } else {
        setMissingTable(false);
        setSlots(data || []);
      }
    } catch (err) {
      toast(err.message || 'Could not load consultation slots.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSlots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePublishSlots(e) {
    e.preventDefault();
    const generated = generateOfficeHourSlots({
      slotDate,
      startTime,
      endTime,
      durationMins: Number(durationMinutes) || 30,
      mode,
      locationOrLink: locationOrLink.trim(),
      topicScope,
    });
    if (generated.length === 0) {
      toast('End time must be after start time by at least one slot duration.', 'error');
      return;
    }
    setPublishing(true);
    try {
      const rows = generated.map((g) => ({
        lecturer_id: profile?.id,
        lecturer_name: profile?.full_name || 'Supervisor',
        slot_date: g.slot_date,
        start_time: g.start_time,
        end_time: g.end_time,
        mode: g.mode,
        location_or_link: g.location_or_link,
        topic_scope: g.topic_scope,
        status: 'open',
      }));
      const { error } = await supabase.from('consultation_slots').insert(rows);
      if (error) throw error;
      toast(`Published ${rows.length} consultation slots for ${slotDate}.`);
      await loadSlots();
    } catch (err) {
      toast(err.message || 'Could not publish slots.', 'error');
    } finally {
      setPublishing(false);
    }
  }

  async function handleBook(slotId) {
    try {
      await rpc('book_consultation_slot', {
        p_slot_id: slotId,
        p_agenda_note: agendaNote.trim() || 'Thesis progress & chapter review',
        p_project_id: chosenProjectId || null,
      });
      toast('Consultation slot booked! Your supervisor has been notified.');
      setBookingSlotId(null);
      setAgendaNote('');
      await loadSlots();
    } catch (err) {
      toast(err.message || 'Could not book slot.', 'error');
      await loadSlots();
    }
  }

  async function handleCancel(slotId) {
    try {
      await rpc('cancel_consultation_booking', { p_slot_id: slotId });
      toast('Booking cancelled and slot reopened.');
      await loadSlots();
    } catch (err) {
      toast(err.message || 'Could not cancel booking.', 'error');
    }
  }

  async function handleComplete(slot, logToThesis) {
    try {
      await rpc('complete_consultation_slot', {
        p_slot_id: slot.id,
        p_log_to_thesis: logToThesis,
        p_summary: completionSummary.trim() || slot.agenda_note || 'Supervision consultation completed',
      });
      toast(
        logToThesis && slot.project_id
          ? 'Marked completed and logged directly to Thesis Meetings.'
          : 'Marked consultation completed.'
      );
      setCompletingId(null);
      setCompletionSummary('');
      await loadSlots();
      if (logToThesis && onMeetingLogged) onMeetingLogged();
    } catch (err) {
      toast(err.message || 'Could not complete consultation.', 'error');
    }
  }

  async function handleDeleteSlot(slotId) {
    const { error } = await supabase.from('consultation_slots').delete().eq('id', slotId);
    if (error) {
      toast(error.message, 'error');
    } else {
      setSlots((prev) => prev.filter((s) => s.id !== slotId));
    }
  }

  const openSlots = slots.filter((s) => s.status === 'open');
  const myOrBookedSlots = isLecturer
    ? slots.filter((s) => s.status === 'booked' || s.status === 'completed')
    : slots.filter((s) => s.booked_by === profile?.id);

  return (
    <Modal
      open
      onClose={onClose}
      title={isLecturer ? 'Office Hours & Thesis Consultation Booker' : 'Book a Supervision Consultation'}
      subtitle={
        isLecturer
          ? 'Publish bookable blocks with zero double-booking and 1-click thesis meeting logging'
          : 'Reserve an open office-hour or thesis review slot directly with your supervisor'
      }
      width={800}
    >
      {missingTable ? (
        <div className="rounded-xl p-4 text-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <strong>Database step required:</strong> Run the <em>Next-Gen 11 Suite SQL</em> in Supabase SQL Editor to activate Consultation Booking.
        </div>
      ) : (
        <div className="space-y-5">
          {isLecturer && (
            <form
              onSubmit={handlePublishSlots}
              className="rounded-xl p-4 space-y-3"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                  Publish Bookable Consultation Block
                </h4>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  Auto-splits window into equal student slots
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="label">Date</label>
                  <input type="date" className="input" value={slotDate} onChange={(e) => setSlotDate(e.target.value)} required />
                </div>
                <div>
                  <label className="label">Start Time</label>
                  <input type="time" className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
                </div>
                <div>
                  <label className="label">End Time</label>
                  <input type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
                </div>
                <div>
                  <label className="label">Slot Length</label>
                  <select className="select" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))}>
                    <option value={15}>15 mins</option>
                    <option value={20}>20 mins</option>
                    <option value={30}>30 mins</option>
                    <option value={45}>45 mins</option>
                    <option value={60}>60 mins</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="label">Mode</label>
                  <select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>
                    <option value="in_person">In-Person Office</option>
                    <option value="online">Online Video Call</option>
                    <option value="phone">Phone Call</option>
                  </select>
                </div>
                <div>
                  <label className="label">Scope</label>
                  <select className="select" value={topicScope} onChange={(e) => setTopicScope(e.target.value)}>
                    <option value="thesis">Thesis Supervision</option>
                    <option value="course">Course Office Hours</option>
                    <option value="general">General Advising</option>
                  </select>
                </div>
                <div>
                  <label className="label">Room or Meeting Link</label>
                  <input
                    className="input"
                    value={locationOrLink}
                    onChange={(e) => setLocationOrLink(e.target.value)}
                    placeholder="Room 204 or https://meet..."
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button type="submit" className="btn btn-primary btn-sm" disabled={publishing}>
                  <Icon name="calendar" size={14} />
                  {publishing ? 'Publishing Slots...' : 'Generate & Publish Slots'}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <Loading label="Loading upcoming consultation slots..." />
          ) : (
            <div className="space-y-5">
              {myOrBookedSlots.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                    {isLecturer ? `Booked & Completed Sessions (${myOrBookedSlots.length})` : `Your Booked Consultations (${myOrBookedSlots.length})`}
                  </h4>
                  <div className="space-y-2">
                    {myOrBookedSlots.map((slot) => (
                      <div
                        key={slot.id}
                        className="rounded-xl p-3.5 space-y-2"
                        style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold tabular-nums" style={{ color: 'var(--text)' }}>
                              {slot.slot_date} · {formatTimeShort(slot.start_time)}–{formatTimeShort(slot.end_time)}
                              <span className="font-normal text-xs ml-2" style={{ color: 'var(--muted)' }}>
                                {slot.mode === 'online' ? 'Online' : slot.mode === 'phone' ? 'Phone' : 'In-Person'}
                                {' · '}
                                {slot.status === 'completed' ? 'Completed' : 'Booked'}
                              </span>
                            </div>
                            <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                              {isLecturer
                                ? `${slot.booked_name}${slot.booked_index_no ? ` (${slot.booked_index_no})` : ''}`
                                : `With ${slot.lecturer_name}`}
                              {slot.location_or_link ? (
                                isSafeHttpUrl(slot.location_or_link) ? (
                                  <>
                                    {' · '}
                                    <a href={slot.location_or_link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal-700)', textDecoration: 'underline' }}>
                                      Join Meeting Link
                                    </a>
                                  </>
                                ) : (
                                  ` · ${slot.location_or_link}`
                                )
                              ) : null}
                            </div>
                            {slot.agenda_note && (
                              <div className="text-xs mt-1" style={{ color: 'var(--text)' }}>
                                Agenda: {slot.agenda_note}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isLecturer && slot.status === 'booked' && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => {
                                  setCompletingId(completingId === slot.id ? null : slot.id);
                                  setCompletionSummary(slot.agenda_note || '');
                                }}
                              >
                                <Icon name="check" size={13} /> Complete
                              </button>
                            )}
                            {slot.status === 'booked' && (
                              <button type="button" className="btn btn-sm" onClick={() => handleCancel(slot.id)}>
                                Cancel
                              </button>
                            )}
                          </div>
                        </div>

                        {isLecturer && completingId === slot.id && (
                          <div className="pt-2 space-y-2" style={{ borderTop: '1px solid var(--line)' }}>
                            <textarea
                              className="textarea"
                              rows={2}
                              value={completionSummary}
                              onChange={(e) => setCompletionSummary(e.target.value)}
                              placeholder="Key decisions or action items from this consultation..."
                            />
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => handleComplete(slot, false)}
                              >
                                Mark Completed Only
                              </button>
                              {slot.project_id && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleComplete(slot, true)}
                                >
                                  Complete &amp; Log to Thesis Meetings
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                    Available Open Slots ({openSlots.length})
                  </h4>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={loadSlots}>
                    <Icon name="refresh" size={14} /> Refresh
                  </button>
                </div>

                {openSlots.length === 0 ? (
                  <Empty
                    icon="calendar"
                    title="No open consultation slots right now"
                    body={
                      isLecturer
                        ? 'Use the generator above to publish a block of bookable slots.'
                        : 'Check back once your supervisor publishes upcoming office hours.'
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {openSlots.map((slot) => {
                      const isBooking = bookingSlotId === slot.id;
                      return (
                        <div
                          key={slot.id}
                          className="rounded-xl p-3 space-y-2"
                          style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-sm font-semibold tabular-nums" style={{ color: 'var(--text)' }}>
                                {slot.slot_date} · {formatTimeShort(slot.start_time)}–{formatTimeShort(slot.end_time)}
                              </div>
                              <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                                {slot.lecturer_name} · {slot.mode === 'online' ? 'Online' : slot.mode === 'phone' ? 'Phone' : 'In-Person'} · {slot.topic_scope}
                              </div>
                            </div>
                            {isLecturer ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => handleDeleteSlot(slot.id)}
                                title="Remove open slot"
                              >
                                <Icon name="trash" size={13} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => setBookingSlotId(isBooking ? null : slot.id)}
                              >
                                {isBooking ? 'Close' : 'Book'}
                              </button>
                            )}
                          </div>

                          {!isLecturer && isBooking && (
                            <div className="pt-2 space-y-2" style={{ borderTop: '1px solid var(--line)' }}>
                              {projects.length > 0 && (
                                <div>
                                  <label className="label">Link to Thesis Project</label>
                                  <select
                                    className="select"
                                    value={chosenProjectId}
                                    onChange={(e) => setChosenProjectId(e.target.value)}
                                  >
                                    <option value="">General Office Hours</option>
                                    {projects.map((p) => (
                                      <option key={p.id} value={p.id}>{p.title}</option>
                                    ))}
                                  </select>
                                </div>
                              )}
                              <div>
                                <label className="label">What would you like to discuss?</label>
                                <input
                                  className="input"
                                  value={agendaNote}
                                  onChange={(e) => setAgendaNote(e.target.value)}
                                  placeholder="e.g., Chapter 3 sampling & questionnaire feedback"
                                />
                              </div>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm w-full"
                                onClick={() => handleBook(slot.id)}
                              >
                                Confirm Slot Booking
                              </button>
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
        </div>
      )}
    </Modal>
  );
}
