-- ============================================================================
-- PSCM E-Class — Next-Gen 11-Feature Suite Migration (Non-Audio)
-- Idempotent & safe to re-run in Supabase SQL Editor.
-- Covers:
--   1. Batch Quiz Answer Clustering RPC
--   2. Social Reading & Confusion Heatmap (material_annotations)
--   3. Zero-Account External Examiner Portal (thesis_external_invites)
--   4. Thesis Group Kanban Task Board & AI-Usage Disclosure (thesis_tasks + ai_declaration)
--   5. Office Hours & Thesis Consultation Booker (consultation_slots)
--   6. Departmental Thesis & Capstone Research Archive (archive columns + RPCs)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. THESIS GROUP KANBAN TASK BOARD + AI-USAGE DISCLOSURE
-- ----------------------------------------------------------------------------
alter table public.thesis_submissions
  add column if not exists ai_declaration jsonb default null;

create table if not exists public.thesis_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.thesis_projects(id) on delete cascade,
  title text not null,
  stage_label text not null default 'General',
  status text not null default 'todo' check (status in ('todo','in_progress','review','done')),
  assignee_name text not null default '',
  assignee_index_no text not null default '',
  due_date date,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_thesis_tasks_project on public.thesis_tasks(project_id, status);
alter table public.thesis_tasks enable row level security;

drop policy if exists "thesis_tasks_participant_all" on public.thesis_tasks;
create policy "thesis_tasks_participant_all" on public.thesis_tasks
  for all to authenticated
  using (
    exists (
      select 1 from public.thesis_projects tp
      where tp.id = thesis_tasks.project_id
        and (
          tp.supervisor_id = auth.uid()
          or tp.student_id = auth.uid()
          or exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.index_no = tp.student_index_no
          )
          or exists (
            select 1 from public.thesis_members tm
            where tm.project_id = tp.id
              and (
                tm.student_id = auth.uid()
                or exists (select 1 from public.profiles p where p.id = auth.uid() and p.index_no = tm.student_index_no)
              )
          )
          or exists (
            select 1 from public.profiles pr
            where pr.id = auth.uid() and pr.role in ('lecturer','admin')
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.thesis_projects tp
      where tp.id = thesis_tasks.project_id
        and (
          tp.supervisor_id = auth.uid()
          or tp.student_id = auth.uid()
          or exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.index_no = tp.student_index_no
          )
          or exists (
            select 1 from public.thesis_members tm
            where tm.project_id = tp.id
              and (
                tm.student_id = auth.uid()
                or exists (select 1 from public.profiles p where p.id = auth.uid() and p.index_no = tm.student_index_no)
              )
          )
          or exists (
            select 1 from public.profiles pr
            where pr.id = auth.uid() and pr.role in ('lecturer','admin')
          )
        )
    )
  );

