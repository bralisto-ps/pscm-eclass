-- ============================================================================
-- PSCM E-Class: Group Thesis Supervision & Individual Score Sheet
-- ============================================================================
-- Safe to run multiple times (idempotent). Requires Thesis Supervision Portal
-- base migration (20261127_thesis_supervision_portal.sql) to be applied first.
-- ============================================================================

-- 1. Extend thesis_projects, thesis_submissions, and thesis_meetings for groups
alter table public.thesis_projects
  add column if not exists is_group boolean not null default false,
  add column if not exists group_name text not null default '';

alter table public.thesis_submissions
  add column if not exists uploaded_by_name text not null default '';

alter table public.thesis_meetings
  add column if not exists acknowledged_by jsonb not null default '[]'::jsonb;

-- 2. Group Members table (1 row per student in a thesis project — works for solo & groups)
create table if not exists public.thesis_members (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references public.thesis_projects(id) on delete cascade,
  student_index_no text not null,
  student_id       uuid references public.profiles(id) on delete set null,
  student_name     text not null default '',
  is_leader        boolean not null default false,
  created_at       timestamptz not null default now(),
  unique (project_id, student_index_no)
);

create index if not exists thesis_members_project_idx on public.thesis_members (project_id);
create index if not exists thesis_members_student_idx on public.thesis_members (student_id);
create index if not exists thesis_members_index_no_idx on public.thesis_members (student_index_no);

-- Backfill existing individual thesis_projects into thesis_members so every project has members
insert into public.thesis_members (project_id, student_index_no, student_id, student_name, is_leader)
select tp.id, tp.student_index_no, tp.student_id, tp.student_name, true
  from public.thesis_projects tp
 where coalesce(tp.student_index_no, '') <> ''
on conflict (project_id, student_index_no) do nothing;

-- 3. Individual Member Scores table (row-level private per student for oral viva / adjustments)
create table if not exists public.thesis_member_scores (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references public.thesis_projects(id) on delete cascade,
  student_index_no text not null,
  student_id       uuid references public.profiles(id) on delete set null,
  written_score    numeric(5,2),
  viva_score       numeric(5,2),
  contribution_adj numeric(5,2) not null default 0,
  remarks          text not null default '',
  updated_at       timestamptz not null default now(),
  unique (project_id, student_index_no)
);

create index if not exists thesis_member_scores_project_idx on public.thesis_member_scores (project_id);
create index if not exists thesis_member_scores_student_idx on public.thesis_member_scores (student_id);

