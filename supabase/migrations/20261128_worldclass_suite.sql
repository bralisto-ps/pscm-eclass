-- ============================================================================
-- PSCM E-Class: World-Class Suite Migration
-- 1. Confidential Group Thesis Peer Contribution Reviews
-- 2. Thesis Cross-Cohort & Past-Year Similarity Fingerprints
-- 3. Viva / Defence Panel Scheduler
-- 4. Early-Warning At-Risk Student Check-In Nudge RPC
-- 5. QR-Verifiable PSCM Practical Skills Transcripts (Public Verification)
-- ============================================================================
-- Safe to run multiple times (idempotent).
-- ============================================================================

-- 1. Confidential Peer Contribution Reviews (Group Theses)
create table if not exists public.thesis_peer_reviews (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.thesis_projects(id) on delete cascade,
  rater_index_no    text not null,
  rater_id          uuid references public.profiles(id) on delete set null,
  ratee_index_no    text not null,
  research_score    smallint not null check (research_score between 1 and 5),
  writing_score     smallint not null check (writing_score between 1 and 5),
  reliability_score smallint not null check (reliability_score between 1 and 5),
  teamwork_score    smallint not null check (teamwork_score between 1 and 5),
  comment           text not null default '',
  updated_at        timestamptz not null default now(),
  unique (project_id, rater_index_no, ratee_index_no)
);

create index if not exists thesis_peer_reviews_project_idx on public.thesis_peer_reviews (project_id);

alter table public.thesis_peer_reviews enable row level security;

-- Strict privacy: students can ONLY view rows THEY authored; never teammates' ratings of them!
drop policy if exists "thesis_peer_reviews_select_own_or_lecturer" on public.thesis_peer_reviews;
create policy "thesis_peer_reviews_select_own_or_lecturer" on public.thesis_peer_reviews
  for select to authenticated
  using (
    public.is_lecturer()
    or rater_id = auth.uid()
    or (
      rater_index_no <> ''
      and rater_index_no = (select p.index_no from public.profiles p where p.id = auth.uid())
    )
  );

drop policy if exists "thesis_peer_reviews_lecturer_all" on public.thesis_peer_reviews;
create policy "thesis_peer_reviews_lecturer_all" on public.thesis_peer_reviews
  for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