create or replace function public.save_thesis_ai_declaration(
  p_submission_id uuid,
  p_declaration jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_proj_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select project_id into v_proj_id
  from public.thesis_submissions
  where id = p_submission_id;

  if v_proj_id is null then
    raise exception 'Submission not found';
  end if;

  if not exists (
    select 1 from public.thesis_projects tp
    where tp.id = v_proj_id
      and (
        tp.student_id = auth.uid()
        or tp.supervisor_id = auth.uid()
        or exists (select 1 from public.thesis_members tm where tm.project_id = tp.id and tm.student_id = auth.uid())
      )
  ) then
    raise exception 'Not authorized to update AI disclosure for this thesis';
  end if;

  update public.thesis_submissions
  set ai_declaration = p_declaration
  where id = p_submission_id;

  return p_declaration;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. ZERO-ACCOUNT EXTERNAL EXAMINER PORTAL
-- ----------------------------------------------------------------------------
create table if not exists public.thesis_external_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.thesis_projects(id) on delete cascade,
  token text not null unique,
  examiner_name text not null,
  examiner_institution text not null default '',
  examiner_email text not null default '',
  document_signed_url text not null default '',
  document_name text not null default '',
  expires_at timestamptz not null,
  rubric_scores jsonb not null default '{}'::jsonb,
  overall_score numeric(5,2),
  recommendation text not null default '',
  report_text text not null default '',
  submitted_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_thesis_ext_invites_project on public.thesis_external_invites(project_id);
alter table public.thesis_external_invites enable row level security;

drop policy if exists "thesis_ext_invites_lecturer_all" on public.thesis_external_invites;
create policy "thesis_ext_invites_lecturer_all" on public.thesis_external_invites
  for all to authenticated
  using (
    exists (
      select 1 from public.profiles pr
      where pr.id = auth.uid() and pr.role in ('lecturer','admin')
    )
  )
  with check (
    exists (
      select 1 from public.profiles pr
      where pr.id = auth.uid() and pr.role in ('lecturer','admin')
    )
  );

create or replace function public.create_external_examiner_invite(
  p_project_id uuid,
  p_examiner_name text,
  p_institution text default '',
  p_email text default '',
  p_days_valid integer default 14,
  p_document_signed_url text default '',
  p_document_name text default ''
)
returns public.thesis_external_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
  v_days integer;
  v_row public.thesis_external_invites;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('lecturer','admin')
  ) then
    raise exception 'Only lecturers can create External Examiner invites';
  end if;

  if trim(coalesce(p_examiner_name, '')) = '' then
    raise exception 'Examiner name is required';
  end if;

  v_days := greatest(1, least(60, coalesce(p_days_valid, 14)));
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  insert into public.thesis_external_invites (
    project_id, token, examiner_name, examiner_institution, examiner_email,
    document_signed_url, document_name, expires_at, created_by
  )
  values (
    p_project_id, v_token, trim(p_examiner_name), trim(coalesce(p_institution, '')), trim(coalesce(p_email, '')),
    coalesce(p_document_signed_url, ''), coalesce(p_document_name, ''),
    now() + make_interval(days => v_days), auth.uid()
  )
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.get_external_examiner_packet(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.thesis_external_invites;
  v_proj record;
  v_milestones jsonb;
  v_meetings_count integer;
begin
  if length(trim(coalesce(p_token, ''))) < 20 then
    return jsonb_build_object('valid', false, 'reason', 'Invalid verification token.');
  end if;

  select * into v_inv
  from public.thesis_external_invites
  where token = trim(p_token);

  if v_inv.id is null then
    return jsonb_build_object('valid', false, 'reason', 'This examiner link was not found or has been revoked.');
  end if;

  if v_inv.expires_at < now() and v_inv.submitted_at is null then
    return jsonb_build_object('valid', false, 'reason', 'This examiner review link has expired. Please request a refreshed link from the supervisor.');
  end if;

  select id, title, degree_level, programme, academic_year, research_area, abstract, is_group, group_name, status
  into v_proj
  from public.thesis_projects
  where id = v_inv.project_id;

  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'status', status) order by sort_order), '[]'::jsonb)
  into v_milestones
  from public.thesis_milestones
  where project_id = v_inv.project_id;

  select count(*) into v_meetings_count
  from public.thesis_meetings
  where project_id = v_inv.project_id;

  return jsonb_build_object(
    'valid', true,
    'examiner_name', v_inv.examiner_name,
    'examiner_institution', v_inv.examiner_institution,
    'expires_at', v_inv.expires_at,
    'submitted_at', v_inv.submitted_at,
    'document_signed_url', v_inv.document_signed_url,
    'document_name', v_inv.document_name,
    'rubric_scores', v_inv.rubric_scores,
    'overall_score', v_inv.overall_score,
    'recommendation', v_inv.recommendation,
    'report_text', v_inv.report_text,
    'project', jsonb_build_object(
      'title', v_proj.title,
      'degree_level', v_proj.degree_level,
      'programme', v_proj.programme,
      'academic_year', v_proj.academic_year,
      'research_area', v_proj.research_area,
      'abstract', v_proj.abstract,
      'is_group', v_proj.is_group,
      'group_name', v_proj.group_name,
      'milestones', v_milestones,
      'meetings_logged', v_meetings_count
    )
  );