-- 4. Update participation helper so ALL group members share workspace & storage access
create or replace function public.is_thesis_participant(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    public.is_lecturer()
    or exists (
      select 1
        from public.thesis_projects tp
       where tp.id = p_project
         and (
           tp.student_id = auth.uid()
           or (
             tp.student_index_no <> ''
             and tp.student_index_no = (select p.index_no from public.profiles p where p.id = auth.uid())
           )
         )
    )
    or exists (
      select 1
        from public.thesis_members tm
       where tm.project_id = p_project
         and (
           tm.student_id = auth.uid()
           or (
             tm.student_index_no <> ''
             and tm.student_index_no = (select p.index_no from public.profiles p where p.id = auth.uid())
           )
         )
    );
$$;

-- 5. Enable RLS on new tables
alter table public.thesis_members       enable row level security;
alter table public.thesis_member_scores enable row level security;

drop policy if exists "thesis_members_select" on public.thesis_members;
create policy "thesis_members_select" on public.thesis_members for select to authenticated
  using (public.is_thesis_participant(project_id));

drop policy if exists "thesis_members_lecturer_all" on public.thesis_members;
create policy "thesis_members_lecturer_all" on public.thesis_members for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- Students can ONLY read their own individual score row (never teammates' private viva marks)
drop policy if exists "thesis_member_scores_select_own" on public.thesis_member_scores;
create policy "thesis_member_scores_select_own" on public.thesis_member_scores for select to authenticated
  using (
    public.is_lecturer()
    or student_id = auth.uid()
    or (
      student_index_no <> ''
      and student_index_no = (select p.index_no from public.profiles p where p.id = auth.uid())
    )
  );

drop policy if exists "thesis_member_scores_lecturer_all" on public.thesis_member_scores;
create policy "thesis_member_scores_lecturer_all" on public.thesis_member_scores for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- 6. Helper to notify ALL activated students in a thesis project (group or individual)
create or replace function public.thesis_notify_project_students(
  p_project_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_link text,
  p_exclude_uid uuid default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
begin
  for v_uid in
    select distinct uid
      from (
        select coalesce(tm.student_id, p.id) as uid
          from public.thesis_members tm
          left join public.profiles p on p.index_no = tm.student_index_no
         where tm.project_id = p_project_id
        union
        select coalesce(tp.student_id, p2.id) as uid
          from public.thesis_projects tp
          left join public.profiles p2 on p2.index_no = tp.student_index_no
         where tp.id = p_project_id
      ) t
     where uid is not null
       and (p_exclude_uid is null or uid <> p_exclude_uid)
  loop
    perform public.thesis_notify(v_uid, p_kind, p_title, p_body, p_link);
  end loop;
end;
$$;

-- 7. Update claim_my_thesis_projects to link student_id across projects, members, and scores
create or replace function public.claim_my_thesis_projects() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_idx text;
  v_cnt1 int := 0;
  v_cnt2 int := 0;
begin
  select index_no into v_idx from public.profiles where id = auth.uid();
  if coalesce(v_idx, '') = '' then return 0; end if;

  update public.thesis_projects
     set student_id = auth.uid(),
         updated_at = now()
   where student_index_no = v_idx
     and student_id is null;
  get diagnostics v_cnt1 = row_count;

  update public.thesis_members
     set student_id = auth.uid()
   where student_index_no = v_idx
     and student_id is null;
  get diagnostics v_cnt2 = row_count;

  update public.thesis_member_scores
     set student_id = auth.uid()
   where student_index_no = v_idx
     and student_id is null;

  return v_cnt1 + v_cnt2;
end;
$$;

-- 8. Keep create_thesis_project (individual) synced with thesis_members
create or replace function public.create_thesis_project(
  p_index_no text,
  p_student_name text,
  p_programme text default '',
  p_degree_level text default 'BSc',
  p_academic_year text default '',
  p_title text default 'Untitled Research Topic',
  p_research_area text default '',
  p_target_defence_date date default null,
  p_milestones jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_idx text := public.norm_index(p_index_no);
  v_name text := trim(coalesce(p_student_name, ''));
  v_prof_name text;
  v_student_uid uuid;
  v_proj_id uuid;
  v_m jsonb;
  v_i int := 0;
begin
  perform public.require_lecturer();
  if v_idx = '' then raise exception 'Student index number is required.'; end if;
  if v_name = '' then v_name := v_idx; end if;

  insert into public.roster (index_no, full_name)
  values (v_idx, v_name)
  on conflict (index_no) do nothing;

  v_student_uid := null;
  v_prof_name := null;
  select id, nullif(full_name, '')
    into v_student_uid, v_prof_name
    from public.profiles
   where index_no = v_idx
   limit 1;
  if found and v_prof_name is not null then v_name := v_prof_name; end if;

  insert into public.thesis_projects (
    supervisor_id, student_index_no, student_id, student_name,
    programme, degree_level, academic_year, title, research_area, target_defence_date,
    is_group, group_name
  ) values (
    auth.uid(), v_idx, v_student_uid, v_name,
    trim(coalesce(p_programme, '')),
    case when p_degree_level in ('HND','BSc','BBA','MSc','MBA','MPhil','PhD') then p_degree_level else 'BSc' end,
    trim(coalesce(p_academic_year, '')),
    coalesce(nullif(trim(coalesce(p_title, '')), ''), 'Untitled Research Topic'),
    trim(coalesce(p_research_area, '')),
    p_target_defence_date,
    false, ''
  ) returning id into v_proj_id;

  insert into public.thesis_members (project_id, student_index_no, student_id, student_name, is_leader)
  values (v_proj_id, v_idx, v_student_uid, v_name, true)
  on conflict (project_id, student_index_no) do nothing;

  for v_m in select * from jsonb_array_elements(coalesce(p_milestones, '[]'::jsonb)) loop
    v_i := v_i + 1;
    insert into public.thesis_milestones (project_id, stage_key, title, sort_order, due_date)
    values (
      v_proj_id,
      coalesce(nullif(trim(v_m->>'stage_key'), ''), 'stage_' || v_i),
      coalesce(nullif(trim(v_m->>'title'), ''), 'Stage ' || v_i),
      coalesce((v_m->>'sort_order')::int, v_i),
      case when coalesce(v_m->>'due_date', '') <> '' then (v_m->>'due_date')::date else null end
    ) on conflict (project_id, stage_key) do nothing;
  end loop;

  perform public.thesis_notify_project_students(
    v_proj_id,
    'thesis',
    'Thesis Supervision Workspace Ready',
    'Your supervisor added you to the Thesis Portal: ' || coalesce(nullif(trim(p_title), ''), 'Research Supervision'),
    '/thesis?project=' || v_proj_id::text
  );

  return v_proj_id;
end;
$$;

-- 9. Create an Undergraduate / Research Group Thesis Project with multiple members
create or replace function public.create_thesis_group_project(
  p_group_name text,
  p_members jsonb,
  p_programme text default '',
  p_degree_level text default 'BSc',
  p_academic_year text default '',
  p_title text default 'Untitled Research Topic',
  p_research_area text default '',
  p_target_defence_date date default null,
  p_milestones jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_group_name text := left(trim(coalesce(p_group_name, '')), 120);
  v_proj_id uuid;
  v_lead_idx text := '';
  v_lead_name text := '';
  v_lead_uid uuid := null;
  v_mem jsonb;
  v_idx text;
  v_name text;
  v_prof_name text;
  v_uid uuid;
  v_is_lead boolean;
  v_added int := 0;
  v_m jsonb;
  v_i int := 0;
begin
  perform public.require_lecturer();
  if p_members is null or jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) = 0 then
    raise exception 'Add at least one group member with an index number.';
  end if;

  -- Identify group leader (or first valid member)
  for v_mem in select * from jsonb_array_elements(p_members) loop
    v_idx := public.norm_index(coalesce(v_mem->>'index_no', ''));
    if v_idx = '' then continue; end if;
    v_name := trim(coalesce(v_mem->>'student_name', ''));
    if v_name = '' then v_name := v_idx; end if;
    v_is_lead := coalesce((v_mem->>'is_leader')::boolean, false);

    if v_lead_idx = '' or v_is_lead then
      v_lead_idx := v_idx;
      v_lead_name := v_name;
      v_lead_uid := null;
      v_prof_name := null;
      select id, nullif(full_name, '')
        into v_lead_uid, v_prof_name
        from public.profiles
       where index_no = v_idx
       limit 1;
      if found and v_prof_name is not null then v_lead_name := v_prof_name; end if;
      if v_is_lead then exit; end if;
    end if;
  end loop;

  if v_lead_idx = '' then
    raise exception 'Enter at least one valid student index number.';
  end if;

  if v_group_name = '' then
    v_group_name := 'Research Group (' || v_lead_name || ')';
  end if;

  insert into public.thesis_projects (
    supervisor_id, student_index_no, student_id, student_name,
    programme, degree_level, academic_year, title, research_area, target_defence_date,
    is_group, group_name
  ) values (
    auth.uid(), v_lead_idx, v_lead_uid, v_lead_name,
    trim(coalesce(p_programme, '')),
    case when p_degree_level in ('HND','BSc','BBA','MSc','MBA','MPhil','PhD') then p_degree_level else 'BSc' end,
    trim(coalesce(p_academic_year, '')),
    coalesce(nullif(trim(coalesce(p_title, '')), ''), 'Untitled Research Topic'),
    trim(coalesce(p_research_area, '')),
    p_target_defence_date,
    true, v_group_name
  ) returning id into v_proj_id;

  -- Insert all members & ensure each is in roster so they can activate their account
  for v_mem in select * from jsonb_array_elements(p_members) loop
    v_idx := public.norm_index(coalesce(v_mem->>'index_no', ''));
    if v_idx = '' then continue; end if;
    v_name := trim(coalesce(v_mem->>'student_name', ''));
    if v_name = '' then v_name := v_idx; end if;
    v_is_lead := (v_idx = v_lead_idx);

    insert into public.roster (index_no, full_name)
    values (v_idx, v_name)
    on conflict (index_no) do nothing;

    v_uid := null;
    v_prof_name := null;
    select id, nullif(full_name, '')
      into v_uid, v_prof_name
      from public.profiles
     where index_no = v_idx
     limit 1;
    if found and v_prof_name is not null then v_name := v_prof_name; end if;

    insert into public.thesis_members (project_id, student_index_no, student_id, student_name, is_leader)
    values (v_proj_id, v_idx, v_uid, v_name, v_is_lead)
    on conflict (project_id, student_index_no) do nothing;

    v_added := v_added + 1;
  end loop;

  if v_added = 0 then
    delete from public.thesis_projects where id = v_proj_id;
    raise exception 'No valid group members found.';
  end if;

  for v_m in select * from jsonb_array_elements(coalesce(p_milestones, '[]'::jsonb)) loop
    v_i := v_i + 1;
    insert into public.thesis_milestones (project_id, stage_key, title, sort_order, due_date)
    values (
      v_proj_id,
      coalesce(nullif(trim(v_m->>'stage_key'), ''), 'stage_' || v_i),
      coalesce(nullif(trim(v_m->>'title'), ''), 'Stage ' || v_i),
      coalesce((v_m->>'sort_order')::int, v_i),
      case when coalesce(v_m->>'due_date', '') <> '' then (v_m->>'due_date')::date else null end
    ) on conflict (project_id, stage_key) do nothing;
  end loop;

  perform public.thesis_notify_project_students(
    v_proj_id,
    'thesis',
    format('Group Thesis Workspace Ready (%s)', v_group_name),
    'Your supervisor added your group to the Thesis Portal: ' || coalesce(nullif(trim(p_title), ''), 'Research Supervision'),
    '/thesis?project=' || v_proj_id::text
  );

  return v_proj_id;
end;
$$;

-- 10. Add / remove a member inside an existing thesis project
create or replace function public.add_thesis_member(
  p_project_id uuid,
  p_index_no text,
  p_student_name text,
  p_is_leader boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_proj public.thesis_projects%rowtype;
  v_idx text := public.norm_index(p_index_no);
  v_name text := trim(coalesce(p_student_name, ''));
  v_prof_name text;
  v_uid uuid;
  v_member_id uuid;
  v_cnt int;
begin
  perform public.require_lecturer();
  if v_idx = '' then raise exception 'Student index number is required.'; end if;
  if v_name = '' then v_name := v_idx; end if;

  select * into v_proj from public.thesis_projects where id = p_project_id;
  if v_proj.id is null then raise exception 'Thesis project not found.'; end if;

  insert into public.roster (index_no, full_name)
  values (v_idx, v_name)
  on conflict (index_no) do nothing;

  v_uid := null;
  v_prof_name := null;
  select id, nullif(full_name, '')
    into v_uid, v_prof_name
    from public.profiles
   where index_no = v_idx
   limit 1;
  if found and v_prof_name is not null then v_name := v_prof_name; end if;

  if p_is_leader then
    update public.thesis_members set is_leader = false where project_id = p_project_id;
  end if;

  insert into public.thesis_members (project_id, student_index_no, student_id, student_name, is_leader)
  values (p_project_id, v_idx, v_uid, v_name, coalesce(p_is_leader, false))
  on conflict (project_id, student_index_no) do update
     set student_name = excluded.student_name,
         student_id   = coalesce(excluded.student_id, public.thesis_members.student_id),
         is_leader    = case when excluded.is_leader then true else public.thesis_members.is_leader end
  returning id into v_member_id;

  select count(*) into v_cnt from public.thesis_members where project_id = p_project_id;

  update public.thesis_projects
     set is_group = (v_cnt > 1 or is_group),
         group_name = case
           when (v_cnt > 1 or is_group) and trim(coalesce(group_name, '')) = ''
             then 'Group (' || student_name || ')'
           else group_name
         end,
         student_index_no = case when p_is_leader then v_idx else student_index_no end,
         student_name     = case when p_is_leader then v_name else student_name end,
         student_id       = case when p_is_leader then v_uid else student_id end,
         updated_at       = now()
   where id = p_project_id;

  if v_uid is not null then
    perform public.thesis_notify(
      v_uid,
      'thesis',
      'Added to Thesis Supervision Group',
      'Your supervisor added you to: ' || coalesce(nullif(v_proj.group_name, ''), v_proj.title),
      '/thesis?project=' || p_project_id::text
    );
  end if;

  return v_member_id;
end;
$$;

create or replace function public.remove_thesis_member(p_member_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_mem public.thesis_members%rowtype;
  v_remaining int;
  v_next public.thesis_members%rowtype;
begin
  perform public.require_lecturer();
  select * into v_mem from public.thesis_members where id = p_member_id;
  if v_mem.id is null then raise exception 'Member not found.'; end if;

  select count(*) into v_remaining from public.thesis_members where project_id = v_mem.project_id;
  if v_remaining <= 1 then
    raise exception 'A thesis project must keep at least one member. Remove the project instead.';
  end if;

  delete from public.thesis_member_scores
   where project_id = v_mem.project_id
     and student_index_no = v_mem.student_index_no;

  delete from public.thesis_members where id = p_member_id;

  if v_mem.is_leader then
    select * into v_next
      from public.thesis_members
     where project_id = v_mem.project_id
     order by created_at asc
     limit 1;
    if v_next.id is not null then
      update public.thesis_members set is_leader = true where id = v_next.id;
      update public.thesis_projects
         set student_index_no = v_next.student_index_no,
             student_name     = v_next.student_name,
             student_id       = v_next.student_id,
             updated_at       = now()
       where id = v_mem.project_id;
    end if;
  else
    update public.thesis_projects set updated_at = now() where id = v_mem.project_id;
  end if;

  return true;
end;
$$;

-- 11. Save per-student individual scores (viva, written override, contribution adj, remarks)
create or replace function public.save_thesis_member_scores(
  p_project_id uuid,
  p_scores jsonb
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_idx text;
  v_written numeric(5,2);
  v_viva numeric(5,2);
  v_adj numeric(5,2);
  v_remarks text;
  v_uid uuid;
  v_saved int := 0;
begin
  perform public.require_lecturer();
  if not exists (select 1 from public.thesis_projects where id = p_project_id) then
    raise exception 'Thesis project not found.';
  end if;
  if p_scores is null or jsonb_typeof(p_scores) <> 'array' then
    return 0;
  end if;

  for v_item in select * from jsonb_array_elements(p_scores) loop
    v_idx := public.norm_index(coalesce(v_item->>'student_index_no', ''));
    if v_idx = '' then continue; end if;

    v_written := case
      when coalesce(v_item->>'written_score', '') = '' then null
      else greatest(0, least(90, (v_item->>'written_score')::numeric(5,2)))
    end;

    v_viva := case
      when coalesce(v_item->>'viva_score', '') = '' then null
      else greatest(0, least(10, (v_item->>'viva_score')::numeric(5,2)))
    end;

    v_adj := case
      when coalesce(v_item->>'contribution_adj', '') = '' then 0
      else greatest(-20, least(20, (v_item->>'contribution_adj')::numeric(5,2)))
    end;

    v_remarks := left(trim(coalesce(v_item->>'remarks', '')), 500);

    select coalesce(tm.student_id, p.id)
      into v_uid
      from public.thesis_members tm
      left join public.profiles p on p.index_no = tm.student_index_no
     where tm.project_id = p_project_id
       and tm.student_index_no = v_idx
     limit 1;

    insert into public.thesis_member_scores (
      project_id, student_index_no, student_id, written_score, viva_score, contribution_adj, remarks, updated_at
    ) values (
      p_project_id, v_idx, v_uid, v_written, v_viva, v_adj, v_remarks, now()
    )
    on conflict (project_id, student_index_no) do update
       set student_id       = coalesce(excluded.student_id, public.thesis_member_scores.student_id),
           written_score    = excluded.written_score,
           viva_score       = excluded.viva_score,
           contribution_adj = excluded.contribution_adj,
           remarks          = excluded.remarks,
           updated_at       = now();

    v_saved := v_saved + 1;
  end loop;

  update public.thesis_projects set updated_at = now() where id = p_project_id;
  return v_saved;
end;
$$;

-- 12. Upgrade existing thesis RPCs for group notifications, uploader tracking & per-member meeting acks
create or replace function public.submit_thesis_version(
  p_project_id uuid,
  p_milestone_id uuid,
  p_file_path text,
  p_file_name text,
  p_file_size bigint default 0,
  p_mime_type text default '',
  p_student_note text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_proj public.thesis_projects%rowtype;
  v_mile public.thesis_milestones%rowtype;
  v_uploader_name text;
  v_next_ver int;
  v_sub_id uuid;
  v_label text;
begin
  if not public.is_thesis_participant(p_project_id) then
    raise exception 'You do not have access to this thesis project.';
  end if;

  select * into v_proj from public.thesis_projects where id = p_project_id;
  select * into v_mile from public.thesis_milestones where id = p_milestone_id and project_id = p_project_id;
  if v_mile.id is null then raise exception 'Thesis milestone not found.'; end if;

  select coalesce(nullif(full_name, ''), nullif(index_no, ''), v_proj.student_name)
    into v_uploader_name
    from public.profiles
   where id = auth.uid();
  if coalesce(v_uploader_name, '') = '' then v_uploader_name := v_proj.student_name; end if;

  select coalesce(max(version_no), 0) + 1
    into v_next_ver
    from public.thesis_submissions
   where milestone_id = p_milestone_id;

  insert into public.thesis_submissions (
    project_id, milestone_id, version_no, uploaded_by, uploaded_by_name,
    file_path, file_name, file_size, mime_type, student_note
  ) values (
    p_project_id, p_milestone_id, v_next_ver, auth.uid(), v_uploader_name,
    p_file_path, left(trim(coalesce(p_file_name, 'draft')), 240),
    greatest(coalesce(p_file_size, 0), 0), left(coalesce(p_mime_type, ''), 120),
    left(trim(coalesce(p_student_note, '')), 2000)
  ) returning id into v_sub_id;

  update public.thesis_milestones
     set status = 'submitted',
         latest_version_no = v_next_ver,
         updated_at = now()
   where id = p_milestone_id;

  update public.thesis_projects
     set updated_at = now()
   where id = p_project_id;

  v_label := case when v_proj.is_group and trim(v_proj.group_name) <> ''
    then v_proj.group_name || ' (' || v_uploader_name || ')'
    else v_uploader_name end;

  -- Notify supervisor
  if v_proj.supervisor_id is not null and v_proj.supervisor_id <> auth.uid() then
    perform public.thesis_notify(
      v_proj.supervisor_id,
      'thesis',
      format('New Draft v%s: %s', v_next_ver, v_label),
      format('%s — %s (%s)', v_mile.title, p_file_name, coalesce(nullif(left(trim(p_student_note), 140), ''), 'Ready for your review')),
      '/teach/thesis?project=' || p_project_id::text
    );
  else
    perform public.thesis_notify(
      p.id,
      'thesis',
      format('New Draft v%s: %s', v_next_ver, v_label),
      format('%s — %s', v_mile.title, p_file_name),
      '/teach/thesis?project=' || p_project_id::text
    )
    from public.profiles p
    where p.role = 'lecturer' and p.id <> auth.uid();
  end if;

  -- Notify group teammates (excluding uploader)
  if v_proj.is_group then
    perform public.thesis_notify_project_students(
      p_project_id,
      'thesis',
      format('Group Draft Uploaded (v%s): %s', v_next_ver, v_mile.title),
      format('%s uploaded %s for your group.', v_uploader_name, p_file_name),
      '/thesis?project=' || p_project_id::text,
      auth.uid()
    );
  end if;

  return jsonb_build_object('submission_id', v_sub_id, 'version_no', v_next_ver);
end;
$$;

create or replace function public.review_thesis_submission(
  p_submission_id uuid,
  p_review_status text,
  p_feedback text default '',
  p_reviewed_file_path text default null,
  p_reviewed_file_name text default null
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_sub public.thesis_submissions%rowtype;
  v_proj public.thesis_projects%rowtype;
  v_mile public.thesis_milestones%rowtype;
  v_status text;
  v_title text;
begin
  perform public.require_lecturer();
  select * into v_sub from public.thesis_submissions where id = p_submission_id;
  if v_sub.id is null then raise exception 'Submission not found.'; end if;

  v_status := case
    when p_review_status in ('under_review','revisions_requested','approved') then p_review_status
    else 'under_review'
  end;

  select * into v_proj from public.thesis_projects where id = v_sub.project_id;
  select * into v_mile from public.thesis_milestones where id = v_sub.milestone_id;

  update public.thesis_submissions
     set review_status      = v_status,
         supervisor_feedback = left(trim(coalesce(p_feedback, '')), 6000),
         reviewed_file_path = coalesce(nullif(p_reviewed_file_path, ''), reviewed_file_path),
         reviewed_file_name = coalesce(nullif(p_reviewed_file_name, ''), reviewed_file_name),
         reviewed_by        = auth.uid(),
         reviewed_at        = now()
   where id = p_submission_id;

  update public.thesis_milestones
     set status     = v_status,
         updated_at = now()
   where id = v_sub.milestone_id;

  update public.thesis_projects set updated_at = now() where id = v_sub.project_id;

  v_title := case v_status
    when 'approved' then format('Milestone Approved: %s (v%s)', v_mile.title, v_sub.version_no)
    when 'revisions_requested' then format('Revisions Requested: %s (v%s)', v_mile.title, v_sub.version_no)
    else format('Supervisor Reviewing: %s (v%s)', v_mile.title, v_sub.version_no)
  end;

  perform public.thesis_notify_project_students(
    v_proj.id,
    'thesis',
    v_title,
    coalesce(nullif(left(trim(p_feedback), 240), ''), 'Open your Thesis Portal to view feedback and comments.'),
    '/thesis?project=' || v_proj.id::text
  );

  return true;
end;
$$;

create or replace function public.save_thesis_annotations(
  p_submission_id uuid,
  p_annotations jsonb
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_sub public.thesis_submissions%rowtype;
  v_proj public.thesis_projects%rowtype;
  v_mile public.thesis_milestones%rowtype;
  v_cnt int := coalesce(jsonb_array_length(p_annotations), 0);
begin
  perform public.require_lecturer();
  select * into v_sub from public.thesis_submissions where id = p_submission_id;
  if v_sub.id is null then raise exception 'Submission not found.'; end if;

  select * into v_proj from public.thesis_projects where id = v_sub.project_id;
  select * into v_mile from public.thesis_milestones where id = v_sub.milestone_id;

  update public.thesis_submissions
     set annotations = coalesce(p_annotations, '[]'::jsonb),
         reviewed_at = coalesce(reviewed_at, now())
   where id = p_submission_id;

  update public.thesis_projects set updated_at = now() where id = v_sub.project_id;

  perform public.thesis_notify_project_students(
    v_proj.id,
    'thesis',
    format('Inline Comments (%s): %s v%s', v_cnt, v_mile.title, v_sub.version_no),
    format('Your supervisor saved %s inline annotation%s on your draft. Open the Thesis Portal to view them on the page.', v_cnt, case when v_cnt = 1 then '' else 's' end),
    '/thesis?project=' || v_proj.id::text
  );

  return true;
end;
$$;

create or replace function public.reply_thesis_annotation(
  p_submission_id uuid,
  p_annotation_id text,
  p_reply text,
  p_resolved boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sub public.thesis_submissions%rowtype;
  v_proj public.thesis_projects%rowtype;
  v_mile public.thesis_milestones%rowtype;
  v_sender_name text;
  v_updated jsonb;
  v_reply_clean text := left(trim(coalesce(p_reply, '')), 1000);
begin
  select * into v_sub from public.thesis_submissions where id = p_submission_id;
  if v_sub.id is null then raise exception 'Submission not found.'; end if;
  if not public.is_thesis_participant(v_sub.project_id) then
    raise exception 'Permission denied.';
  end if;

  select * into v_proj from public.thesis_projects where id = v_sub.project_id;
  select * into v_mile from public.thesis_milestones where id = v_sub.milestone_id;
  select coalesce(nullif(full_name, ''), nullif(index_no, ''), v_proj.student_name)
    into v_sender_name
    from public.profiles
   where id = auth.uid();

  select coalesce(
    jsonb_agg(
      case
        when (el->>'id') = p_annotation_id then
          el || jsonb_build_object(
            'studentReply', v_reply_clean,
            'studentReplyBy', coalesce(v_sender_name, ''),
            'studentResolved', coalesce(p_resolved, false),
            'repliedAt', now()
          )
        else el
      end
    ),
    '[]'::jsonb
  )
    into v_updated
    from jsonb_array_elements(coalesce(v_sub.annotations, '[]'::jsonb)) as el;

  update public.thesis_submissions
     set annotations = v_updated
   where id = p_submission_id;

  if not public.is_lecturer() and v_proj.supervisor_id is not null then
    perform public.thesis_notify(
      v_proj.supervisor_id,
      'thesis',
      format('Comment Reply: %s (%s v%s)', coalesce(v_sender_name, v_proj.student_name), v_mile.title, v_sub.version_no),
      coalesce(nullif(v_reply_clean, ''), 'Student marked an inline comment as addressed.'),
      '/teach/thesis?project=' || v_proj.id::text
    );
  end if;

  return v_updated;
end;
$$;

create or replace function public.log_thesis_meeting(
  p_project_id uuid,
  p_meeting_date timestamptz,
  p_mode text default 'in_person',
  p_summary text default '',
  p_action_items jsonb default '[]'::jsonb,
  p_next_meeting_date date default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_proj public.thesis_projects%rowtype;
  v_id uuid;
begin
  perform public.require_lecturer();
  select * into v_proj from public.thesis_projects where id = p_project_id;
  if v_proj.id is null then raise exception 'Thesis project not found.'; end if;

  insert into public.thesis_meetings (
    project_id, meeting_date, mode, summary, action_items, next_meeting_date, created_by
  ) values (
    p_project_id,
    coalesce(p_meeting_date, now()),
    case when p_mode in ('in_person','online','phone') then p_mode else 'in_person' end,
    left(trim(coalesce(p_summary, '')), 4000),
    coalesce(p_action_items, '[]'::jsonb),
    p_next_meeting_date,
    auth.uid()
  ) returning id into v_id;

  update public.thesis_projects set updated_at = now() where id = p_project_id;

  perform public.thesis_notify_project_students(
    p_project_id,
    'thesis',
    'New Supervision Meeting Log',
    coalesce(nullif(left(trim(p_summary), 200), ''), 'Your supervisor logged meeting notes and action items. Please review and acknowledge.'),
    '/thesis?project=' || p_project_id::text
  );

  return v_id;
end;
$$;

-- Per-member meeting acknowledgement (tracks each individual student who acknowledged)
create or replace function public.acknowledge_thesis_meeting(p_meeting_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_m public.thesis_meetings%rowtype;
  v_prof public.profiles%rowtype;
  v_existing jsonb;
  v_already boolean;
begin
  select * into v_m from public.thesis_meetings where id = p_meeting_id;
  if v_m.id is null then raise exception 'Meeting record not found.'; end if;
  if not public.is_thesis_participant(v_m.project_id) then raise exception 'Permission denied.'; end if;

  select * into v_prof from public.profiles where id = auth.uid();
  v_existing := coalesce(v_m.acknowledged_by, '[]'::jsonb);

  select exists (
    select 1
      from jsonb_array_elements(v_existing) el
     where (el->>'user_id') = auth.uid()::text
  ) into v_already;

  if not v_already then
    v_existing := v_existing || jsonb_build_array(
      jsonb_build_object(
        'user_id', auth.uid()::text,
        'index_no', coalesce(v_prof.index_no, ''),
        'name', coalesce(nullif(v_prof.full_name, ''), coalesce(v_prof.index_no, 'Student')),
        'at', now()
      )
    );
  end if;

  update public.thesis_meetings
     set student_acknowledged_at = coalesce(student_acknowledged_at, now()),
         acknowledged_by = v_existing
   where id = p_meeting_id;

  return true;
end;
$$;

create or replace function public.post_thesis_message(
  p_project_id uuid,
  p_body text,
  p_milestone_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_proj public.thesis_projects%rowtype;
  v_sender public.profiles%rowtype;
  v_clean text := left(trim(coalesce(p_body, '')), 3000);
  v_msg_id uuid;
  v_sender_label text;
begin
  if v_clean = '' then raise exception 'Message cannot be empty.'; end if;
  if not public.is_thesis_participant(p_project_id) then raise exception 'Permission denied.'; end if;

  select * into v_proj from public.thesis_projects where id = p_project_id;
  select * into v_sender from public.profiles where id = auth.uid();

  v_sender_label := coalesce(
    nullif(v_sender.full_name, ''),
    case when public.is_lecturer() then 'Supervisor' else coalesce(nullif(v_sender.index_no, ''), v_proj.student_name) end
  );

  insert into public.thesis_messages (
    project_id, milestone_id, sender_id, sender_role, sender_name, body
  ) values (
    p_project_id,
    p_milestone_id,
    auth.uid(),
    case when public.is_lecturer() then 'lecturer' else 'student' end,
    v_sender_label,
    v_clean
  ) returning id into v_msg_id;

  update public.thesis_projects set updated_at = now() where id = p_project_id;

  if public.is_lecturer() then
    perform public.thesis_notify_project_students(
      p_project_id,
      'thesis',
      'Supervisor Message: ' || left(coalesce(nullif(v_proj.group_name, ''), v_proj.title), 70),
      left(v_clean, 240),
      '/thesis?project=' || p_project_id::text
    );
  else
    if v_proj.supervisor_id is not null and v_proj.supervisor_id <> auth.uid() then
      perform public.thesis_notify(
        v_proj.supervisor_id,
        'thesis',
        'Thesis Message from ' || v_sender_label || case when v_proj.is_group and v_proj.group_name <> '' then ' (' || v_proj.group_name || ')' else '' end,
        left(v_clean, 240),
        '/teach/thesis?project=' || p_project_id::text
      );
    else
      perform public.thesis_notify(
        p.id,
        'thesis',
        'Thesis Message from ' || v_sender_label,
        left(v_clean, 240),
        '/teach/thesis?project=' || p_project_id::text
      )
      from public.profiles p
      where p.role = 'lecturer' and p.id <> auth.uid();
    end if;

    -- Also notify group teammates so everyone stays in the loop
    if v_proj.is_group then
      perform public.thesis_notify_project_students(
        p_project_id,
        'thesis',
        format('Group Message from %s', v_sender_label),
        left(v_clean, 240),
        '/thesis?project=' || p_project_id::text,
        auth.uid()
      );
    end if;
  end if;

  return v_msg_id;
end;
$$;

-- 13. Tighten execute grants on all new & updated RPCs
do $$
declare f text;
begin
  foreach f in array array[
    'is_thesis_participant(uuid)',
    'thesis_notify_project_students(uuid, text, text, text, text, uuid)',
    'claim_my_thesis_projects()',
    'create_thesis_project(text, text, text, text, text, text, text, date, jsonb)',
    'create_thesis_group_project(text, jsonb, text, text, text, text, text, date, jsonb)',
    'add_thesis_member(uuid, text, text, boolean)',
    'remove_thesis_member(uuid)',
    'save_thesis_member_scores(uuid, jsonb)',
    'submit_thesis_version(uuid, uuid, text, text, bigint, text, text)',
    'review_thesis_submission(uuid, text, text, text, text)',
    'save_thesis_annotations(uuid, jsonb)',
    'reply_thesis_annotation(uuid, text, text, boolean)',
    'log_thesis_meeting(uuid, timestamptz, text, text, jsonb, date)',
    'acknowledge_thesis_meeting(uuid)',
    'post_thesis_message(uuid, text, uuid)'
  ]
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