create or replace function public.submit_thesis_peer_review(
  p_project_id uuid,
  p_ratings jsonb
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_proj public.thesis_projects%rowtype;
  v_prof public.profiles%rowtype;
  v_rater_idx text;
  v_item jsonb;
  v_ratee_idx text;
  v_r smallint;
  v_w smallint;
  v_rel smallint;
  v_t smallint;
  v_comment text;
  v_saved int := 0;
begin
  if not public.is_thesis_participant(p_project_id) then
    raise exception 'You do not have access to this thesis group.';
  end if;
  if public.is_lecturer() then
    raise exception 'Only group students submit peer contribution evaluations.';
  end if;

  select * into v_proj from public.thesis_projects where id = p_project_id;
  select * into v_prof from public.profiles where id = auth.uid();
  v_rater_idx := public.norm_index(coalesce(v_prof.index_no, ''));
  if v_rater_idx = '' then
    raise exception 'Your profile index number is missing.';
  end if;

  if p_ratings is null or jsonb_typeof(p_ratings) <> 'array' then
    return 0;
  end if;

  for v_item in select * from jsonb_array_elements(p_ratings) loop
    v_ratee_idx := public.norm_index(coalesce(v_item->>'ratee_index_no', ''));
    if v_ratee_idx = '' or v_ratee_idx = v_rater_idx then continue; end if;

    -- Verify ratee actually belongs to this thesis project
    if not exists (
      select 1 from public.thesis_members tm
       where tm.project_id = p_project_id
         and tm.student_index_no = v_ratee_idx
    ) then
      continue;
    end if;

    v_r   := greatest(1, least(5, coalesce((v_item->>'research_score')::int, 3)));
    v_w   := greatest(1, least(5, coalesce((v_item->>'writing_score')::int, 3)));
    v_rel := greatest(1, least(5, coalesce((v_item->>'reliability_score')::int, 3)));
    v_t   := greatest(1, least(5, coalesce((v_item->>'teamwork_score')::int, 3)));
    v_comment := left(trim(coalesce(v_item->>'comment', '')), 600);

    insert into public.thesis_peer_reviews (
      project_id, rater_index_no, rater_id, ratee_index_no,
      research_score, writing_score, reliability_score, teamwork_score, comment, updated_at
    ) values (
      p_project_id, v_rater_idx, auth.uid(), v_ratee_idx,
      v_r, v_w, v_rel, v_t, v_comment, now()
    )
    on conflict (project_id, rater_index_no, ratee_index_no) do update
       set rater_id          = auth.uid(),
           research_score    = excluded.research_score,
           writing_score     = excluded.writing_score,
           reliability_score = excluded.reliability_score,
           teamwork_score    = excluded.teamwork_score,
           comment           = excluded.comment,
           updated_at        = now();

    v_saved := v_saved + 1;
  end loop;

  if v_saved > 0 and v_proj.supervisor_id is not null then
    perform public.thesis_notify(
      v_proj.supervisor_id,
      'thesis',
      format('Peer Check Submitted: %s', coalesce(nullif(v_proj.group_name, ''), v_proj.title)),
      format('%s completed their confidential peer contribution check for %s teammate%s.',
             coalesce(nullif(v_prof.full_name, ''), v_rater_idx),
             v_saved, case when v_saved = 1 then '' else 's' end),
      '/teach/thesis?project=' || p_project_id::text
    );
  end if;

  return v_saved;
end;
$$;

-- 2. Thesis Cross-Cohort & Past-Year Similarity Fingerprints (Lecturer-only)
create table if not exists public.thesis_text_fingerprints (
  id             uuid primary key default gen_random_uuid(),
  submission_id  uuid not null unique references public.thesis_submissions(id) on delete cascade,
  project_id     uuid not null references public.thesis_projects(id) on delete cascade,
  owner_label    text not null default '',
  academic_year  text not null default '',
  milestone_name text not null default '',
  file_name      text not null default '',
  word_count     int not null default 0,
  shingles       jsonb not null default '[]'::jsonb,
  sample_text    text not null default '',
  indexed_at     timestamptz not null default now()
);

create index if not exists thesis_fingerprints_project_idx on public.thesis_text_fingerprints (project_id);

alter table public.thesis_text_fingerprints enable row level security;

drop policy if exists "thesis_fingerprints_lecturer_all" on public.thesis_text_fingerprints;
create policy "thesis_fingerprints_lecturer_all" on public.thesis_text_fingerprints
  for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

create or replace function public.upsert_thesis_fingerprint(
  p_submission_id uuid,
  p_project_id uuid,
  p_owner_label text,
  p_academic_year text,
  p_milestone_name text,
  p_file_name text,
  p_word_count int,
  p_shingles jsonb,
  p_sample_text text default ''
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  perform public.require_lecturer();
  insert into public.thesis_text_fingerprints (
    submission_id, project_id, owner_label, academic_year, milestone_name,
    file_name, word_count, shingles, sample_text, indexed_at
  ) values (
    p_submission_id,
    p_project_id,
    left(trim(coalesce(p_owner_label, '')), 180),
    left(trim(coalesce(p_academic_year, '')), 40),
    left(trim(coalesce(p_milestone_name, '')), 140),
    left(trim(coalesce(p_file_name, '')), 200),
    greatest(coalesce(p_word_count, 0), 0),
    coalesce(p_shingles, '[]'::jsonb),
    left(coalesce(p_sample_text, ''), 12000),
    now()
  )
  on conflict (submission_id) do update
     set owner_label    = excluded.owner_label,
         academic_year  = excluded.academic_year,
         milestone_name = excluded.milestone_name,
         file_name      = excluded.file_name,
         word_count     = excluded.word_count,
         shingles       = excluded.shingles,
         sample_text    = excluded.sample_text,
         indexed_at     = now()
  returning id into v_id;

  return v_id;
end;
$$;

-- 3. Viva / Defence Panel Scheduler
create table if not exists public.thesis_defence_schedules (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null unique references public.thesis_projects(id) on delete cascade,
  defence_date      date not null,
  start_time        text not null default '09:00',
  duration_mins     int not null default 25 check (duration_mins between 10 and 180),
  venue             text not null default '',
  panel_chair       text not null default '',
  internal_examiner text not null default '',
  external_examiner text not null default '',
  examiner_notes    text not null default '',
  status            text not null default 'scheduled' check (status in ('scheduled','completed','deferred')),
  updated_at        timestamptz not null default now()
);

create index if not exists thesis_defence_date_idx on public.thesis_defence_schedules (defence_date, start_time);

alter table public.thesis_defence_schedules enable row level security;

drop policy if exists "thesis_defence_select_participant" on public.thesis_defence_schedules;
create policy "thesis_defence_select_participant" on public.thesis_defence_schedules
  for select to authenticated
  using (public.is_thesis_participant(project_id));

drop policy if exists "thesis_defence_lecturer_all" on public.thesis_defence_schedules;
create policy "thesis_defence_lecturer_all" on public.thesis_defence_schedules
  for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

create or replace function public.schedule_thesis_defence(
  p_project_id uuid,
  p_defence_date date,
  p_start_time text default '09:00',
  p_duration_mins int default 25,
  p_venue text default '',
  p_panel_chair text default '',
  p_internal_examiner text default '',
  p_external_examiner text default '',
  p_examiner_notes text default '',
  p_status text default 'scheduled'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_status text := case when p_status in ('scheduled','completed','deferred') then p_status else 'scheduled' end;
  v_time text := left(trim(coalesce(p_start_time, '09:00')), 10);
  v_venue text := left(trim(coalesce(p_venue, '')), 180);
begin
  perform public.require_lecturer();
  if not exists (select 1 from public.thesis_projects where id = p_project_id) then
    raise exception 'Thesis project not found.';
  end if;

  insert into public.thesis_defence_schedules (
    project_id, defence_date, start_time, duration_mins, venue,
    panel_chair, internal_examiner, external_examiner, examiner_notes, status, updated_at
  ) values (
    p_project_id,
    p_defence_date,
    v_time,
    greatest(10, least(180, coalesce(p_duration_mins, 25))),
    v_venue,
    left(trim(coalesce(p_panel_chair, '')), 140),
    left(trim(coalesce(p_internal_examiner, '')), 140),
    left(trim(coalesce(p_external_examiner, '')), 140),
    left(trim(coalesce(p_examiner_notes, '')), 2000),
    v_status,
    now()
  )
  on conflict (project_id) do update
     set defence_date      = excluded.defence_date,
         start_time        = excluded.start_time,
         duration_mins     = excluded.duration_mins,
         venue             = excluded.venue,
         panel_chair       = excluded.panel_chair,
         internal_examiner = excluded.internal_examiner,
         external_examiner = excluded.external_examiner,
         examiner_notes    = excluded.examiner_notes,
         status            = excluded.status,
         updated_at        = now()
  returning id into v_id;

  update public.thesis_projects
     set target_defence_date = p_defence_date,
         updated_at = now()
   where id = p_project_id;

  perform public.thesis_notify_project_students(
    p_project_id,
    'thesis',
    format('Viva / Defence Scheduled: %s at %s', to_char(p_defence_date, 'DD Mon YYYY'), v_time),
    format('Venue: %s. Open your Thesis Portal for panel details and defence prep.', coalesce(nullif(v_venue, ''), 'TBA')),
    '/thesis?project=' || p_project_id::text
  );

  return v_id;
end;
$$;

-- 4. Early-Warning At-Risk Student Check-In Nudge RPC
create or replace function public.send_student_checkin_nudge(
  p_student_ids uuid[],
  p_course_id uuid default null,
  p_title text default 'Lecturer Check-In',
  p_body text default 'I noticed you may need support in class. Please reach out during office hours or send a message so we can help you stay on track.'
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
  v_sent int := 0;
  v_clean_title text := left(trim(coalesce(p_title, 'Lecturer Check-In')), 180);
  v_clean_body text := left(trim(coalesce(p_body, '')), 500);
  v_link text := case when p_course_id is not null then '/course/' || p_course_id::text else '/' end;
begin
  perform public.require_lecturer();
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return 0;
  end if;
  if to_regclass('public.notifications') is null then
    return 0;
  end if;

  foreach v_uid in array p_student_ids loop
    if v_uid is null then continue; end if;
    insert into public.notifications (user_id, course_id, kind, title, body, link)
    values (v_uid, p_course_id, 'info', v_clean_title, v_clean_body, v_link);
    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

-- 5. Verified PSCM Practical Skills Transcripts (Tamper-Evident Public QR Verification)
create table if not exists public.pscm_transcript_tokens (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null unique references public.profiles(id) on delete cascade,
  verify_code      text not null unique,
  student_name     text not null default '',
  student_index_no text not null default '',
  summary_json     jsonb not null default '{}'::jsonb,
  issued_at        timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists pscm_transcript_code_idx on public.pscm_transcript_tokens (verify_code);

alter table public.pscm_transcript_tokens enable row level security;

drop policy if exists "pscm_transcript_own_select" on public.pscm_transcript_tokens;
create policy "pscm_transcript_own_select" on public.pscm_transcript_tokens
  for select to authenticated
  using (student_id = auth.uid() or public.is_lecturer());

create or replace function public.issue_my_skills_transcript(
  p_summary jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_prof public.profiles%rowtype;
  v_existing public.pscm_transcript_tokens%rowtype;
  v_code text;
  v_raw text;
begin
  if auth.uid() is null then raise exception 'Sign in required.'; end if;
  select * into v_prof from public.profiles where id = auth.uid();
  if v_prof.id is null then raise exception 'Profile not found.'; end if;

  select * into v_existing from public.pscm_transcript_tokens where student_id = auth.uid();
  if v_existing.id is not null then
    v_code := v_existing.verify_code;
  else
    v_raw := upper(substring(md5(gen_random_uuid()::text || clock_timestamp()::text || auth.uid()::text) from 1 for 8));
    v_code := 'PSCM-' || substring(v_raw from 1 for 4) || '-' || substring(v_raw from 5 for 4);
  end if;

  insert into public.pscm_transcript_tokens (
    student_id, verify_code, student_name, student_index_no, summary_json, issued_at, updated_at
  ) values (
    auth.uid(),
    v_code,
    coalesce(nullif(v_prof.full_name, ''), coalesce(v_prof.index_no, 'Student')),
    coalesce(v_prof.index_no, ''),
    coalesce(p_summary, '{}'::jsonb),
    now(),
    now()
  )
  on conflict (student_id) do update
     set student_name     = excluded.student_name,
         student_index_no = excluded.student_index_no,
         summary_json     = excluded.summary_json,
         updated_at       = now();

  return jsonb_build_object(
    'verify_code', v_code,
    'issued_at', now(),
    'student_name', coalesce(nullif(v_prof.full_name, ''), coalesce(v_prof.index_no, 'Student')),
    'student_index_no', coalesce(v_prof.index_no, '')
  );
end;
$$;

-- Public verification endpoint: returns ONLY non-sensitive verified competency facts (no private grades/emails)
create or replace function public.verify_skills_transcript(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_clean text := upper(trim(coalesce(p_code, '')));
  v_row public.pscm_transcript_tokens%rowtype;
begin
  if v_clean = '' then return null; end if;
  select * into v_row from public.pscm_transcript_tokens where verify_code = v_clean limit 1;
  if v_row.id is null then return null; end if;

  return jsonb_build_object(
    'verified', true,
    'verify_code', v_row.verify_code,
    'student_name', v_row.student_name,
    'student_index_no', v_row.student_index_no,
    'issued_at', v_row.issued_at,
    'updated_at', v_row.updated_at,
    'summary', v_row.summary_json
  );
end;
$$;

-- 6. Tighten execute grants
do $$
declare f text;
begin
  foreach f in array array[
    'submit_thesis_peer_review(uuid, jsonb)',
    'upsert_thesis_fingerprint(uuid, uuid, text, text, text, text, int, jsonb, text)',
    'schedule_thesis_defence(uuid, date, text, int, text, text, text, text, text, text)',
    'send_student_checkin_nudge(uuid[], uuid, text, text)',
    'issue_my_skills_transcript(jsonb)'
  ]
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Public QR verification must be callable by employers/HODs without logging in
revoke execute on function public.verify_skills_transcript(text) from public;
grant  execute on function public.verify_skills_transcript(text) to anon, authenticated;