end;
$$;

create or replace function public.submit_external_examiner_review(
  p_token text,
  p_rubric_scores jsonb,
  p_overall_score numeric,
  p_recommendation text,
  p_report_text text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.thesis_external_invites;
  v_proj record;
  v_score numeric;
begin
  select * into v_inv
  from public.thesis_external_invites
  where token = trim(coalesce(p_token, ''));

  if v_inv.id is null then
    raise exception 'Invalid examiner link';
  end if;

  if v_inv.expires_at < now() then
    raise exception 'This examiner link has expired';
  end if;

  v_score := greatest(0, least(100, coalesce(p_overall_score, 0)));

  update public.thesis_external_invites
  set rubric_scores = coalesce(p_rubric_scores, '{}'::jsonb),
      overall_score = v_score,
      recommendation = left(trim(coalesce(p_recommendation, '')), 120),
      report_text = left(trim(coalesce(p_report_text, '')), 12000),
      submitted_at = now()
  where id = v_inv.id;

  select supervisor_id, title into v_proj from public.thesis_projects where id = v_inv.project_id;
  if v_proj.supervisor_id is not null then
    begin
      insert into public.notifications (user_id, title, body, link)
      values (
        v_proj.supervisor_id,
        'External Examiner Report Submitted',
        format('%s submitted an external assessment (%s/100) for "%s".', v_inv.examiner_name, v_score, left(v_proj.title, 80)),
        '/teach/thesis?project=' || v_inv.project_id::text
      );
    exception when others then null;
    end;
  end if;

  return jsonb_build_object('ok', true, 'overall_score', v_score, 'submitted_at', now());
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. SOCIAL READING & CONFUSION HEATMAP ON COURSE MATERIALS
-- ----------------------------------------------------------------------------
create table if not exists public.material_annotations (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  material_id uuid not null references public.materials(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null default 'Student',
  author_role text not null default 'student',
  page_ref integer not null default 1,
  quote_text text not null default '',
  comment_text text not null,
  kind text not null default 'question' check (kind in ('question','insight','confused')),
  upvotes integer not null default 0,
  upvoter_ids uuid[] not null default '{}',
  resolved boolean not null default false,
  lecturer_reply text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_material_annotations_mat on public.material_annotations(material_id, page_ref);
alter table public.material_annotations enable row level security;

drop policy if exists "material_annotations_read" on public.material_annotations;
create policy "material_annotations_read" on public.material_annotations
  for select to authenticated
  using (
    exists (
      select 1 from public.profiles pr
      where pr.id = auth.uid() and pr.role in ('lecturer','admin')
    )
    or exists (
      select 1 from public.enrollments en
      join public.profiles p on p.index_no = en.index_no
      where en.course_id = material_annotations.course_id and p.id = auth.uid()
    )
    or exists (
      select 1 from public.course_staff cs
      where cs.course_id = material_annotations.course_id and cs.user_id = auth.uid()
    )
  );

drop policy if exists "material_annotations_insert" on public.material_annotations;
create policy "material_annotations_insert" on public.material_annotations
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and (
      exists (select 1 from public.profiles pr where pr.id = auth.uid() and pr.role in ('lecturer','admin'))
      or exists (select 1 from public.enrollments en join public.profiles p on p.index_no = en.index_no where en.course_id = material_annotations.course_id and p.id = auth.uid())
      or exists (select 1 from public.course_staff cs where cs.course_id = material_annotations.course_id and cs.user_id = auth.uid())
    )
  );

create or replace function public.toggle_material_annotation_upvote(p_annotation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.material_annotations;
  v_next uuid[];
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  select * into v_row from public.material_annotations where id = p_annotation_id;
  if v_row.id is null then raise exception 'Annotation not found'; end if;

  if v_uid = any(v_row.upvoter_ids) then
    v_next := array_remove(v_row.upvoter_ids, v_uid);
  else
    v_next := array_append(v_row.upvoter_ids, v_uid);
  end if;

  update public.material_annotations
  set upvoter_ids = v_next, upvotes = coalesce(array_length(v_next, 1), 0)
  where id = p_annotation_id;

  return jsonb_build_object('upvotes', coalesce(array_length(v_next, 1), 0));
end;
$$;

create or replace function public.reply_material_annotation(
  p_annotation_id uuid,
  p_reply text,
  p_resolved boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.material_annotations;
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role in ('lecturer','admin')
  ) then
    raise exception 'Only lecturers can post official replies';
  end if;

  select * into v_row from public.material_annotations where id = p_annotation_id;
  if v_row.id is null then raise exception 'Annotation not found'; end if;

  update public.material_annotations
  set lecturer_reply = left(trim(coalesce(p_reply, '')), 3000),
      resolved = coalesce(p_resolved, true)
  where id = p_annotation_id;

  return jsonb_build_object('ok', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. OFFICE HOURS & THESIS CONSULTATION BOOKER
-- ----------------------------------------------------------------------------
create table if not exists public.consultation_slots (
  id uuid primary key default gen_random_uuid(),
  lecturer_id uuid not null references auth.users(id) on delete cascade,
  lecturer_name text not null default 'Lecturer',
  slot_date date not null,
  start_time time not null,
  end_time time not null,
  mode text not null default 'in_person' check (mode in ('in_person','online','phone')),
  location_or_link text not null default '',
  topic_scope text not null default 'thesis' check (topic_scope in ('thesis','course','general')),
  booked_by uuid references auth.users(id) on delete set null,
  booked_name text not null default '',
  booked_index_no text not null default '',
  project_id uuid references public.thesis_projects(id) on delete set null,
  agenda_note text not null default '',
  status text not null default 'open' check (status in ('open','booked','completed','cancelled')),
  created_at timestamptz not null default now()
);

create index if not exists idx_consultation_slots_date on public.consultation_slots(slot_date, start_time);
alter table public.consultation_slots enable row level security;

drop policy if exists "consultation_slots_read" on public.consultation_slots;
create policy "consultation_slots_read" on public.consultation_slots
  for select to authenticated
  using (
    lecturer_id = auth.uid()
    or booked_by = auth.uid()
    or status = 'open'
    or exists (select 1 from public.profiles pr where pr.id = auth.uid() and pr.role in ('lecturer','admin'))
  );

drop policy if exists "consultation_slots_lecturer_write" on public.consultation_slots;
create policy "consultation_slots_lecturer_write" on public.consultation_slots
  for all to authenticated
  using (
    lecturer_id = auth.uid()
    or exists (select 1 from public.profiles pr where pr.id = auth.uid() and pr.role in ('lecturer','admin'))
  )
  with check (
    lecturer_id = auth.uid()
    or exists (select 1 from public.profiles pr where pr.id = auth.uid() and pr.role in ('lecturer','admin'))
  );

create or replace function public.book_consultation_slot(
  p_slot_id uuid,
  p_agenda_note text default '',
  p_project_id uuid default null
)
returns public.consultation_slots
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prof record;
  v_slot public.consultation_slots;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select full_name, index_no into v_prof from public.profiles where id = auth.uid();

  update public.consultation_slots
  set booked_by = auth.uid(),
      booked_name = coalesce(v_prof.full_name, 'Student'),
      booked_index_no = coalesce(v_prof.index_no, ''),
      project_id = p_project_id,
      agenda_note = left(trim(coalesce(p_agenda_note, '')), 600),
      status = 'booked'
  where id = p_slot_id and status = 'open'
  returning * into v_slot;

  if v_slot.id is null then
    raise exception 'This consultation slot was just booked by someone else or is no longer open.';
  end if;

  begin
    insert into public.notifications (user_id, title, body, link)
    values (
      v_slot.lecturer_id,
      'Consultation Slot Booked',
      format('%s (%s) booked %s at %s. Agenda: %s', v_slot.booked_name, v_slot.booked_index_no, v_slot.slot_date, left(v_slot.start_time::text, 5), left(v_slot.agenda_note, 100)),
      '/teach/thesis'
    );
  exception when others then null;
  end;

  return v_slot;
end;
$$;

create or replace function public.cancel_consultation_booking(p_slot_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slot public.consultation_slots;
begin
  select * into v_slot from public.consultation_slots where id = p_slot_id;
  if v_slot.id is null then raise exception 'Slot not found'; end if;

  if v_slot.booked_by <> auth.uid() and v_slot.lecturer_id <> auth.uid() then
    raise exception 'Not authorized to cancel this booking';
  end if;

  update public.consultation_slots
  set booked_by = null, booked_name = '', booked_index_no = '', project_id = null, agenda_note = '', status = 'open'
  where id = p_slot_id;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.complete_consultation_slot(
  p_slot_id uuid,
  p_log_to_thesis boolean default false,
  p_summary text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slot public.consultation_slots;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('lecturer','admin')) then
    raise exception 'Only lecturers can complete consultation slots';
  end if;

  select * into v_slot from public.consultation_slots where id = p_slot_id;
  if v_slot.id is null then raise exception 'Slot not found'; end if;

  update public.consultation_slots set status = 'completed' where id = p_slot_id;

  if p_log_to_thesis and v_slot.project_id is not null then
    insert into public.thesis_meetings (project_id, meeting_date, mode, summary, action_items, created_by)
    values (
      v_slot.project_id,
      (v_slot.slot_date::text || ' ' || v_slot.start_time::text)::timestamptz,
      v_slot.mode,
      coalesce(nullif(trim(p_summary), ''), 'Consultation session: ' || coalesce(nullif(v_slot.agenda_note, ''), 'Thesis progress review')),
      '[]'::jsonb,
      auth.uid()
    );
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. DEPARTMENTAL THESIS & CAPSTONE RESEARCH ARCHIVE
-- ----------------------------------------------------------------------------
alter table public.thesis_projects
  add column if not exists published_to_archive boolean not null default false,
  add column if not exists archive_keywords text not null default '',
  add column if not exists archive_published_at timestamptz;

create or replace function public.publish_thesis_to_archive(
  p_project_id uuid,
  p_publish boolean default true,
  p_keywords text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('lecturer','admin')) then
    raise exception 'Only lecturers can publish theses to the Departmental Research Archive';
  end if;

  update public.thesis_projects
  set published_to_archive = coalesce(p_publish, true),
      archive_keywords = left(trim(coalesce(p_keywords, '')), 400),
      archive_published_at = case when coalesce(p_publish, true) then now() else null end
  where id = p_project_id;

  return jsonb_build_object('ok', true, 'published', coalesce(p_publish, true));
end;
$$;

create or replace function public.list_thesis_research_archive(
  p_query text default '',
  p_degree text default 'ALL'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
  v_deg text := upper(trim(coalesce(p_degree, 'ALL')));
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(row_obj order by academic_year desc, archive_published_at desc), '[]'::jsonb)
  into v_rows
  from (
    select
      tp.academic_year,
      tp.archive_published_at,
      jsonb_build_object(
        'id', tp.id,
        'title', tp.title,
        'degree_level', tp.degree_level,
        'programme', tp.programme,
        'academic_year', tp.academic_year,
        'research_area', tp.research_area,
        'abstract', tp.abstract,
        'keywords', tp.archive_keywords,
        'is_group', tp.is_group,
        'author_label', case
          when tp.is_group and coalesce(tp.group_name, '') <> '' then tp.group_name
          else tp.student_name
        end,
        'published_at', tp.archive_published_at
      ) as row_obj
    from public.thesis_projects tp
    where tp.published_to_archive = true
      and (v_deg = 'ALL' or upper(tp.degree_level) = v_deg)
      and (
        v_q = ''
        or lower(tp.title) like '%' || v_q || '%'
        or lower(coalesce(tp.research_area, '')) like '%' || v_q || '%'
        or lower(coalesce(tp.archive_keywords, '')) like '%' || v_q || '%'
        or lower(coalesce(tp.abstract, '')) like '%' || v_q || '%'
      )
    limit 200
  ) sub;

  return v_rows;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. GRADESCOPE-STYLE BATCH QUIZ ANSWER CLUSTER GRADING RPC
-- ----------------------------------------------------------------------------
create or replace function public.batch_grade_quiz_answers(
  p_quiz_id uuid,
  p_question_id uuid,
  p_attempt_ids uuid[],
  p_marks numeric,
  p_feedback text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course_id uuid;
  v_max numeric;
  v_awarded numeric;
  v_aid uuid;
  v_updated integer := 0;
begin
  select course_id into v_course_id from public.quizzes where id = p_quiz_id;
  if v_course_id is null then
    raise exception 'Quiz not found';
  end if;

  if not (
    exists (select 1 from public.profiles where id = auth.uid() and role in ('lecturer','admin'))
    or exists (select 1 from public.course_staff where course_id = v_course_id and user_id = auth.uid())
  ) then
    raise exception 'Only course staff can batch-grade quiz answer clusters';
  end if;

  select marks into v_max from public.questions where id = p_question_id and quiz_id = p_quiz_id;
  if v_max is null then raise exception 'Question not found for this quiz'; end if;
  v_awarded := greatest(0, least(v_max, coalesce(p_marks, 0)));

  foreach v_aid in array coalesce(p_attempt_ids, '{}'::uuid[])
  loop
    update public.responses
    set marks_awarded = v_awarded,
        is_correct = (v_awarded = v_max),
        feedback = case when trim(coalesce(p_feedback, '')) <> '' then left(trim(p_feedback), 1000) else feedback end,
        marked_by = auth.uid()
    where attempt_id = v_aid and question_id = p_question_id;

    if found then
      v_updated := v_updated + 1;
      perform public.recalc_attempt(v_aid);
    end if;
  end loop;

  return jsonb_build_object('updated', v_updated, 'marks_awarded', v_awarded);
end;
$$;

-- ----------------------------------------------------------------------------
-- GRANTS (Explicit & Least Privilege)
-- ----------------------------------------------------------------------------
revoke all on function public.save_thesis_ai_declaration(uuid, jsonb) from public, anon;
grant execute on function public.save_thesis_ai_declaration(uuid, jsonb) to authenticated;

revoke all on function public.create_external_examiner_invite(uuid, text, text, text, integer, text, text) from public, anon;
grant execute on function public.create_external_examiner_invite(uuid, text, text, text, integer, text, text) to authenticated;

revoke all on function public.get_external_examiner_packet(text) from public;
grant execute on function public.get_external_examiner_packet(text) to anon, authenticated;

revoke all on function public.submit_external_examiner_review(text, jsonb, numeric, text, text) from public;
grant execute on function public.submit_external_examiner_review(text, jsonb, numeric, text, text) to anon, authenticated;

revoke all on function public.toggle_material_annotation_upvote(uuid) from public, anon;
grant execute on function public.toggle_material_annotation_upvote(uuid) to authenticated;

revoke all on function public.reply_material_annotation(uuid, text, boolean) from public, anon;
grant execute on function public.reply_material_annotation(uuid, text, boolean) to authenticated;

revoke all on function public.book_consultation_slot(uuid, text, uuid) from public, anon;
grant execute on function public.book_consultation_slot(uuid, text, uuid) to authenticated;

revoke all on function public.cancel_consultation_booking(uuid) from public, anon;
grant execute on function public.cancel_consultation_booking(uuid) to authenticated;

revoke all on function public.complete_consultation_slot(uuid, boolean, text) from public, anon;
grant execute on function public.complete_consultation_slot(uuid, boolean, text) to authenticated;

revoke all on function public.publish_thesis_to_archive(uuid, boolean, text) from public, anon;
grant execute on function public.publish_thesis_to_archive(uuid, boolean, text) to authenticated;

revoke all on function public.list_thesis_research_archive(text, text) from public, anon;
grant execute on function public.list_thesis_research_archive(text, text) to authenticated;

revoke all on function public.batch_grade_quiz_answers(uuid, uuid, uuid[], numeric, text) from public, anon;
grant execute on function public.batch_grade_quiz_answers(uuid, uuid, uuid[], numeric, text) to authenticated;
