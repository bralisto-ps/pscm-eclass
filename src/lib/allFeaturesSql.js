// Auto-synced from supabase/schema.sql Sections 15-18C
export const ALL_NEW_FEATURES_SQL = "-- =====================================================================\n-- 15. PSCM E-Class Feature Pack (Features 1-7):\n--     Multi-Select Questions, Question Diagrams, Hall Access PIN,\n--     Short-Answer Clustering & One-Click Regrade, Material Read Tracking\n-- =====================================================================\n\n-- 1. Schema extensions (idempotent)\nalter table public.questions drop constraint if exists questions_kind_check;\nalter table public.questions add constraint questions_kind_check\n  check (kind in ('mcq','multiselect','truefalse','numeric','short','essay'));\n\nalter table public.questions add column if not exists image_path text not null default '';\nalter table public.quizzes add column if not exists access_pin text not null default '';\n\n-- 2. Public-read CDN Storage bucket for Question Diagrams (lecturer-only write)\ninsert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values\n  ('question_media', 'question_media', true, 5242880,\n   array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'])\non conflict (id) do update\n  set public = excluded.public,\n      file_size_limit = excluded.file_size_limit,\n      allowed_mime_types = excluded.allowed_mime_types;\n\ndrop policy if exists \"question media read\" on storage.objects;\ncreate policy \"question media read\" on storage.objects for select to public\n  using (bucket_id = 'question_media');\n\ndrop policy if exists \"question media insert\" on storage.objects;\ncreate policy \"question media insert\" on storage.objects for insert to authenticated\n  with check (bucket_id = 'question_media' and public.is_lecturer());\n\ndrop policy if exists \"question media update\" on storage.objects;\ncreate policy \"question media update\" on storage.objects for update to authenticated\n  using (bucket_id = 'question_media' and public.is_lecturer())\n  with check (bucket_id = 'question_media' and public.is_lecturer());\n\ndrop policy if exists \"question media delete\" on storage.objects;\ncreate policy \"question media delete\" on storage.objects for delete to authenticated\n  using (bucket_id = 'question_media' and public.is_lecturer());\n\n-- 3. Shared grading helper supporting MCQ, Multi-Select (with partial credit),\n--    True/False, Numeric/Formula, Short Answer & Essay\ncreate or replace function public.eval_question_grade(\n  q public.questions,\n  v jsonb,\n  p_seed int\n)\nreturns table (is_correct boolean, marks_awarded numeric, feedback text)\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  txt text;\n  exp numeric;\n  giv numeric;\n  tol numeric;\n  corr_arr text[];\n  sel_arr text[];\n  corr_n int;\n  right_n int;\n  wrong_n int;\n  partial boolean;\nbegin\n  is_correct := null;\n  marks_awarded := null;\n  feedback := null;\n  txt := case\n    when v is null or jsonb_typeof(v) = 'array' then ''\n    else coalesce(v #>> '{}', '')\n  end;\n\n  if q.kind in ('mcq', 'truefalse') then\n    is_correct := txt <> '' and txt = coalesce(q.answer->>'correct', '');\n    marks_awarded := case when is_correct then q.marks else 0 end;\n  elsif q.kind = 'multiselect' then\n    select coalesce(array_agg(el), '{}'::text[]) into corr_arr\n      from jsonb_array_elements_text(coalesce(q.answer->'correct', '[]'::jsonb)) el;\n    if v is not null and jsonb_typeof(v) = 'array' then\n      select coalesce(array_agg(distinct el), '{}'::text[]) into sel_arr\n        from jsonb_array_elements_text(v) el;\n    else\n      sel_arr := '{}'::text[];\n    end if;\n    corr_n := coalesce(array_length(corr_arr, 1), 0);\n    right_n := coalesce((select count(*)::int from unnest(sel_arr) s where s = any(corr_arr)), 0);\n    wrong_n := coalesce((select count(*)::int from unnest(sel_arr) s where not (s = any(corr_arr))), 0);\n    partial := coalesce((q.answer->>'partial')::boolean, true);\n    if corr_n = 0 or coalesce(array_length(sel_arr, 1), 0) = 0 then\n      is_correct := false;\n      marks_awarded := 0;\n    elsif partial then\n      is_correct := (right_n = corr_n and wrong_n = 0);\n      marks_awarded := round(q.marks * greatest(0::numeric, (right_n - wrong_n)::numeric / corr_n::numeric), 2);\n    else\n      is_correct := (right_n = corr_n and wrong_n = 0);\n      marks_awarded := case when is_correct then q.marks else 0 end;\n    end if;\n  elsif q.kind = 'numeric' then\n    begin\n      exp := public.expected_value(q, p_seed);\n      giv := public.parse_number(v);\n      tol := case when q.tolerance_type = 'pct' then abs(exp) * q.tolerance / 100 else q.tolerance end;\n      is_correct := giv is not null and abs(giv - exp) <= tol + 0.0000001;\n      marks_awarded := case when is_correct then q.marks else 0 end;\n    exception when others then\n      is_correct := false;\n      marks_awarded := 0;\n      feedback := 'This question could not be marked automatically. Your lecturer will check it.';\n    end;\n  elsif q.kind = 'short' then\n    is_correct := txt <> '' and exists (\n      select 1 from jsonb_array_elements_text(coalesce(q.answer->'accepted', '[]'::jsonb)) acc\n      where public.norm_text(acc) = public.norm_text(txt)\n    );\n    marks_awarded := case when is_correct then q.marks else 0 end;\n  else -- essay\n    if trim(txt) = '' then\n      is_correct := false;\n      marks_awarded := 0;\n    end if;\n  end if;\n\n  return next;\nend;\n$$;\n\ncreate or replace function public.finalize_attempt(p_attempt uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  a   public.attempts;\n  q   public.questions;\n  v   jsonb;\n  g   record;\nbegin\n  select * into a from public.attempts where id = p_attempt for update;\n  if not found or a.status <> 'in_progress' then return; end if;\n\n  for q in select * from public.questions where id = any(a.question_order) loop\n    select r.value into v from public.responses r where r.attempt_id = a.id and r.question_id = q.id;\n    select * into g from public.eval_question_grade(q, v, a.seed);\n\n    insert into public.responses (attempt_id, question_id, value, is_correct, marks_awarded, feedback)\n    values (a.id, q.id, v, g.is_correct, g.marks_awarded, g.feedback)\n    on conflict (attempt_id, question_id)\n    do update set is_correct = excluded.is_correct,\n                  marks_awarded = excluded.marks_awarded,\n                  feedback = coalesce(excluded.feedback, public.responses.feedback);\n  end loop;\n\n  update public.attempts\n     set submitted_at = least(now(), deadline_at), status = 'marked'\n   where id = a.id;\n  perform public.recalc_attempt(a.id);\nend;\n$$;\n\n-- 4. One-click Regrade Quiz (preserves manual overrides & essays by default)\ncreate or replace function public.regrade_quiz(p_quiz uuid, p_preserve_manual boolean default true)\nreturns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  qz public.quizzes;\n  a  public.attempts;\n  q  public.questions;\n  r  public.responses;\n  g  record;\n  v_att_count int := 0;\n  v_resp_count int := 0;\nbegin\n  perform public.require_lecturer();\n  select * into qz from public.quizzes where id = p_quiz;\n  if not found then raise exception 'Quiz not found.'; end if;\n\n  for a in select * from public.attempts where quiz_id = p_quiz and status <> 'in_progress' loop\n    v_att_count := v_att_count + 1;\n    for q in select * from public.questions where id = any(a.question_order) and kind <> 'essay' loop\n      select * into r from public.responses where attempt_id = a.id and question_id = q.id;\n      if p_preserve_manual and found and r.marked_by is not null then\n        continue;\n      end if;\n      select * into g from public.eval_question_grade(q, case when found then r.value else null end, a.seed);\n      insert into public.responses (attempt_id, question_id, value, is_correct, marks_awarded, feedback)\n      values (a.id, q.id, case when found then r.value else null end, g.is_correct, g.marks_awarded, g.feedback)\n      on conflict (attempt_id, question_id)\n      do update set is_correct = excluded.is_correct,\n                    marks_awarded = excluded.marks_awarded,\n                    feedback = coalesce(excluded.feedback, public.responses.feedback);\n      v_resp_count := v_resp_count + 1;\n    end loop;\n    perform public.recalc_attempt(a.id);\n  end loop;\n\n  perform public.log_course_audit(\n    qz.course_id,\n    'quiz_regrade',\n    format('Regraded \"%s\" (%s attempts recalculated)', qz.title, v_att_count),\n    jsonb_build_object('quiz_id', p_quiz, 'attempts_updated', v_att_count, 'responses_updated', v_resp_count, 'preserve_manual', p_preserve_manual)\n  );\n\n  return jsonb_build_object('attempts_updated', v_att_count, 'responses_updated', v_resp_count);\nend;\n$$;\n\n-- 5. Short-Answer Clustering & One-Click Accept\ncreate or replace function public.short_answer_groups(p_quiz uuid)\nreturns table (\n  question_id uuid,\n  qposition int,\n  prompt text,\n  max_marks numeric,\n  accepted jsonb,\n  norm_answer text,\n  sample_answer text,\n  student_count int,\n  response_ids uuid[],\n  already_accepted boolean,\n  avg_marks numeric,\n  all_full_marks boolean\n)\nlanguage plpgsql stable security definer set search_path = public as $$\n#variable_conflict use_column\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if v_course is null then raise exception 'Quiz not found.'; end if;\n  perform public.require_staff(v_course);\n\n  return query\n  with raw as (\n    select\n      q.id as qid,\n      q.position as qpos,\n      q.prompt as qprompt,\n      q.marks as qmarks,\n      coalesce(q.answer->'accepted', '[]'::jsonb) as qacc,\n      r.id as rid,\n      trim(coalesce(r.value #>> '{}', '')) as raw_txt,\n      public.norm_text(coalesce(r.value #>> '{}', '')) as norm_txt,\n      r.marks_awarded as mk\n    from public.questions q\n    join public.responses r on r.question_id = q.id\n    join public.attempts a on a.id = r.attempt_id\n    where q.quiz_id = p_quiz\n      and q.kind = 'short'\n      and a.quiz_id = p_quiz\n      and a.status <> 'in_progress'\n      and trim(coalesce(r.value #>> '{}', '')) <> ''\n  )\n  select\n    raw.qid,\n    raw.qpos,\n    raw.qprompt,\n    raw.qmarks,\n    raw.qacc,\n    raw.norm_txt,\n    (array_agg(raw.raw_txt order by length(raw.raw_txt), raw.raw_txt))[1],\n    count(*)::int,\n    array_agg(raw.rid),\n    exists (\n      select 1 from jsonb_array_elements_text(raw.qacc) acc\n      where public.norm_text(acc) = raw.norm_txt\n    ),\n    round(avg(coalesce(raw.mk, 0)), 2),\n    bool_and(coalesce(raw.mk, 0) >= raw.qmarks)\n  from raw\n  group by raw.qid, raw.qpos, raw.qprompt, raw.qmarks, raw.qacc, raw.norm_txt\n  order by raw.qpos, count(*) desc, min(raw.raw_txt);\nend;\n$$;\n\ncreate or replace function public.accept_short_answer(p_quiz uuid, p_question uuid, p_answer text)\nreturns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  qz public.quizzes;\n  q  public.questions;\n  v_clean text := trim(coalesce(p_answer, ''));\n  v_norm text := public.norm_text(coalesce(p_answer, ''));\n  v_curr jsonb;\n  v_aids uuid[];\n  v_aid uuid;\n  v_cnt int := 0;\nbegin\n  select * into qz from public.quizzes where id = p_quiz;\n  if not found then raise exception 'Quiz not found.'; end if;\n  perform public.require_staff(qz.course_id);\n\n  select * into q from public.questions where id = p_question and quiz_id = p_quiz;\n  if not found or q.kind <> 'short' then raise exception 'Short-answer question not found.'; end if;\n  if v_norm = '' then raise exception 'Answer text cannot be blank.'; end if;\n\n  v_curr := coalesce(q.answer->'accepted', '[]'::jsonb);\n  if not exists (\n    select 1 from jsonb_array_elements_text(v_curr) acc where public.norm_text(acc) = v_norm\n  ) then\n    update public.questions\n       set answer = coalesce(answer, '{}'::jsonb) || jsonb_build_object('accepted', v_curr || to_jsonb(v_clean))\n     where id = p_question;\n  end if;\n\n  with updated as (\n    update public.responses r\n       set is_correct = true,\n           marks_awarded = q.marks,\n           marked_by = auth.uid()\n      from public.attempts a\n     where r.attempt_id = a.id\n       and a.quiz_id = p_quiz\n       and a.status <> 'in_progress'\n       and r.question_id = p_question\n       and public.norm_text(coalesce(r.value #>> '{}', '')) = v_norm\n    returning r.attempt_id\n  )\n  select count(*)::int, coalesce(array_agg(distinct attempt_id), '{}'::uuid[])\n    into v_cnt, v_aids\n    from updated;\n\n  foreach v_aid in array v_aids loop\n    perform public.recalc_attempt(v_aid);\n  end loop;\n\n  perform public.log_course_audit(\n    qz.course_id,\n    'quiz_accept_short',\n    format('Accepted short answer \"%s\" on \"%s\" (%s responses awarded)', v_clean, qz.title, v_cnt),\n    jsonb_build_object('quiz_id', p_quiz, 'question_id', p_question, 'accepted_text', v_clean, 'updated_count', v_cnt)\n  );\n\n  return jsonb_build_object('updated_count', v_cnt);\nend;\n$$;\n\n-- 6. Hall Access PIN + Multi-Select Stratified Quotas in start_attempt\ndrop function if exists public.start_attempt(uuid);\ncreate or replace function public.start_attempt(p_quiz uuid, p_pin text default null) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  qz       public.quizzes;\n  a        public.attempts;\n  w        record;\n  n        int;\n  v_order  uuid[];\n  v_dead   timestamptz;\n  v_id     uuid;\nbegin\n  select * into qz from public.quizzes where id = p_quiz;\n  if not found or not qz.published or not public.is_enrolled(qz.course_id) then\n    raise exception 'This quiz is not available to you.';\n  end if;\n\n  select * into w from public.quiz_window_for(p_quiz, auth.uid());\n  if not w.allowed then\n    raise exception 'This quiz is not open to you.';\n  end if;\n\n  -- Resume existing live attempt cleanly (no PIN re-prompt on mid-exam refresh)\n  select * into a from public.attempts\n   where quiz_id = p_quiz and student_id = auth.uid() and status = 'in_progress'\n   order by attempt_no desc limit 1;\n  if found then\n    if now() <= a.deadline_at then return a.id; end if;\n    perform public.finalize_attempt(a.id);\n  end if;\n\n  -- Check optional Hall Access PIN before creating a new attempt\n  if coalesce(trim(qz.access_pin), '') <> '' then\n    if upper(trim(coalesce(p_pin, ''))) <> upper(trim(qz.access_pin)) then\n      raise exception 'Invalid Hall Access PIN. Ask your invigilator in the exam hall.';\n    end if;\n  end if;\n\n  if w.opens_at is not null and now() < w.opens_at then\n    raise exception 'This quiz has not opened yet.';\n  end if;\n  if w.closes_at is not null and now() > w.closes_at then\n    raise exception 'This quiz has closed.';\n  end if;\n\n  select count(*) into n from public.attempts where quiz_id = p_quiz and student_id = auth.uid();\n  if not qz.is_practice and n >= qz.max_attempts + coalesce((select x.extra_attempts from public.quiz_access x\n                                                              where x.quiz_id = p_quiz and x.index_no = public.my_index()), 0) then\n    raise exception 'You have used all your attempts for this quiz.';\n  end if;\n\n  if qz.instructions ~ '<!-- QUIZ_META:(.*?)-->' then\n    declare\n      v_meta jsonb;\n      q_mcq int; q_multi int; q_tf int; q_num int; q_short int; q_essay int;\n    begin\n      v_meta := (regexp_match(qz.instructions, '<!-- QUIZ_META:(.*?)-->'))[1]::jsonb;\n      if (v_meta->>'format_quotas_enabled')::boolean = true and v_meta ? 'format_quotas' then\n        q_mcq   := coalesce(nullif(v_meta->'format_quotas'->>'mcq', '')::int, 0);\n        q_multi := coalesce(nullif(v_meta->'format_quotas'->>'multiselect', '')::int, 0);\n        q_tf    := coalesce(nullif(v_meta->'format_quotas'->>'truefalse', '')::int, 0);\n        q_num   := coalesce(nullif(v_meta->'format_quotas'->>'numeric', '')::int, 0);\n        q_short := coalesce(nullif(v_meta->'format_quotas'->>'short', '')::int, 0);\n        q_essay := coalesce(nullif(v_meta->'format_quotas'->>'essay', '')::int, 0);\n        if (q_mcq + q_multi + q_tf + q_num + q_short + q_essay) > 0 then\n          select array_agg(x.id order by case when qz.shuffle_questions then random() else 0 end, x.position, x.created_at)\n            into v_order\n            from (\n              (select id, position, created_at from public.questions where quiz_id = p_quiz and kind = 'mcq' order by random() limit nullif(q_mcq, 0))\n              union all\n              (select id, position, created_at from public.questions where quiz_id = p_quiz and kind = 'multiselect' order by random() limit nullif(q_multi, 0))\n              union all\n              (select id, position, created_at from public.questions where quiz_id = p_quiz and kind = 'truefalse' order by random() limit nullif(q_tf, 0))\n              union all\n              (select id, position, created_at from public.questions where quiz_id = p_quiz and kind = 'numeric' order by random() limit nullif(q_num, 0))\n              union all\n              (select id, position, created_at from public.questions where quiz_id = p_quiz and kind = 'short' order by random() limit nullif(q_short, 0))\n              union all\n              (select id, position, created_at from public.questions where quiz_id = p_quiz and kind = 'essay' order by random() limit nullif(q_essay, 0))\n            ) x;\n        end if;\n      end if;\n    exception when others then\n      v_order := null;\n    end;\n  end if;\n\n  if v_order is null then\n    select array_agg(x.id order by case when qz.shuffle_questions then random() else 0 end, x.position, x.created_at)\n      into v_order\n      from (select id, position, created_at from public.questions\n             where quiz_id = p_quiz\n             order by random()\n             limit coalesce(nullif(qz.pool_size, 0), 100000)) x;\n  end if;\n  if v_order is null then raise exception 'This quiz has no questions yet.'; end if;\n\n  v_dead := now() + make_interval(mins => qz.duration_minutes);\n  if w.closes_at is not null and w.closes_at < v_dead then v_dead := w.closes_at; end if;\n\n  insert into public.attempts (quiz_id, student_id, attempt_no, question_order, deadline_at)\n  values (p_quiz, auth.uid(), n + 1, v_order, v_dead)\n  returning id into v_id;\n  return v_id;\nend;\n$$;\n\n-- 7. Updated quiz visibility, attempt, review & analytics RPCs (with image_path, requires_pin, multiselect)\ncreate or replace function public.my_quizzes(p_course uuid) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare r jsonb;\nbegin\n  if not public.is_enrolled(p_course) then return '[]'::jsonb; end if;\n\n  perform public.finalize_attempt(a.id)\n     from public.attempts a join public.quizzes q on q.id = a.quiz_id\n    where q.course_id = p_course and a.student_id = auth.uid()\n      and a.status = 'in_progress' and a.deadline_at < now();\n\n  select coalesce(jsonb_agg(jsonb_build_object(\n           'id', q.id, 'title', q.title, 'instructions', q.instructions,\n           'opens_at', w.opens_at, 'closes_at', w.closes_at,\n           'duration_minutes', q.duration_minutes,\n           'max_attempts', q.max_attempts + coalesce((select x.extra_attempts from public.quiz_access x\n                                                      where x.quiz_id = q.id and x.index_no = public.my_index()), 0),\n           'is_practice', q.is_practice, 'lockdown', q.lockdown, 'max_exits', q.max_exits,\n           'no_backtrack', q.no_backtrack,\n           'requires_pin', (coalesce(trim(q.access_pin), '') <> ''),\n           'question_count', least((select count(*) from public.questions x where x.quiz_id = q.id),\n                                   coalesce(nullif(q.pool_size, 0), 100000)),\n           'total_marks', case when coalesce(q.pool_size, 0) > 0 then null\n                               else (select coalesce(sum(marks), 0) from public.questions x where x.quiz_id = q.id) end,\n           'attempts_used', (select count(*) from public.attempts a where a.quiz_id = q.id and a.student_id = auth.uid()),\n           'in_progress', (select a.id from public.attempts a where a.quiz_id = q.id and a.student_id = auth.uid()\n                             and a.status = 'in_progress' order by attempt_no desc limit 1),\n           'released', (q.results_released or q.is_practice),\n           'best', (select jsonb_build_object('attempt_id', a.id, 'status', a.status,\n                             'score', case when q.results_released or q.is_practice then a.score end,\n                             'max_score', a.max_score, 'submitted_at', a.submitted_at)\n                      from public.attempts a\n                     where a.quiz_id = q.id and a.student_id = auth.uid() and a.status <> 'in_progress'\n                     order by a.score desc nulls last, a.submitted_at desc limit 1))\n         order by coalesce(w.opens_at, q.created_at)), '[]'::jsonb)\n    into r\n    from public.quizzes q\n    cross join lateral public.quiz_window_for(q.id, auth.uid()) w\n   where q.course_id = p_course and q.published and w.allowed;\n\n  return r;\nend;\n$$;\n\ndrop function if exists public.get_attempt(uuid, text);\ncreate or replace function public.get_attempt(p_attempt uuid, p_device text default null) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare a public.attempts; qz public.quizzes; c public.courses; pr public.profiles; qs jsonb;\nbegin\n  select * into a from public.attempts where id = p_attempt and student_id = auth.uid();\n  if not found then raise exception 'Attempt not found.'; end if;\n\n  if a.status = 'in_progress' and now() > a.deadline_at then\n    perform public.finalize_attempt(a.id);\n    select * into a from public.attempts where id = p_attempt;\n  end if;\n\n  if a.status = 'in_progress' and coalesce(p_device, '') <> '' and not (left(p_device, 80) = any(a.devices)) then\n    update public.attempts set devices = array_append(devices, left(p_device, 80)) where id = a.id\n    returning * into a;\n  end if;\n\n  select * into qz from public.quizzes where id = a.quiz_id;\n  select * into c from public.courses where id = qz.course_id;\n  select * into pr from public.profiles where id = auth.uid();\n\n  select jsonb_agg(jsonb_build_object(\n           'id', q.id,\n           'kind', q.kind,\n           'prompt', q.prompt,\n           'image_path', coalesce(q.image_path, ''),\n           'marks', q.marks,\n           'unit', q.unit,\n           'decimals', q.decimals,\n           'vars', case when coalesce(trim(q.formula), '') <> ''\n                        then public.gen_vars(a.seed, q.id, q.params) else '{}'::jsonb end,\n           'options', case\n              when q.kind in ('mcq', 'multiselect') and qz.shuffle_options then\n                (select coalesce(jsonb_agg(o order by md5(a.seed::text || q.id::text || (o->>'id'))), '[]'::jsonb)\n                   from jsonb_array_elements(q.options) o)\n              when q.kind in ('mcq', 'multiselect', 'truefalse') then q.options\n              else '[]'::jsonb end,\n           'value', r.value)\n         order by o.ord)\n    into qs\n    from unnest(a.question_order) with ordinality as o(qid, ord)\n    join public.questions q on q.id = o.qid\n    left join public.responses r on r.attempt_id = a.id and r.question_id = q.id;\n\n  return jsonb_build_object(\n    'attempt', jsonb_build_object('id', a.id, 'status', a.status, 'started_at', a.started_at,\n                                  'deadline_at', a.deadline_at, 'submitted_at', a.submitted_at,\n                                  'server_now', now(), 'exits', a.exits, 'current_index', a.current_index),\n    'quiz', jsonb_build_object('id', qz.id, 'title', qz.title, 'instructions', qz.instructions,\n                               'reference', qz.reference, 'course_id', c.id, 'course_code', c.code,\n                               'course_color', c.color, 'lockdown', qz.lockdown,\n                               'max_exits', qz.max_exits, 'no_backtrack', qz.no_backtrack, 'question_time_limit', qz.question_time_limit),\n    'student', jsonb_build_object('name', pr.full_name, 'index_no', pr.index_no),\n    'questions', coalesce(qs, '[]'::jsonb));\nend;\n$$;\n\ncreate or replace function public.get_attempt_review(p_attempt uuid) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare a public.attempts; qz public.quizzes; qs jsonb; v_show boolean;\nbegin\n  select * into a from public.attempts where id = p_attempt and student_id = auth.uid();\n  if not found then raise exception 'Attempt not found.'; end if;\n  select * into qz from public.quizzes where id = a.quiz_id;\n  if a.status = 'in_progress' then raise exception 'This attempt is still in progress.'; end if;\n  if not (qz.results_released or qz.is_practice) then\n    raise exception 'Results for this quiz have not been released yet.';\n  end if;\n  v_show := qz.show_answers or qz.is_practice;\n\n  select jsonb_agg(jsonb_build_object(\n           'id', q.id, 'kind', q.kind, 'prompt', q.prompt,\n           'image_path', coalesce(q.image_path, ''),\n           'marks', q.marks, 'unit', q.unit,\n           'vars', case when coalesce(trim(q.formula), '') <> ''\n                        then public.gen_vars(a.seed, q.id, q.params) else '{}'::jsonb end,\n           'options', case when q.kind in ('mcq','multiselect','truefalse') then q.options else '[]'::jsonb end,\n           'value', r.value, 'is_correct', r.is_correct, 'marks_awarded', r.marks_awarded,\n           'feedback', r.feedback,\n           'correct', case when not v_show then null\n                           when q.kind in ('mcq','multiselect','truefalse') then q.answer->'correct'\n                           when q.kind = 'short' then q.answer->'accepted'\n                           when q.kind = 'numeric' then\n                             (select to_jsonb(public.expected_value(q, a.seed)))\n                           else null end,\n           'explanation', case when v_show then q.explanation else '' end)\n         order by o.ord)\n    into qs\n    from unnest(a.question_order) with ordinality as o(qid, ord)\n    join public.questions q on q.id = o.qid\n    left join public.responses r on r.attempt_id = a.id and r.question_id = q.id;\n\n  return jsonb_build_object('title', qz.title, 'score', a.score, 'max_score', a.max_score,\n                            'status', a.status, 'questions', coalesce(qs, '[]'::jsonb));\nend;\n$$;\n\ncreate or replace function public.staff_attempt_review(p_attempt uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  a public.attempts;\n  qz public.quizzes;\n  pr public.profiles;\n  qs jsonb;\nbegin\n  select * into a from public.attempts where id = p_attempt;\n  if not found then raise exception 'Attempt not found.'; end if;\n  select * into qz from public.quizzes where id = a.quiz_id;\n  perform public.require_staff(qz.course_id);\n  select * into pr from public.profiles where id = a.student_id;\n\n  select jsonb_agg(jsonb_build_object(\n           'response_id', r.id,\n           'id', q.id,\n           'kind', q.kind,\n           'prompt', q.prompt,\n           'image_path', coalesce(q.image_path, ''),\n           'marks', q.marks,\n           'unit', q.unit,\n           'vars', case when coalesce(trim(q.formula), '') <> ''\n                        then public.gen_vars(a.seed, q.id, q.params) else '{}'::jsonb end,\n           'options', case when q.kind in ('mcq','multiselect','truefalse') then q.options else '[]'::jsonb end,\n           'value', r.value,\n           'is_correct', r.is_correct,\n           'marks_awarded', r.marks_awarded,\n           'feedback', r.feedback,\n           'correct', case\n                        when q.kind in ('mcq','multiselect','truefalse') then q.answer->'correct'\n                        when q.kind = 'short' then q.answer->'accepted'\n                        when q.kind = 'numeric' then (select to_jsonb(public.expected_value(q, a.seed)))\n                        else null\n                      end,\n           'explanation', q.explanation)\n         order by o.ord)\n    into qs\n    from unnest(a.question_order) with ordinality as o(qid, ord)\n    join public.questions q on q.id = o.qid\n    left join public.responses r on r.attempt_id = a.id and r.question_id = q.id;\n\n  return jsonb_build_object(\n    'attempt_id', a.id,\n    'quiz_id', qz.id,\n    'title', qz.title,\n    'status', a.status,\n    'score', a.score,\n    'max_score', a.max_score,\n    'started_at', a.started_at,\n    'submitted_at', a.submitted_at,\n    'student', jsonb_build_object(\n      'id', pr.id,\n      'full_name', coalesce(pr.full_name, 'Student'),\n      'index_no', coalesce(pr.index_no, '')\n    ),\n    'questions', coalesce(qs, '[]'::jsonb)\n  );\nend;\n$$;\n\ndrop function if exists public.quiz_live_status(uuid);\ncreate or replace function public.quiz_live_status(p_quiz uuid)\nreturns table (\n  index_no text,\n  full_name text,\n  programme text,\n  stream text,\n  student_id uuid,\n  attempt_id uuid,\n  status text,\n  started_at timestamptz,\n  deadline_at timestamptz,\n  submitted_at timestamptz,\n  answered_count int,\n  total_questions int,\n  last_saved_at timestamptz,\n  exits int,\n  devices int,\n  exit_log jsonb,\n  server_now timestamptz\n)\nlanguage plpgsql stable security definer set search_path = public as $$\n#variable_conflict use_column\ndeclare v_course uuid; v_qcount int;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if v_course is null then raise exception 'Quiz not found.'; end if;\n  perform public.require_staff(v_course);\n  select count(*)::int into v_qcount from public.questions where quiz_id = p_quiz;\n\n  return query\n    select r.index_no,\n           r.full_name,\n           r.programme,\n           r.stream,\n           p.id,\n           b.id,\n           coalesce(b.status, case when p.id is null then 'not_activated' else 'not_started' end),\n           b.started_at,\n           b.deadline_at,\n           b.submitted_at,\n           coalesce((\n             select count(*)::int from public.responses rr\n             where rr.attempt_id = b.id\n               and rr.value is not null\n               and (\n                 (jsonb_typeof(rr.value) = 'array' and jsonb_array_length(rr.value) > 0)\n                 or (jsonb_typeof(rr.value) <> 'array' and trim(coalesce(rr.value #>> '{}', '')) <> '')\n               )\n           ), 0),\n           coalesce(array_length(b.question_order, 1), v_qcount),\n           (select max(rr.updated_at) from public.responses rr where rr.attempt_id = b.id),\n           coalesce(b.exits, 0),\n           coalesce(cardinality(b.devices), 0),\n           coalesce(b.exit_log, '[]'::jsonb),\n           now()\n      from public.enrollments e\n      join public.roster r on r.index_no = e.index_no\n      left join public.profiles p on p.index_no = r.index_no\n      left join lateral (\n        select a.* from public.attempts a\n         where a.quiz_id = p_quiz and a.student_id = p.id\n         order by (a.status = 'in_progress') desc, a.started_at desc\n         limit 1\n      ) b on true\n     where e.course_id = v_course\n       and (b.id is not null or public.quiz_open_to(p_quiz, r.index_no, r.stream))\n     order by (\n       case\n         when b.status = 'in_progress' then 0\n         when b.status in ('needs_marking', 'marked') then 1\n         when p.id is not null then 2\n         else 3\n       end\n     ), b.started_at desc nulls last, r.full_name, r.index_no;\nend;\n$$;\n\ncreate or replace function public.quiz_item_analysis(p_quiz uuid)\nreturns table (question_id uuid, qposition int, kind text, prompt text, topic text, marks numeric, answered int,\n               avg_pct numeric, discrimination numeric, by_stream jsonb, options jsonb, correct text)\nlanguage plpgsql security definer set search_path = public as $$\n#variable_conflict use_column\nbegin\n  perform public.require_lecturer();\n  perform public.finalize_expired(p_quiz);\n  return query\n  with firsts as (\n    select distinct on (a.student_id) a.id, a.student_id, a.score, a.max_score\n      from public.attempts a where a.quiz_id = p_quiz and a.status <> 'in_progress'\n     order by a.student_id, a.attempt_no),\n  ranked as (\n    select f.*, r.stream,\n           percent_rank() over (order by f.score / nullif(f.max_score, 0)) as pr\n      from firsts f\n      join public.profiles p on p.id = f.student_id\n      left join public.roster r on r.index_no = p.index_no),\n  resp as (\n    select rr.question_id as qid, rk.stream, rk.pr, rr.value,\n           rr.marks_awarded / nullif(q.marks, 0) * 100 as pct\n      from public.responses rr\n      join ranked rk on rk.id = rr.attempt_id\n      join public.questions q on q.id = rr.question_id)\n  select q.id, q.position, q.kind, q.prompt, q.topic, q.marks,\n         (select count(*)::int from resp x where x.qid = q.id and x.pct is not null),\n         (select round(avg(x.pct), 1) from resp x where x.qid = q.id),\n         (select round((avg(x.pct) filter (where x.pr >= 0.73) - avg(x.pct) filter (where x.pr <= 0.27)) / 100, 2)\n            from resp x where x.qid = q.id),\n         (select coalesce(jsonb_object_agg(coalesce(nullif(t.stream, ''), 'Not set'), t.p), '{}'::jsonb)\n            from (select x.stream, round(avg(x.pct)) as p from resp x where x.qid = q.id and x.pct is not null group by x.stream) t),\n         case\n           when q.kind in ('mcq', 'truefalse') then\n             (select coalesce(jsonb_object_agg(t.v, t.n), '{}'::jsonb)\n                from (select coalesce(x.value #>> '{}', '') as v, count(*) as n from resp x where x.qid = q.id group by 1) t)\n           when q.kind = 'multiselect' then\n             (select coalesce(jsonb_object_agg(t.v, t.n), '{}'::jsonb)\n                from (\n                  select pick as v, count(*) as n\n                  from resp x,\n                       lateral (\n                         select el as pick from jsonb_array_elements_text(\n                           case when jsonb_typeof(x.value) = 'array' and jsonb_array_length(x.value) > 0 then x.value\n                                else '[\"\"]'::jsonb end\n                         ) el\n                       ) picks\n                  where x.qid = q.id\n                  group by 1\n                ) t)\n         end,\n         case\n           when q.kind = 'multiselect' then\n             (select string_agg(el, ',' order by el) from jsonb_array_elements_text(coalesce(q.answer->'correct', '[]'::jsonb)) el)\n           else q.answer ->> 'correct'\n         end\n    from public.questions q\n   where q.quiz_id = p_quiz\n   order by q.position, q.created_at;\nend;\n$$;\n\n-- 8. Material Read / Download Tracking\ncreate table if not exists public.material_views (\n  material_id    uuid not null references public.materials(id) on delete cascade,\n  student_id     uuid not null references public.profiles(id) on delete cascade,\n  course_id      uuid not null references public.courses(id) on delete cascade,\n  view_count     int not null default 1,\n  first_viewed_at timestamptz not null default now(),\n  last_viewed_at  timestamptz not null default now(),\n  primary key (material_id, student_id)\n);\n\ncreate index if not exists material_views_course_idx on public.material_views(course_id, student_id);\n\nalter table public.material_views enable row level security;\n\ndrop policy if exists material_views_own on public.material_views;\ncreate policy material_views_own on public.material_views\n  for all to authenticated\n  using (student_id = auth.uid())\n  with check (student_id = auth.uid());\n\ndrop policy if exists material_views_staff_read on public.material_views;\ncreate policy material_views_staff_read on public.material_views\n  for select to authenticated\n  using (public.is_lecturer() or public.is_ta(course_id));\n\ncreate or replace function public.record_material_view(p_material uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  if auth.uid() is null then return; end if;\n  select course_id into v_course from public.materials where id = p_material;\n  if v_course is null then return; end if;\n  if not public.is_enrolled(v_course) then return; end if;\n\n  insert into public.material_views (material_id, student_id, course_id, view_count, first_viewed_at, last_viewed_at)\n  values (p_material, auth.uid(), v_course, 1, now(), now())\n  on conflict (material_id, student_id)\n  do update set view_count = public.material_views.view_count + 1,\n                last_viewed_at = now();\nend;\n$$;\n\ncreate or replace function public.material_engagement(p_course uuid)\nreturns table (material_id uuid, unique_students int, total_opens int, last_opened_at timestamptz)\nlanguage plpgsql stable security definer set search_path = public as $$\n#variable_conflict use_column\nbegin\n  perform public.require_staff(p_course);\n  return query\n    select mv.material_id,\n           count(distinct mv.student_id)::int,\n           coalesce(sum(mv.view_count), 0)::int,\n           max(mv.last_viewed_at)\n      from public.material_views mv\n     where mv.course_id = p_course\n     group by mv.material_id;\nend;\n$$;\n\ncreate or replace function public.student_material_engagement(p_course uuid, p_student uuid)\nreturns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_total int := 0; v_viewed int := 0; v_opens int := 0; v_items jsonb;\nbegin\n  perform public.require_staff(p_course);\n  select count(*)::int into v_total from public.materials where course_id = p_course;\n  select count(*)::int, coalesce(sum(view_count), 0)::int\n    into v_viewed, v_opens\n    from public.material_views\n   where course_id = p_course and student_id = p_student;\n\n  select coalesce(jsonb_agg(jsonb_build_object(\n           'material_id', m.id,\n           'title', m.title,\n           'kind', m.kind,\n           'view_count', mv.view_count,\n           'last_viewed_at', mv.last_viewed_at)\n         order by mv.last_viewed_at desc), '[]'::jsonb)\n    into v_items\n    from public.material_views mv\n    join public.materials m on m.id = mv.material_id\n   where mv.course_id = p_course and mv.student_id = p_student;\n\n  return jsonb_build_object(\n    'total_materials', v_total,\n    'viewed_count', v_viewed,\n    'total_opens', v_opens,\n    'items', coalesce(v_items, '[]'::jsonb)\n  );\nend;\n$$;\n\n-- 9. Grants\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'regrade_quiz(uuid, boolean)',\n    'short_answer_groups(uuid)',\n    'accept_short_answer(uuid, uuid, text)',\n    'start_attempt(uuid, text)',\n    'my_quizzes(uuid)',\n    'get_attempt(uuid, text)',\n    'get_attempt_review(uuid)',\n    'staff_attempt_review(uuid)',\n    'quiz_live_status(uuid)',\n    'quiz_item_analysis(uuid)',\n    'record_material_view(uuid)',\n    'material_engagement(uuid)',\n    'student_material_engagement(uuid, uuid)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- 10. Written Answer Typing & Burst Signals\nalter table public.attempts add column if not exists typing_telemetry jsonb not null default '{}'::jsonb;\n\ncreate or replace function public.save_typing_telemetry(p_attempt uuid, p_telemetry jsonb) returns void\nlanguage plpgsql security definer set search_path = public as $$\nbegin\n  if auth.uid() is null or p_attempt is null then return; end if;\n  update public.attempts\n     set typing_telemetry = coalesce(typing_telemetry, '{}'::jsonb) || coalesce(p_telemetry, '{}'::jsonb)\n   where id = p_attempt\n     and student_id = auth.uid()\n     and status = 'in_progress';\nend;\n$$;\n\ndrop function if exists public.quiz_typing_signals(uuid);\ncreate or replace function public.quiz_typing_signals(p_quiz uuid)\nreturns table (\n  attempt_id uuid,\n  student_id uuid,\n  index_no text,\n  full_name text,\n  programme text,\n  stream text,\n  typing_telemetry jsonb\n)\nlanguage plpgsql stable security definer set search_path = public as $$\n#variable_conflict use_column\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if v_course is null then raise exception 'Quiz not found.'; end if;\n  perform public.require_staff(v_course);\n  return query\n    select b.id,\n           p.id,\n           r.index_no,\n           r.full_name,\n           r.programme,\n           r.stream,\n           coalesce(b.typing_telemetry, '{}'::jsonb)\n      from public.enrollments e\n      join public.roster r on r.index_no = e.index_no\n      join public.profiles p on p.index_no = r.index_no\n      join lateral (\n        select a.* from public.attempts a\n         where a.quiz_id = p_quiz and a.student_id = p.id\n         order by (a.status = 'in_progress'), a.score desc nulls last, a.submitted_at desc\n         limit 1\n      ) b on true\n     where e.course_id = v_course\n       and b.typing_telemetry is not null\n       and b.typing_telemetry <> '{}'::jsonb\n     order by r.full_name, r.index_no;\nend;\n$$;\n\n-- 11. Syndicate / Group Case Study Submissions & Shared File Access\ncreate or replace function public.submit_group_assignment(\n  p_assignment uuid,\n  p_path text,\n  p_name text,\n  p_note text,\n  p_member_indexes text[] default '{}'\n) returns timestamptz\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  x public.assignments;\n  v_late boolean;\n  v_member_uid uuid;\n  v_idx text;\nbegin\n  if not public.can_submit(p_assignment) then\n    raise exception 'This assignment is closed or has already been marked.';\n  end if;\n  if p_path is null or regexp_replace(p_path, '^r2:', '') not like p_assignment::text || '/' || auth.uid()::text || '/%' then\n    raise exception 'Upload location is not valid.';\n  end if;\n  select * into x from public.assignments where id = p_assignment;\n  v_late := x.due_at is not null and now() > x.due_at;\n\n  insert into public.submissions (assignment_id, student_id, file_path, file_name, note, submitted_at, is_late)\n  values (p_assignment, auth.uid(), p_path, coalesce(p_name, ''), coalesce(p_note, ''), now(), v_late)\n  on conflict (assignment_id, student_id) do update\n     set file_path = excluded.file_path,\n         file_name = excluded.file_name,\n         note = excluded.note,\n         submitted_at = now(),\n         is_late = excluded.is_late;\n\n  if p_member_indexes is not null and coalesce(array_length(p_member_indexes, 1), 0) > 0 then\n    foreach v_idx in array p_member_indexes loop\n      select p.id into v_member_uid\n        from public.profiles p\n        join public.enrollments e on e.index_no = p.index_no\n       where e.course_id = x.course_id\n         and upper(trim(p.index_no)) = upper(trim(v_idx))\n         and p.id <> auth.uid()\n       limit 1;\n      if v_member_uid is not null then\n        insert into public.submissions (assignment_id, student_id, file_path, file_name, note, submitted_at, is_late)\n        values (p_assignment, v_member_uid, p_path, coalesce(p_name, ''), coalesce(p_note, ''), now(), v_late)\n        on conflict (assignment_id, student_id) do update\n           set file_path = excluded.file_path,\n               file_name = excluded.file_name,\n               note = excluded.note,\n               submitted_at = now(),\n               is_late = excluded.is_late\n         where public.submissions.marks is null;\n      end if;\n    end loop;\n  end if;\n  return now();\nend;\n$$;\n\ncreate or replace function public.mark_syndicate_submission(\n  p_assignment uuid,\n  p_source_submission uuid,\n  p_member_indexes text[],\n  p_marks numeric,\n  p_feedback text\n) returns int\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_course uuid;\n  v_max numeric;\n  v_src public.submissions;\n  v_idx text;\n  v_member_uid uuid;\n  v_cnt int := 0;\nbegin\n  select x.course_id, x.max_marks into v_course, v_max\n    from public.assignments x\n   where x.id = p_assignment;\n  if v_course is null then raise exception 'Assignment not found.'; end if;\n  perform public.require_staff(v_course);\n  if p_marks is not null and (p_marks < 0 or p_marks > v_max) then\n    raise exception 'Marks must be between 0 and %.', v_max;\n  end if;\n\n  select * into v_src from public.submissions where id = p_source_submission and assignment_id = p_assignment;\n  if not found then raise exception 'Source submission not found.'; end if;\n\n  update public.submissions\n     set marks = p_marks,\n         feedback = coalesce(p_feedback, ''),\n         marked_at = case when p_marks is null then null else now() end,\n         marked_by = case when p_marks is null then null else auth.uid() end\n   where id = v_src.id;\n  v_cnt := 1;\n\n  if p_member_indexes is not null and coalesce(array_length(p_member_indexes, 1), 0) > 0 then\n    foreach v_idx in array p_member_indexes loop\n      select p.id into v_member_uid\n        from public.profiles p\n        join public.enrollments e on e.index_no = p.index_no\n       where e.course_id = v_course\n         and upper(trim(p.index_no)) = upper(trim(v_idx))\n         and p.id <> v_src.student_id\n       limit 1;\n      if v_member_uid is not null then\n        insert into public.submissions (\n          assignment_id, student_id, file_path, file_name, note, submitted_at, is_late,\n          marks, feedback, marked_at, marked_by\n        )\n        values (\n          p_assignment, v_member_uid, v_src.file_path, v_src.file_name, v_src.note, v_src.submitted_at, v_src.is_late,\n          p_marks, coalesce(p_feedback, ''),\n          case when p_marks is null then null else now() end,\n          case when p_marks is null then null else auth.uid() end\n        )\n        on conflict (assignment_id, student_id) do update\n           set file_path = coalesce(nullif(public.submissions.file_path, ''), excluded.file_path),\n               file_name = coalesce(nullif(public.submissions.file_name, ''), excluded.file_name),\n               marks = excluded.marks,\n               feedback = excluded.feedback,\n               marked_at = excluded.marked_at,\n               marked_by = excluded.marked_by;\n        v_cnt := v_cnt + 1;\n      end if;\n    end loop;\n  end if;\n\n  perform public.log_course_audit(\n    v_course,\n    'mark_syndicate_assignment',\n    format('Marked syndicate group (%s / %s) across %s member(s)', p_marks, v_max, v_cnt),\n    jsonb_build_object('assignment_id', p_assignment, 'source_submission', p_source_submission, 'members_marked', v_cnt, 'marks', p_marks)\n  );\n  return v_cnt;\nend;\n$$;\n\ndrop policy if exists \"submissions read\" on storage.objects;\ncreate policy \"submissions read\" on storage.objects for select to authenticated\n  using (bucket_id = 'submissions'\n         and (public.is_lecturer()\n              or (storage.foldername(name))[2] = auth.uid()::text\n              or exists (\n                select 1 from public.submissions s\n                 where s.assignment_id = public.try_uuid((storage.foldername(name))[1])\n                   and s.student_id = auth.uid()\n                   and regexp_replace(s.file_path, '^r2:', '') = name\n              )\n              or public.is_ta((select course_id from public.assignments\n                                where id = public.try_uuid((storage.foldername(name))[1])))));\n\ncreate or replace function public.file_access(p_bucket text, p_path text, p_action text) returns boolean\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  clean_path text := regexp_replace(coalesce(p_path, ''), '^r2:', '');\n  parts text[] := string_to_array(clean_path, '/');\nbegin\n  if auth.uid() is null or coalesce(p_path, '') like '%..%' or cardinality(parts) < 2 then return false; end if;\n  if p_bucket = 'materials' then\n    if p_action = 'download' then\n      return public.is_lecturer() or public.is_ta(public.try_uuid(parts[1])) or public.is_enrolled(public.try_uuid(parts[1]));\n    end if;\n    return public.is_lecturer();\n  elsif p_bucket = 'submissions' then\n    if cardinality(parts) < 3 then return false; end if;\n    if p_action = 'download' then\n      return public.is_lecturer()\n          or parts[2] = auth.uid()::text\n          or exists (\n            select 1 from public.submissions s\n             where s.assignment_id = public.try_uuid(parts[1])\n               and s.student_id = auth.uid()\n               and regexp_replace(s.file_path, '^r2:', '') = clean_path\n          )\n          or public.is_ta((select course_id from public.assignments where id = public.try_uuid(parts[1])));\n    end if;\n    if p_action = 'upload' then\n      return parts[2] = auth.uid()::text and public.can_submit(public.try_uuid(parts[1]));\n    end if;\n    return public.is_lecturer();\n  end if;\n  return false;\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'save_typing_telemetry(uuid, jsonb)',\n    'quiz_typing_signals(uuid)',\n    'submit_group_assignment(uuid, text, text, text, text[])',\n    'mark_syndicate_submission(uuid, uuid, text[], numeric, text)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- ---------------------------------------------------------------------\n-- 12. Confidential Syndicate Peer-Contribution Check\n-- ---------------------------------------------------------------------\ncreate table if not exists public.syndicate_peer_reviews (\n  id             uuid primary key default gen_random_uuid(),\n  assignment_id  uuid not null references public.assignments on delete cascade,\n  course_id      uuid not null references public.courses on delete cascade,\n  reviewer_id    uuid not null references public.profiles on delete cascade,\n  reviewer_index text not null default '',\n  ratings        jsonb not null default '[]'::jsonb,\n  submitted_at   timestamptz not null default now(),\n  unique (assignment_id, reviewer_id)\n);\n\nalter table public.syndicate_peer_reviews enable row level security;\n\ndrop policy if exists \"peer reviews self read\" on public.syndicate_peer_reviews;\ncreate policy \"peer reviews self read\" on public.syndicate_peer_reviews\n  for select to authenticated\n  using (reviewer_id = auth.uid() or public.is_staff(course_id));\n\ndrop policy if exists \"peer reviews self write\" on public.syndicate_peer_reviews;\ncreate policy \"peer reviews self write\" on public.syndicate_peer_reviews\n  for insert to authenticated\n  with check (reviewer_id = auth.uid() and public.is_enrolled(course_id));\n\ndrop policy if exists \"peer reviews self update\" on public.syndicate_peer_reviews;\ncreate policy \"peer reviews self update\" on public.syndicate_peer_reviews\n  for update to authenticated\n  using (reviewer_id = auth.uid() and public.is_enrolled(course_id))\n  with check (reviewer_id = auth.uid() and public.is_enrolled(course_id));\n\ncreate or replace function public.save_syndicate_peer_review(\n  p_assignment uuid,\n  p_ratings jsonb\n) returns timestamptz\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_course uuid;\n  v_idx text;\nbegin\n  select course_id into v_course from public.assignments where id = p_assignment and published;\n  if v_course is null then raise exception 'Assignment not found.'; end if;\n  if not public.is_enrolled(v_course) then raise exception 'You are not enrolled in this course.'; end if;\n\n  select index_no into v_idx from public.profiles where id = auth.uid();\n\n  insert into public.syndicate_peer_reviews (assignment_id, course_id, reviewer_id, reviewer_index, ratings, submitted_at)\n  values (p_assignment, v_course, auth.uid(), coalesce(v_idx, ''), coalesce(p_ratings, '[]'::jsonb), now())\n  on conflict (assignment_id, reviewer_id) do update\n     set ratings = excluded.ratings,\n         reviewer_index = excluded.reviewer_index,\n         submitted_at = now();\n\n  return now();\nend;\n$$;\n\ncreate or replace function public.my_syndicate_peer_review(\n  p_assignment uuid\n) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_row public.syndicate_peer_reviews;\nbegin\n  select * into v_row\n    from public.syndicate_peer_reviews\n   where assignment_id = p_assignment\n     and reviewer_id = auth.uid();\n  if not found then\n    return jsonb_build_object('ratings', '[]'::jsonb, 'submitted_at', null);\n  end if;\n  return jsonb_build_object('ratings', v_row.ratings, 'submitted_at', v_row.submitted_at);\nend;\n$$;\n\ncreate or replace function public.assignment_peer_reviews(\n  p_assignment uuid\n) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_course uuid;\n  v_rows jsonb;\nbegin\n  select course_id into v_course from public.assignments where id = p_assignment;\n  if v_course is null then raise exception 'Assignment not found.'; end if;\n  perform public.require_staff(v_course);\n\n  select coalesce(jsonb_agg(jsonb_build_object(\n    'reviewer_index', r.reviewer_index,\n    'reviewer_name', coalesce(p.full_name, r.reviewer_index),\n    'ratings', r.ratings,\n    'submitted_at', r.submitted_at\n  ) order by r.submitted_at desc), '[]'::jsonb)\n  into v_rows\n  from public.syndicate_peer_reviews r\n  left join public.profiles p on p.id = r.reviewer_id\n  where r.assignment_id = p_assignment;\n\n  return jsonb_build_object('reviews', v_rows);\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'save_syndicate_peer_review(uuid, jsonb)',\n    'my_syndicate_peer_review(uuid)',\n    'assignment_peer_reviews(uuid)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- ---------------------------------------------------------------------\n-- 13. Assignment Cohort Targeting (Programme / Stream / Class)\n-- ---------------------------------------------------------------------\ncreate or replace function public.assignment_for(\n  p_instructions text,\n  p_programme text,\n  p_stream text\n) returns boolean\nlanguage plpgsql immutable as $$\ndeclare\n  v_match text[];\n  v_meta jsonb;\n  v_aud jsonb;\n  v_classes jsonb;\n  v_progs jsonb;\n  v_streams jsonb;\n  v_prog text := lower(regexp_replace(btrim(coalesce(p_programme, '')), '\\s+', ' ', 'g'));\n  v_stream text := lower(regexp_replace(btrim(coalesce(p_stream, '')), '\\s+', ' ', 'g'));\nbegin\n  if p_instructions is null or position('ASSIGN_META:' in p_instructions) = 0 then\n    return true;\n  end if;\n  v_match := regexp_match(p_instructions, '<!--\\s*ASSIGN_META:(\\{.*?\\})\\s*-->\\s*$');\n  if v_match is null or array_length(v_match, 1) < 1 then\n    return true;\n  end if;\n  begin\n    v_meta := v_match[1]::jsonb;\n  exception when others then\n    return true;\n  end;\n\n  v_aud := v_meta -> 'audience';\n  if v_aud is null or jsonb_typeof(v_aud) <> 'object' then\n    return true;\n  end if;\n\n  v_classes := v_aud -> 'classes';\n  v_progs := v_aud -> 'programmes';\n  v_streams := v_aud -> 'streams';\n\n  if (v_classes is null or jsonb_typeof(v_classes) <> 'array' or jsonb_array_length(v_classes) = 0)\n     and (v_progs is null or jsonb_typeof(v_progs) <> 'array' or jsonb_array_length(v_progs) = 0)\n     and (v_streams is null or jsonb_typeof(v_streams) <> 'array' or jsonb_array_length(v_streams) = 0) then\n    return true;\n  end if;\n\n  if jsonb_typeof(v_classes) = 'array' and jsonb_array_length(v_classes) > 0 then\n    return exists (\n      select 1\n      from jsonb_array_elements_text(v_classes) as c(val)\n      where lower(regexp_replace(btrim(split_part(c.val, '|', 1)), '\\s+', ' ', 'g'))\n            || '|' ||\n            lower(regexp_replace(btrim(split_part(c.val, '|', 2)), '\\s+', ' ', 'g'))\n            = v_prog || '|' || v_stream\n    );\n  end if;\n\n  if jsonb_typeof(v_progs) = 'array' and jsonb_array_length(v_progs) > 0 then\n    if not exists (\n      select 1 from jsonb_array_elements_text(v_progs) as p(val)\n      where lower(regexp_replace(btrim(p.val), '\\s+', ' ', 'g')) = v_prog\n    ) then\n      return false;\n    end if;\n  end if;\n\n  if jsonb_typeof(v_streams) = 'array' and jsonb_array_length(v_streams) > 0 then\n    if not exists (\n      select 1 from jsonb_array_elements_text(v_streams) as st(val)\n      where lower(regexp_replace(btrim(st.val), '\\s+', ' ', 'g')) = v_stream\n    ) then\n      return false;\n    end if;\n  end if;\n\n  return true;\nend;\n$$;\n\ncreate or replace function public.my_cohort() returns jsonb\nlanguage sql stable security definer set search_path = public as $$\n  select coalesce(\n    (select jsonb_build_object(\n       'index_no', p.index_no,\n       'programme', coalesce(r.programme, ''),\n       'stream', coalesce(r.stream, '')\n     )\n     from public.profiles p\n     left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n     where p.id = auth.uid()\n     limit 1),\n    jsonb_build_object('index_no', null, 'programme', '', 'stream', '')\n  );\n$$;\n\ncreate or replace function public.can_submit(p_assignment uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select exists (\n    select 1\n    from public.assignments x\n    join public.profiles p on p.id = auth.uid()\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n    where x.id = p_assignment\n      and x.published\n      and public.is_enrolled(x.course_id)\n      and (\n        public.assignment_for(x.instructions, r.programme, r.stream)\n        or exists (\n          select 1 from public.submissions s0\n          where s0.assignment_id = x.id and s0.student_id = auth.uid()\n        )\n      )\n      and (x.due_at is null or now() <= x.due_at or x.allow_late)\n      and not exists (\n        select 1 from public.submissions s\n        where s.assignment_id = x.id and s.student_id = auth.uid() and s.marks is not null\n      )\n  );\n$$;\n\ncreate or replace function public.my_assignments(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  r jsonb;\n  v_prog text;\n  v_stream text;\nbegin\n  if not public.is_enrolled(p_course) then return '[]'::jsonb; end if;\n  select r0.programme, r0.stream into v_prog, v_stream\n    from public.profiles p0\n    left join public.roster r0 on upper(trim(r0.index_no)) = upper(trim(p0.index_no))\n   where p0.id = auth.uid()\n   limit 1;\n  select coalesce(jsonb_agg(jsonb_build_object(\n           'id', x.id, 'title', x.title, 'instructions', x.instructions, 'due_at', x.due_at,\n           'max_marks', x.max_marks, 'allow_late', x.allow_late,\n           'released', x.results_released,\n           'submission', (select jsonb_build_object(\n                                 'file_name', s.file_name, 'file_path', s.file_path,\n                                 'submitted_at', s.submitted_at, 'is_late', s.is_late,\n                                 'marked', s.marks is not null,\n                                 'marks', case when x.results_released then s.marks end,\n                                 'feedback', case when x.results_released then s.feedback end)\n                            from public.submissions s\n                           where s.assignment_id = x.id and s.student_id = auth.uid()))\n         order by x.due_at nulls last, x.created_at), '[]'::jsonb)\n    into r\n    from public.assignments x\n   where x.course_id = p_course\n     and x.published\n     and (\n       public.assignment_for(x.instructions, v_prog, v_stream)\n       or exists (\n         select 1 from public.submissions s0\n         where s0.assignment_id = x.id and s0.student_id = auth.uid()\n       )\n     );\n  return r;\nend;\n$$;\n\ncreate or replace function public.my_upcoming() returns jsonb\nlanguage sql stable security definer set search_path = public as $$\n  select coalesce(jsonb_agg(t order by t.due), '[]'::jsonb) from (\n    select 'quiz' as kind, q.id, q.title, c.id as course_id, c.code as course_code, c.color,\n           case when w.opens_at > now() then w.opens_at else coalesce(w.closes_at, now()) end as due,\n           w.opens_at, w.closes_at, q.duration_minutes,\n           least((select count(*) from public.questions x where x.quiz_id = q.id),\n                 coalesce(nullif(q.pool_size, 0), 100000)) as question_count\n      from public.quizzes q join public.courses c on c.id = q.course_id\n      cross join lateral public.quiz_window_for(q.id, auth.uid()) w\n     where q.published and not q.is_practice and public.is_enrolled(c.id) and w.allowed\n       and (w.closes_at is null or w.closes_at > now())\n       and not exists (select 1 from public.attempts a where a.quiz_id = q.id\n                         and a.student_id = auth.uid() and a.status <> 'in_progress')\n    union all\n    select 'assignment', x.id, x.title, c.id, c.code, c.color, x.due_at, null, x.due_at, null, null\n      from public.assignments x\n      join public.courses c on c.id = x.course_id\n      join public.profiles p on p.id = auth.uid()\n      left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n     where x.published and public.is_enrolled(c.id) and x.due_at > now()\n       and public.assignment_for(x.instructions, r.programme, r.stream)\n       and not exists (select 1 from public.submissions s where s.assignment_id = x.id and s.student_id = auth.uid())\n  ) t;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'assignment_for(text, text, text)',\n    'my_cohort()',\n    'can_submit(uuid)',\n    'my_assignments(uuid)',\n    'my_upcoming()'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- ---------------------------------------------------------------------\n-- 14. Typed Assignment Responses & Strict File-Format Enforcement\n-- ---------------------------------------------------------------------\nalter table public.submissions add column if not exists response_text text not null default '';\nalter table public.submissions add column if not exists typing_meta jsonb not null default '{}'::jsonb;\n\ncreate or replace function public.assignment_allowed_file(\n  p_instructions text,\n  p_file_name text\n) returns text\nlanguage plpgsql immutable as $$\ndeclare\n  v_match text[];\n  v_meta jsonb;\n  v_fmt text;\n  v_name text := lower(btrim(coalesce(p_file_name, '')));\nbegin\n  if p_instructions is null or position('ASSIGN_META:' in p_instructions) = 0 then\n    return null;\n  end if;\n  v_match := regexp_match(p_instructions, '<!--\\s*ASSIGN_META:(\\{.*?\\})\\s*-->\\s*$');\n  if v_match is null or array_length(v_match, 1) < 1 then\n    return null;\n  end if;\n  begin\n    v_meta := v_match[1]::jsonb;\n  exception when others then\n    return null;\n  end;\n  v_fmt := coalesce(v_meta -> 'submission' ->> 'fileFormat', 'all');\n  if v_fmt = 'pdf' and v_name !~ '\\.pdf$' then\n    return 'Only PDF files (.pdf) are accepted for this assignment.';\n  end if;\n  if v_fmt = 'docs' and v_name !~ '\\.(pdf|doc|docx)$' then\n    return 'Only PDF or Word documents (.pdf, .doc, .docx) are accepted for this assignment.';\n  end if;\n  return null;\nend;\n$$;\n\ndrop function if exists public.submit_assignment(uuid, text, text, text);\ncreate or replace function public.submit_assignment(\n  p_assignment uuid,\n  p_path text,\n  p_name text,\n  p_note text,\n  p_response_text text default '',\n  p_typing_meta jsonb default '{}'::jsonb\n) returns timestamptz\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  x public.assignments;\n  v_fmt_err text;\n  v_is_typed_only boolean := (p_path = 'typed:online');\nbegin\n  if not public.can_submit(p_assignment) then\n    raise exception 'This assignment is closed or has already been marked.';\n  end if;\n  select * into x from public.assignments where id = p_assignment;\n\n  if v_is_typed_only then\n    if coalesce(btrim(p_response_text), '') = '' then\n      raise exception 'Please type your response before submitting.';\n    end if;\n  else\n    if p_path is null or regexp_replace(p_path, '^r2:', '') not like p_assignment::text || '/' || auth.uid()::text || '/%' then\n      raise exception 'Upload location is not valid.';\n    end if;\n    v_fmt_err := public.assignment_allowed_file(x.instructions, p_name);\n    if v_fmt_err is not null then\n      raise exception '%', v_fmt_err;\n    end if;\n  end if;\n\n  insert into public.submissions (\n    assignment_id, student_id, file_path, file_name, note, response_text, typing_meta, submitted_at, is_late\n  )\n  values (\n    p_assignment, auth.uid(), p_path, coalesce(p_name, ''), coalesce(p_note, ''),\n    coalesce(p_response_text, ''), coalesce(p_typing_meta, '{}'::jsonb),\n    now(), x.due_at is not null and now() > x.due_at\n  )\n  on conflict (assignment_id, student_id) do update\n     set file_path = excluded.file_path,\n         file_name = excluded.file_name,\n         note = excluded.note,\n         response_text = excluded.response_text,\n         typing_meta = excluded.typing_meta,\n         submitted_at = now(),\n         is_late = excluded.is_late;\n  return now();\nend;\n$$;\n\ndrop function if exists public.submit_group_assignment(uuid, text, text, text, text[]);\ncreate or replace function public.submit_group_assignment(\n  p_assignment uuid,\n  p_path text,\n  p_name text,\n  p_note text,\n  p_member_indexes text[] default '{}',\n  p_response_text text default '',\n  p_typing_meta jsonb default '{}'::jsonb\n) returns timestamptz\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  x public.assignments;\n  v_late boolean;\n  v_member_uid uuid;\n  v_idx text;\n  v_fmt_err text;\n  v_is_typed_only boolean := (p_path = 'typed:online');\nbegin\n  if not public.can_submit(p_assignment) then\n    raise exception 'This assignment is closed or has already been marked.';\n  end if;\n  select * into x from public.assignments where id = p_assignment;\n\n  if v_is_typed_only then\n    if coalesce(btrim(p_response_text), '') = '' then\n      raise exception 'Please type your response before submitting.';\n    end if;\n  else\n    if p_path is null or regexp_replace(p_path, '^r2:', '') not like p_assignment::text || '/' || auth.uid()::text || '/%' then\n      raise exception 'Upload location is not valid.';\n    end if;\n    v_fmt_err := public.assignment_allowed_file(x.instructions, p_name);\n    if v_fmt_err is not null then\n      raise exception '%', v_fmt_err;\n    end if;\n  end if;\n\n  v_late := x.due_at is not null and now() > x.due_at;\n\n  insert into public.submissions (\n    assignment_id, student_id, file_path, file_name, note, response_text, typing_meta, submitted_at, is_late\n  )\n  values (\n    p_assignment, auth.uid(), p_path, coalesce(p_name, ''), coalesce(p_note, ''),\n    coalesce(p_response_text, ''), coalesce(p_typing_meta, '{}'::jsonb), now(), v_late\n  )\n  on conflict (assignment_id, student_id) do update\n     set file_path = excluded.file_path,\n         file_name = excluded.file_name,\n         note = excluded.note,\n         response_text = excluded.response_text,\n         typing_meta = excluded.typing_meta,\n         submitted_at = now(),\n         is_late = excluded.is_late;\n\n  if p_member_indexes is not null and coalesce(array_length(p_member_indexes, 1), 0) > 0 then\n    foreach v_idx in array p_member_indexes loop\n      select p.id into v_member_uid\n        from public.profiles p\n        join public.enrollments e on e.index_no = p.index_no\n       where e.course_id = x.course_id\n         and upper(trim(p.index_no)) = upper(trim(v_idx))\n         and p.id <> auth.uid()\n       limit 1;\n      if v_member_uid is not null then\n        insert into public.submissions (\n          assignment_id, student_id, file_path, file_name, note, response_text, typing_meta, submitted_at, is_late\n        )\n        values (\n          p_assignment, v_member_uid, p_path, coalesce(p_name, ''), coalesce(p_note, ''),\n          coalesce(p_response_text, ''), coalesce(p_typing_meta, '{}'::jsonb), now(), v_late\n        )\n        on conflict (assignment_id, student_id) do update\n           set file_path = excluded.file_path,\n               file_name = excluded.file_name,\n               note = excluded.note,\n               response_text = excluded.response_text,\n               typing_meta = excluded.typing_meta,\n               submitted_at = now(),\n               is_late = excluded.is_late\n         where public.submissions.marks is null;\n      end if;\n    end loop;\n  end if;\n  return now();\nend;\n$$;\n\ncreate or replace function public.my_assignments(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  r jsonb;\n  v_prog text;\n  v_stream text;\nbegin\n  if not public.is_enrolled(p_course) then return '[]'::jsonb; end if;\n  select r0.programme, r0.stream into v_prog, v_stream\n    from public.profiles p0\n    left join public.roster r0 on upper(trim(r0.index_no)) = upper(trim(p0.index_no))\n   where p0.id = auth.uid()\n   limit 1;\n  select coalesce(jsonb_agg(jsonb_build_object(\n           'id', x.id, 'title', x.title, 'instructions', x.instructions, 'due_at', x.due_at,\n           'max_marks', x.max_marks, 'allow_late', x.allow_late,\n           'released', x.results_released,\n           'submission', (select jsonb_build_object(\n                                 'file_name', s.file_name, 'file_path', s.file_path,\n                                 'note', s.note,\n                                 'response_text', s.response_text,\n                                 'typing_meta', s.typing_meta,\n                                 'submitted_at', s.submitted_at, 'is_late', s.is_late,\n                                 'marked', s.marks is not null,\n                                 'marks', case when x.results_released then s.marks end,\n                                 'feedback', case when x.results_released then s.feedback end)\n                            from public.submissions s\n                           where s.assignment_id = x.id and s.student_id = auth.uid()))\n         order by x.due_at nulls last, x.created_at), '[]'::jsonb)\n    into r\n    from public.assignments x\n   where x.course_id = p_course\n     and x.published\n     and (\n       public.assignment_for(x.instructions, v_prog, v_stream)\n       or exists (\n         select 1 from public.submissions s0\n         where s0.assignment_id = x.id and s0.student_id = auth.uid()\n       )\n     );\n  return r;\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'assignment_allowed_file(text, text)',\n    'submit_assignment(uuid, text, text, text, text, jsonb)',\n    'submit_group_assignment(uuid, text, text, text, text[], text, jsonb)',\n    'my_assignments(uuid)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n-- ---------------------------------------------------------------------\n-- 15. Per-Class/Student Deadlines, Live Polls & Exit Tickets, Anonymous TQM Feedback\n-- ---------------------------------------------------------------------\ncreate or replace function public.assignment_due_for(\n  p_instructions text,\n  p_default_due timestamptz,\n  p_index_no text,\n  p_programme text,\n  p_stream text\n) returns timestamptz\nlanguage plpgsql immutable as $$\ndeclare\n  v_match text[];\n  v_meta jsonb;\n  v_dl jsonb;\n  v_by_student jsonb;\n  v_by_class jsonb;\n  v_idx text := upper(btrim(coalesce(p_index_no, '')));\n  v_prog text := lower(regexp_replace(btrim(coalesce(p_programme, '')), '\\s+', ' ', 'g'));\n  v_stream text := lower(regexp_replace(btrim(coalesce(p_stream, '')), '\\s+', ' ', 'g'));\n  v_target_key text;\n  k text;\n  v text;\nbegin\n  if p_instructions is null or position('ASSIGN_META:' in p_instructions) = 0 then\n    return p_default_due;\n  end if;\n  v_match := regexp_match(p_instructions, '<!--\\s*ASSIGN_META:(\\{.*?\\})\\s*-->\\s*$');\n  if v_match is null or array_length(v_match, 1) < 1 then\n    return p_default_due;\n  end if;\n  begin\n    v_meta := v_match[1]::jsonb;\n  exception when others then\n    return p_default_due;\n  end;\n\n  v_dl := v_meta -> 'deadlines';\n  if v_dl is null or jsonb_typeof(v_dl) <> 'object' then\n    return p_default_due;\n  end if;\n\n  v_by_student := v_dl -> 'byStudent';\n  if v_idx <> '' and jsonb_typeof(v_by_student) = 'object' then\n    for k, v in select * from jsonb_each_text(v_by_student) loop\n      if upper(btrim(k)) = v_idx and coalesce(btrim(v), '') <> '' then\n        begin\n          return v::timestamptz;\n        exception when others then\n          null;\n        end;\n      end if;\n    end loop;\n  end if;\n\n  v_by_class := v_dl -> 'byClass';\n  v_target_key := v_prog || '|' || v_stream;\n  if jsonb_typeof(v_by_class) = 'object' then\n    for k, v in select * from jsonb_each_text(v_by_class) loop\n      if lower(regexp_replace(btrim(split_part(k, '|', 1)), '\\s+', ' ', 'g'))\n         || '|' ||\n         lower(regexp_replace(btrim(split_part(k, '|', 2)), '\\s+', ' ', 'g')) = v_target_key\n         and coalesce(btrim(v), '') <> '' then\n        begin\n          return v::timestamptz;\n        exception when others then\n          null;\n        end;\n      end if;\n    end loop;\n  end if;\n\n  return p_default_due;\nend;\n$$;\n\ncreate or replace function public.can_submit(p_assignment uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select exists (\n    select 1\n    from public.assignments x\n    join public.profiles p on p.id = auth.uid()\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n    cross join lateral (\n      select public.assignment_due_for(x.instructions, x.due_at, p.index_no, r.programme, r.stream) as eff_due\n    ) d\n    where x.id = p_assignment\n      and x.published\n      and public.is_enrolled(x.course_id)\n      and (\n        public.assignment_for(x.instructions, r.programme, r.stream)\n        or exists (\n          select 1 from public.submissions s0\n          where s0.assignment_id = x.id and s0.student_id = auth.uid()\n        )\n      )\n      and (d.eff_due is null or now() <= d.eff_due or x.allow_late)\n      and not exists (\n        select 1 from public.submissions s\n        where s.assignment_id = x.id and s.student_id = auth.uid() and s.marks is not null\n      )\n  );\n$$;\n\ncreate or replace function public.submit_assignment(\n  p_assignment uuid,\n  p_path text,\n  p_name text,\n  p_note text,\n  p_response_text text default '',\n  p_typing_meta jsonb default '{}'::jsonb\n) returns timestamptz\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  x public.assignments;\n  v_fmt_err text;\n  v_is_typed_only boolean := (p_path = 'typed:online');\n  v_idx_caller text;\n  v_prog text;\n  v_stream text;\n  v_due timestamptz;\nbegin\n  if not public.can_submit(p_assignment) then\n    raise exception 'This assignment is closed or has already been marked.';\n  end if;\n  select * into x from public.assignments where id = p_assignment;\n\n  select p.index_no, r.programme, r.stream into v_idx_caller, v_prog, v_stream\n    from public.profiles p\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n   where p.id = auth.uid()\n   limit 1;\n  v_due := public.assignment_due_for(x.instructions, x.due_at, v_idx_caller, v_prog, v_stream);\n\n  if v_is_typed_only then\n    if coalesce(btrim(p_response_text), '') = '' then\n      raise exception 'Please type your response before submitting.';\n    end if;\n  else\n    if p_path is null or regexp_replace(p_path, '^r2:', '') not like p_assignment::text || '/' || auth.uid()::text || '/%' then\n      raise exception 'Upload location is not valid.';\n    end if;\n    v_fmt_err := public.assignment_allowed_file(x.instructions, p_name);\n    if v_fmt_err is not null then\n      raise exception '%', v_fmt_err;\n    end if;\n  end if;\n\n  insert into public.submissions (\n    assignment_id, student_id, file_path, file_name, note, response_text, typing_meta, submitted_at, is_late\n  )\n  values (\n    p_assignment, auth.uid(), p_path, coalesce(p_name, ''), coalesce(p_note, ''),\n    coalesce(p_response_text, ''), coalesce(p_typing_meta, '{}'::jsonb),\n    now(), v_due is not null and now() > v_due\n  )\n  on conflict (assignment_id, student_id) do update\n     set file_path = excluded.file_path,\n         file_name = excluded.file_name,\n         note = excluded.note,\n         response_text = excluded.response_text,\n         typing_meta = excluded.typing_meta,\n         submitted_at = now(),\n         is_late = excluded.is_late;\n  return now();\nend;\n$$;\n\ncreate or replace function public.submit_group_assignment(\n  p_assignment uuid,\n  p_path text,\n  p_name text,\n  p_note text,\n  p_member_indexes text[] default '{}',\n  p_response_text text default '',\n  p_typing_meta jsonb default '{}'::jsonb\n) returns timestamptz\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  x public.assignments;\n  v_late boolean;\n  v_member_uid uuid;\n  v_idx text;\n  v_fmt_err text;\n  v_is_typed_only boolean := (p_path = 'typed:online');\n  v_idx_caller text;\n  v_prog text;\n  v_stream text;\n  v_due timestamptz;\nbegin\n  if not public.can_submit(p_assignment) then\n    raise exception 'This assignment is closed or has already been marked.';\n  end if;\n  select * into x from public.assignments where id = p_assignment;\n\n  select p.index_no, r.programme, r.stream into v_idx_caller, v_prog, v_stream\n    from public.profiles p\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n   where p.id = auth.uid()\n   limit 1;\n  v_due := public.assignment_due_for(x.instructions, x.due_at, v_idx_caller, v_prog, v_stream);\n\n  if v_is_typed_only then\n    if coalesce(btrim(p_response_text), '') = '' then\n      raise exception 'Please type your response before submitting.';\n    end if;\n  else\n    if p_path is null or regexp_replace(p_path, '^r2:', '') not like p_assignment::text || '/' || auth.uid()::text || '/%' then\n      raise exception 'Upload location is not valid.';\n    end if;\n    v_fmt_err := public.assignment_allowed_file(x.instructions, p_name);\n    if v_fmt_err is not null then\n      raise exception '%', v_fmt_err;\n    end if;\n  end if;\n\n  v_late := v_due is not null and now() > v_due;\n\n  insert into public.submissions (\n    assignment_id, student_id, file_path, file_name, note, response_text, typing_meta, submitted_at, is_late\n  )\n  values (\n    p_assignment, auth.uid(), p_path, coalesce(p_name, ''), coalesce(p_note, ''),\n    coalesce(p_response_text, ''), coalesce(p_typing_meta, '{}'::jsonb), now(), v_late\n  )\n  on conflict (assignment_id, student_id) do update\n     set file_path = excluded.file_path,\n         file_name = excluded.file_name,\n         note = excluded.note,\n         response_text = excluded.response_text,\n         typing_meta = excluded.typing_meta,\n         submitted_at = now(),\n         is_late = excluded.is_late;\n\n  if p_member_indexes is not null and coalesce(array_length(p_member_indexes, 1), 0) > 0 then\n    foreach v_idx in array p_member_indexes loop\n      select p.id into v_member_uid\n        from public.profiles p\n        join public.enrollments e on e.index_no = p.index_no\n       where e.course_id = x.course_id\n         and upper(trim(p.index_no)) = upper(trim(v_idx))\n         and p.id <> auth.uid()\n       limit 1;\n      if v_member_uid is not null then\n        insert into public.submissions (\n          assignment_id, student_id, file_path, file_name, note, response_text, typing_meta, submitted_at, is_late\n        )\n        values (\n          p_assignment, v_member_uid, p_path, coalesce(p_name, ''), coalesce(p_note, ''),\n          coalesce(p_response_text, ''), coalesce(p_typing_meta, '{}'::jsonb), now(), v_late\n        )\n        on conflict (assignment_id, student_id) do update\n           set file_path = excluded.file_path,\n               file_name = excluded.file_name,\n               note = excluded.note,\n               response_text = excluded.response_text,\n               typing_meta = excluded.typing_meta,\n               submitted_at = now(),\n               is_late = excluded.is_late\n         where public.submissions.marks is null;\n      end if;\n    end loop;\n  end if;\n  return now();\nend;\n$$;\n\ncreate or replace function public.my_assignments(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  r jsonb;\n  v_idx text;\n  v_prog text;\n  v_stream text;\nbegin\n  if not public.is_enrolled(p_course) then return '[]'::jsonb; end if;\n  select p0.index_no, r0.programme, r0.stream into v_idx, v_prog, v_stream\n    from public.profiles p0\n    left join public.roster r0 on upper(trim(r0.index_no)) = upper(trim(p0.index_no))\n   where p0.id = auth.uid()\n   limit 1;\n  select coalesce(jsonb_agg(jsonb_build_object(\n           'id', x.id, 'title', x.title, 'instructions', x.instructions, 'due_at', x.due_at,\n           'max_marks', x.max_marks, 'allow_late', x.allow_late,\n           'released', x.results_released,\n           'submission', (select jsonb_build_object(\n                                 'file_name', s.file_name, 'file_path', s.file_path,\n                                 'note', s.note,\n                                 'response_text', s.response_text,\n                                 'typing_meta', s.typing_meta,\n                                 'submitted_at', s.submitted_at, 'is_late', s.is_late,\n                                 'marked', s.marks is not null,\n                                 'marks', case when x.results_released then s.marks end,\n                                 'feedback', case when x.results_released then s.feedback end)\n                            from public.submissions s\n                           where s.assignment_id = x.id and s.student_id = auth.uid()))\n         order by public.assignment_due_for(x.instructions, x.due_at, v_idx, v_prog, v_stream) nulls last, x.created_at), '[]'::jsonb)\n    into r\n    from public.assignments x\n   where x.course_id = p_course\n     and x.published\n     and (\n       public.assignment_for(x.instructions, v_prog, v_stream)\n       or exists (\n         select 1 from public.submissions s0\n         where s0.assignment_id = x.id and s0.student_id = auth.uid()\n       )\n     );\n  return r;\nend;\n$$;\n\ncreate or replace function public.my_upcoming() returns jsonb\nlanguage sql stable security definer set search_path = public as $$\n  select coalesce(jsonb_agg(t order by t.due), '[]'::jsonb) from (\n    select 'quiz' as kind, q.id, q.title, c.id as course_id, c.code as course_code, c.color,\n           case when w.opens_at > now() then w.opens_at else coalesce(w.closes_at, now()) end as due,\n           w.opens_at, w.closes_at, q.duration_minutes,\n           least((select count(*) from public.questions x where x.quiz_id = q.id),\n                 coalesce(nullif(q.pool_size, 0), 100000)) as question_count\n      from public.quizzes q join public.courses c on c.id = q.course_id\n      cross join lateral public.quiz_window_for(q.id, auth.uid()) w\n     where q.published and not q.is_practice and public.is_enrolled(c.id) and w.allowed\n       and (w.closes_at is null or w.closes_at > now())\n       and not exists (select 1 from public.attempts a where a.quiz_id = q.id\n                         and a.student_id = auth.uid() and a.status <> 'in_progress')\n    union all\n    select 'assignment', x.id, x.title, c.id, c.code, c.color,\n           d.eff_due, null, d.eff_due, null, null\n      from public.assignments x\n      join public.courses c on c.id = x.course_id\n      join public.profiles p on p.id = auth.uid()\n      left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n      cross join lateral (\n        select public.assignment_due_for(x.instructions, x.due_at, p.index_no, r.programme, r.stream) as eff_due\n      ) d\n     where x.published and public.is_enrolled(c.id) and d.eff_due > now()\n       and public.assignment_for(x.instructions, r.programme, r.stream)\n       and not exists (select 1 from public.submissions s where s.assignment_id = x.id and s.student_id = auth.uid())\n  ) t;\n$$;\n\n-- Live In-Class Polls & 1-Minute Exit Tickets\ncreate table if not exists public.course_polls (\n  id uuid primary key default gen_random_uuid(),\n  course_id uuid not null references public.courses on delete cascade,\n  kind text not null default 'mcq' check (kind in ('mcq', 'exit_ticket')),\n  question text not null,\n  options jsonb not null default '[]'::jsonb,\n  is_open boolean not null default true,\n  show_results_to_students boolean not null default true,\n  created_by uuid references public.profiles(id) on delete set null,\n  created_at timestamptz not null default now(),\n  closed_at timestamptz\n);\ncreate index if not exists idx_course_polls_course on public.course_polls (course_id, created_at desc);\n\ncreate table if not exists public.poll_votes (\n  id uuid primary key default gen_random_uuid(),\n  poll_id uuid not null references public.course_polls(id) on delete cascade,\n  course_id uuid not null references public.courses on delete cascade,\n  student_id uuid not null references public.profiles(id) on delete cascade,\n  option_index integer,\n  response_text text not null default '',\n  created_at timestamptz not null default now(),\n  unique (poll_id, student_id)\n);\ncreate index if not exists idx_poll_votes_poll on public.poll_votes (poll_id);\n\nalter table public.course_polls enable row level security;\nalter table public.poll_votes enable row level security;\n\ndrop policy if exists \"Staff manage course polls\" on public.course_polls;\ncreate policy \"Staff manage course polls\" on public.course_polls\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ndrop policy if exists \"Enrolled read course polls\" on public.course_polls;\ncreate policy \"Enrolled read course polls\" on public.course_polls\n  for select to authenticated\n  using (public.is_enrolled(course_id));\n\ndrop policy if exists \"Students read own poll votes\" on public.poll_votes;\ncreate policy \"Students read own poll votes\" on public.poll_votes\n  for select to authenticated\n  using (student_id = auth.uid());\n\ncreate or replace function public.lecturer_course_polls(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  if not public.is_staff(p_course) then\n    raise exception 'Not allowed.';\n  end if;\n  return coalesce((\n    select jsonb_agg(\n      jsonb_build_object(\n        'id', p.id,\n        'course_id', p.course_id,\n        'kind', p.kind,\n        'question', p.question,\n        'options', p.options,\n        'is_open', p.is_open,\n        'show_results_to_students', p.show_results_to_students,\n        'created_at', p.created_at,\n        'closed_at', p.closed_at,\n        'total_votes', (select count(*) from public.poll_votes v where v.poll_id = p.id),\n        'option_counts', case when p.kind = 'mcq' then coalesce((\n          select jsonb_agg(\n            (select count(*) from public.poll_votes v where v.poll_id = p.id and v.option_index = idx - 1)\n            order by idx\n          )\n          from jsonb_array_elements(p.options) with ordinality as o(val, idx)\n        ), '[]'::jsonb) else '[]'::jsonb end,\n        'responses', case when p.kind = 'exit_ticket' then coalesce((\n          select jsonb_agg(jsonb_build_object('id', v.id, 'text', v.response_text, 'created_at', v.created_at) order by v.created_at desc)\n          from public.poll_votes v\n          where v.poll_id = p.id and coalesce(btrim(v.response_text), '') <> ''\n        ), '[]'::jsonb) else '[]'::jsonb end\n      )\n      order by p.is_open desc, p.created_at desc\n    )\n    from public.course_polls p\n    where p.course_id = p_course\n  ), '[]'::jsonb);\nend;\n$$;\n\ncreate or replace function public.student_course_polls(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  if not public.is_enrolled(p_course) then return '[]'::jsonb; end if;\n  return coalesce((\n    select jsonb_agg(\n      jsonb_build_object(\n        'id', p.id,\n        'kind', p.kind,\n        'question', p.question,\n        'options', p.options,\n        'is_open', p.is_open,\n        'show_results_to_students', p.show_results_to_students,\n        'created_at', p.created_at,\n        'my_option_index', myv.option_index,\n        'my_response_text', coalesce(myv.response_text, ''),\n        'total_votes', case when p.show_results_to_students and (myv.id is not null or not p.is_open)\n                            then (select count(*) from public.poll_votes v where v.poll_id = p.id)\n                            else 0 end,\n        'option_counts', case when p.kind = 'mcq' and p.show_results_to_students and (myv.id is not null or not p.is_open)\n                              then coalesce((\n                                select jsonb_agg(\n                                  (select count(*) from public.poll_votes v where v.poll_id = p.id and v.option_index = idx - 1)\n                                  order by idx\n                                )\n                                from jsonb_array_elements(p.options) with ordinality as o(val, idx)\n                              ), '[]'::jsonb)\n                              else '[]'::jsonb end\n      )\n      order by p.is_open desc, p.created_at desc\n    )\n    from public.course_polls p\n    left join public.poll_votes myv on myv.poll_id = p.id and myv.student_id = auth.uid()\n    where p.course_id = p_course\n      and (p.is_open or (p.show_results_to_students and p.created_at > now() - interval '48 hours'))\n  ), '[]'::jsonb);\nend;\n$$;\n\ncreate or replace function public.submit_poll_vote(\n  p_poll uuid,\n  p_option_index integer default null,\n  p_response_text text default ''\n) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  pl public.course_polls;\nbegin\n  select * into pl from public.course_polls where id = p_poll;\n  if pl.id is null then\n    raise exception 'Poll not found.';\n  end if;\n  if not public.is_enrolled(pl.course_id) then\n    raise exception 'You are not enrolled in this course.';\n  end if;\n  if not pl.is_open then\n    raise exception 'This poll has been closed by the lecturer.';\n  end if;\n\n  if pl.kind = 'mcq' then\n    if p_option_index is null or p_option_index < 0 or p_option_index >= jsonb_array_length(pl.options) then\n      raise exception 'Please select a valid answer option.';\n    end if;\n  else\n    if coalesce(btrim(p_response_text), '') = '' then\n      raise exception 'Please enter a short response first.';\n    end if;\n  end if;\n\n  insert into public.poll_votes (poll_id, course_id, student_id, option_index, response_text)\n  values (pl.id, pl.course_id, auth.uid(), case when pl.kind = 'mcq' then p_option_index else null end, coalesce(btrim(p_response_text), ''))\n  on conflict (poll_id, student_id) do update\n     set option_index = excluded.option_index,\n         response_text = excluded.response_text,\n         created_at = now();\n\n  return jsonb_build_object('ok', true);\nend;\n$$;\n\n-- Anonymous TQM Mid-Semester / End-of-Course Feedback Survey\ncreate table if not exists public.course_feedback_settings (\n  course_id uuid primary key references public.courses on delete cascade,\n  mid_open boolean not null default false,\n  end_open boolean not null default false,\n  updated_at timestamptz not null default now()\n);\n\ncreate table if not exists public.course_feedback (\n  id uuid primary key default gen_random_uuid(),\n  course_id uuid not null references public.courses on delete cascade,\n  cycle text not null check (cycle in ('mid_semester', 'end_semester')),\n  student_hash text not null,\n  programme text not null default '',\n  stream text not null default '',\n  clarity integer not null check (clarity between 1 and 5),\n  pacing integer not null check (pacing between 1 and 5),\n  relevance integer not null check (relevance between 1 and 5),\n  materials integer not null check (materials between 1 and 5),\n  keep_doing text not null default '',\n  improve text not null default '',\n  stop_doing text not null default '',\n  submitted_at timestamptz not null default now(),\n  unique (course_id, cycle, student_hash)\n);\ncreate index if not exists idx_course_feedback_course on public.course_feedback (course_id, cycle);\n\nalter table public.course_feedback_settings enable row level security;\nalter table public.course_feedback enable row level security;\n\ndrop policy if exists \"Lecturers manage feedback settings\" on public.course_feedback_settings;\ncreate policy \"Lecturers manage feedback settings\" on public.course_feedback_settings\n  for all to authenticated\n  using (public.is_lecturer())\n  with check (public.is_lecturer());\n\ndrop policy if exists \"Enrolled read feedback settings\" on public.course_feedback_settings;\ncreate policy \"Enrolled read feedback settings\" on public.course_feedback_settings\n  for select to authenticated\n  using (public.is_enrolled(course_id));\n\ncreate or replace function public.course_feedback_status(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  st public.course_feedback_settings;\n  v_mid_hash text;\n  v_end_hash text;\nbegin\n  if not public.is_enrolled(p_course) and not public.is_staff(p_course) then\n    return jsonb_build_object('mid_open', false, 'end_open', false, 'mid_submitted', false, 'end_submitted', false);\n  end if;\n  select * into st from public.course_feedback_settings where course_id = p_course;\n  v_mid_hash := md5(auth.uid()::text || ':' || p_course::text || ':mid_semester');\n  v_end_hash := md5(auth.uid()::text || ':' || p_course::text || ':end_semester');\n  return jsonb_build_object(\n    'mid_open', coalesce(st.mid_open, false),\n    'end_open', coalesce(st.end_open, false),\n    'mid_submitted', exists (select 1 from public.course_feedback f where f.course_id = p_course and f.cycle = 'mid_semester' and f.student_hash = v_mid_hash),\n    'end_submitted', exists (select 1 from public.course_feedback f where f.course_id = p_course and f.cycle = 'end_semester' and f.student_hash = v_end_hash)\n  );\nend;\n$$;\n\ncreate or replace function public.submit_course_feedback(\n  p_course uuid,\n  p_cycle text,\n  p_clarity integer,\n  p_pacing integer,\n  p_relevance integer,\n  p_materials integer,\n  p_keep text default '',\n  p_improve text default '',\n  p_stop text default ''\n) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  st public.course_feedback_settings;\n  v_hash text;\n  v_prog text := '';\n  v_stream text := '';\nbegin\n  if not public.is_enrolled(p_course) then\n    raise exception 'Only enrolled students can submit course feedback.';\n  end if;\n  if p_cycle not in ('mid_semester', 'end_semester') then\n    raise exception 'Invalid feedback cycle.';\n  end if;\n  select * into st from public.course_feedback_settings where course_id = p_course;\n  if (p_cycle = 'mid_semester' and not coalesce(st.mid_open, false))\n     or (p_cycle = 'end_semester' and not coalesce(st.end_open, false)) then\n    raise exception 'This anonymous feedback window is currently closed.';\n  end if;\n\n  if p_clarity not between 1 and 5 or p_pacing not between 1 and 5\n     or p_relevance not between 1 and 5 or p_materials not between 1 and 5 then\n    raise exception 'All ratings must be between 1 and 5.';\n  end if;\n\n  select coalesce(r.programme, ''), coalesce(r.stream, '') into v_prog, v_stream\n    from public.profiles p\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n   where p.id = auth.uid()\n   limit 1;\n\n  v_hash := md5(auth.uid()::text || ':' || p_course::text || ':' || p_cycle);\n\n  if exists (select 1 from public.course_feedback f where f.course_id = p_course and f.cycle = p_cycle and f.student_hash = v_hash) then\n    raise exception 'You have already submitted anonymous feedback for this cycle.';\n  end if;\n\n  insert into public.course_feedback (\n    course_id, cycle, student_hash, programme, stream, clarity, pacing, relevance, materials, keep_doing, improve, stop_doing\n  ) values (\n    p_course, p_cycle, v_hash, coalesce(v_prog, ''), coalesce(v_stream, ''),\n    p_clarity, p_pacing, p_relevance, p_materials,\n    coalesce(btrim(p_keep), ''), coalesce(btrim(p_improve), ''), coalesce(btrim(p_stop), '')\n  );\n\n  return jsonb_build_object('ok', true);\nend;\n$$;\n\ncreate or replace function public.course_feedback_summary(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  st public.course_feedback_settings;\n  v_mid jsonb;\n  v_end jsonb;\nbegin\n  if not public.is_lecturer() then\n    raise exception 'Not allowed.';\n  end if;\n  select * into st from public.course_feedback_settings where course_id = p_course;\n\n  select jsonb_build_object(\n    'count', count(*),\n    'averages', jsonb_build_object(\n      'clarity', round(avg(clarity)::numeric, 2),\n      'pacing', round(avg(pacing)::numeric, 2),\n      'relevance', round(avg(relevance)::numeric, 2),\n      'materials', round(avg(materials)::numeric, 2)\n    ),\n    'cohorts', coalesce((\n      select jsonb_agg(row_to_json(c) order by c.count desc)\n      from (\n        select programme, stream, count(*)::int as count,\n               round(avg(clarity)::numeric, 2) as clarity,\n               round(avg(pacing)::numeric, 2) as pacing,\n               round(avg(relevance)::numeric, 2) as relevance,\n               round(avg(materials)::numeric, 2) as materials\n          from public.course_feedback\n         where course_id = p_course and cycle = 'mid_semester'\n         group by programme, stream\n        having count(*) >= 3\n      ) c\n    ), '[]'::jsonb),\n    'notes', coalesce((\n      select jsonb_agg(jsonb_build_object('keep_doing', keep_doing, 'improve', improve, 'stop_doing', stop_doing) order by submitted_at desc)\n      from public.course_feedback\n      where course_id = p_course and cycle = 'mid_semester'\n        and (keep_doing <> '' or improve <> '' or stop_doing <> '')\n    ), '[]'::jsonb)\n  ) into v_mid\n  from public.course_feedback\n  where course_id = p_course and cycle = 'mid_semester';\n\n  select jsonb_build_object(\n    'count', count(*),\n    'averages', jsonb_build_object(\n      'clarity', round(avg(clarity)::numeric, 2),\n      'pacing', round(avg(pacing)::numeric, 2),\n      'relevance', round(avg(relevance)::numeric, 2),\n      'materials', round(avg(materials)::numeric, 2)\n    ),\n    'cohorts', coalesce((\n      select jsonb_agg(row_to_json(c) order by c.count desc)\n      from (\n        select programme, stream, count(*)::int as count,\n               round(avg(clarity)::numeric, 2) as clarity,\n               round(avg(pacing)::numeric, 2) as pacing,\n               round(avg(relevance)::numeric, 2) as relevance,\n               round(avg(materials)::numeric, 2) as materials\n          from public.course_feedback\n         where course_id = p_course and cycle = 'end_semester'\n         group by programme, stream\n        having count(*) >= 3\n      ) c\n    ), '[]'::jsonb),\n    'notes', coalesce((\n      select jsonb_agg(jsonb_build_object('keep_doing', keep_doing, 'improve', improve, 'stop_doing', stop_doing) order by submitted_at desc)\n      from public.course_feedback\n      where course_id = p_course and cycle = 'end_semester'\n        and (keep_doing <> '' or improve <> '' or stop_doing <> '')\n    ), '[]'::jsonb)\n  ) into v_end\n  from public.course_feedback\n  where course_id = p_course and cycle = 'end_semester';\n\n  return jsonb_build_object(\n    'settings', jsonb_build_object(\n      'mid_open', coalesce(st.mid_open, false),\n      'end_open', coalesce(st.end_open, false)\n    ),\n    'mid_semester', v_mid,\n    'end_semester', v_end\n  );\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'assignment_due_for(text, timestamptz, text, text, text)',\n    'can_submit(uuid)',\n    'submit_assignment(uuid, text, text, text, text, jsonb)',\n    'submit_group_assignment(uuid, text, text, text, text[], text, jsonb)',\n    'my_assignments(uuid)',\n    'my_upcoming()',\n    'lecturer_course_polls(uuid)',\n    'student_course_polls(uuid)',\n    'submit_poll_vote(uuid, integer, text)',\n    'course_feedback_status(uuid)',\n    'submit_course_feedback(uuid, text, integer, integer, integer, integer, text, text, text)',\n    'course_feedback_summary(uuid)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- =====================================================================\n-- 16. PSCM E-Class Feature Pack II:\n--     Scheduled Unlock (Drip) for Weeks & Materials,\n--     Cohort-Targeted, Pinned & Acknowledged Announcements,\n--     Absence & Medical Excuse Requests (auto-credit attendance),\n--     Structured Mark Review / Re-Mark Disputes,\n--     Per-Material Viewer Breakdown & Course Attention Counters\n-- =====================================================================\n\n-- 16A. Scheduled unlock (\"drip\") dates for modules & materials\nalter table public.modules   add column if not exists unlock_at timestamptz;\nalter table public.materials add column if not exists unlock_at timestamptz;\n\n-- 16B. Announcement pinning, cohort targeting & read acknowledgements\nalter table public.announcements add column if not exists pinned   boolean not null default false;\nalter table public.announcements add column if not exists audience jsonb;\n\ncreate table if not exists public.announcement_reads (\n  announcement_id uuid not null references public.announcements on delete cascade,\n  student_id      uuid not null references public.profiles(id) on delete cascade,\n  read_at         timestamptz not null default now(),\n  primary key (announcement_id, student_id)\n);\ncreate index if not exists announcement_reads_student_idx on public.announcement_reads (student_id);\n\nalter table public.announcement_reads enable row level security;\n\ndrop policy if exists \"Students manage own announcement reads\" on public.announcement_reads;\ncreate policy \"Students manage own announcement reads\" on public.announcement_reads\n  for all to authenticated\n  using (student_id = auth.uid())\n  with check (\n    student_id = auth.uid()\n    and exists (\n      select 1 from public.announcements a\n       where a.id = announcement_id and public.is_enrolled(a.course_id)\n    )\n  );\n\ndrop policy if exists \"Staff read announcement acknowledgements\" on public.announcement_reads;\ncreate policy \"Staff read announcement acknowledgements\" on public.announcement_reads\n  for select to authenticated\n  using (\n    exists (\n      select 1 from public.announcements a\n       where a.id = announcement_id and public.is_staff(a.course_id)\n    )\n  );\n\ncreate or replace function public.mark_announcement_read(p_announcement uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.announcements where id = p_announcement;\n  if v_course is null then raise exception 'Announcement not found.'; end if;\n  if not public.is_enrolled(v_course) then raise exception 'Not enrolled in this course.'; end if;\n  insert into public.announcement_reads (announcement_id, student_id, read_at)\n  values (p_announcement, auth.uid(), now())\n  on conflict (announcement_id, student_id) do nothing;\nend;\n$$;\n\ncreate or replace function public.course_announcement_reads(p_course uuid)\nreturns table (announcement_id uuid, read_count int)\nlanguage plpgsql stable security definer set search_path = public as $$\n#variable_conflict use_column\nbegin\n  perform public.require_staff(p_course);\n  return query\n    select a.id, count(r.student_id)::int\n      from public.announcements a\n      left join public.announcement_reads r on r.announcement_id = a.id\n     where a.course_id = p_course\n     group by a.id;\nend;\n$$;\n\ncreate or replace function public.my_announcement_reads(p_course uuid default null)\nreturns table (announcement_id uuid, read_at timestamptz)\nlanguage sql stable security definer set search_path = public as $$\n  select r.announcement_id, r.read_at\n    from public.announcement_reads r\n    join public.announcements a on a.id = r.announcement_id\n   where r.student_id = auth.uid()\n     and (p_course is null or a.course_id = p_course);\n$$;\n\n-- 16C. Absence & Medical Excuse Requests (auto-credit attendance on approval)\nalter table public.attendance drop constraint if exists attendance_method_check;\nalter table public.attendance add constraint attendance_method_check check (method in ('code', 'manual', 'excused'));\n\n-- Allow students to upload supporting excuse documents under submissions/excuses/<course_id>/<student_id>/<file>\ndrop policy if exists \"excuses upload\" on storage.objects;\ncreate policy \"excuses upload\" on storage.objects for insert to authenticated\n  with check (\n    bucket_id = 'submissions'\n    and (storage.foldername(name))[1] = 'excuses'\n    and (storage.foldername(name))[3] = auth.uid()::text\n    and public.is_enrolled(public.try_uuid((storage.foldername(name))[2]))\n  );\n\ndrop policy if exists \"excuses read\" on storage.objects;\ncreate policy \"excuses read\" on storage.objects for select to authenticated\n  using (\n    bucket_id = 'submissions'\n    and (storage.foldername(name))[1] = 'excuses'\n    and (\n      public.is_lecturer()\n      or (storage.foldername(name))[3] = auth.uid()::text\n      or public.is_ta(public.try_uuid((storage.foldername(name))[2]))\n    )\n  );\n\n-- Update R2/signed file_access helper to also authorize submissions/excuses/<course_id>/<student_id>/<file>\ncreate or replace function public.file_access(p_bucket text, p_path text, p_action text) returns boolean\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  clean_path text := regexp_replace(coalesce(p_path, ''), '^r2:', '');\n  parts text[] := string_to_array(clean_path, '/');\nbegin\n  if auth.uid() is null or coalesce(p_path, '') like '%..%' or cardinality(parts) < 2 then return false; end if;\n  if p_bucket = 'materials' then\n    if p_action = 'download' then\n      return public.is_lecturer() or public.is_ta(public.try_uuid(parts[1])) or public.is_enrolled(public.try_uuid(parts[1]));\n    end if;\n    return public.is_lecturer();\n  elsif p_bucket = 'submissions' then\n    if parts[1] = 'excuses' then\n      if cardinality(parts) < 4 then return false; end if;\n      if p_action = 'upload' then\n        return parts[3] = auth.uid()::text and public.is_enrolled(public.try_uuid(parts[2]));\n      end if;\n      if p_action = 'download' then\n        return public.is_lecturer()\n            or parts[3] = auth.uid()::text\n            or public.is_ta(public.try_uuid(parts[2]));\n      end if;\n      return public.is_lecturer();\n    end if;\n    if cardinality(parts) < 3 then return false; end if;\n    if p_action = 'download' then\n      return public.is_lecturer()\n          or parts[2] = auth.uid()::text\n          or exists (\n            select 1 from public.submissions s\n             where s.assignment_id = public.try_uuid(parts[1])\n               and s.student_id = auth.uid()\n               and regexp_replace(s.file_path, '^r2:', '') = clean_path\n          )\n          or public.is_ta((select course_id from public.assignments where id = public.try_uuid(parts[1])));\n    end if;\n    if p_action = 'upload' then\n      return parts[2] = auth.uid()::text and public.can_submit(public.try_uuid(parts[1]));\n    end if;\n    return public.is_lecturer();\n  end if;\n  return false;\nend;\n$$;\n\ncreate table if not exists public.attendance_excuses (\n  id            uuid primary key default gen_random_uuid(),\n  course_id     uuid not null references public.courses on delete cascade,\n  session_id    uuid not null references public.attendance_sessions on delete cascade,\n  student_id    uuid not null references public.profiles(id) on delete cascade,\n  index_no      text not null,\n  reason        text not null check (length(btrim(reason)) >= 3),\n  evidence_path text,\n  evidence_name text,\n  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),\n  reviewer_note text not null default '',\n  reviewed_by   uuid references public.profiles(id) on delete set null,\n  reviewed_at   timestamptz,\n  created_at    timestamptz not null default now(),\n  unique (session_id, student_id)\n);\ncreate index if not exists attendance_excuses_course_idx on public.attendance_excuses (course_id, status, created_at desc);\n\nalter table public.attendance_excuses enable row level security;\n\ndrop policy if exists \"Students read own attendance excuses\" on public.attendance_excuses;\ncreate policy \"Students read own attendance excuses\" on public.attendance_excuses\n  for select to authenticated\n  using (student_id = auth.uid());\n\ndrop policy if exists \"Staff manage course attendance excuses\" on public.attendance_excuses;\ncreate policy \"Staff manage course attendance excuses\" on public.attendance_excuses\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ncreate or replace function public.submit_attendance_excuse(\n  p_session       uuid,\n  p_reason        text,\n  p_evidence_path text default null,\n  p_evidence_name text default null\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_course  uuid;\n  v_index   text;\n  v_id      uuid;\n  v_cur     text;\nbegin\n  select s.course_id into v_course from public.attendance_sessions s where s.id = p_session;\n  if v_course is null then raise exception 'Attendance session not found.'; end if;\n  if not public.is_enrolled(v_course) then raise exception 'You are not enrolled in this course.'; end if;\n  select public.norm_index(index_no) into v_index from public.profiles where id = auth.uid();\n  if coalesce(v_index, '') = '' then raise exception 'Student index number not found.'; end if;\n  if length(btrim(coalesce(p_reason, ''))) < 3 then\n    raise exception 'Please provide a brief explanation (at least 3 characters).';\n  end if;\n\n  select id, status into v_id, v_cur\n    from public.attendance_excuses\n   where session_id = p_session and student_id = auth.uid();\n\n  if v_id is not null and v_cur = 'approved' then\n    raise exception 'An excuse has already been approved for this session.';\n  end if;\n\n  insert into public.attendance_excuses (\n    course_id, session_id, student_id, index_no, reason, evidence_path, evidence_name, status, reviewer_note, reviewed_by, reviewed_at\n  ) values (\n    v_course, p_session, auth.uid(), v_index, btrim(p_reason),\n    nullif(btrim(coalesce(p_evidence_path, '')), ''),\n    nullif(btrim(coalesce(p_evidence_name, '')), ''),\n    'pending', '', null, null\n  )\n  on conflict (session_id, student_id) do update\n    set reason        = excluded.reason,\n        evidence_path = coalesce(excluded.evidence_path, public.attendance_excuses.evidence_path),\n        evidence_name = coalesce(excluded.evidence_name, public.attendance_excuses.evidence_name),\n        status        = 'pending',\n        reviewer_note = '',\n        reviewed_by   = null,\n        reviewed_at   = null,\n        created_at    = now()\n  returning id into v_id;\n\n  return v_id;\nend;\n$$;\n\ncreate or replace function public.my_attendance_excuses(p_course uuid) returns jsonb\nlanguage sql stable security definer set search_path = public as $$\n  select coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', e.id,\n      'session_id', e.session_id,\n      'session_title', s.title,\n      'opens_at', s.opens_at,\n      'reason', e.reason,\n      'evidence_path', e.evidence_path,\n      'evidence_name', e.evidence_name,\n      'status', e.status,\n      'reviewer_note', e.reviewer_note,\n      'reviewed_at', e.reviewed_at,\n      'created_at', e.created_at\n    ) order by e.created_at desc)\n    from public.attendance_excuses e\n    join public.attendance_sessions s on s.id = e.session_id\n    where e.course_id = p_course and e.student_id = auth.uid()\n  ), '[]'::jsonb);\n$$;\n\ncreate or replace function public.course_attendance_excuses(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  perform public.require_staff(p_course);\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', e.id,\n      'course_id', e.course_id,\n      'session_id', e.session_id,\n      'session_title', s.title,\n      'session_opens_at', s.opens_at,\n      'student_id', e.student_id,\n      'index_no', e.index_no,\n      'full_name', coalesce(r.full_name, p.full_name, e.index_no),\n      'programme', coalesce(r.programme, ''),\n      'stream', coalesce(r.stream, ''),\n      'reason', e.reason,\n      'evidence_path', e.evidence_path,\n      'evidence_name', e.evidence_name,\n      'status', e.status,\n      'reviewer_note', e.reviewer_note,\n      'reviewed_at', e.reviewed_at,\n      'created_at', e.created_at\n    ) order by (e.status = 'pending') desc, e.created_at desc)\n    from public.attendance_excuses e\n    join public.attendance_sessions s on s.id = e.session_id\n    left join public.profiles p on p.id = e.student_id\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(e.index_no))\n    where e.course_id = p_course\n  ), '[]'::jsonb);\nend;\n$$;\n\ncreate or replace function public.resolve_attendance_excuse(\n  p_excuse uuid,\n  p_status text,\n  p_note   text default ''\n) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_ex   public.attendance_excuses;\n  v_note text := coalesce(btrim(p_note), '');\nbegin\n  if p_status not in ('approved', 'rejected') then\n    raise exception 'Invalid excuse resolution status.';\n  end if;\n  select * into v_ex from public.attendance_excuses where id = p_excuse;\n  if v_ex.id is null then raise exception 'Excuse request not found.'; end if;\n  perform public.require_staff(v_ex.course_id);\n\n  update public.attendance_excuses\n     set status = p_status,\n         reviewer_note = v_note,\n         reviewed_by = auth.uid(),\n         reviewed_at = now()\n   where id = p_excuse;\n\n  if p_status = 'approved' then\n    insert into public.attendance (session_id, index_no, status, method, note, reviewed_by)\n    values (\n      v_ex.session_id,\n      public.norm_index(v_ex.index_no),\n      'ok',\n      'excused',\n      case when v_note <> '' then 'Excused: ' || v_note else 'Approved absence excuse' end,\n      auth.uid()\n    )\n    on conflict (session_id, index_no) do update\n      set status = 'ok',\n          method = 'excused',\n          note = excluded.note,\n          reviewed_by = auth.uid();\n  end if;\n\n  perform public.log_course_audit(\n    v_ex.course_id,\n    case when p_status = 'approved' then 'excuse_approved' else 'excuse_rejected' end,\n    format('%s excuse request for %s', case when p_status = 'approved' then 'Approved' else 'Declined' end, v_ex.index_no),\n    jsonb_build_object('excuse_id', p_excuse, 'session_id', v_ex.session_id, 'index_no', v_ex.index_no)\n  );\nend;\n$$;\n\n-- 16D. Structured Mark Review / Re-Mark Requests\n-- Enhance get_attempt_review to also return response_id, attempt_id, quiz_id, and course_id for review requests\ncreate or replace function public.get_attempt_review(p_attempt uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  a      public.attempts;\n  qz     public.quizzes;\n  v_show boolean;\n  qs     jsonb;\nbegin\n  select * into a from public.attempts where id = p_attempt and student_id = auth.uid();\n  if a.id is null then raise exception 'Attempt not found.'; end if;\n  if a.status = 'in_progress' then raise exception 'Quiz is still in progress.'; end if;\n  select * into qz from public.quizzes where id = a.quiz_id;\n  if not qz.results_released and not qz.is_practice then\n    raise exception 'Results for this quiz have not been released yet.';\n  end if;\n  v_show := qz.show_answers or qz.is_practice;\n\n  select jsonb_agg(jsonb_build_object(\n           'id', q.id, 'response_id', r.id, 'kind', q.kind, 'prompt', q.prompt, 'marks', q.marks, 'unit', q.unit,\n           'vars', case when coalesce(trim(q.formula), '') <> ''\n                        then public.gen_vars(a.seed, q.id, q.params) else '{}'::jsonb end,\n           'options', case when q.kind in ('mcq','truefalse','multiselect') then q.options else '[]'::jsonb end,\n           'value', r.value, 'is_correct', r.is_correct, 'marks_awarded', r.marks_awarded,\n           'feedback', r.feedback,\n           'image_path', q.image_path,\n           'correct', case when not v_show then null\n                           when q.kind in ('mcq','truefalse','multiselect') then q.answer->'correct'\n                           when q.kind = 'short' then q.answer->'accepted'\n                           when q.kind = 'numeric' then\n                             (select to_jsonb(public.expected_value(q, a.seed)))\n                           else null end,\n           'explanation', case when v_show then q.explanation else '' end)\n         order by o.ord)\n    into qs\n    from unnest(a.question_order) with ordinality as o(qid, ord)\n    join public.questions q on q.id = o.qid\n    left join public.responses r on r.attempt_id = a.id and r.question_id = q.id;\n\n  return jsonb_build_object(\n    'title', qz.title,\n    'course_id', qz.course_id,\n    'quiz_id', qz.id,\n    'attempt_id', a.id,\n    'results_released', qz.results_released,\n    'score', a.score,\n    'max_score', a.max_score,\n    'status', a.status,\n    'questions', coalesce(qs, '[]'::jsonb)\n  );\nend;\n$$;\n\ncreate table if not exists public.mark_reviews (\n  id            uuid primary key default gen_random_uuid(),\n  course_id     uuid not null references public.courses on delete cascade,\n  kind          text not null check (kind in ('quiz_response', 'assignment')),\n  quiz_id       uuid references public.quizzes on delete cascade,\n  attempt_id    uuid references public.attempts on delete cascade,\n  response_id   uuid references public.responses on delete cascade,\n  assignment_id uuid references public.assignments on delete cascade,\n  submission_id uuid references public.submissions on delete cascade,\n  student_id    uuid not null references public.profiles(id) on delete cascade,\n  index_no      text not null,\n  reason        text not null check (length(btrim(reason)) >= 5),\n  original_marks numeric,\n  updated_marks  numeric,\n  status        text not null default 'pending' check (status in ('pending', 'approved', 'declined')),\n  reviewer_note text not null default '',\n  reviewed_by   uuid references public.profiles(id) on delete set null,\n  reviewed_at   timestamptz,\n  created_at    timestamptz not null default now()\n);\ncreate index if not exists mark_reviews_course_idx on public.mark_reviews (course_id, status, created_at desc);\ncreate unique index if not exists mark_reviews_resp_pending_idx on public.mark_reviews (response_id) where response_id is not null and status = 'pending';\ncreate unique index if not exists mark_reviews_sub_pending_idx  on public.mark_reviews (submission_id) where submission_id is not null and status = 'pending';\n\nalter table public.mark_reviews enable row level security;\n\ndrop policy if exists \"Students read own mark reviews\" on public.mark_reviews;\ncreate policy \"Students read own mark reviews\" on public.mark_reviews\n  for select to authenticated\n  using (student_id = auth.uid());\n\ndrop policy if exists \"Staff manage course mark reviews\" on public.mark_reviews;\ncreate policy \"Staff manage course mark reviews\" on public.mark_reviews\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ncreate or replace function public.request_mark_review(\n  p_kind      text,\n  p_target_id uuid,\n  p_reason    text\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_index   text;\n  v_course  uuid;\n  v_id      uuid;\n  r_row     record;\n  s_row     record;\nbegin\n  if p_kind not in ('quiz_response', 'assignment') then\n    raise exception 'Invalid review target type.';\n  end if;\n  if length(btrim(coalesce(p_reason, ''))) < 5 then\n    raise exception 'Please enter a brief justification (at least 5 characters).';\n  end if;\n  select public.norm_index(index_no) into v_index from public.profiles where id = auth.uid();\n\n  if p_kind = 'quiz_response' then\n    select r.id as response_id, r.marks_awarded, a.id as attempt_id, a.quiz_id, a.status, qz.course_id, qz.results_released\n      into r_row\n      from public.responses r\n      join public.attempts a on a.id = r.attempt_id\n      join public.quizzes qz on qz.id = a.quiz_id\n     where r.id = p_target_id and a.student_id = auth.uid();\n    if r_row.response_id is null then raise exception 'Quiz answer not found.'; end if;\n    if r_row.status = 'in_progress' or not r_row.results_released then\n      raise exception 'Marks must be released before requesting a review.';\n    end if;\n    if r_row.marks_awarded is null then\n      raise exception 'This answer is still being marked.';\n    end if;\n    if exists (select 1 from public.mark_reviews mr where mr.response_id = p_target_id and mr.status = 'pending') then\n      raise exception 'A mark review request is already pending for this question.';\n    end if;\n    insert into public.mark_reviews (\n      course_id, kind, quiz_id, attempt_id, response_id, student_id, index_no, reason, original_marks\n    ) values (\n      r_row.course_id, 'quiz_response', r_row.quiz_id, r_row.attempt_id, r_row.response_id,\n      auth.uid(), coalesce(v_index, ''), btrim(p_reason), r_row.marks_awarded\n    ) returning id into v_id;\n    return v_id;\n  else\n    select s.id as submission_id, s.marks, a.id as assignment_id, a.course_id, a.released\n      into s_row\n      from public.submissions s\n      join public.assignments a on a.id = s.assignment_id\n     where s.id = p_target_id and s.student_id = auth.uid();\n    if s_row.submission_id is null then raise exception 'Assignment submission not found.'; end if;\n    if not s_row.released or s_row.marks is null then\n      raise exception 'Marks must be released before requesting a review.';\n    end if;\n    if exists (select 1 from public.mark_reviews mr where mr.submission_id = p_target_id and mr.status = 'pending') then\n      raise exception 'A mark review request is already pending for this assignment.';\n    end if;\n    insert into public.mark_reviews (\n      course_id, kind, assignment_id, submission_id, student_id, index_no, reason, original_marks\n    ) values (\n      s_row.course_id, 'assignment', s_row.assignment_id, s_row.submission_id,\n      auth.uid(), coalesce(v_index, ''), btrim(p_reason), s_row.marks\n    ) returning id into v_id;\n    return v_id;\n  end if;\nend;\n$$;\n\ncreate or replace function public.my_mark_reviews(\n  p_course  uuid default null,\n  p_attempt uuid default null\n) returns jsonb\nlanguage sql stable security definer set search_path = public as $$\n  select coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', mr.id,\n      'kind', mr.kind,\n      'quiz_id', mr.quiz_id,\n      'attempt_id', mr.attempt_id,\n      'response_id', mr.response_id,\n      'assignment_id', mr.assignment_id,\n      'submission_id', mr.submission_id,\n      'reason', mr.reason,\n      'original_marks', mr.original_marks,\n      'updated_marks', mr.updated_marks,\n      'status', mr.status,\n      'reviewer_note', mr.reviewer_note,\n      'reviewed_at', mr.reviewed_at,\n      'created_at', mr.created_at\n    ) order by mr.created_at desc)\n    from public.mark_reviews mr\n    where mr.student_id = auth.uid()\n      and (p_course is null or mr.course_id = p_course)\n      and (p_attempt is null or mr.attempt_id = p_attempt)\n  ), '[]'::jsonb);\n$$;\n\ncreate or replace function public.course_mark_reviews(\n  p_course     uuid,\n  p_quiz       uuid default null,\n  p_assignment uuid default null\n) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  perform public.require_staff(p_course);\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', mr.id,\n      'course_id', mr.course_id,\n      'kind', mr.kind,\n      'quiz_id', mr.quiz_id,\n      'attempt_id', mr.attempt_id,\n      'response_id', mr.response_id,\n      'assignment_id', mr.assignment_id,\n      'submission_id', mr.submission_id,\n      'student_id', mr.student_id,\n      'index_no', mr.index_no,\n      'full_name', coalesce(r.full_name, p.full_name, mr.index_no),\n      'programme', coalesce(r.programme, ''),\n      'stream', coalesce(r.stream, ''),\n      'item_title', case when mr.kind = 'quiz_response' then qz.title else a.title end,\n      'question_prompt', case when mr.kind = 'quiz_response' then q.prompt else null end,\n      'student_answer', case when mr.kind = 'quiz_response' then coalesce(resp.value #>> '{}', '') else coalesce(sub.response_text, sub.file_name, '') end,\n      'max_marks', case when mr.kind = 'quiz_response' then q.marks else a.max_marks end,\n      'current_marks', case when mr.kind = 'quiz_response' then resp.marks_awarded else sub.marks end,\n      'original_marks', mr.original_marks,\n      'updated_marks', mr.updated_marks,\n      'reason', mr.reason,\n      'status', mr.status,\n      'reviewer_note', mr.reviewer_note,\n      'reviewed_at', mr.reviewed_at,\n      'created_at', mr.created_at\n    ) order by (mr.status = 'pending') desc, mr.created_at desc)\n    from public.mark_reviews mr\n    left join public.profiles p on p.id = mr.student_id\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(mr.index_no))\n    left join public.quizzes qz on qz.id = mr.quiz_id\n    left join public.responses resp on resp.id = mr.response_id\n    left join public.questions q on q.id = resp.question_id\n    left join public.assignments a on a.id = mr.assignment_id\n    left join public.submissions sub on sub.id = mr.submission_id\n    where mr.course_id = p_course\n      and (p_quiz is null or mr.quiz_id = p_quiz)\n      and (p_assignment is null or mr.assignment_id = p_assignment)\n  ), '[]'::jsonb);\nend;\n$$;\n\ncreate or replace function public.resolve_mark_review(\n  p_review    uuid,\n  p_status    text,\n  p_new_marks numeric default null,\n  p_note      text default ''\n) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_rev  public.mark_reviews;\n  v_max  numeric;\n  v_note text := coalesce(btrim(p_note), '');\nbegin\n  if p_status not in ('approved', 'declined') then\n    raise exception 'Invalid review resolution status.';\n  end if;\n  select * into v_rev from public.mark_reviews where id = p_review;\n  if v_rev.id is null then raise exception 'Mark review request not found.'; end if;\n  perform public.require_staff(v_rev.course_id);\n\n  if p_status = 'approved' and p_new_marks is not null then\n    if v_rev.kind = 'quiz_response' then\n      select q.marks into v_max\n        from public.responses r join public.questions q on q.id = r.question_id\n       where r.id = v_rev.response_id;\n      if p_new_marks < 0 or p_new_marks > coalesce(v_max, 0) then\n        raise exception 'Updated marks must be between 0 and %.', v_max;\n      end if;\n      update public.responses\n         set marks_awarded = p_new_marks,\n             is_correct = (p_new_marks = v_max),\n             feedback = case when v_note <> '' then v_note else feedback end,\n             marked_by = auth.uid()\n       where id = v_rev.response_id;\n      perform public.recalc_attempt(v_rev.attempt_id);\n    else\n      select a.max_marks into v_max from public.assignments a where a.id = v_rev.assignment_id;\n      if p_new_marks < 0 or p_new_marks > coalesce(v_max, 0) then\n        raise exception 'Updated marks must be between 0 and %.', v_max;\n      end if;\n      update public.submissions\n         set marks = p_new_marks,\n             feedback = case when v_note <> '' then\n               case when coalesce(btrim(feedback), '') <> '' then feedback || E'\n\nReview response: ' || v_note else v_note end\n             else feedback end,\n             marked_at = now(),\n             marked_by = auth.uid()\n       where id = v_rev.submission_id;\n    end if;\n  end if;\n\n  update public.mark_reviews\n     set status = p_status,\n         updated_marks = case when p_status = 'approved' and p_new_marks is not null then p_new_marks else coalesce(updated_marks, original_marks) end,\n         reviewer_note = v_note,\n         reviewed_by = auth.uid(),\n         reviewed_at = now()\n   where id = p_review;\n\n  perform public.log_course_audit(\n    v_rev.course_id,\n    case when p_status = 'approved' then 'mark_review_approved' else 'mark_review_declined' end,\n    format('%s mark review for %s', case when p_status = 'approved' then 'Approved' else 'Declined' end, v_rev.index_no),\n    jsonb_build_object('review_id', p_review, 'kind', v_rev.kind, 'new_marks', p_new_marks)\n  );\nend;\n$$;\n\n-- 16E. Per-material viewer breakdown & Course attention badge counters\ncreate or replace function public.material_viewer_breakdown(\n  p_course   uuid,\n  p_material uuid\n) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_mat record;\n  v_rows jsonb;\nbegin\n  perform public.require_staff(p_course);\n  select id, title, kind into v_mat from public.materials where id = p_material and course_id = p_course;\n  if v_mat.id is null then raise exception 'Material not found.'; end if;\n\n  select coalesce(jsonb_agg(jsonb_build_object(\n    'index_no', r.index_no,\n    'full_name', r.full_name,\n    'programme', coalesce(r.programme, ''),\n    'stream', coalesce(r.stream, ''),\n    'activated', (p.id is not null),\n    'viewed', (coalesce(mv.view_count, 0) > 0),\n    'view_count', coalesce(mv.view_count, 0),\n    'last_viewed_at', mv.last_viewed_at\n  ) order by (coalesce(mv.view_count, 0) > 0) asc, r.full_name, r.index_no), '[]'::jsonb)\n  into v_rows\n  from public.enrollments e\n  join public.roster r on r.index_no = e.index_no\n  left join public.profiles p on p.index_no = r.index_no\n  left join public.material_views mv on mv.material_id = p_material and mv.student_id = p.id\n  where e.course_id = p_course;\n\n  return jsonb_build_object(\n    'material', jsonb_build_object('id', v_mat.id, 'title', v_mat.title, 'kind', v_mat.kind),\n    'students', v_rows\n  );\nend;\n$$;\n\ncreate or replace function public.course_attention_counts(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  perform public.require_staff(p_course);\n  return jsonb_build_object(\n    'unreplied_messages', (select count(*)::int from public.course_messages m where m.course_id = p_course and m.reply is null),\n    'unanswered_qa',      (select count(*)::int from public.forum_posts f where f.course_id = p_course and f.answer is null and f.hidden = false),\n    'pending_excuses',    (select count(*)::int from public.attendance_excuses e where e.course_id = p_course and e.status = 'pending'),\n    'pending_reviews',    (select count(*)::int from public.mark_reviews mr where mr.course_id = p_course and mr.status = 'pending')\n  );\nend;\n$$;\n\ncreate or replace function public.student_attention_counts(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_prog   text := '';\n  v_stream text := '';\nbegin\n  if not public.is_enrolled(p_course) then\n    return jsonb_build_object('unread_announcements', 0, 'open_polls', 0);\n  end if;\n  select coalesce(r.programme, ''), coalesce(r.stream, '') into v_prog, v_stream\n    from public.profiles p\n    left join public.roster r on upper(trim(r.index_no)) = upper(trim(p.index_no))\n   where p.id = auth.uid()\n   limit 1;\n\n  return jsonb_build_object(\n    'unread_announcements', (\n      select count(*)::int\n        from public.announcements a\n       where a.course_id = p_course\n         and a.created_at > now() - interval '30 days'\n         and not exists (\n           select 1 from public.announcement_reads ar\n            where ar.announcement_id = a.id and ar.student_id = auth.uid()\n         )\n         and (\n           a.audience is null\n           or (\n             (coalesce(jsonb_array_length(a.audience->'programmes'), 0) = 0\n              or exists (select 1 from jsonb_array_elements_text(a.audience->'programmes') pr where upper(trim(pr)) = upper(trim(v_prog))))\n             and\n             (coalesce(jsonb_array_length(a.audience->'streams'), 0) = 0\n              or exists (select 1 from jsonb_array_elements_text(a.audience->'streams') st where upper(trim(st)) = upper(trim(v_stream))))\n           )\n         )\n    ),\n    'open_polls', (\n      select count(*)::int\n        from public.course_polls cp\n       where cp.course_id = p_course\n         and cp.is_open = true\n         and not exists (\n           select 1 from public.poll_votes pv where pv.poll_id = cp.id and pv.student_id = auth.uid()\n         )\n    )\n  );\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'mark_announcement_read(uuid)',\n    'course_announcement_reads(uuid)',\n    'my_announcement_reads(uuid)',\n    'submit_attendance_excuse(uuid, text, text, text)',\n    'my_attendance_excuses(uuid)',\n    'course_attendance_excuses(uuid)',\n    'resolve_attendance_excuse(uuid, text, text)',\n    'request_mark_review(text, uuid, text)',\n    'my_mark_reviews(uuid, uuid)',\n    'course_mark_reviews(uuid, uuid, uuid)',\n    'resolve_mark_review(uuid, text, numeric, text)',\n    'material_viewer_breakdown(uuid, uuid)',\n    'course_attention_counts(uuid)',\n    'student_attention_counts(uuid)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n\n-- =====================================================================\n-- 17. PSCM E-Class Feature Pack III:\n--     Cross-Course Question Bank & Past-Question Importer,\n--     Quick Feedback Snippets & Anonymized Assignment Exemplars,\n--     Bookable Presentation / Viva / Consultation Slots,\n--     Exam Hall & Seat Allocator,\n--     Direct Manual Roll-Call Sessions\n-- =====================================================================\n\n-- 17A. Cross-Course Question Bank & Past-Question Importer\ncreate table if not exists public.question_bank (\n  id             uuid primary key default gen_random_uuid(),\n  owner_id       uuid not null references public.profiles(id) on delete cascade,\n  course_id      uuid references public.courses(id) on delete set null,\n  course_code    text not null default '',\n  topic          text not null default '',\n  difficulty     text not null default 'medium' check (difficulty in ('easy', 'medium', 'hard')),\n  kind           text not null check (kind in ('mcq', 'truefalse', 'numeric', 'short', 'essay', 'multiselect')),\n  prompt         text not null,\n  options        jsonb not null default '[]'::jsonb,\n  answer         jsonb not null default '{}'::jsonb,\n  params         jsonb not null default '{}'::jsonb,\n  formula        text,\n  unit           text not null default '',\n  decimals       int not null default 2,\n  tolerance      numeric not null default 0,\n  tolerance_type text not null default 'abs',\n  marks          numeric not null default 1,\n  explanation    text not null default '',\n  image_path     text,\n  created_at     timestamptz not null default now()\n);\ncreate index if not exists question_bank_owner_idx on public.question_bank (owner_id, created_at desc);\n\nalter table public.question_bank enable row level security;\n\ndrop policy if exists \"Staff manage own question bank\" on public.question_bank;\ncreate policy \"Staff manage own question bank\" on public.question_bank\n  for all to authenticated\n  using (owner_id = auth.uid() and (public.is_lecturer() or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid())))\n  with check (owner_id = auth.uid() and (public.is_lecturer() or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid())));\n\ncreate or replace function public.save_to_question_bank(\n  p_question   uuid,\n  p_difficulty text default 'medium'\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_q    public.questions;\n  v_c    public.courses;\n  v_diff text := case when p_difficulty in ('easy', 'medium', 'hard') then p_difficulty else 'medium' end;\n  v_id   uuid;\nbegin\n  select q.* into v_q from public.questions q where q.id = p_question;\n  if v_q.id is null then raise exception 'Question not found.'; end if;\n  select c.* into v_c\n    from public.quizzes qz\n    join public.courses c on c.id = qz.course_id\n   where qz.id = v_q.quiz_id;\n  perform public.require_staff(v_c.id);\n\n  insert into public.question_bank (\n    owner_id, course_id, course_code, topic, difficulty, kind, prompt,\n    options, answer, params, formula, unit, decimals, tolerance, tolerance_type,\n    marks, explanation, image_path\n  ) values (\n    auth.uid(), v_c.id, coalesce(v_c.code, ''), coalesce(v_q.topic, ''), v_diff,\n    v_q.kind, v_q.prompt, v_q.options, v_q.answer, v_q.params, v_q.formula,\n    coalesce(v_q.unit, ''), coalesce(v_q.decimals, 2), coalesce(v_q.tolerance, 0),\n    coalesce(v_q.tolerance_type, 'abs'), coalesce(v_q.marks, 1),\n    coalesce(v_q.explanation, ''), v_q.image_path\n  ) returning id into v_id;\n\n  return v_id;\nend;\n$$;\n\ncreate or replace function public.list_reusable_questions(p_course uuid default null) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_bank jsonb;\n  v_past jsonb;\nbegin\n  if p_course is not null then\n    perform public.require_staff(p_course);\n  elsif not (public.is_lecturer() or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid())) then\n    raise exception 'Only staff may access the question bank.';\n  end if;\n\n  select coalesce(jsonb_agg(jsonb_build_object(\n    'id', qb.id,\n    'source', 'bank',\n    'course_id', qb.course_id,\n    'course_code', qb.course_code,\n    'topic', qb.topic,\n    'difficulty', qb.difficulty,\n    'kind', qb.kind,\n    'prompt', qb.prompt,\n    'options', qb.options,\n    'answer', qb.answer,\n    'params', qb.params,\n    'formula', qb.formula,\n    'unit', qb.unit,\n    'decimals', qb.decimals,\n    'tolerance', qb.tolerance,\n    'tolerance_type', qb.tolerance_type,\n    'marks', qb.marks,\n    'explanation', qb.explanation,\n    'image_path', qb.image_path,\n    'created_at', qb.created_at\n  ) order by qb.created_at desc), '[]'::jsonb)\n  into v_bank\n  from public.question_bank qb\n  where qb.owner_id = auth.uid();\n\n  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at desc), '[]'::jsonb)\n  into v_past\n  from (\n    select\n      q.id,\n      'past'::text as source,\n      c.id as course_id,\n      c.code as course_code,\n      qz.id as quiz_id,\n      qz.title as quiz_title,\n      q.topic,\n      q.kind,\n      q.prompt,\n      q.options,\n      q.answer,\n      q.params,\n      q.formula,\n      q.unit,\n      q.decimals,\n      q.tolerance,\n      q.tolerance_type,\n      q.marks,\n      q.explanation,\n      q.image_path,\n      q.created_at,\n      coalesce(st.attempts_count, 0) as attempts_count,\n      st.avg_pct\n    from public.questions q\n    join public.quizzes qz on qz.id = q.quiz_id\n    join public.courses c on c.id = qz.course_id\n    left join lateral (\n      select\n        count(*)::int as attempts_count,\n        round(avg(\n          case\n            when q.marks > 0 then coalesce(r.marks_awarded, 0) / q.marks * 100\n            when r.is_correct then 100\n            else 0\n          end\n        ))::int as avg_pct\n      from public.responses r\n      join public.attempts a on a.id = r.attempt_id\n      where r.question_id = q.id\n        and a.status <> 'in_progress'\n    ) st on true\n    where public.is_staff(c.id)\n    order by q.created_at desc\n    limit 400\n  ) t;\n\n  return jsonb_build_object('bank', v_bank, 'past', v_past);\nend;\n$$;\n\ncreate or replace function public.import_questions_to_quiz(\n  p_quiz  uuid,\n  p_items jsonb\n) returns int\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_course uuid;\n  v_pos    int;\n  v_item   jsonb;\n  v_count  int := 0;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if v_course is null then raise exception 'Quiz not found.'; end if;\n  perform public.require_staff(v_course);\n\n  select coalesce(max(position), 0) into v_pos from public.questions where quiz_id = p_quiz;\n\n  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))\n  loop\n    v_pos := v_pos + 1;\n    insert into public.questions (\n      quiz_id, position, kind, prompt, options, answer, params, formula,\n      unit, decimals, tolerance, tolerance_type, marks, explanation, topic, image_path\n    ) values (\n      p_quiz,\n      v_pos,\n      coalesce(v_item->>'kind', 'mcq'),\n      coalesce(v_item->>'prompt', ''),\n      coalesce(v_item->'options', '[]'::jsonb),\n      coalesce(v_item->'answer', '{}'::jsonb),\n      coalesce(v_item->'params', '{}'::jsonb),\n      nullif(v_item->>'formula', ''),\n      coalesce(v_item->>'unit', ''),\n      greatest(0, least(6, coalesce((v_item->>'decimals')::int, 2))),\n      greatest(0, coalesce((v_item->>'tolerance')::numeric, 0)),\n      case when (v_item->>'tolerance_type') = 'pct' then 'pct' else 'abs' end,\n      greatest(0, coalesce((v_item->>'marks')::numeric, 1)),\n      coalesce(v_item->>'explanation', ''),\n      coalesce(v_item->>'topic', ''),\n      nullif(v_item->>'image_path', '')\n    );\n    v_count := v_count + 1;\n  end loop;\n\n  perform public.log_course_audit(\n    v_course,\n    'quiz_import_bank',\n    format('Imported %s question(s) from Question Bank', v_count),\n    jsonb_build_object('quiz_id', p_quiz, 'count', v_count)\n  );\n  return v_count;\nend;\n$$;\n\n-- 17B. Quick Feedback Snippets & Anonymized Assignment Exemplars\ncreate table if not exists public.grading_snippets (\n  id         uuid primary key default gen_random_uuid(),\n  owner_id   uuid not null references public.profiles(id) on delete cascade,\n  label      text not null,\n  body       text not null,\n  created_at timestamptz not null default now()\n);\ncreate index if not exists grading_snippets_owner_idx on public.grading_snippets (owner_id, created_at desc);\n\nalter table public.grading_snippets enable row level security;\n\ndrop policy if exists \"Staff manage own grading snippets\" on public.grading_snippets;\ncreate policy \"Staff manage own grading snippets\" on public.grading_snippets\n  for all to authenticated\n  using (owner_id = auth.uid())\n  with check (owner_id = auth.uid());\n\ncreate table if not exists public.assignment_exemplars (\n  id            uuid primary key default gen_random_uuid(),\n  assignment_id uuid not null references public.assignments(id) on delete cascade,\n  course_id     uuid not null references public.courses(id) on delete cascade,\n  submission_id uuid references public.submissions(id) on delete set null,\n  title         text not null,\n  note          text not null default '',\n  response_text text,\n  file_path     text,\n  file_name     text,\n  marks         numeric,\n  created_by    uuid references public.profiles(id) on delete set null,\n  created_at    timestamptz not null default now()\n);\ncreate index if not exists assignment_exemplars_assign_idx on public.assignment_exemplars (assignment_id, created_at desc);\ncreate index if not exists assignment_exemplars_course_idx on public.assignment_exemplars (course_id);\n\nalter table public.assignment_exemplars enable row level security;\n\ndrop policy if exists \"Staff manage assignment exemplars\" on public.assignment_exemplars;\ncreate policy \"Staff manage assignment exemplars\" on public.assignment_exemplars\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ndrop policy if exists \"Students view released assignment exemplars\" on public.assignment_exemplars;\ncreate policy \"Students view released assignment exemplars\" on public.assignment_exemplars\n  for select to authenticated\n  using (\n    public.is_enrolled(course_id)\n    and exists (\n      select 1 from public.assignments a\n       where a.id = assignment_id and a.results_released = true\n    )\n  );\n\ndrop policy if exists \"submissions exemplar read\" on storage.objects;\ncreate policy \"submissions exemplar read\" on storage.objects\n  for select to authenticated\n  using (\n    bucket_id = 'submissions'\n    and exists (\n      select 1\n        from public.assignment_exemplars ex\n        join public.assignments a on a.id = ex.assignment_id\n       where (ex.file_path = name or ex.file_path = 'viewonly:' || name)\n         and a.results_released = true\n         and public.is_enrolled(ex.course_id)\n    )\n  );\n\ncreate or replace function public.promote_assignment_exemplar(\n  p_submission uuid,\n  p_title      text,\n  p_note       text default ''\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_sub    public.submissions;\n  v_assign public.assignments;\n  v_id     uuid;\nbegin\n  select * into v_sub from public.submissions where id = p_submission;\n  if v_sub.id is null then raise exception 'Submission not found.'; end if;\n  select * into v_assign from public.assignments where id = v_sub.assignment_id;\n  if v_assign.id is null then raise exception 'Assignment not found.'; end if;\n  perform public.require_staff(v_assign.course_id);\n\n  insert into public.assignment_exemplars (\n    assignment_id, course_id, submission_id, title, note,\n    response_text, file_path, file_name, marks, created_by\n  ) values (\n    v_assign.id,\n    v_assign.course_id,\n    v_sub.id,\n    coalesce(nullif(btrim(p_title), ''), 'Model A-Grade Submission'),\n    coalesce(btrim(p_note), ''),\n    nullif(v_sub.response_text, ''),\n    case when v_sub.file_path in ('typed:online', 'presentation:in-class') then null else v_sub.file_path end,\n    case when v_sub.file_path in ('typed:online', 'presentation:in-class') then null else v_sub.file_name end,\n    v_sub.marks,\n    auth.uid()\n  ) returning id into v_id;\n\n  perform public.log_course_audit(\n    v_assign.course_id,\n    'assignment_exemplar_added',\n    format('Published anonymized exemplar \"%s\" for %s', coalesce(nullif(btrim(p_title), ''), 'Model Submission'), v_assign.title),\n    jsonb_build_object('assignment_id', v_assign.id, 'exemplar_id', v_id)\n  );\n  return v_id;\nend;\n$$;\n\ncreate or replace function public.remove_assignment_exemplar(p_exemplar uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.assignment_exemplars where id = p_exemplar;\n  if v_course is null then return; end if;\n  perform public.require_staff(v_course);\n  delete from public.assignment_exemplars where id = p_exemplar;\nend;\n$$;\n\ncreate or replace function public.course_assignment_exemplars(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_staff boolean := public.is_staff(p_course);\nbegin\n  if not v_staff and not public.is_enrolled(p_course) then\n    raise exception 'Access denied.';\n  end if;\n\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', ex.id,\n      'assignment_id', ex.assignment_id,\n      'submission_id', case when v_staff then ex.submission_id else null end,\n      'title', ex.title,\n      'note', ex.note,\n      'response_text', ex.response_text,\n      'file_path', ex.file_path,\n      'file_name', ex.file_name,\n      'marks', ex.marks,\n      'max_marks', a.max_marks,\n      'created_at', ex.created_at\n    ) order by ex.created_at desc)\n    from public.assignment_exemplars ex\n    join public.assignments a on a.id = ex.assignment_id\n    where ex.course_id = p_course\n      and (v_staff or a.results_released = true)\n  ), '[]'::jsonb);\nend;\n$$;\n\n-- 17C. Bookable Presentation, Viva & Consultation Slots\ncreate table if not exists public.booking_events (\n  id                uuid primary key default gen_random_uuid(),\n  course_id         uuid not null references public.courses(id) on delete cascade,\n  assignment_id     uuid references public.assignments(id) on delete set null,\n  title             text not null,\n  kind              text not null default 'presentation' check (kind in ('presentation', 'viva', 'consultation')),\n  location          text not null default '',\n  slot_minutes      int not null default 10,\n  allow_syndicate   boolean not null default false,\n  booking_closes_at timestamptz,\n  created_by        uuid references public.profiles(id) on delete set null,\n  created_at        timestamptz not null default now()\n);\ncreate index if not exists booking_events_course_idx on public.booking_events (course_id, created_at desc);\n\ncreate table if not exists public.booking_slots (\n  id                uuid primary key default gen_random_uuid(),\n  event_id          uuid not null references public.booking_events(id) on delete cascade,\n  course_id         uuid not null references public.courses(id) on delete cascade,\n  starts_at         timestamptz not null,\n  ends_at           timestamptz not null,\n  room              text not null default '',\n  booked_by_user    uuid references public.profiles(id) on delete set null,\n  booked_index_no   text,\n  booked_name       text,\n  syndicate_name    text,\n  syndicate_members jsonb,\n  booked_at         timestamptz\n);\ncreate index if not exists booking_slots_event_idx on public.booking_slots (event_id, starts_at);\ncreate index if not exists booking_slots_course_idx on public.booking_slots (course_id, starts_at);\n\nalter table public.booking_events enable row level security;\nalter table public.booking_slots enable row level security;\n\ndrop policy if exists \"Staff manage booking events\" on public.booking_events;\ncreate policy \"Staff manage booking events\" on public.booking_events\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ndrop policy if exists \"Enrolled read booking events\" on public.booking_events;\ncreate policy \"Enrolled read booking events\" on public.booking_events\n  for select to authenticated\n  using (public.is_enrolled(course_id));\n\ndrop policy if exists \"Staff manage booking slots\" on public.booking_slots;\ncreate policy \"Staff manage booking slots\" on public.booking_slots\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ndrop policy if exists \"Enrolled read booking slots\" on public.booking_slots;\ncreate policy \"Enrolled read booking slots\" on public.booking_slots\n  for select to authenticated\n  using (public.is_enrolled(course_id));\n\ncreate or replace function public.create_booking_event(\n  p_course          uuid,\n  p_title           text,\n  p_kind            text default 'presentation',\n  p_location        text default '',\n  p_assignment      uuid default null,\n  p_allow_syndicate boolean default false,\n  p_closes_at       timestamptz default null,\n  p_slots           jsonb default '[]'::jsonb\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_ev_id uuid;\n  v_item  jsonb;\n  v_kind  text := case when p_kind in ('presentation', 'viva', 'consultation') then p_kind else 'presentation' end;\nbegin\n  perform public.require_staff(p_course);\n  if nullif(btrim(p_title), '') is null then raise exception 'Schedule title is required.'; end if;\n  if jsonb_array_length(coalesce(p_slots, '[]'::jsonb)) = 0 then\n    raise exception 'At least one time slot is required.';\n  end if;\n\n  insert into public.booking_events (\n    course_id, assignment_id, title, kind, location, allow_syndicate, booking_closes_at, created_by\n  ) values (\n    p_course, p_assignment, btrim(p_title), v_kind, coalesce(btrim(p_location), ''),\n    coalesce(p_allow_syndicate, false), p_closes_at, auth.uid()\n  ) returning id into v_ev_id;\n\n  for v_item in select * from jsonb_array_elements(p_slots)\n  loop\n    insert into public.booking_slots (event_id, course_id, starts_at, ends_at, room)\n    values (\n      v_ev_id,\n      p_course,\n      (v_item->>'starts_at')::timestamptz,\n      (v_item->>'ends_at')::timestamptz,\n      coalesce(nullif(btrim(v_item->>'room'), ''), coalesce(btrim(p_location), ''))\n    );\n  end loop;\n\n  perform public.log_course_audit(\n    p_course,\n    'booking_event_created',\n    format('Created %s slot schedule \"%s\" (%s slots)', v_kind, btrim(p_title), jsonb_array_length(p_slots)),\n    jsonb_build_object('event_id', v_ev_id, 'kind', v_kind)\n  );\n  return v_ev_id;\nend;\n$$;\n\ncreate or replace function public.delete_booking_event(p_event uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.booking_events where id = p_event;\n  if v_course is null then return; end if;\n  perform public.require_staff(v_course);\n  delete from public.booking_events where id = p_event;\nend;\n$$;\n\ncreate or replace function public.course_booking_events(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  if not public.is_staff(p_course) and not public.is_enrolled(p_course) then\n    raise exception 'Access denied.';\n  end if;\n\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', ev.id,\n      'course_id', ev.course_id,\n      'assignment_id', ev.assignment_id,\n      'assignment_title', a.title,\n      'title', ev.title,\n      'kind', ev.kind,\n      'location', ev.location,\n      'allow_syndicate', ev.allow_syndicate,\n      'booking_closes_at', ev.booking_closes_at,\n      'created_at', ev.created_at,\n      'slots', coalesce((\n        select jsonb_agg(jsonb_build_object(\n          'id', sl.id,\n          'event_id', sl.event_id,\n          'starts_at', sl.starts_at,\n          'ends_at', sl.ends_at,\n          'room', sl.room,\n          'booked', (sl.booked_by_user is not null),\n          'booked_by_me', (sl.booked_by_user = auth.uid()),\n          'booked_index_no', sl.booked_index_no,\n          'booked_name', sl.booked_name,\n          'syndicate_name', sl.syndicate_name,\n          'syndicate_members', sl.syndicate_members,\n          'booked_at', sl.booked_at\n        ) order by sl.starts_at)\n        from public.booking_slots sl\n        where sl.event_id = ev.id\n      ), '[]'::jsonb)\n    ) order by ev.created_at desc)\n    from public.booking_events ev\n    left join public.assignments a on a.id = ev.assignment_id\n    where ev.course_id = p_course\n  ), '[]'::jsonb);\nend;\n$$;\n\ncreate or replace function public.book_slot(\n  p_slot              uuid,\n  p_syndicate_name    text default null,\n  p_syndicate_members jsonb default null\n) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_slot  public.booking_slots;\n  v_ev    public.booking_events;\n  v_prof  public.profiles;\n  v_norm  text;\nbegin\n  select * into v_slot from public.booking_slots where id = p_slot for update;\n  if v_slot.id is null then raise exception 'Slot not found.'; end if;\n  select * into v_ev from public.booking_events where id = v_slot.event_id;\n  if not public.is_enrolled(v_ev.course_id) then raise exception 'Not enrolled in this course.'; end if;\n  if v_ev.booking_closes_at is not null and now() > v_ev.booking_closes_at then\n    raise exception 'Slot booking has closed for this schedule.';\n  end if;\n  if v_slot.booked_by_user is not null and v_slot.booked_by_user <> auth.uid() then\n    raise exception 'That slot was just booked by someone else. Please pick another open slot.';\n  end if;\n\n  select * into v_prof from public.profiles where id = auth.uid();\n  v_norm := public.norm_index(v_prof.index_no);\n\n  -- Release any previous booking by this student or syndicate in the same schedule (clean swap)\n  update public.booking_slots\n     set booked_by_user = null,\n         booked_index_no = null,\n         booked_name = null,\n         syndicate_name = null,\n         syndicate_members = null,\n         booked_at = null\n   where event_id = v_ev.id\n     and id <> p_slot\n     and (\n       booked_by_user = auth.uid()\n       or (nullif(btrim(p_syndicate_name), '') is not null and syndicate_name = btrim(p_syndicate_name))\n       or (v_norm <> '' and syndicate_members is not null and syndicate_members ? v_norm)\n     );\n\n  update public.booking_slots\n     set booked_by_user = auth.uid(),\n         booked_index_no = v_prof.index_no,\n         booked_name = v_prof.full_name,\n         syndicate_name = case when v_ev.allow_syndicate then nullif(btrim(p_syndicate_name), '') else null end,\n         syndicate_members = case when v_ev.allow_syndicate then p_syndicate_members else null end,\n         booked_at = now()\n   where id = p_slot;\n\n  return jsonb_build_object('ok', true, 'slot_id', p_slot);\nend;\n$$;\n\ncreate or replace function public.cancel_slot_booking(p_slot uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_slot public.booking_slots;\n  v_ev   public.booking_events;\n  v_norm text := public.norm_index(public.my_index());\nbegin\n  select * into v_slot from public.booking_slots where id = p_slot;\n  if v_slot.id is null then return; end if;\n  select * into v_ev from public.booking_events where id = v_slot.event_id;\n\n  if not (\n    public.is_staff(v_slot.course_id)\n    or (\n      (v_ev.booking_closes_at is null or now() <= v_ev.booking_closes_at)\n      and (\n        v_slot.booked_by_user = auth.uid()\n        or (v_norm <> '' and v_slot.syndicate_members is not null and v_slot.syndicate_members ? v_norm)\n      )\n    )\n  ) then\n    raise exception 'Cannot cancel this slot.';\n  end if;\n\n  update public.booking_slots\n     set booked_by_user = null,\n         booked_index_no = null,\n         booked_name = null,\n         syndicate_name = null,\n         syndicate_members = null,\n         booked_at = null\n   where id = p_slot;\nend;\n$$;\n\ncreate or replace function public.my_upcoming_slots() returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_norm text := public.norm_index(public.my_index());\nbegin\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'slot_id', sl.id,\n      'event_id', ev.id,\n      'course_id', c.id,\n      'course_code', c.code,\n      'course_color', c.color,\n      'title', ev.title,\n      'kind', ev.kind,\n      'room', coalesce(nullif(sl.room, ''), ev.location),\n      'starts_at', sl.starts_at,\n      'ends_at', sl.ends_at,\n      'syndicate_name', sl.syndicate_name\n    ) order by sl.starts_at)\n    from public.booking_slots sl\n    join public.booking_events ev on ev.id = sl.event_id\n    join public.courses c on c.id = ev.course_id\n    where c.archived = false\n      and sl.ends_at >= now() - interval '2 hours'\n      and (\n        sl.booked_by_user = auth.uid()\n        or (v_norm <> '' and sl.syndicate_members is not null and sl.syndicate_members ? v_norm)\n      )\n  ), '[]'::jsonb);\nend;\n$$;\n\n-- 17D. Exam Hall & Seat Allocator\ncreate table if not exists public.exam_seating_plans (\n  id         uuid primary key default gen_random_uuid(),\n  course_id  uuid not null references public.courses(id) on delete cascade,\n  quiz_id    uuid references public.quizzes(id) on delete cascade,\n  title      text not null,\n  exam_date  timestamptz,\n  rooms      jsonb not null default '[]'::jsonb,\n  sort_mode  text not null default 'index',\n  published  boolean not null default false,\n  created_by uuid references public.profiles(id) on delete set null,\n  created_at timestamptz not null default now()\n);\ncreate index if not exists exam_seating_course_idx on public.exam_seating_plans (course_id, created_at desc);\n\ncreate table if not exists public.exam_seat_assignments (\n  id        uuid primary key default gen_random_uuid(),\n  plan_id   uuid not null references public.exam_seating_plans(id) on delete cascade,\n  course_id uuid not null references public.courses(id) on delete cascade,\n  quiz_id   uuid references public.quizzes(id) on delete cascade,\n  index_no  text not null,\n  full_name text not null default '',\n  programme text not null default '',\n  stream    text not null default '',\n  room_name text not null,\n  seat_no   int not null,\n  unique (plan_id, index_no)\n);\ncreate index if not exists exam_seat_plan_idx on public.exam_seat_assignments (plan_id, room_name, seat_no);\ncreate index if not exists exam_seat_index_idx on public.exam_seat_assignments (index_no);\n\nalter table public.exam_seating_plans enable row level security;\nalter table public.exam_seat_assignments enable row level security;\n\ndrop policy if exists \"Staff manage exam seating plans\" on public.exam_seating_plans;\ncreate policy \"Staff manage exam seating plans\" on public.exam_seating_plans\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ndrop policy if exists \"Students read published exam seating plans\" on public.exam_seating_plans;\ncreate policy \"Students read published exam seating plans\" on public.exam_seating_plans\n  for select to authenticated\n  using (published = true and public.is_enrolled(course_id));\n\ndrop policy if exists \"Staff manage exam seat assignments\" on public.exam_seat_assignments;\ncreate policy \"Staff manage exam seat assignments\" on public.exam_seat_assignments\n  for all to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ndrop policy if exists \"Students read own published seat\" on public.exam_seat_assignments;\ncreate policy \"Students read own published seat\" on public.exam_seat_assignments\n  for select to authenticated\n  using (\n    public.norm_index(index_no) = public.norm_index(public.my_index())\n    and exists (\n      select 1 from public.exam_seating_plans p\n       where p.id = plan_id and p.published = true\n    )\n  );\n\ncreate or replace function public.save_exam_seating_plan(\n  p_course      uuid,\n  p_quiz        uuid default null,\n  p_title       text default 'Exam Seating',\n  p_exam_date   timestamptz default null,\n  p_rooms       jsonb default '[]'::jsonb,\n  p_sort_mode   text default 'index',\n  p_published   boolean default false,\n  p_assignments jsonb default '[]'::jsonb,\n  p_plan_id     uuid default null\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_plan_id uuid := p_plan_id;\n  v_item    jsonb;\nbegin\n  perform public.require_staff(p_course);\n\n  if v_plan_id is null and p_quiz is not null then\n    select id into v_plan_id\n      from public.exam_seating_plans\n     where course_id = p_course and quiz_id = p_quiz\n     order by created_at desc limit 1;\n  end if;\n\n  if v_plan_id is not null then\n    update public.exam_seating_plans\n       set title = coalesce(nullif(btrim(p_title), ''), 'Exam Seating'),\n           exam_date = p_exam_date,\n           rooms = coalesce(p_rooms, '[]'::jsonb),\n           sort_mode = coalesce(nullif(p_sort_mode, ''), 'index'),\n           published = coalesce(p_published, false)\n     where id = v_plan_id and course_id = p_course;\n    delete from public.exam_seat_assignments where plan_id = v_plan_id;\n  else\n    insert into public.exam_seating_plans (\n      course_id, quiz_id, title, exam_date, rooms, sort_mode, published, created_by\n    ) values (\n      p_course, p_quiz, coalesce(nullif(btrim(p_title), ''), 'Exam Seating'),\n      p_exam_date, coalesce(p_rooms, '[]'::jsonb), coalesce(nullif(p_sort_mode, ''), 'index'),\n      coalesce(p_published, false), auth.uid()\n    ) returning id into v_plan_id;\n  end if;\n\n  for v_item in select * from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb))\n  loop\n    insert into public.exam_seat_assignments (\n      plan_id, course_id, quiz_id, index_no, full_name, programme, stream, room_name, seat_no\n    ) values (\n      v_plan_id, p_course, p_quiz,\n      v_item->>'index_no',\n      coalesce(v_item->>'full_name', ''),\n      coalesce(v_item->>'programme', ''),\n      coalesce(v_item->>'stream', ''),\n      v_item->>'room_name',\n      coalesce((v_item->>'seat_no')::int, 1)\n    );\n  end loop;\n\n  perform public.log_course_audit(\n    p_course,\n    'exam_seating_saved',\n    format('Saved exam seating \"%s\" (%s students, %s)', coalesce(nullif(btrim(p_title), ''), 'Exam Seating'), jsonb_array_length(coalesce(p_assignments, '[]'::jsonb)), case when p_published then 'published' else 'draft' end),\n    jsonb_build_object('plan_id', v_plan_id, 'quiz_id', p_quiz)\n  );\n  return v_plan_id;\nend;\n$$;\n\ncreate or replace function public.delete_exam_seating_plan(p_plan uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.exam_seating_plans where id = p_plan;\n  if v_course is null then return; end if;\n  perform public.require_staff(v_course);\n  delete from public.exam_seating_plans where id = p_plan;\nend;\n$$;\n\ncreate or replace function public.course_exam_seating(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_staff boolean := public.is_staff(p_course);\n  v_norm  text := public.norm_index(public.my_index());\nbegin\n  if not v_staff and not public.is_enrolled(p_course) then\n    raise exception 'Access denied.';\n  end if;\n\n  if v_staff then\n    return coalesce((\n      select jsonb_agg(jsonb_build_object(\n        'id', p.id,\n        'course_id', p.course_id,\n        'quiz_id', p.quiz_id,\n        'title', p.title,\n        'exam_date', p.exam_date,\n        'rooms', p.rooms,\n        'sort_mode', p.sort_mode,\n        'published', p.published,\n        'created_at', p.created_at,\n        'assignments', coalesce((\n          select jsonb_agg(jsonb_build_object(\n            'index_no', sa.index_no,\n            'full_name', sa.full_name,\n            'programme', sa.programme,\n            'stream', sa.stream,\n            'room_name', sa.room_name,\n            'seat_no', sa.seat_no\n          ) order by sa.room_name, sa.seat_no)\n          from public.exam_seat_assignments sa\n          where sa.plan_id = p.id\n        ), '[]'::jsonb)\n      ) order by p.created_at desc)\n      from public.exam_seating_plans p\n      where p.course_id = p_course\n    ), '[]'::jsonb);\n  else\n    return coalesce((\n      select jsonb_agg(jsonb_build_object(\n        'plan_id', p.id,\n        'quiz_id', p.quiz_id,\n        'title', p.title,\n        'exam_date', p.exam_date,\n        'room_name', sa.room_name,\n        'seat_no', sa.seat_no\n      ) order by p.created_at desc)\n      from public.exam_seating_plans p\n      join public.exam_seat_assignments sa on sa.plan_id = p.id\n      where p.course_id = p_course\n        and p.published = true\n        and public.norm_index(sa.index_no) = v_norm\n    ), '[]'::jsonb);\n  end if;\nend;\n$$;\n\ncreate or replace function public.my_exam_seats() returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_norm text := public.norm_index(public.my_index());\nbegin\n  if v_norm = '' then return '[]'::jsonb; end if;\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'plan_id', p.id,\n      'course_id', p.course_id,\n      'course_code', c.code,\n      'quiz_id', p.quiz_id,\n      'title', p.title,\n      'exam_date', p.exam_date,\n      'room_name', sa.room_name,\n      'seat_no', sa.seat_no\n    ) order by p.created_at desc)\n    from public.exam_seat_assignments sa\n    join public.exam_seating_plans p on p.id = sa.plan_id\n    join public.courses c on c.id = p.course_id\n    where p.published = true\n      and c.archived = false\n      and public.norm_index(sa.index_no) = v_norm\n  ), '[]'::jsonb);\nend;\n$$;\n\n-- 17E. Direct Manual Roll-Call Session (No Projector Code)\ncreate or replace function public.start_manual_rollcall(\n  p_course  uuid,\n  p_title   text,\n  p_streams text[] default '{}',\n  p_classes text[] default '{}'\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v uuid;\nbegin\n  perform public.require_staff(p_course);\n  insert into public.attendance_sessions (course_id, title, streams, opens_at, closes_at, ask_row, classes)\n  values (\n    p_course,\n    coalesce(nullif(btrim(p_title), ''), 'Roll-call — ' || to_char(now(), 'Dy DD Mon')),\n    case when cardinality(coalesce(p_classes, '{}')) > 0 then '{}' else coalesce(p_streams, '{}') end,\n    now(),\n    now(),\n    false,\n    coalesce(p_classes, '{}')\n  )\n  returning id into v;\n  perform public.log_course_audit(\n    p_course,\n    'attendance_manual_rollcall',\n    format('Started manual roll-call \"%s\"', coalesce(nullif(btrim(p_title), ''), 'Roll-call')),\n    jsonb_build_object('session_id', v)\n  );\n  return v;\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'save_to_question_bank(uuid, text)',\n    'list_reusable_questions(uuid)',\n    'import_questions_to_quiz(uuid, jsonb)',\n    'promote_assignment_exemplar(uuid, text, text)',\n    'remove_assignment_exemplar(uuid)',\n    'course_assignment_exemplars(uuid)',\n    'create_booking_event(uuid, text, text, text, uuid, boolean, timestamptz, jsonb)',\n    'delete_booking_event(uuid)',\n    'course_booking_events(uuid)',\n    'book_slot(uuid, text, jsonb)',\n    'cancel_slot_booking(uuid)',\n    'my_upcoming_slots()',\n    'save_exam_seating_plan(uuid, uuid, text, timestamptz, jsonb, text, boolean, jsonb, uuid)',\n    'delete_exam_seating_plan(uuid)',\n    'course_exam_seating(uuid)',\n    'my_exam_seats()',\n    'start_manual_rollcall(uuid, text, text[], text[])'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- =====================================================================\n-- 18. World-Class E-Class Packs A, B & C:\n--     A1. Inline PDF Annotation Grading\n--     A2. Cross-Semester Similarity Archive\n--     A3. CLO Tagging & Double-Blind Quiz Moderation Sign-Off\n--     B1. In-App Notification Center (Realtime) + Web Push + pg_cron Reminders\n--     B2. Prerequisite / Mastery Module Gating\n--     C1. Multi-Lecturer Co-Instructors & Read-Only External Examiners\n--     C2. Course Learning Outcomes (CLO / PLO) & Attainment Analytics\n-- =====================================================================\n\n-- ---------------------------------------------------------------------\n-- Pack A1: Inline PDF Annotation Grading\n-- ---------------------------------------------------------------------\ncreate table if not exists public.submission_annotations (\n  submission_id uuid primary key references public.submissions(id) on delete cascade,\n  course_id     uuid not null references public.courses(id) on delete cascade,\n  author_id     uuid references public.profiles(id) on delete set null,\n  author_name   text not null default '',\n  annotations   jsonb not null default '[]'::jsonb,\n  updated_at    timestamptz not null default now()\n);\n\ncreate index if not exists submission_annotations_course_idx\n  on public.submission_annotations (course_id);\n\nalter table public.submission_annotations enable row level security;\n\ndrop policy if exists staff_read_sub_ann on public.submission_annotations;\ncreate policy staff_read_sub_ann on public.submission_annotations\n  for select to authenticated\n  using (public.is_staff(course_id));\n\ndrop policy if exists staff_write_sub_ann on public.submission_annotations;\ncreate policy staff_write_sub_ann on public.submission_annotations\n  for all to authenticated\n  using (public.is_lecturer() or public.is_ta(course_id))\n  with check (public.is_lecturer() or public.is_ta(course_id));\n\ndrop policy if exists student_read_own_sub_ann on public.submission_annotations;\ncreate policy student_read_own_sub_ann on public.submission_annotations\n  for select to authenticated\n  using (\n    exists (\n      select 1 from public.submissions s\n      join public.assignments a on a.id = s.assignment_id\n      where s.id = submission_id\n        and s.student_id = auth.uid()\n        and a.results_released = true\n    )\n  );\n\ncreate or replace function public.save_submission_annotations(\n  p_submission  uuid,\n  p_annotations jsonb default '[]'::jsonb\n) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_sub    record;\n  v_author text;\n  v_clean  jsonb := coalesce(p_annotations, '[]'::jsonb);\nbegin\n  select s.id, a.course_id, p.index_no\n    into v_sub\n    from public.submissions s\n    join public.assignments a on a.id = s.assignment_id\n    left join public.profiles p on p.id = s.student_id\n   where s.id = p_submission;\n\n  if v_sub.id is null then raise exception 'Submission not found.'; end if;\n  perform public.require_staff(v_sub.course_id);\n  if not public.is_lecturer() and not public.is_ta(v_sub.course_id) then\n    raise exception 'External examiners have read-only access.';\n  end if;\n\n  select nullif(trim(full_name), '') into v_author from public.profiles where id = auth.uid();\n\n  insert into public.submission_annotations (submission_id, course_id, author_id, author_name, annotations, updated_at)\n  values (p_submission, v_sub.course_id, auth.uid(), coalesce(v_author, 'Staff'), v_clean, now())\n  on conflict (submission_id) do update\n    set author_id   = excluded.author_id,\n        author_name = excluded.author_name,\n        annotations = excluded.annotations,\n        updated_at  = now();\n\n  perform public.log_course_audit(\n    v_sub.course_id,\n    'pdf_annotations_saved',\n    format('Saved %s PDF annotation(s) for %s', jsonb_array_length(v_clean), coalesce(v_sub.index_no, 'student')),\n    jsonb_build_object('submission_id', p_submission, 'count', jsonb_array_length(v_clean))\n  );\n\n  return v_clean;\nend;\n$$;\n\ncreate or replace function public.assignment_annotations_map(p_assignment uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.assignments where id = p_assignment;\n  if v_course is null then return '{}'::jsonb; end if;\n  perform public.require_staff(v_course);\n  return coalesce((\n    select jsonb_object_agg(sa.submission_id::text, sa.annotations)\n      from public.submission_annotations sa\n      join public.submissions s on s.id = sa.submission_id\n     where s.assignment_id = p_assignment\n  ), '{}'::jsonb);\nend;\n$$;\n\ncreate or replace function public.my_submission_annotations(p_submission uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare\n  v_sub record;\n  v_ann jsonb;\nbegin\n  select s.id, s.student_id, a.course_id, a.results_released\n    into v_sub\n    from public.submissions s\n    join public.assignments a on a.id = s.assignment_id\n   where s.id = p_submission;\n\n  if v_sub.id is null then return '[]'::jsonb; end if;\n  if not public.is_staff(v_sub.course_id)\n     and not (v_sub.student_id = auth.uid() and v_sub.results_released = true) then\n    return '[]'::jsonb;\n  end if;\n\n  select annotations into v_ann\n    from public.submission_annotations\n   where submission_id = p_submission;\n\n  return coalesce(v_ann, '[]'::jsonb);\nend;\n$$;\n\n-- ---------------------------------------------------------------------\n-- Pack A2: Cross-Semester Similarity Archive\n-- ---------------------------------------------------------------------\ncreate table if not exists public.submission_text_archive (\n  id           uuid primary key default gen_random_uuid(),\n  course_id    uuid not null references public.courses(id) on delete cascade,\n  assignment_id uuid not null references public.assignments(id) on delete cascade,\n  course_code  text not null default '',\n  semester     text not null default '',\n  index_no     text not null default '',\n  student_name text not null default '',\n  title        text not null default '',\n  text_excerpt text not null default '',\n  word_count   int not null default 0,\n  created_at   timestamptz not null default now(),\n  unique (assignment_id, index_no)\n);\n\ncreate index if not exists submission_archive_code_idx\n  on public.submission_text_archive (lower(course_code), created_at desc);\n\nalter table public.submission_text_archive enable row level security;\n\ndrop policy if exists staff_read_archive on public.submission_text_archive;\ncreate policy staff_read_archive on public.submission_text_archive\n  for select to authenticated\n  using (public.is_staff(course_id));\n\ncreate or replace function public.save_submission_archive_texts(\n  p_assignment uuid,\n  p_rows       jsonb default '[]'::jsonb\n) returns int\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_assign record;\n  v_course record;\n  v_row    jsonb;\n  v_idx    text;\n  v_text   text;\n  v_count  int := 0;\nbegin\n  select id, course_id, title into v_assign from public.assignments where id = p_assignment;\n  if v_assign.id is null then return 0; end if;\n  perform public.require_staff(v_assign.course_id);\n\n  select code, semester into v_course from public.courses where id = v_assign.course_id;\n\n  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))\n  loop\n    v_idx := public.norm_index(v_row->>'index_no');\n    v_text := left(coalesce(v_row->>'text', ''), 12000);\n    if v_idx = '' or length(btrim(v_text)) < 40 then continue; end if;\n\n    insert into public.submission_text_archive (\n      course_id, assignment_id, course_code, semester, index_no, student_name, title, text_excerpt, word_count\n    ) values (\n      v_assign.course_id,\n      p_assignment,\n      coalesce(v_course.code, ''),\n      coalesce(v_course.semester, ''),\n      v_idx,\n      coalesce(v_row->>'full_name', ''),\n      coalesce(v_assign.title, ''),\n      v_text,\n      coalesce((v_row->>'word_count')::int, 0)\n    )\n    on conflict (assignment_id, index_no) do update\n      set student_name = excluded.student_name,\n          text_excerpt = excluded.text_excerpt,\n          word_count   = excluded.word_count,\n          course_code  = excluded.course_code,\n          semester     = excluded.semester;\n    v_count := v_count + 1;\n  end loop;\n\n  return v_count;\nend;\n$$;\n\ncreate or replace function public.past_similarity_texts(\n  p_course     uuid,\n  p_assignment uuid\n) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_code text;\nbegin\n  perform public.require_staff(p_course);\n  select code into v_code from public.courses where id = p_course;\n\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', sta.id,\n      'index_no', sta.index_no,\n      'full_name', sta.student_name,\n      'course_code', sta.course_code,\n      'semester', sta.semester,\n      'title', sta.title,\n      'text', sta.text_excerpt\n    ) order by sta.created_at desc)\n    from (\n      select *\n        from public.submission_text_archive\n       where assignment_id is distinct from p_assignment\n         and (course_id = p_course or lower(trim(course_code)) = lower(trim(coalesce(v_code, ''))))\n       order by created_at desc\n       limit 250\n    ) sta\n  ), '[]'::jsonb);\nend;\n$$;\n\n-- ---------------------------------------------------------------------\n-- Pack A3 & C2: CLO Tagging + Double-Blind Quiz Moderation Sign-Off\n-- ---------------------------------------------------------------------\nalter table public.questions\n  add column if not exists clo_code text not null default '';\n\nalter table public.assignments\n  add column if not exists clo_code text not null default '';\n\nalter table public.attempts\n  add column if not exists moderated_by uuid references public.profiles(id) on delete set null,\n  add column if not exists moderated_at timestamptz,\n  add column if not exists moderation_status text not null default '',\n  add column if not exists moderation_note text not null default '';\n\ncreate or replace function public.save_attempt_moderation(\n  p_attempt uuid,\n  p_status  text,\n  p_note    text default ''\n) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_course uuid;\n  v_idx    text;\n  v_status text := lower(btrim(coalesce(p_status, '')));\nbegin\n  select q.course_id, p.index_no into v_course, v_idx\n    from public.attempts a\n    join public.quizzes q on q.id = a.quiz_id\n    left join public.profiles p on p.id = a.student_id\n   where a.id = p_attempt;\n\n  if v_course is null then raise exception 'Attempt not found.'; end if;\n  perform public.require_staff(v_course);\n\n  if v_status not in ('', 'verified', 'flagged') then\n    raise exception 'Moderation status must be verified, flagged, or blank.';\n  end if;\n\n  update public.attempts\n     set moderation_status = v_status,\n         moderation_note   = left(btrim(coalesce(p_note, '')), 500),\n         moderated_by      = case when v_status = '' then null else auth.uid() end,\n         moderated_at      = case when v_status = '' then null else now() end\n   where id = p_attempt;\n\n  perform public.log_course_audit(\n    v_course,\n    'attempt_moderated',\n    format('Moderation %s for %s', coalesce(nullif(v_status, ''), 'cleared'), coalesce(v_idx, 'student')),\n    jsonb_build_object('attempt_id', p_attempt, 'status', v_status, 'note', left(btrim(coalesce(p_note, '')), 200))\n  );\nend;\n$$;\n\ncreate or replace function public.quiz_moderation_map(p_quiz uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if v_course is null then return '{}'::jsonb; end if;\n  perform public.require_staff(v_course);\n\n  return coalesce((\n    select jsonb_object_agg(a.id::text, jsonb_build_object(\n      'status', a.moderation_status,\n      'note', a.moderation_note,\n      'moderated_at', a.moderated_at,\n      'moderator_name', coalesce(p.full_name, 'Staff')\n    ))\n    from public.attempts a\n    left join public.profiles p on p.id = a.moderated_by\n   where a.quiz_id = p_quiz\n     and coalesce(a.moderation_status, '') <> ''\n  ), '{}'::jsonb);\nend;\n$$;\n\n-- ---------------------------------------------------------------------\n-- Pack B1: In-App Notification Center + Push Subscriptions + pg_cron\n-- ---------------------------------------------------------------------\ncreate table if not exists public.notifications (\n  id         uuid primary key default gen_random_uuid(),\n  user_id    uuid not null references public.profiles(id) on delete cascade,\n  course_id  uuid references public.courses(id) on delete cascade,\n  kind       text not null default 'info',\n  title      text not null,\n  body       text not null default '',\n  link       text not null default '',\n  read_at    timestamptz,\n  created_at timestamptz not null default now()\n);\n\ncreate index if not exists notifications_user_idx\n  on public.notifications (user_id, created_at desc);\n\nalter table public.notifications enable row level security;\n\ndrop policy if exists own_notifications on public.notifications;\ncreate policy own_notifications on public.notifications\n  for all to authenticated\n  using (user_id = auth.uid())\n  with check (user_id = auth.uid());\n\ndo $$ begin\n  alter publication supabase_realtime add table public.notifications;\nexception when others then null;\nend $$;\n\ncreate table if not exists public.push_subscriptions (\n  id         uuid primary key default gen_random_uuid(),\n  user_id    uuid not null references public.profiles(id) on delete cascade,\n  endpoint   text not null,\n  p256dh     text not null default '',\n  auth       text not null default '',\n  created_at timestamptz not null default now(),\n  unique (user_id, endpoint)\n);\n\nalter table public.push_subscriptions enable row level security;\n\ndrop policy if exists own_push_subs on public.push_subscriptions;\ncreate policy own_push_subs on public.push_subscriptions\n  for all to authenticated\n  using (user_id = auth.uid())\n  with check (user_id = auth.uid());\n\ncreate or replace function public.my_notifications(p_limit int default 40) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      'id', n.id,\n      'course_id', n.course_id,\n      'kind', n.kind,\n      'title', n.title,\n      'body', n.body,\n      'link', n.link,\n      'read_at', n.read_at,\n      'created_at', n.created_at\n    ) order by n.created_at desc)\n    from (\n      select * from public.notifications\n       where user_id = auth.uid()\n       order by created_at desc\n       limit greatest(1, least(coalesce(p_limit, 40), 100))\n    ) n\n  ), '[]'::jsonb);\nend;\n$$;\n\ncreate or replace function public.mark_notification_read(p_id uuid) returns void\nlanguage sql security definer set search_path = public as $$\n  update public.notifications\n     set read_at = coalesce(read_at, now())\n   where id = p_id and user_id = auth.uid();\n$$;\n\ncreate or replace function public.mark_all_notifications_read() returns void\nlanguage sql security definer set search_path = public as $$\n  update public.notifications\n     set read_at = coalesce(read_at, now())\n   where user_id = auth.uid() and read_at is null;\n$$;\n\ncreate or replace function public.save_push_subscription(\n  p_endpoint text,\n  p_p256dh   text default '',\n  p_auth     text default ''\n) returns void\nlanguage plpgsql security definer set search_path = public as $$\nbegin\n  if length(btrim(coalesce(p_endpoint, ''))) < 8 then return; end if;\n  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)\n  values (auth.uid(), btrim(p_endpoint), coalesce(p_p256dh, ''), coalesce(p_auth, ''))\n  on conflict (user_id, endpoint) do update\n    set p256dh = excluded.p256dh,\n        auth   = excluded.auth;\nend;\n$$;\n\ncreate or replace function public.remove_push_subscription(p_endpoint text) returns void\nlanguage sql security definer set search_path = public as $$\n  delete from public.push_subscriptions\n   where user_id = auth.uid() and endpoint = btrim(coalesce(p_endpoint, ''));\n$$;\n\ncreate or replace function public.notify_on_announcement() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_code text;\nbegin\n  select code into v_code from public.courses where id = new.course_id;\n  insert into public.notifications (user_id, course_id, kind, title, body, link)\n  select p.id, new.course_id, 'announcement',\n         format('%s · %s', coalesce(v_code, 'Announcement'), new.title),\n         left(coalesce(new.body, ''), 180),\n         format('/course/%s?tab=announcements', new.course_id)\n    from public.enrollments e\n    join public.profiles p on p.index_no = e.index_no\n   where e.course_id = new.course_id;\n  return new;\nexception when others then\n  return new;\nend;\n$$;\n\ndrop trigger if exists trg_notify_announcement on public.announcements;\ncreate trigger trg_notify_announcement\n  after insert on public.announcements\n  for each row execute function public.notify_on_announcement();\n\ncreate or replace function public.notify_on_quiz_release() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_code text;\nbegin\n  if coalesce(old.results_released, false) = false and new.results_released = true then\n    select code into v_code from public.courses where id = new.course_id;\n    insert into public.notifications (user_id, course_id, kind, title, body, link)\n    select distinct a.student_id, new.course_id, 'grade',\n           format('%s · Quiz marks released', coalesce(v_code, 'Quiz')),\n           format('Results for \"%s\" are now available.', new.title),\n           format('/course/%s?tab=quizzes', new.course_id)\n      from public.attempts a\n     where a.quiz_id = new.id and a.status <> 'in_progress';\n  elsif coalesce(old.published, false) = false and new.published = true then\n    select code into v_code from public.courses where id = new.course_id;\n    insert into public.notifications (user_id, course_id, kind, title, body, link)\n    select p.id, new.course_id, 'quiz',\n           format('%s · New quiz published', coalesce(v_code, 'Quiz')),\n           new.title,\n           format('/course/%s?tab=quizzes', new.course_id)\n      from public.enrollments e\n      join public.profiles p on p.index_no = e.index_no\n     where e.course_id = new.course_id;\n  end if;\n  return new;\nexception when others then\n  return new;\nend;\n$$;\n\ndrop trigger if exists trg_notify_quiz_release on public.quizzes;\ncreate trigger trg_notify_quiz_release\n  after update of published, results_released on public.quizzes\n  for each row execute function public.notify_on_quiz_release();\n\ncreate or replace function public.notify_on_assignment_release() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_code text;\nbegin\n  if coalesce(old.results_released, false) = false and new.results_released = true then\n    select code into v_code from public.courses where id = new.course_id;\n    insert into public.notifications (user_id, course_id, kind, title, body, link)\n    select distinct s.student_id, new.course_id, 'grade',\n           format('%s · Assignment marks released', coalesce(v_code, 'Assignment')),\n           format('Marks for \"%s\" are now visible.', new.title),\n           format('/course/%s?tab=assignments', new.course_id)\n      from public.submissions s\n     where s.assignment_id = new.id and s.marks is not null;\n  elsif coalesce(old.published, false) = false and new.published = true then\n    select code into v_code from public.courses where id = new.course_id;\n    insert into public.notifications (user_id, course_id, kind, title, body, link)\n    select p.id, new.course_id, 'assignment',\n           format('%s · New assignment posted', coalesce(v_code, 'Assignment')),\n           new.title,\n           format('/course/%s?tab=assignments', new.course_id)\n      from public.enrollments e\n      join public.profiles p on p.index_no = e.index_no\n     where e.course_id = new.course_id;\n  end if;\n  return new;\nexception when others then\n  return new;\nend;\n$$;\n\ndrop trigger if exists trg_notify_assignment_release on public.assignments;\ncreate trigger trg_notify_assignment_release\n  after update of published, results_released on public.assignments\n  for each row execute function public.notify_on_assignment_release();\n\ncreate or replace function public.notify_on_excuse_decision() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_code text;\nbegin\n  if old.status = 'pending' and new.status in ('approved', 'rejected') then\n    select code into v_code from public.courses where id = new.course_id;\n    insert into public.notifications (user_id, course_id, kind, title, body, link)\n    values (\n      new.student_id,\n      new.course_id,\n      'excuse',\n      format('%s · Attendance excuse %s', coalesce(v_code, 'Attendance'), new.status),\n      coalesce(nullif(new.reviewer_note, ''), format('Your excuse request was %s.', new.status)),\n      format('/course/%s?tab=attendance', new.course_id)\n    );\n  end if;\n  return new;\nexception when others then\n  return new;\nend;\n$$;\n\ndrop trigger if exists trg_notify_excuse_decision on public.attendance_excuses;\ncreate trigger trg_notify_excuse_decision\n  after update of status on public.attendance_excuses\n  for each row execute function public.notify_on_excuse_decision();\n\ncreate or replace function public.notify_on_review_decision() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_code text;\nbegin\n  if old.status = 'pending' and new.status in ('approved', 'declined') then\n    select code into v_code from public.courses where id = new.course_id;\n    insert into public.notifications (user_id, course_id, kind, title, body, link)\n    values (\n      new.student_id,\n      new.course_id,\n      'review',\n      format('%s · Mark review %s', coalesce(v_code, 'Review'), new.status),\n      coalesce(nullif(new.reviewer_note, ''), format('Your mark review request was %s.', new.status)),\n      format('/course/%s?tab=%s', new.course_id, case when new.kind = 'assignment' then 'assignments' else 'quizzes' end)\n    );\n  end if;\n  return new;\nexception when others then\n  return new;\nend;\n$$;\n\ndrop trigger if exists trg_notify_review_decision on public.mark_reviews;\ncreate trigger trg_notify_review_decision\n  after update of status on public.mark_reviews\n  for each row execute function public.notify_on_review_decision();\n\ncreate or replace function public.dispatch_deadline_reminders() returns int\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_cnt int := 0;\n  v_rows int := 0;\n  v_att record;\nbegin\n  -- 1. 24-hour assignment deadline reminder (not yet submitted)\n  insert into public.notifications (user_id, course_id, kind, title, body, link)\n  select p.id, a.course_id, 'deadline',\n         format('%s · Due within 24h: %s', c.code, a.title),\n         format('Submission closes at %s.', to_char(a.due_at at time zone 'UTC', 'DD Mon HH24:MI')),\n         format('/course/%s?tab=assignments', a.course_id)\n    from public.assignments a\n    join public.courses c on c.id = a.course_id\n    join public.enrollments e on e.course_id = a.course_id\n    join public.profiles p on p.index_no = e.index_no\n   where a.published = true\n     and c.archived = false\n     and a.due_at is not null\n     and a.due_at between now() and now() + interval '24 hours'\n     and not exists (\n       select 1 from public.submissions s\n        where s.assignment_id = a.id and s.student_id = p.id\n     )\n     and not exists (\n       select 1 from public.notifications n\n        where n.user_id = p.id\n          and n.kind = 'deadline'\n          and n.title = format('%s · Due within 24h: %s', c.code, a.title)\n          and n.created_at > now() - interval '36 hours'\n     );\n  get diagnostics v_rows = row_count;\n  v_cnt := v_cnt + v_rows;\n\n  -- 2. Auto-finalize expired in-progress quiz attempts past deadline\n  for v_att in\n    select a.id\n      from public.attempts a\n     where a.status = 'in_progress'\n       and a.deadline_at < now() - interval '2 minutes'\n  loop\n    perform public.finalize_attempt(v_att.id);\n  end loop;\n\n  return v_cnt;\nend;\n$$;\n\ndo $$ begin\n  if exists (select 1 from pg_extension where extname = 'pg_cron') then\n    perform cron.unschedule('pscm-deadline-reminders');\n  end if;\nexception when others then null;\nend $$;\n\ndo $$ begin\n  if exists (select 1 from pg_extension where extname = 'pg_cron') then\n    perform cron.schedule('pscm-deadline-reminders', '*/15 * * * *', 'select public.dispatch_deadline_reminders();');\n  end if;\nexception when others then null;\nend $$;\n\n-- ---------------------------------------------------------------------\n-- Pack B2: Prerequisite / Mastery Gating on Course Modules\n-- ---------------------------------------------------------------------\nalter table public.modules\n  add column if not exists prereq_module_id uuid references public.modules(id) on delete set null,\n  add column if not exists prereq_quiz_id   uuid references public.quizzes(id) on delete set null,\n  add column if not exists prereq_min_pct   numeric not null default 50;\n\ncreate or replace function public.course_module_gates(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  if not public.is_staff(p_course) and not public.is_enrolled(p_course) then\n    return '{}'::jsonb;\n  end if;\n\n  return coalesce((\n    select jsonb_object_agg(m.id::text, jsonb_build_object(\n      'unlocked', (\n        public.is_staff(p_course) or (\n          (m.prereq_module_id is null or not exists (\n            select 1 from public.materials mat\n             where mat.module_id = m.prereq_module_id\n               and not exists (\n                 select 1 from public.material_views mv\n                  where mv.material_id = mat.id and mv.student_id = auth.uid()\n               )\n          ))\n          and (m.prereq_quiz_id is null or coalesce((\n            select max(case when a.max_score > 0 then (a.score / a.max_score) * 100 else 0 end)\n              from public.attempts a\n             where a.quiz_id = m.prereq_quiz_id\n               and a.student_id = auth.uid()\n               and a.status <> 'in_progress'\n          ), 0) >= coalesce(m.prereq_min_pct, 50))\n        )\n      ),\n      'prereq_module_id', m.prereq_module_id,\n      'prereq_module_title', pm.title,\n      'prereq_quiz_id', m.prereq_quiz_id,\n      'prereq_quiz_title', pq.title,\n      'prereq_min_pct', coalesce(m.prereq_min_pct, 50)\n    ))\n    from public.modules m\n    left join public.modules pm on pm.id = m.prereq_module_id\n    left join public.quizzes pq on pq.id = m.prereq_quiz_id\n   where m.course_id = p_course\n     and (m.prereq_module_id is not null or m.prereq_quiz_id is not null)\n  ), '{}'::jsonb);\nend;\n$$;\n\n-- ---------------------------------------------------------------------\n-- Pack C1: Multi-Lecturer Co-Instructors & Read-Only External Examiners\n-- ---------------------------------------------------------------------\nalter table public.course_staff\n  add column if not exists staff_role text not null default 'ta';\n\ndo $$ begin\n  alter table public.course_staff drop constraint if exists course_staff_role_check;\n  alter table public.course_staff add constraint course_staff_role_check\n    check (staff_role in ('ta', 'co_lecturer', 'external_examiner'));\nexception when others then null;\nend $$;\n\ncreate or replace function public.is_ta(p_course uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select exists (\n    select 1 from public.course_staff\n     where course_id = p_course and user_id = auth.uid()\n       and coalesce(staff_role, 'ta') in ('ta', 'co_lecturer')\n  );\n$$;\n\ncreate or replace function public.is_co_lecturer(p_course uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select exists (\n    select 1 from public.course_staff\n     where course_id = p_course and user_id = auth.uid() and staff_role = 'co_lecturer'\n  );\n$$;\n\ncreate or replace function public.is_external_examiner(p_course uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select exists (\n    select 1 from public.course_staff\n     where course_id = p_course and user_id = auth.uid() and staff_role = 'external_examiner'\n  );\n$$;\n\ncreate or replace function public.is_staff(p_course uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select public.is_lecturer()\n      or exists (select 1 from public.course_staff where course_id = p_course and user_id = auth.uid());\n$$;\n\ncreate or replace function public.can_manage_course(p_course uuid) returns boolean\nlanguage sql stable security definer set search_path = public as $$\n  select public.is_lecturer() or public.is_co_lecturer(p_course);\n$$;\n\ncreate or replace function public.my_course_staff_role(p_course uuid) returns text\nlanguage plpgsql stable security definer set search_path = public as $$\ndeclare v_role text;\nbegin\n  if public.is_lecturer() then return 'lecturer'; end if;\n  select staff_role into v_role\n    from public.course_staff\n   where course_id = p_course and user_id = auth.uid()\n   limit 1;\n  return coalesce(v_role, '');\nend;\n$$;\n\ncreate or replace function public.my_staff_roles() returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  if public.is_lecturer() then return '{}'::jsonb; end if;\n  return coalesce((\n    select jsonb_object_agg(course_id::text, coalesce(staff_role, 'ta'))\n      from public.course_staff\n     where user_id = auth.uid()\n  ), '{}'::jsonb);\nend;\n$$;\n\n-- Update audit logger to record co_lecturer / external_examiner role cleanly\ncreate or replace function public.log_course_audit(\n  p_course  uuid,\n  p_action  text,\n  p_summary text,\n  p_details jsonb default '{}'::jsonb\n) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_name text;\n  v_role text;\n  v_staff_role text;\n  v_resolved_role text;\nbegin\n  if p_course is null then return; end if;\n  select full_name, role into v_name, v_role from public.profiles where id = auth.uid();\n  select staff_role, nullif(trim(full_name), '')\n    into v_staff_role, v_name\n    from (\n      select staff_role, coalesce(nullif(trim(v_name), ''), full_name) as full_name\n        from public.course_staff\n       where course_id = p_course and user_id = auth.uid()\n       limit 1\n    ) cs;\n  if nullif(trim(coalesce(v_name, '')), '') is null then\n    select full_name into v_name from public.profiles where id = auth.uid();\n  end if;\n  v_resolved_role := case\n    when v_role = 'lecturer' or public.is_lecturer() then 'lecturer'\n    when v_staff_role in ('co_lecturer', 'external_examiner', 'ta') then v_staff_role\n    when v_role = 'ta' or public.is_ta(p_course) then 'ta'\n    else 'staff'\n  end;\n  insert into public.course_audit_logs (course_id, actor_id, actor_name, actor_role, action, summary, details)\n  values (p_course, auth.uid(), coalesce(nullif(trim(v_name), ''), 'Staff'), v_resolved_role, p_action, p_summary, coalesce(p_details, '{}'::jsonb));\nexception when others then\n  null;\nend;\n$$;\n\n-- Co-lecturer & external examiner RLS policies\ndrop policy if exists ta_courses on public.courses;\ncreate policy ta_courses on public.courses for select to authenticated\n  using (public.is_staff(id));\n\ndrop policy if exists co_lecturer_modules on public.modules;\ncreate policy co_lecturer_modules on public.modules for all to authenticated\n  using (public.can_manage_course(course_id)) with check (public.can_manage_course(course_id));\n\ndrop policy if exists co_lecturer_materials on public.materials;\ncreate policy co_lecturer_materials on public.materials for all to authenticated\n  using (public.can_manage_course(course_id)) with check (public.can_manage_course(course_id));\n\ndrop policy if exists co_lecturer_quizzes on public.quizzes;\ncreate policy co_lecturer_quizzes on public.quizzes for all to authenticated\n  using (public.can_manage_course(course_id)) with check (public.can_manage_course(course_id));\n\ndrop policy if exists co_lecturer_questions on public.questions;\ncreate policy co_lecturer_questions on public.questions for all to authenticated\n  using (exists (select 1 from public.quizzes q where q.id = quiz_id and public.can_manage_course(q.course_id)))\n  with check (exists (select 1 from public.quizzes q where q.id = quiz_id and public.can_manage_course(q.course_id)));\n\ndrop policy if exists co_lecturer_assignments on public.assignments;\ncreate policy co_lecturer_assignments on public.assignments for all to authenticated\n  using (public.can_manage_course(course_id)) with check (public.can_manage_course(course_id));\n\ndrop policy if exists staff_read_audit on public.course_audit_logs;\ncreate policy staff_read_audit on public.course_audit_logs for select to authenticated\n  using (public.is_staff(course_id));\n\ndrop function if exists public.course_staff_list(uuid);\ncreate or replace function public.course_staff_list(p_course uuid)\nreturns table (email text, full_name text, staff_role text, activated boolean, last_sign_in timestamptz)\nlanguage plpgsql stable security definer set search_path = public, auth as $$\n#variable_conflict use_column\nbegin\n  if not public.can_manage_course(p_course) and not public.is_external_examiner(p_course) then\n    raise exception 'Only course lecturers can view staff.';\n  end if;\n  return query\n    select s.email, coalesce(nullif(p.full_name, ''), s.full_name), coalesce(s.staff_role, 'ta'),\n           s.user_id is not null, u.last_sign_in_at\n      from public.course_staff s\n      left join public.profiles p on p.id = s.user_id\n      left join auth.users u on u.id = s.user_id\n     where s.course_id = p_course\n     order by s.created_at;\nend;\n$$;\n\ndrop function if exists public.add_staff(uuid, text, text);\ncreate or replace function public.add_staff(\n  p_course     uuid,\n  p_email      text,\n  p_name       text,\n  p_staff_role text default 'ta'\n) returns void\nlanguage plpgsql security definer set search_path = public, auth as $$\ndeclare\n  v_email      text := lower(trim(coalesce(p_email, '')));\n  v_uid        uuid;\n  v_role       text;\n  v_base       text;\n  v_staff_role text := coalesce(nullif(trim(p_staff_role), ''), 'ta');\nbegin\n  perform public.require_lecturer();\n  if v_staff_role not in ('ta', 'co_lecturer', 'external_examiner') then\n    raise exception 'Invalid staff role.';\n  end if;\n  if v_email !~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' then raise exception 'Enter a valid email address.'; end if;\n  if v_email = lower((select value from public.app_settings where key = 'lecturer_email')) then\n    raise exception 'That is your own lecturer account.';\n  end if;\n  select value into v_base from public.app_settings where key = 'student_email_base';\n  if split_part(v_email, '@', 2) = lower(split_part(v_base, '@', 2))\n     and split_part(v_email, '@', 1) like lower(split_part(v_base, '@', 1)) || '+%' then\n    raise exception 'That is a student sign-in address. Use the staff member''s own email.';\n  end if;\n  select u.id, p.role into v_uid, v_role from auth.users u left join public.profiles p on p.id = u.id\n   where lower(u.email) = v_email;\n  if v_uid is not null and coalesce(v_role, '') <> 'ta' then\n    raise exception 'That email already belongs to another account on this site.';\n  end if;\n  insert into public.course_staff (course_id, email, full_name, user_id, staff_role)\n  values (p_course, v_email, trim(coalesce(p_name, '')), v_uid, v_staff_role)\n  on conflict (course_id, email) do update\n    set full_name  = coalesce(nullif(excluded.full_name, ''), course_staff.full_name),\n        staff_role = excluded.staff_role;\nend;\n$$;\n\ncreate or replace function public.course_audit_log_list(p_course uuid, p_limit int default 150)\nreturns table (id uuid, actor_name text, actor_role text, action text, summary text, details jsonb, created_at timestamptz)\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  if not public.can_manage_course(p_course) and not public.is_external_examiner(p_course) then\n    raise exception 'Only course lecturers or external examiners can view the audit log.';\n  end if;\n  return query\n    select l.id, l.actor_name, l.actor_role, l.action, l.summary, l.details, l.created_at\n      from public.course_audit_logs l\n     where l.course_id = p_course\n     order by l.created_at desc\n     limit greatest(1, least(coalesce(p_limit, 150), 500));\nend;\n$$;\n\n-- ---------------------------------------------------------------------\n-- Pack C2: Course Learning Outcomes (CLO / PLO) & Attainment Analytics\n-- ---------------------------------------------------------------------\ncreate table if not exists public.course_outcomes (\n  id          uuid primary key default gen_random_uuid(),\n  course_id   uuid not null references public.courses(id) on delete cascade,\n  code        text not null,\n  plo_code    text not null default '',\n  title       text not null,\n  description text not null default '',\n  target_pct  numeric not null default 60 check (target_pct between 0 and 100),\n  created_at  timestamptz not null default now(),\n  unique (course_id, code)\n);\n\nalter table public.course_outcomes enable row level security;\n\ndrop policy if exists staff_read_outcomes on public.course_outcomes;\ncreate policy staff_read_outcomes on public.course_outcomes\n  for select to authenticated\n  using (public.is_staff(course_id));\n\ndrop policy if exists manage_outcomes on public.course_outcomes;\ncreate policy manage_outcomes on public.course_outcomes\n  for all to authenticated\n  using (public.can_manage_course(course_id))\n  with check (public.can_manage_course(course_id));\n\ndrop policy if exists student_read_outcomes on public.course_outcomes;\ncreate policy student_read_outcomes on public.course_outcomes\n  for select to authenticated\n  using (public.is_enrolled(course_id));\n\ncreate or replace function public.save_course_outcome(\n  p_course      uuid,\n  p_code        text,\n  p_title       text,\n  p_plo_code    text default '',\n  p_description text default '',\n  p_target_pct  numeric default 60,\n  p_id          uuid default null\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_id   uuid;\n  v_code text := upper(btrim(coalesce(p_code, '')));\nbegin\n  if not public.can_manage_course(p_course) then\n    raise exception 'Only lecturers can manage course learning outcomes.';\n  end if;\n  if v_code = '' or btrim(coalesce(p_title, '')) = '' then\n    raise exception 'Outcome code and title are required.';\n  end if;\n\n  if p_id is not null then\n    update public.course_outcomes\n       set code        = v_code,\n           plo_code    = upper(btrim(coalesce(p_plo_code, ''))),\n           title       = btrim(p_title),\n           description = btrim(coalesce(p_description, '')),\n           target_pct  = greatest(0, least(100, coalesce(p_target_pct, 60)))\n     where id = p_id and course_id = p_course\n     returning id into v_id;\n  else\n    insert into public.course_outcomes (course_id, code, plo_code, title, description, target_pct)\n    values (\n      p_course, v_code, upper(btrim(coalesce(p_plo_code, ''))),\n      btrim(p_title), btrim(coalesce(p_description, '')),\n      greatest(0, least(100, coalesce(p_target_pct, 60)))\n    )\n    on conflict (course_id, code) do update\n      set plo_code    = excluded.plo_code,\n          title       = excluded.title,\n          description = excluded.description,\n          target_pct  = excluded.target_pct\n    returning id into v_id;\n  end if;\n\n  perform public.log_course_audit(\n    p_course,\n    'clo_outcome_saved',\n    format('Saved outcome %s: %s', v_code, btrim(p_title)),\n    jsonb_build_object('outcome_id', v_id, 'code', v_code)\n  );\n\n  return v_id;\nend;\n$$;\n\ncreate or replace function public.delete_course_outcome(p_id uuid) returns void\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.course_outcomes where id = p_id;\n  if v_course is null then return; end if;\n  if not public.can_manage_course(v_course) then\n    raise exception 'Only lecturers can delete outcomes.';\n  end if;\n  delete from public.course_outcomes where id = p_id;\nend;\n$$;\n\ncreate or replace function public.course_clo_attainment(p_course uuid) returns jsonb\nlanguage plpgsql stable security definer set search_path = public as $$\nbegin\n  perform public.require_staff(p_course);\n\n  return coalesce((\n    with q_scores as (\n      select upper(btrim(q.clo_code)) as clo_code,\n             a.student_id,\n             sum(coalesce(r.marks_awarded, 0)) as earned,\n             sum(q.marks) as possible\n        from public.responses r\n        join public.attempts a on a.id = r.attempt_id\n        join public.questions q on q.id = r.question_id\n        join public.quizzes qz on qz.id = q.quiz_id\n       where qz.course_id = p_course\n         and qz.is_practice = false\n         and a.status <> 'in_progress'\n         and btrim(coalesce(q.clo_code, '')) <> ''\n       group by upper(btrim(q.clo_code)), a.student_id\n    ),\n    a_scores as (\n      select upper(btrim(ass.clo_code)) as clo_code,\n             s.student_id,\n             sum(s.marks) as earned,\n             sum(ass.max_marks) as possible\n        from public.submissions s\n        join public.assignments ass on ass.id = s.assignment_id\n       where ass.course_id = p_course\n         and s.marks is not null\n         and btrim(coalesce(ass.clo_code, '')) <> ''\n       group by upper(btrim(ass.clo_code)), s.student_id\n    ),\n    combined as (\n      select clo_code, student_id, sum(earned) as earned, sum(possible) as possible\n        from (\n          select * from q_scores\n          union all\n          select * from a_scores\n        ) all_s\n       group by clo_code, student_id\n      having sum(possible) > 0\n    )\n    select jsonb_agg(jsonb_build_object(\n      'id', co.id,\n      'code', co.code,\n      'plo_code', co.plo_code,\n      'title', co.title,\n      'description', co.description,\n      'target_pct', co.target_pct,\n      'question_count', (\n        select count(*) from public.questions q\n        join public.quizzes qz on qz.id = q.quiz_id\n        where qz.course_id = p_course and upper(btrim(coalesce(q.clo_code, ''))) = upper(btrim(co.code))\n      ),\n      'assignment_count', (\n        select count(*) from public.assignments ass\n        where ass.course_id = p_course and upper(btrim(coalesce(ass.clo_code, ''))) = upper(btrim(co.code))\n      ),\n      'assessed_students', (\n        select count(*) from combined c where c.clo_code = upper(btrim(co.code))\n      ),\n      'avg_pct', (\n        select round(avg((c.earned / c.possible) * 100), 1)\n          from combined c where c.clo_code = upper(btrim(co.code))\n      ),\n      'met_count', (\n        select count(*) from combined c\n         where c.clo_code = upper(btrim(co.code))\n           and (c.earned / c.possible) * 100 >= co.target_pct\n      )\n    ) order by co.code)\n    from public.course_outcomes co\n   where co.course_id = p_course\n  ), '[]'::jsonb);\nend;\n$$;\n\n-- Function privileges for Section 18\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'save_submission_annotations(uuid, jsonb)',\n    'assignment_annotations_map(uuid)',\n    'my_submission_annotations(uuid)',\n    'save_submission_archive_texts(uuid, jsonb)',\n    'past_similarity_texts(uuid, uuid)',\n    'save_attempt_moderation(uuid, text, text)',\n    'quiz_moderation_map(uuid)',\n    'my_notifications(int)',\n    'mark_notification_read(uuid)',\n    'mark_all_notifications_read()',\n    'save_push_subscription(text, text, text)',\n    'remove_push_subscription(text)',\n    'dispatch_deadline_reminders()',\n    'course_module_gates(uuid)',\n    'is_co_lecturer(uuid)',\n    'is_external_examiner(uuid)',\n    'can_manage_course(uuid)',\n    'my_course_staff_role(uuid)',\n    'my_staff_roles()',\n    'course_staff_list(uuid)',\n    'add_staff(uuid, text, text, text)',\n    'course_audit_log_list(uuid, int)',\n    'save_course_outcome(uuid, text, text, text, text, numeric, uuid)',\n    'delete_course_outcome(uuid)',\n    'course_clo_attainment(uuid)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- =====================================================================\n-- 18B. Runtime, GPS Attendance, Index Rename & Co-Lecturer/Examiner Fixes\n-- =====================================================================\n\n-- 1. GPS Geofence parameters for start_attendance (used by AttendanceTab.jsx & CheckIn.jsx)\ndrop function if exists public.start_attendance(uuid, text, text[], int, boolean, text[]);\ncreate or replace function public.start_attendance(\n  p_course  uuid,\n  p_title   text,\n  p_streams text[],\n  p_minutes int,\n  p_ask_row boolean default true,\n  p_classes text[] default '{}',\n  p_lat     double precision default null,\n  p_lng     double precision default null,\n  p_radius  int default 100\n) returns uuid\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v uuid;\nbegin\n  perform public.require_staff(p_course);\n  insert into public.attendance_sessions (course_id, title, streams, closes_at, ask_row, classes, lat, lng, radius_meters)\n  values (\n    p_course,\n    coalesce(nullif(trim(p_title), ''), to_char(now(), 'Dy DD Mon, HH24:MI')),\n    case when cardinality(coalesce(p_classes, '{}')) > 0 then '{}' else coalesce(p_streams, '{}') end,\n    now() + make_interval(mins => greatest(1, least(coalesce(p_minutes, 10), 240))),\n    coalesce(p_ask_row, true),\n    coalesce(p_classes, '{}'),\n    p_lat,\n    p_lng,\n    greatest(20, least(coalesce(p_radius, 100), 2000))\n  )\n  returning id into v;\n  perform public.log_course_audit(\n    p_course,\n    'attendance_start',\n    format('Started attendance session \"%s\"', coalesce(nullif(trim(p_title), ''), 'Class session')),\n    jsonb_build_object('session_id', v, 'geofenced', p_lat is not null and p_lng is not null)\n  );\n  return v;\nend;\n$$;\n\n-- 2. Index number renaming support for update_student (used by StudentsTab.jsx EditModal)\ndrop function if exists public.update_student(text, text, text, text);\ncreate or replace function public.update_student(\n  p_index     text,\n  p_name      text,\n  p_programme text,\n  p_stream    text,\n  p_new_index text default null\n) returns void\nlanguage plpgsql security definer set search_path = public, auth as $$\ndeclare\n  v_old       text := public.norm_index(p_index);\n  v_new       text := public.norm_index(coalesce(nullif(trim(p_new_index), ''), p_index));\n  v_uid       uuid;\n  v_new_email text;\nbegin\n  if not public.is_lecturer() and not exists (\n    select 1 from public.enrollments e\n     where e.index_no = v_old and public.is_co_lecturer(e.course_id)\n  ) then\n    raise exception 'Lecturer only.';\n  end if;\n  if v_old = '' or v_new = '' then\n    raise exception 'Index number cannot be empty.';\n  end if;\n\n  if v_new <> v_old then\n    if exists (select 1 from public.roster where index_no = v_new) then\n      raise exception 'Index number % already exists.', v_new;\n    end if;\n    update public.roster\n       set index_no  = v_new,\n           full_name = coalesce(nullif(trim(p_name), ''), full_name),\n           programme = trim(coalesce(p_programme, '')),\n           stream    = trim(coalesce(p_stream, ''))\n     where index_no = v_old;\n\n    select id into v_uid from public.profiles where index_no = v_old limit 1;\n    update public.profiles\n       set index_no  = v_new,\n           full_name = coalesce(nullif(trim(p_name), ''), full_name)\n     where index_no = v_old;\n\n    if v_uid is not null then\n      v_new_email := public.student_email(v_new);\n      if v_new_email is not null then\n        update auth.users\n           set email = v_new_email,\n               raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('index_no', v_new),\n               updated_at = now()\n         where id = v_uid;\n      end if;\n    end if;\n\n    update public.attendance_excuses    set index_no = v_new where public.norm_index(index_no) = v_old;\n    update public.mark_reviews          set index_no = v_new where public.norm_index(index_no) = v_old;\n    update public.booking_slots         set booked_index_no = v_new where public.norm_index(booked_index_no) = v_old;\n    update public.exam_seat_assignments set index_no = v_new where public.norm_index(index_no) = v_old;\n    update public.submission_text_archive set index_no = v_new where public.norm_index(index_no) = v_old;\n  else\n    update public.roster\n       set full_name = coalesce(nullif(trim(p_name), ''), full_name),\n           programme = trim(coalesce(p_programme, '')),\n           stream    = trim(coalesce(p_stream, ''))\n     where index_no = v_old;\n    update public.profiles\n       set full_name = coalesce(nullif(trim(p_name), ''), full_name)\n     where index_no = v_old;\n  end if;\n\n  if trim(coalesce(p_programme, '')) <> '' then\n    insert into public.group_options values ('programme', trim(p_programme)) on conflict do nothing;\n  end if;\n  if trim(coalesce(p_stream, '')) <> '' then\n    insert into public.group_options values ('stream', trim(p_stream)) on conflict do nothing;\n  end if;\nend;\n$$;\n\n-- 3. Co-Lecturer & External Examiner RLS completeness\ndrop policy if exists co_lecturer_courses_update on public.courses;\ncreate policy co_lecturer_courses_update on public.courses for update to authenticated\n  using (public.is_co_lecturer(id)) with check (public.is_co_lecturer(id));\n\ndrop policy if exists staff_read_ca_components on public.ca_components;\ncreate policy staff_read_ca_components on public.ca_components for select to authenticated\n  using (public.is_staff(course_id));\ndrop policy if exists co_lecturer_ca_components on public.ca_components;\ncreate policy co_lecturer_ca_components on public.ca_components for all to authenticated\n  using (public.can_manage_course(course_id)) with check (public.can_manage_course(course_id));\n\ndrop policy if exists staff_read_ca_scores on public.ca_scores;\ncreate policy staff_read_ca_scores on public.ca_scores for select to authenticated\n  using (exists (select 1 from public.ca_components k where k.id = component_id and public.is_staff(k.course_id)));\ndrop policy if exists co_lecturer_ca_scores on public.ca_scores;\ncreate policy co_lecturer_ca_scores on public.ca_scores for all to authenticated\n  using (exists (select 1 from public.ca_components k where k.id = component_id and public.can_manage_course(k.course_id)))\n  with check (exists (select 1 from public.ca_components k where k.id = component_id and public.can_manage_course(k.course_id)));\n\ndrop policy if exists ta_enrollments on public.enrollments;\ncreate policy ta_enrollments on public.enrollments for select to authenticated\n  using (public.is_staff(course_id));\n\ndrop policy if exists ta_quizzes on public.quizzes;\ncreate policy ta_quizzes on public.quizzes for select to authenticated\n  using (public.is_staff(course_id));\n\ndrop policy if exists ta_quiz_windows on public.quiz_windows;\ncreate policy ta_quiz_windows on public.quiz_windows for select to authenticated\n  using (public.is_staff((select course_id from public.quizzes where id = quiz_id)));\ndrop policy if exists co_lecturer_quiz_windows on public.quiz_windows;\ncreate policy co_lecturer_quiz_windows on public.quiz_windows for all to authenticated\n  using (public.can_manage_course((select course_id from public.quizzes where id = quiz_id)))\n  with check (public.can_manage_course((select course_id from public.quizzes where id = quiz_id)));\n\ndrop policy if exists ta_quiz_access on public.quiz_access;\ncreate policy ta_quiz_access on public.quiz_access for select to authenticated\n  using (public.is_staff((select course_id from public.quizzes where id = quiz_id)));\ndrop policy if exists co_lecturer_quiz_access on public.quiz_access;\ncreate policy co_lecturer_quiz_access on public.quiz_access for all to authenticated\n  using (public.can_manage_course((select course_id from public.quizzes where id = quiz_id)))\n  with check (public.can_manage_course((select course_id from public.quizzes where id = quiz_id)));\n\ndrop policy if exists ta_attempts on public.attempts;\ncreate policy ta_attempts on public.attempts for select to authenticated\n  using (public.is_staff((select course_id from public.quizzes where id = quiz_id)));\ndrop policy if exists co_lecturer_attempts on public.attempts;\ncreate policy co_lecturer_attempts on public.attempts for all to authenticated\n  using (public.can_manage_course((select course_id from public.quizzes where id = quiz_id)))\n  with check (public.can_manage_course((select course_id from public.quizzes where id = quiz_id)));\n\ndrop policy if exists ta_assignments on public.assignments;\ncreate policy ta_assignments on public.assignments for select to authenticated\n  using (public.is_staff(course_id));\n\ndrop policy if exists ta_submissions on public.submissions;\ncreate policy ta_submissions on public.submissions for select to authenticated\n  using (public.is_staff((select course_id from public.assignments where id = assignment_id)));\n\ndrop policy if exists ta_announcements on public.announcements;\ncreate policy ta_announcements on public.announcements for select to authenticated\n  using (public.is_staff(course_id));\ndrop policy if exists co_lecturer_announcements on public.announcements;\ncreate policy co_lecturer_announcements on public.announcements for all to authenticated\n  using (public.can_manage_course(course_id)) with check (public.can_manage_course(course_id));\n\ndrop policy if exists \"materials read\" on storage.objects;\ncreate policy \"materials read\" on storage.objects for select to authenticated\n  using (bucket_id = 'materials' and (public.is_lecturer()\n         or public.is_staff(public.try_uuid((storage.foldername(name))[1]))\n         or public.is_enrolled(public.try_uuid((storage.foldername(name))[1]))));\n\ndrop policy if exists \"materials write\" on storage.objects;\ncreate policy \"materials write\" on storage.objects for insert to authenticated\n  with check (bucket_id = 'materials' and (public.is_lecturer()\n         or public.can_manage_course(public.try_uuid((storage.foldername(name))[1]))));\n\ndrop policy if exists \"materials change\" on storage.objects;\ncreate policy \"materials change\" on storage.objects for update to authenticated\n  using (bucket_id = 'materials' and (public.is_lecturer()\n         or public.can_manage_course(public.try_uuid((storage.foldername(name))[1]))));\n\ndrop policy if exists \"materials delete\" on storage.objects;\ncreate policy \"materials delete\" on storage.objects for delete to authenticated\n  using (bucket_id = 'materials' and (public.is_lecturer()\n         or public.can_manage_course(public.try_uuid((storage.foldername(name))[1]))));\n\ndrop policy if exists \"submissions read\" on storage.objects;\ncreate policy \"submissions read\" on storage.objects for select to authenticated\n  using (bucket_id = 'submissions'\n         and (public.is_lecturer() or (storage.foldername(name))[2] = auth.uid()::text\n              or public.is_staff((select course_id from public.assignments\n                                   where id = public.try_uuid((storage.foldername(name))[1])))));\n\ndrop policy if exists \"question media insert\" on storage.objects;\ncreate policy \"question media insert\" on storage.objects for insert to authenticated\n  with check (bucket_id = 'question_media' and (public.is_lecturer()\n         or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid() and cs.staff_role = 'co_lecturer')));\n\ndrop policy if exists \"question media update\" on storage.objects;\ncreate policy \"question media update\" on storage.objects for update to authenticated\n  using (bucket_id = 'question_media' and (public.is_lecturer()\n         or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid() and cs.staff_role = 'co_lecturer')))\n  with check (bucket_id = 'question_media' and (public.is_lecturer()\n         or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid() and cs.staff_role = 'co_lecturer')));\n\ndrop policy if exists \"question media delete\" on storage.objects;\ncreate policy \"question media delete\" on storage.objects for delete to authenticated\n  using (bucket_id = 'question_media' and (public.is_lecturer()\n         or exists (select 1 from public.course_staff cs where cs.user_id = auth.uid() and cs.staff_role = 'co_lecturer')));\n\n-- 4. Co-Lecturer & External Examiner RPC permission updates\ncreate or replace function public.course_ca(p_course uuid)\nreturns table (index_no text, full_name text, programme text, stream text, parts jsonb, total numeric)\nlanguage plpgsql stable security definer set search_path = public as $$\n#variable_conflict use_column\nbegin\n  if not public.can_manage_course(p_course) and not public.is_external_examiner(p_course) then\n    raise exception 'Lecturers and external examiners only.';\n  end if;\n  return query select x.index_no, x.full_name, x.programme, x.stream, x.parts, x.total from public.ca_rows(p_course) x;\nend;\n$$;\n\ncreate or replace function public.save_ca_scores(p_component uuid, p_rows jsonb) returns int\nlanguage plpgsql security definer set search_path = public as $$\ndeclare r jsonb; n int := 0; v numeric; v_idx text; v_course uuid;\nbegin\n  select course_id into v_course from public.ca_components where id = p_component;\n  if v_course is null or not public.can_manage_course(v_course) then\n    raise exception 'Lecturer only.';\n  end if;\n  for r in select * from jsonb_array_elements(p_rows) loop\n    v_idx := public.norm_index(r->>'index_no');\n    if v_idx = '' or not exists (select 1 from public.roster where index_no = v_idx) then continue; end if;\n    if coalesce(r->>'score', '') = '' then\n      delete from public.ca_scores where component_id = p_component and index_no = v_idx;\n    else\n      v := (r->>'score')::numeric;\n      insert into public.ca_scores (component_id, index_no, score) values (p_component, v_idx, v)\n      on conflict (component_id, index_no) do update set score = excluded.score;\n    end if;\n    n := n + 1;\n  end loop;\n  return n;\nend;\n$$;\n\ncreate or replace function public.save_quiz_access(p_quiz uuid, p_rows jsonb) returns int\nlanguage plpgsql security definer set search_path = public as $$\ndeclare r jsonb; n int := 0; v_idx text; v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if v_course is null or not public.can_manage_course(v_course) then\n    raise exception 'Lecturer only.';\n  end if;\n  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop\n    v_idx := public.norm_index(r->>'index_no');\n    if not exists (select 1 from public.enrollments where course_id = v_course and index_no = v_idx) then\n      raise exception 'Index number % is not on this course.', v_idx;\n    end if;\n    insert into public.quiz_access (quiz_id, index_no, opens_at, closes_at, extra_attempts, note)\n    values (p_quiz, v_idx, nullif(r->>'opens_at', '')::timestamptz, nullif(r->>'closes_at', '')::timestamptz,\n            greatest(0, least(coalesce((r->>'extra_attempts')::int, 0), 10)), left(coalesce(r->>'note', ''), 200))\n    on conflict (quiz_id, index_no) do update\n      set opens_at = excluded.opens_at, closes_at = excluded.closes_at,\n          extra_attempts = excluded.extra_attempts, note = excluded.note;\n    n := n + 1;\n  end loop;\n  return n;\nend;\n$$;\n\ncreate or replace function public.regrade_quiz(p_quiz uuid, p_preserve_manual boolean default true)\nreturns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  qz public.quizzes;\n  a  public.attempts;\n  q  public.questions;\n  r  public.responses;\n  g  record;\n  v_att_count int := 0;\n  v_resp_count int := 0;\nbegin\n  select * into qz from public.quizzes where id = p_quiz;\n  if not found then raise exception 'Quiz not found.'; end if;\n  if not public.can_manage_course(qz.course_id) then\n    raise exception 'Lecturer only.';\n  end if;\n\n  for a in select * from public.attempts where quiz_id = p_quiz and status <> 'in_progress' loop\n    v_att_count := v_att_count + 1;\n    for q in select * from public.questions where id = any(a.question_order) and kind <> 'essay' loop\n      select * into r from public.responses where attempt_id = a.id and question_id = q.id;\n      if p_preserve_manual and found and r.marked_by is not null then\n        continue;\n      end if;\n      select * into g from public.eval_question_grade(q, case when found then r.value else null end, a.seed);\n      insert into public.responses (attempt_id, question_id, value, is_correct, marks_awarded, feedback)\n      values (a.id, q.id, case when found then r.value else null end, g.is_correct, g.marks_awarded, g.feedback)\n      on conflict (attempt_id, question_id)\n      do update set is_correct = excluded.is_correct,\n                    marks_awarded = excluded.marks_awarded,\n                    feedback = coalesce(excluded.feedback, public.responses.feedback);\n      v_resp_count := v_resp_count + 1;\n    end loop;\n    perform public.recalc_attempt(a.id);\n  end loop;\n\n  perform public.log_course_audit(\n    qz.course_id,\n    'quiz_regrade',\n    format('Regraded \"%s\" (%s attempts recalculated)', qz.title, v_att_count),\n    jsonb_build_object('quiz_id', p_quiz, 'attempts_updated', v_att_count, 'responses_updated', v_resp_count, 'preserve_manual', p_preserve_manual)\n  );\n\n  return jsonb_build_object('attempts_updated', v_att_count, 'responses_updated', v_resp_count);\nend;\n$$;\n\ncreate or replace function public.quiz_item_analysis(p_quiz uuid)\nreturns table (question_id uuid, qposition int, kind text, prompt text, topic text, marks numeric, answered int,\n               avg_pct numeric, discrimination numeric, by_stream jsonb, options jsonb, correct text)\nlanguage plpgsql security definer set search_path = public as $$\n#variable_conflict use_column\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  perform public.require_staff(v_course);\n  perform public.finalize_expired(p_quiz);\n  return query\n  with firsts as (\n    select distinct on (a.student_id) a.id, a.student_id, a.score, a.max_score\n      from public.attempts a where a.quiz_id = p_quiz and a.status <> 'in_progress'\n     order by a.student_id, a.attempt_no),\n  ranked as (\n    select f.*, r.stream,\n           percent_rank() over (order by f.score / nullif(f.max_score, 0)) as pr\n      from firsts f\n      join public.profiles p on p.id = f.student_id\n      left join public.roster r on r.index_no = p.index_no),\n  resp as (\n    select rr.question_id as qid, rk.stream, rk.pr, rr.value,\n           rr.marks_awarded / nullif(q.marks, 0) * 100 as pct\n      from public.responses rr\n      join ranked rk on rk.id = rr.attempt_id\n      join public.questions q on q.id = rr.question_id)\n  select q.id, q.position, q.kind, q.prompt, q.topic, q.marks,\n         (select count(*)::int from resp x where x.qid = q.id and x.pct is not null),\n         (select round(avg(x.pct), 1) from resp x where x.qid = q.id),\n         (select round((avg(x.pct) filter (where x.pr >= 0.73) - avg(x.pct) filter (where x.pr <= 0.27)) / 100, 2)\n            from resp x where x.qid = q.id),\n         (select coalesce(jsonb_object_agg(coalesce(nullif(t.stream, ''), 'Not set'), t.p), '{}'::jsonb)\n            from (select x.stream, round(avg(x.pct)) as p from resp x where x.qid = q.id and x.pct is not null group by x.stream) t),\n         case when q.kind in ('mcq', 'truefalse') then\n           (select coalesce(jsonb_object_agg(t.v, t.n), '{}'::jsonb)\n              from (select coalesce(x.value #>> '{}', '') as v, count(*) as n from resp x where x.qid = q.id group by 1) t)\n         end,\n         q.answer ->> 'correct'\n    from public.questions q\n   where q.quiz_id = p_quiz\n   order by q.position, q.created_at;\nend;\n$$;\n\ncreate or replace function public.quiz_similar_answers(p_quiz uuid, p_threshold numeric default 0.6)\nreturns table (question_id uuid, prompt text, a_index text, a_name text, b_index text, b_name text,\n               similarity numeric, a_text text, b_text text)\nlanguage plpgsql security definer set search_path = public, extensions as $$\n#variable_conflict use_column\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if not public.can_manage_course(v_course) then raise exception 'Lecturer only.'; end if;\n  return query\n  with ans as (\n    select rr.question_id as qid, a.student_id, p.index_no, p.full_name,\n           public.norm_text(rr.value #>> '{}') as t, rr.value #>> '{}' as raw\n      from public.responses rr\n      join public.attempts a on a.id = rr.attempt_id and a.quiz_id = p_quiz and a.status <> 'in_progress'\n      join public.questions q on q.id = rr.question_id and q.kind in ('essay', 'short')\n      join public.profiles p on p.id = a.student_id\n     where length(coalesce(rr.value #>> '{}', '')) >= 40)\n  select x.qid, q.prompt, x.index_no, x.full_name, y.index_no, y.full_name,\n         round(extensions.similarity(x.t, y.t)::numeric, 2), left(x.raw, 600), left(y.raw, 600)\n    from ans x\n    join ans y on y.qid = x.qid and x.student_id < y.student_id\n    join public.questions q on q.id = x.qid\n   where extensions.similarity(x.t, y.t) >= greatest(0.3, least(coalesce(p_threshold, 0.6), 1))\n   order by 7 desc\n   limit 300;\nend;\n$$;\n\ncreate or replace function public.quiz_figure_matches(p_quiz uuid)\nreturns table (question_id uuid, prompt text, index_no text, full_name text, answer numeric,\n               match_index text, match_name text)\nlanguage plpgsql security definer set search_path = public as $$\n#variable_conflict use_column\ndeclare v_course uuid;\nbegin\n  select course_id into v_course from public.quizzes where id = p_quiz;\n  if not public.can_manage_course(v_course) then raise exception 'Lecturer only.'; end if;\n  return query\n  with ex as (\n    select a.id as aid, a.student_id, q.id as qid, q.tolerance, q.tolerance_type,\n           public.safe_expected(q, a.seed) as e\n      from public.attempts a\n      join public.questions q on q.quiz_id = a.quiz_id and q.kind = 'numeric' and coalesce(trim(q.formula), '') <> ''\n     where a.quiz_id = p_quiz and a.status <> 'in_progress' and q.id = any(a.question_order)),\n  wrong as (\n    select rr.attempt_id as aid, rr.question_id as qid, public.parse_number(rr.value) as v\n      from public.responses rr\n      join ex on ex.aid = rr.attempt_id and ex.qid = rr.question_id\n     where rr.is_correct = false and public.parse_number(rr.value) is not null)\n  select distinct on (w.aid, w.qid)\n         w.qid, q.prompt, pa.index_no, pa.full_name, w.v, pb.index_no, pb.full_name\n    from wrong w\n    join ex mine on mine.aid = w.aid and mine.qid = w.qid\n    join ex other on other.qid = w.qid and other.student_id <> mine.student_id and other.e is not null\n    join public.questions q on q.id = w.qid\n    join public.profiles pa on pa.id = mine.student_id\n    join public.profiles pb on pb.id = other.student_id\n   where abs(w.v - other.e) <= case when mine.tolerance_type = 'pct' then abs(other.e) * mine.tolerance / 100 else mine.tolerance end + 0.0000001\n     and abs(w.v - coalesce(mine.e, w.v + 999)) > case when mine.tolerance_type = 'pct' then abs(coalesce(mine.e, 0)) * mine.tolerance / 100 else mine.tolerance end + 0.0000001\n   order by w.aid, w.qid, pb.index_no;\nend;\n$$;\n\ncreate or replace function public.test_formula(p_formula text, p_params jsonb) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare v jsonb; res numeric;\nbegin\n  if not public.is_lecturer() and not exists (\n    select 1 from public.course_staff where user_id = auth.uid() and staff_role = 'co_lecturer'\n  ) then\n    raise exception 'Lecturer only.';\n  end if;\n  v := public.gen_vars(floor(random() * 2147483647)::int, gen_random_uuid(), p_params);\n  res := public.eval_formula(p_formula, v);\n  return jsonb_build_object('vars', v, 'value', res);\nexception when others then\n  return jsonb_build_object('error', sqlerrm);\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'start_attendance(uuid, text, text[], int, boolean, text[], double precision, double precision, int)',\n    'update_student(text, text, text, text, text)',\n    'course_ca(uuid)',\n    'save_ca_scores(uuid, jsonb)',\n    'save_quiz_access(uuid, jsonb)',\n    'regrade_quiz(uuid, boolean)',\n    'quiz_item_analysis(uuid)',\n    'quiz_similar_answers(uuid, numeric)',\n    'quiz_figure_matches(uuid)',\n    'test_formula(text, jsonb)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\n-- =====================================================================\n-- 18C. Security Hardening, Last-Seen Activity, At-Risk Tuning & Status Banner\n-- =====================================================================\n\n-- 1. Course Messages RLS split + trigger (2.3: prevent students spoofing lecturer replies)\ndrop policy if exists student_messages_policy on public.course_messages;\ndrop policy if exists student_messages_select on public.course_messages;\ndrop policy if exists student_messages_insert on public.course_messages;\ndrop policy if exists staff_messages_select on public.course_messages;\ndrop policy if exists staff_messages_update on public.course_messages;\n\ncreate policy student_messages_select on public.course_messages\n  for select to authenticated\n  using (student_id = auth.uid());\n\ncreate policy student_messages_insert on public.course_messages\n  for insert to authenticated\n  with check (\n    student_id = auth.uid()\n    and public.is_enrolled(course_id)\n    and reply is null\n    and replied_at is null\n  );\n\ncreate policy staff_messages_select on public.course_messages\n  for select to authenticated\n  using (public.is_staff(course_id));\n\ncreate policy staff_messages_update on public.course_messages\n  for update to authenticated\n  using (public.is_staff(course_id))\n  with check (public.is_staff(course_id));\n\ncreate or replace function public.guard_course_message_update() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\nbegin\n  if not public.is_staff(old.course_id) then\n    if new.reply is distinct from old.reply\n       or new.replied_at is distinct from old.replied_at\n       or new.student_id is distinct from old.student_id\n       or new.course_id is distinct from old.course_id then\n      raise exception 'Only course staff can reply to messages.';\n    end if;\n  end if;\n  return new;\nend;\n$$;\n\ndrop trigger if exists trg_guard_course_message_update on public.course_messages;\ncreate trigger trg_guard_course_message_update\n  before update on public.course_messages\n  for each row execute function public.guard_course_message_update();\n\n-- 2. Restrict question_media bucket to safe raster image types (2.4: disallow SVG)\nupdate storage.buckets\n   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']\n where id = 'question_media';\n\n-- 3. Track real student activity via profiles.last_seen_at for PWA / persistent sessions\nalter table public.profiles\n  add column if not exists last_seen_at timestamptz;\n\ncreate or replace function public.touch_last_seen() returns void\nlanguage plpgsql security definer set search_path = public as $$\nbegin\n  if auth.uid() is null then return; end if;\n  update public.profiles\n     set last_seen_at = now()\n   where id = auth.uid()\n     and (last_seen_at is null or last_seen_at < now() - interval '10 minutes');\nend;\n$$;\n\ndrop function if exists public.course_students(uuid);\ncreate or replace function public.course_students(p_course uuid)\nreturns table (index_no text, full_name text, programme text, stream text, activated boolean, last_sign_in timestamptz)\nlanguage plpgsql stable security definer set search_path = public, auth as $$\nbegin\n  perform public.require_staff(p_course);\n  return query\n    select r.index_no, r.full_name, r.programme, r.stream, p.id is not null,\n           case\n             when p.last_seen_at is not null and u.last_sign_in_at is not null then greatest(p.last_seen_at, u.last_sign_in_at)\n             else coalesce(p.last_seen_at, u.last_sign_in_at)\n           end\n      from public.enrollments e\n      join public.roster r on r.index_no = e.index_no\n      left join public.profiles p on p.index_no = r.index_no\n      left join auth.users u on u.id = p.id\n     where e.course_id = p_course\n     order by r.full_name, r.index_no;\nend;\n$$;\n\n-- Smart At-Risk Radar: uses last_seen_at + requires >= 2 signals OR severe academic risk (avoids false positives on PWA users)\ncreate or replace function public.course_at_risk(p_course uuid)\nreturns table (index_no text, full_name text, programme text, stream text, last_sign_in timestamptz,\n               missed int, avg_pct numeric, attendance_pct numeric, reasons text[])\nlanguage plpgsql stable security definer set search_path = public, auth as $$\n#variable_conflict use_column\nbegin\n  perform public.require_staff(p_course);\n  return query\n  with st as (\n    select r.index_no, r.full_name, r.programme, r.stream, p.id as uid,\n           case\n             when p.last_seen_at is not null and u.last_sign_in_at is not null then greatest(p.last_seen_at, u.last_sign_in_at)\n             else coalesce(p.last_seen_at, u.last_sign_in_at)\n           end as last_active_at\n      from public.enrollments e join public.roster r on r.index_no = e.index_no\n      left join public.profiles p on p.index_no = r.index_no\n      left join auth.users u on u.id = p.id\n     where e.course_id = p_course),\n  m as (\n    select st.*,\n      (select count(*)::int from public.quizzes q\n        cross join lateral public.quiz_window_for(q.id, st.uid) w\n        where q.course_id = p_course and q.published and not q.is_practice and w.allowed\n          and w.closes_at is not null and w.closes_at < now()\n          and not exists (select 1 from public.attempts a where a.quiz_id = q.id and a.student_id = st.uid\n                            and a.status <> 'in_progress')) as missed,\n      (select round(avg(a.score / nullif(a.max_score, 0)) * 100, 1) from public.attempts a\n         join public.quizzes q on q.id = a.quiz_id\n        where q.course_id = p_course and not q.is_practice and a.student_id = st.uid and a.status <> 'in_progress') as avg_pct,\n      (select case when count(*) >= 3 then round(count(at.index_no) * 100.0 / count(*), 0) end\n         from public.attendance_sessions s\n         left join public.attendance at on at.session_id = s.id and at.index_no = st.index_no and at.status = 'ok'\n        where s.course_id = p_course and s.opens_at <= now() and public.session_for(s.streams, s.classes, st.programme, st.stream)) as att\n    from st),\n  scored as (\n    select m.*,\n      (case when m.uid is null then 1 else 0 end\n       + case when m.uid is not null and (m.last_active_at is null or m.last_active_at < now() - interval '14 days') then 1 else 0 end\n       + case when m.missed >= 1 then 1 else 0 end\n       + case when m.avg_pct < 50 then 1 else 0 end\n       + case when m.att < 75 then 1 else 0 end) as risk_signals,\n      array_remove(array[\n        case when m.uid is null then 'Never activated account' end,\n        case when m.uid is not null and (m.last_active_at is null or m.last_active_at < now() - interval '14 days')\n             then 'Inactive 14+ days' end,\n        case when m.missed >= 1 then 'Missed ' || m.missed || case when m.missed = 1 then ' quiz' else ' quizzes' end end,\n        case when m.avg_pct < 50 then 'Quiz average below 50%' end,\n        case when m.att < 75 then 'Attendance below 75%' end], null) as all_reasons\n    from m)\n  select s.index_no, s.full_name, s.programme, s.stream, s.last_active_at, s.missed, s.avg_pct, s.att, s.all_reasons\n    from scored s\n   where s.missed >= 2\n      or s.avg_pct < 40\n      or s.att < 50\n      or s.risk_signals >= 2\n   order by s.risk_signals desc, s.missed desc, s.full_name, s.index_no;\nend;\n$$;\n\n-- 4. Minimum 8-character password check on lecturer password resets\ncreate or replace function public.reset_student_password(p_index text, p_password text) returns boolean\nlanguage plpgsql security definer set search_path = public, extensions, auth as $$\ndeclare v_id uuid;\nbegin\n  if not (public.is_lecturer() or public.ta_sees_index(public.norm_index(p_index))) then\n    raise exception 'Only the lecturer or the course TA can do this.';\n  end if;\n  if length(coalesce(p_password, '')) < 8 then raise exception 'Password must be at least 8 characters.'; end if;\n  select id into v_id from public.profiles where index_no = public.norm_index(p_index);\n  if v_id is null then raise exception 'That student has not activated an account yet.'; end if;\n  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),\n                        updated_at = now()\n   where id = v_id;\n  perform public.log_course_audit(e.course_id, 'password_reset', format('Reset password for student %s', public.norm_index(p_index)), jsonb_build_object('index_no', public.norm_index(p_index)))\n    from public.enrollments e\n   where e.index_no = public.norm_index(p_index) and public.is_staff(e.course_id);\n  return true;\nend;\n$$;\n\n-- 5. Portal-wide Status / Maintenance Banner (lecturer controlled)\ncreate or replace function public.get_app_banner() returns jsonb\nlanguage sql stable security definer set search_path = public as $$\n  select coalesce(\n    (select value::jsonb from public.app_settings where key = 'maintenance_banner'),\n    '{\"message\":\"\",\"kind\":\"info\"}'::jsonb\n  );\n$$;\n\ncreate or replace function public.set_app_banner(p_message text, p_kind text default 'info') returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare\n  v_msg text := left(trim(coalesce(p_message, '')), 400);\n  v_kind text := case when p_kind in ('info', 'warn', 'error') then p_kind else 'info' end;\n  v_payload jsonb;\nbegin\n  perform public.require_lecturer();\n  v_payload := jsonb_build_object('message', v_msg, 'kind', v_kind, 'updated_at', now());\n  insert into public.app_settings (key, value)\n  values ('maintenance_banner', v_payload::text)\n  on conflict (key) do update set value = excluded.value;\n  return v_payload;\nend;\n$$;\n\n-- 6. Guard import_roster against overwriting real names with an accidental index-only re-import\ncreate or replace function public.import_roster(p_course uuid, p_rows jsonb) returns jsonb\nlanguage plpgsql security definer set search_path = public as $$\ndeclare r jsonb; v_idx text; v_name text; v_prog text; v_stream text;\n        n_new int := 0; n_enrolled int := 0; n_skipped int := 0;\n        v_indexes text[] := '{}'; v_summary text;\nbegin\n  perform public.require_staff(p_course);\n  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop\n    v_idx := public.norm_index(r->>'index_no');\n    v_name := trim(coalesce(r->>'full_name', ''));\n    v_prog := trim(coalesce(r->>'programme', ''));\n    v_stream := trim(coalesce(r->>'stream', ''));\n    if v_idx = '' then n_skipped := n_skipped + 1; continue; end if;\n    if cardinality(v_indexes) < 5 then\n      v_indexes := array_append(v_indexes, v_idx);\n    end if;\n    if not exists (select 1 from public.roster where index_no = v_idx) then\n      insert into public.roster (index_no, full_name, programme, stream)\n      values (v_idx, coalesce(nullif(v_name, ''), v_idx), v_prog, v_stream);\n      n_new := n_new + 1;\n    else\n      update public.roster\n         set full_name = case\n                           when v_name <> '' and public.norm_index(v_name) <> v_idx then v_name\n                           when public.norm_index(full_name) = v_idx and v_name <> '' then v_name\n                           else full_name\n                         end,\n             programme = coalesce(nullif(v_prog, ''), programme),\n             stream    = coalesce(nullif(v_stream, ''), stream)\n       where index_no = v_idx;\n      if v_name <> '' and public.norm_index(v_name) <> v_idx then\n        update public.profiles set full_name = v_name where index_no = v_idx;\n      end if;\n    end if;\n    insert into public.enrollments (course_id, index_no) values (p_course, v_idx)\n    on conflict do nothing;\n    if found then n_enrolled := n_enrolled + 1; end if;\n    if v_prog <> '' then insert into public.group_options values ('programme', v_prog) on conflict do nothing; end if;\n    if v_stream <> '' then insert into public.group_options values ('stream', v_stream) on conflict do nothing; end if;\n  end loop;\n  if jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 0 then\n    v_summary := case\n      when cardinality(v_indexes) > 0 and jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) <= 5 then\n        format('Added/updated %s student%s (%s) — %s new, %s enrolled',\n               jsonb_array_length(coalesce(p_rows, '[]'::jsonb)),\n               case when jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) = 1 then '' else 's' end,\n               array_to_string(v_indexes, ', '),\n               n_new, n_enrolled)\n      else\n        format('Imported roster list (%s rows) — %s new, %s enrolled',\n               jsonb_array_length(coalesce(p_rows, '[]'::jsonb)), n_new, n_enrolled)\n    end;\n    perform public.log_course_audit(\n      p_course,\n      'roster_import',\n      v_summary,\n      jsonb_build_object('rows', jsonb_array_length(coalesce(p_rows, '[]'::jsonb)), 'new', n_new, 'enrolled', n_enrolled, 'skipped', n_skipped)\n    );\n  end if;\n  return jsonb_build_object('new_students', n_new, 'enrolled', n_enrolled, 'skipped', n_skipped);\nend;\n$$;\n\ndo $$\ndeclare f text;\nbegin\n  foreach f in array array[\n    'touch_last_seen()',\n    'course_students(uuid)',\n    'course_at_risk(uuid)',\n    'reset_student_password(text, text)',\n    'set_app_banner(text, text)',\n    'import_roster(uuid, jsonb)'\n  ]\n  loop\n    execute format('revoke execute on function public.%s from public, anon', f);\n    execute format('grant execute on function public.%s to authenticated', f);\n  end loop;\nend $$;\n\ngrant execute on function public.get_app_banner() to anon, authenticated;\n";

// Optional 1-Time SQL Upgrade: Cross-Device Cloud Drafts & Crash-Proof Live Lab Sessions (Milestone 9)
// Strict Row-Level Security: drafts scoped strictly to auth.uid(); live sessions owned by lecturer host,
// and students can only fetch a session if they possess its active 6-character join code.
export const LAB_CLOUD_SYNC_SQL = `-- PSCM E-Class — Interactive Labs Cloud Drafts & Crash-Proof Live Sessions (Idempotent)

create table if not exists public.lab_drafts (
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_key text not null,
  lab_id text not null,
  course_id uuid null references public.courses(id) on delete cascade,
  draft jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, draft_key)
);

alter table public.lab_drafts enable row level security;

drop policy if exists "lab_drafts_own_all" on public.lab_drafts;
create policy "lab_drafts_own_all" on public.lab_drafts
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create or replace function public.save_lab_draft(
  p_draft_key text,
  p_lab_id text,
  p_course_id uuid,
  p_draft jsonb
) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_key text := left(trim(coalesce(p_draft_key, '')), 180);
  v_lab text := left(trim(coalesce(p_lab_id, '')), 80);
  v_now timestamptz := now();
begin
  if v_uid is null then raise exception 'Not authenticated.'; end if;
  if v_key = '' or v_lab = '' then raise exception 'Invalid draft key.'; end if;
  if octet_length(coalesce(p_draft::text, '{}')) > 262144 then
    raise exception 'Draft payload exceeds 256 KB safety limit.';
  end if;
  insert into public.lab_drafts (user_id, draft_key, lab_id, course_id, draft, updated_at)
  values (v_uid, v_key, v_lab, p_course_id, coalesce(p_draft, '{}'::jsonb), v_now)
  on conflict (user_id, draft_key) do update
    set draft = excluded.draft,
        lab_id = excluded.lab_id,
        course_id = excluded.course_id,
        updated_at = v_now;
  return v_now;
end;
$$;

create or replace function public.load_lab_draft(p_draft_key text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('draft', d.draft, 'updated_at', d.updated_at)
  from public.lab_drafts d
  where d.user_id = auth.uid()
    and d.draft_key = left(trim(coalesce(p_draft_key, '')), 180)
  limit 1;
$$;

create table if not exists public.live_lab_sessions (
  code text primary key,
  lab_id text not null,
  course_id uuid null references public.courses(id) on delete set null,
  host_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'ended')),
  state jsonb not null default '{}'::jsonb,
  assignments jsonb not null default '{}'::jsonb,
  participants jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.live_lab_sessions enable row level security;

drop policy if exists "live_lab_sessions_host_all" on public.live_lab_sessions;
create policy "live_lab_sessions_host_all" on public.live_lab_sessions
  for all to authenticated
  using (host_user_id = auth.uid())
  with check (host_user_id = auth.uid());

create or replace function public.upsert_live_lab_session(
  p_code text,
  p_lab_id text,
  p_course_id uuid,
  p_state jsonb,
  p_assignments jsonb,
  p_participants jsonb,
  p_status text default 'active'
) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'));
  v_status text := case when p_status in ('active', 'ended') then p_status else 'active' end;
  v_now timestamptz := now();
begin
  perform public.require_lecturer();
  if length(v_code) < 4 or length(v_code) > 10 then
    raise exception 'Invalid live session code.';
  end if;
  insert into public.live_lab_sessions (code, lab_id, course_id, host_user_id, status, state, assignments, participants, updated_at)
  values (
    v_code,
    left(trim(coalesce(p_lab_id, '')), 80),
    p_course_id,
    v_uid,
    v_status,
    coalesce(p_state, '{}'::jsonb),
    coalesce(p_assignments, '{}'::jsonb),
    coalesce(p_participants, '[]'::jsonb),
    v_now
  )
  on conflict (code) do update
    set lab_id = excluded.lab_id,
        course_id = excluded.course_id,
        status = excluded.status,
        state = excluded.state,
        assignments = excluded.assignments,
        participants = excluded.participants,
        updated_at = v_now
  where public.live_lab_sessions.host_user_id = v_uid;
  return v_now;
end;
$$;

create or replace function public.get_live_lab_session(p_code text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'code', s.code,
    'lab_id', s.lab_id,
    'course_id', s.course_id,
    'status', s.status,
    'state', s.state,
    'assignments', s.assignments,
    'participants', s.participants,
    'updated_at', s.updated_at
  )
  from public.live_lab_sessions s
  where auth.uid() is not null
    and s.code = upper(regexp_replace(trim(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g'))
    and (s.status = 'active' or s.host_user_id = auth.uid())
  limit 1;
$$;

create or replace function public.list_my_live_lab_sessions()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'code', s.code,
        'lab_id', s.lab_id,
        'course_id', s.course_id,
        'status', s.status,
        'participants_count', jsonb_array_length(coalesce(s.participants, '[]'::jsonb)),
        'updated_at', s.updated_at
      )
      order by s.updated_at desc
    ),
    '[]'::jsonb
  )
  from (
    select * from public.live_lab_sessions
    where host_user_id = auth.uid()
      and status = 'active'
      and updated_at > now() - interval '7 days'
    order by updated_at desc
    limit 6
  ) s;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'save_lab_draft(text, text, uuid, jsonb)',
    'load_lab_draft(text)',
    'upsert_live_lab_session(text, text, uuid, jsonb, jsonb, jsonb, text)',
    'get_live_lab_session(text)',
    'list_my_live_lab_sessions()'
  ]
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
`;


// Standalone World-Class Thesis & Dissertation Supervision Portal SQL
export const THESIS_PORTAL_SQL = `-- =====================================================================
-- PSCM E-Class — World-Class Thesis & Dissertation Supervision Portal
-- Safe to run multiple times (idempotent).
-- Paste into Supabase -> SQL Editor -> New Query -> Run.
-- =====================================================================

-- 1. Private storage bucket for thesis drafts & supervisor reviewed files (25 MB max)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'theses',
  'theses',
  false,
  26214400,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',
    'application/x-zip-compressed',
    'image/jpeg',
    'image/png'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = 26214400;

-- 2. Core Thesis Supervision Tables
create table if not exists public.thesis_projects (
  id                  uuid primary key default gen_random_uuid(),
  supervisor_id       uuid references public.profiles(id) on delete set null,
  student_index_no    text not null,
  student_id          uuid references public.profiles(id) on delete set null,
  student_name        text not null default '',
  programme           text not null default '',
  degree_level        text not null default 'BSc' check (degree_level in ('HND','BSc','BBA','MSc','MBA','MPhil','PhD')),
  academic_year       text not null default '',
  title               text not null default 'Untitled Research Topic',
  research_area       text not null default '',
  abstract            text not null default '',
  ethics_status       text not null default 'not_required' check (ethics_status in ('not_required','pending','submitted','approved')),
  status              text not null default 'active' check (status in ('active','submitted_for_defence','completed','on_hold')),
  target_defence_date date,
  rubric_scores       jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists thesis_projects_student_idx on public.thesis_projects (student_index_no);
create index if not exists thesis_projects_student_uid_idx on public.thesis_projects (student_id);
create index if not exists thesis_projects_supervisor_idx on public.thesis_projects (supervisor_id);

create table if not exists public.thesis_milestones (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.thesis_projects(id) on delete cascade,
  stage_key         text not null,
  title             text not null,
  sort_order        int not null default 0,
  due_date          date,
  status            text not null default 'not_started'
                    check (status in ('not_started','submitted','under_review','revisions_requested','approved')),
  latest_version_no int not null default 0,
  updated_at        timestamptz not null default now(),
  unique (project_id, stage_key)
);

create index if not exists thesis_milestones_project_idx on public.thesis_milestones (project_id, sort_order);

create table if not exists public.thesis_submissions (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references public.thesis_projects(id) on delete cascade,
  milestone_id        uuid not null references public.thesis_milestones(id) on delete cascade,
  version_no          int not null default 1,
  uploaded_by         uuid references public.profiles(id) on delete set null,
  file_path           text not null,
  file_name           text not null,
  file_size           bigint not null default 0,
  mime_type           text not null default '',
  student_note        text not null default '',
  review_status       text not null default 'pending'
                      check (review_status in ('pending','under_review','revisions_requested','approved')),
  supervisor_feedback text not null default '',
  reviewed_file_path  text,
  reviewed_file_name  text,
  annotations         jsonb not null default '[]'::jsonb,
  submitted_at        timestamptz not null default now(),
  reviewed_at         timestamptz
);

create index if not exists thesis_submissions_project_idx on public.thesis_submissions (project_id, submitted_at desc);
create index if not exists thesis_submissions_milestone_idx on public.thesis_submissions (milestone_id, version_no desc);

create table if not exists public.thesis_meetings (
  id                      uuid primary key default gen_random_uuid(),
  project_id              uuid not null references public.thesis_projects(id) on delete cascade,
  meeting_date            timestamptz not null default now(),
  mode                    text not null default 'in_person' check (mode in ('in_person','online','phone')),
  summary                 text not null default '',
  action_items            jsonb not null default '[]'::jsonb,
  next_meeting_date       date,
  student_acknowledged_at timestamptz,
  created_by              uuid references public.profiles(id) on delete set null,
  created_at              timestamptz not null default now()
);

create index if not exists thesis_meetings_project_idx on public.thesis_meetings (project_id, meeting_date desc);

create table if not exists public.thesis_messages (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.thesis_projects(id) on delete cascade,
  milestone_id uuid references public.thesis_milestones(id) on delete set null,
  sender_id    uuid references public.profiles(id) on delete set null,
  sender_role  text not null default 'student' check (sender_role in ('student','lecturer')),
  sender_name  text not null default '',
  body         text not null,
  created_at   timestamptz not null default now()
);

create index if not exists thesis_messages_project_idx on public.thesis_messages (project_id, created_at asc);

-- 3. Authorization Helpers & Notification Dispatcher
create or replace function public.is_thesis_participant(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.thesis_projects tp
     where tp.id = p_project
       and (
         public.is_lecturer()
         or tp.student_id = auth.uid()
         or (
           tp.student_index_no <> ''
           and tp.student_index_no = (select p.index_no from public.profiles p where p.id = auth.uid())
         )
       )
  );
$$;

create or replace function public.thesis_notify(
  p_user_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_link text
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user_id is null then return; end if;
  if to_regclass('public.notifications') is null then return; end if;
  insert into public.notifications (user_id, course_id, kind, title, body, link)
  values (
    p_user_id,
    null,
    coalesce(nullif(p_kind, ''), 'info'),
    left(coalesce(p_title, 'Thesis Update'), 180),
    left(coalesce(p_body, ''), 400),
    left(coalesce(p_link, '/thesis'), 200)
  );
end;
$$;

-- 4. Enable Row-Level Security on All Thesis Tables
alter table public.thesis_projects    enable row level security;
alter table public.thesis_milestones  enable row level security;
alter table public.thesis_submissions enable row level security;
alter table public.thesis_meetings    enable row level security;
alter table public.thesis_messages    enable row level security;

-- Projects
drop policy if exists "thesis_projects_select" on public.thesis_projects;
create policy "thesis_projects_select" on public.thesis_projects for select to authenticated
  using (public.is_thesis_participant(id));

drop policy if exists "thesis_projects_lecturer_all" on public.thesis_projects;
create policy "thesis_projects_lecturer_all" on public.thesis_projects for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- Milestones
drop policy if exists "thesis_milestones_select" on public.thesis_milestones;
create policy "thesis_milestones_select" on public.thesis_milestones for select to authenticated
  using (public.is_thesis_participant(project_id));

drop policy if exists "thesis_milestones_lecturer_all" on public.thesis_milestones;
create policy "thesis_milestones_lecturer_all" on public.thesis_milestones for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- Submissions
drop policy if exists "thesis_submissions_select" on public.thesis_submissions;
create policy "thesis_submissions_select" on public.thesis_submissions for select to authenticated
  using (public.is_thesis_participant(project_id));

drop policy if exists "thesis_submissions_lecturer_all" on public.thesis_submissions;
create policy "thesis_submissions_lecturer_all" on public.thesis_submissions for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- Meetings
drop policy if exists "thesis_meetings_select" on public.thesis_meetings;
create policy "thesis_meetings_select" on public.thesis_meetings for select to authenticated
  using (public.is_thesis_participant(project_id));

drop policy if exists "thesis_meetings_lecturer_all" on public.thesis_meetings;
create policy "thesis_meetings_lecturer_all" on public.thesis_meetings for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- Messages
drop policy if exists "thesis_messages_select" on public.thesis_messages;
create policy "thesis_messages_select" on public.thesis_messages for select to authenticated
  using (public.is_thesis_participant(project_id));

drop policy if exists "thesis_messages_lecturer_all" on public.thesis_messages;
create policy "thesis_messages_lecturer_all" on public.thesis_messages for all to authenticated
  using (public.is_lecturer()) with check (public.is_lecturer());

-- 5. Private Storage Policies for bucket 'theses'
-- Path format: <project_id>/<milestone_id>/<uploader_uid_or_review>/<file>
drop policy if exists "theses_read" on storage.objects;
create policy "theses_read" on storage.objects for select to authenticated
  using (
    bucket_id = 'theses'
    and (
      public.is_lecturer()
      or public.is_thesis_participant(public.try_uuid((storage.foldername(name))[1]))
    )
  );

drop policy if exists "theses_upload" on storage.objects;
create policy "theses_upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'theses'
    and (
      public.is_lecturer()
      or (
        (storage.foldername(name))[3] = auth.uid()::text
        and public.is_thesis_participant(public.try_uuid((storage.foldername(name))[1]))
      )
    )
  );

drop policy if exists "theses_delete" on storage.objects;
create policy "theses_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'theses' and public.is_lecturer());

-- 6. Secure RPCs (Enforce Ownership + Auto-Notify via public.notifications)

-- 6a. Lecturer creates a new supervisee & milestone pipeline (also adds student to roster so they can activate!)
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
  v_student_uid uuid;
  v_proj_id uuid;
  v_m jsonb;
  v_i int := 0;
begin
  perform public.require_lecturer();
  if v_idx = '' then raise exception 'Student index number is required.'; end if;
  if v_name = '' then v_name := v_idx; end if;

  -- Ensure supervisee exists in roster so they can activate an account even if not in any course
  insert into public.roster (index_no, full_name)
  values (v_idx, v_name)
  on conflict (index_no) do nothing;

  select id, coalesce(nullif(full_name, ''), v_name)
    into v_student_uid, v_name
    from public.profiles
   where index_no = v_idx
   limit 1;

  insert into public.thesis_projects (
    supervisor_id, student_index_no, student_id, student_name,
    programme, degree_level, academic_year, title, research_area, target_defence_date
  ) values (
    auth.uid(), v_idx, v_student_uid, v_name,
    trim(coalesce(p_programme, '')),
    case when p_degree_level in ('HND','BSc','BBA','MSc','MBA','MPhil','PhD') then p_degree_level else 'BSc' end,
    trim(coalesce(p_academic_year, '')),
    coalesce(nullif(trim(coalesce(p_title, '')), ''), 'Untitled Research Topic'),
    trim(coalesce(p_research_area, '')),
    p_target_defence_date
  ) returning id into v_proj_id;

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

  if v_student_uid is not null then
    perform public.thesis_notify(
      v_student_uid,
      'thesis',
      'Thesis Supervision Workspace Ready',
      'Your supervisor added you to the Thesis Portal: ' || coalesce(nullif(trim(p_title), ''), 'Research Supervision'),
      '/thesis?project=' || v_proj_id::text
    );
  end if;

  return v_proj_id;
end;
$$;

-- 6b. Auto-link student_id when supervisee opens their portal after activating account
create or replace function public.claim_my_thesis_projects() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_idx text;
  v_name text;
  v_count int;
begin
  select index_no, full_name into v_idx, v_name from public.profiles where id = auth.uid();
  if v_idx is null or v_idx = '' then return 0; end if;
  update public.thesis_projects
     set student_id = auth.uid(),
         student_name = case when coalesce(v_name, '') <> '' then v_name else student_name end,
         updated_at = now()
   where student_index_no = v_idx
     and (student_id is null or student_id <> auth.uid());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 6c. Student (or lecturer) submits a new draft version for a milestone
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
  v_next_ver int;
  v_sub_id uuid;
  v_sup_id uuid;
begin
  if not public.is_thesis_participant(p_project_id) then
    raise exception 'You do not have permission to submit to this thesis workspace.';
  end if;
  select * into v_proj from public.thesis_projects where id = p_project_id;
  select * into v_mile from public.thesis_milestones where id = p_milestone_id and project_id = p_project_id;
  if v_mile.id is null then raise exception 'Thesis chapter/milestone not found.'; end if;

  select coalesce(max(version_no), 0) + 1
    into v_next_ver
    from public.thesis_submissions
   where milestone_id = p_milestone_id;

  insert into public.thesis_submissions (
    project_id, milestone_id, version_no, uploaded_by,
    file_path, file_name, file_size, mime_type, student_note, review_status
  ) values (
    p_project_id, p_milestone_id, v_next_ver, auth.uid(),
    p_file_path, left(trim(coalesce(p_file_name, 'draft.pdf')), 180),
    greatest(0, coalesce(p_file_size, 0)),
    left(coalesce(p_mime_type, ''), 120),
    left(trim(coalesce(p_student_note, '')), 2000),
    'pending'
  ) returning id into v_sub_id;

  update public.thesis_milestones
     set status = 'submitted',
         latest_version_no = v_next_ver,
         updated_at = now()
   where id = p_milestone_id;

  update public.thesis_projects set updated_at = now() where id = p_project_id;

  -- Notify supervisor(s)
  v_sup_id := v_proj.supervisor_id;
  if v_sup_id is not null and v_sup_id <> auth.uid() then
    perform public.thesis_notify(
      v_sup_id,
      'thesis',
      format('Thesis Draft v%s: %s — %s', v_next_ver, v_proj.student_name, v_mile.title),
      coalesce(nullif(trim(p_student_note), ''), 'Uploaded ' || p_file_name),
      '/teach/thesis?project=' || p_project_id::text
    );
  else
    perform public.thesis_notify(
      p.id,
      'thesis',
      format('Thesis Draft v%s: %s — %s', v_next_ver, v_proj.student_name, v_mile.title),
      coalesce(nullif(trim(p_student_note), ''), 'Uploaded ' || p_file_name),
      '/teach/thesis?project=' || p_project_id::text
    )
    from public.profiles p
    where p.role = 'lecturer' and p.id <> auth.uid();
  end if;

  return jsonb_build_object('id', v_sub_id, 'version_no', v_next_ver);
end;
$$;

-- 6d. Lecturer reviews a thesis submission (status + feedback + optional Track-Changes reviewed file)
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
  v_student_uid uuid;
  v_status text;
  v_label text;
begin
  perform public.require_lecturer();
  select * into v_sub from public.thesis_submissions where id = p_submission_id;
  if v_sub.id is null then raise exception 'Submission not found.'; end if;
  select * into v_proj from public.thesis_projects where id = v_sub.project_id;
  select * into v_mile from public.thesis_milestones where id = v_sub.milestone_id;

  v_status := case
    when p_review_status in ('pending','under_review','revisions_requested','approved') then p_review_status
    else 'under_review'
  end;

  update public.thesis_submissions
     set review_status = v_status,
         supervisor_feedback = left(coalesce(p_feedback, ''), 6000),
         reviewed_file_path = coalesce(nullif(p_reviewed_file_path, ''), reviewed_file_path),
         reviewed_file_name = coalesce(nullif(p_reviewed_file_name, ''), reviewed_file_name),
         reviewed_at = now()
   where id = p_submission_id;

  update public.thesis_milestones
     set status = case when v_status = 'pending' then 'submitted' else v_status end,
         updated_at = now()
   where id = v_sub.milestone_id;

  update public.thesis_projects set updated_at = now() where id = v_sub.project_id;

  v_student_uid := coalesce(
    v_proj.student_id,
    (select id from public.profiles where index_no = v_proj.student_index_no limit 1)
  );
  v_label := case v_status
    when 'approved' then 'Approved'
    when 'revisions_requested' then 'Revisions Requested'
    when 'under_review' then 'Under Review'
    else 'Updated'
  end;

  perform public.thesis_notify(
    v_student_uid,
    'thesis',
    format('Supervisor Review (%s): %s v%s', v_label, v_mile.title, v_sub.version_no),
    coalesce(nullif(left(trim(p_feedback), 240), ''), 'Your supervisor updated the review status of your chapter draft.'),
    '/thesis?project=' || v_proj.id::text
  );

  return true;
end;
$$;

-- 6e. Lecturer saves inline PDF/DOCX annotations & notifies student
create or replace function public.save_thesis_annotations(
  p_submission_id uuid,
  p_annotations jsonb
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_sub public.thesis_submissions%rowtype;
  v_proj public.thesis_projects%rowtype;
  v_mile public.thesis_milestones%rowtype;
  v_student_uid uuid;
  v_cnt int := jsonb_array_length(coalesce(p_annotations, '[]'::jsonb));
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

  v_student_uid := coalesce(
    v_proj.student_id,
    (select id from public.profiles where index_no = v_proj.student_index_no limit 1)
  );

  perform public.thesis_notify(
    v_student_uid,
    'thesis',
    format('Inline Comments (%s): %s v%s', v_cnt, v_mile.title, v_sub.version_no),
    format('Your supervisor saved %s inline annotation%s on your draft. Open the Thesis Portal to view them on the page.', v_cnt, case when v_cnt = 1 then '' else 's' end),
    '/thesis?project=' || v_proj.id::text
  );

  return true;
end;
$$;

-- 6f. Student replies to a specific inline annotation pin (or marks addressed)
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

  select coalesce(
    jsonb_agg(
      case
        when (el->>'id') = p_annotation_id then
          el || jsonb_build_object(
            'studentReply', v_reply_clean,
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
      format('Comment Reply: %s (%s v%s)', v_proj.student_name, v_mile.title, v_sub.version_no),
      coalesce(nullif(v_reply_clean, ''), 'Student marked an inline comment as addressed.'),
      '/teach/thesis?project=' || v_proj.id::text
    );
  end if;

  return v_updated;
end;
$$;

-- 6g. Log a supervision meeting & notify student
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
  v_student_uid uuid;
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

  v_student_uid := coalesce(
    v_proj.student_id,
    (select id from public.profiles where index_no = v_proj.student_index_no limit 1)
  );
  perform public.thesis_notify(
    v_student_uid,
    'thesis',
    'New Supervision Meeting Log',
    coalesce(nullif(left(trim(p_summary), 200), ''), 'Your supervisor logged meeting notes and action items. Please review and acknowledge.'),
    '/thesis?project=' || p_project_id::text
  );

  return v_id;
end;
$$;

-- 6h. Student acknowledges supervision meeting minutes
create or replace function public.acknowledge_thesis_meeting(p_meeting_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_m public.thesis_meetings%rowtype;
begin
  select * into v_m from public.thesis_meetings where id = p_meeting_id;
  if v_m.id is null then raise exception 'Meeting record not found.'; end if;
  if not public.is_thesis_participant(v_m.project_id) then raise exception 'Permission denied.'; end if;
  update public.thesis_meetings
     set student_acknowledged_at = coalesce(student_acknowledged_at, now())
   where id = p_meeting_id;
  return true;
end;
$$;

-- 6i. Post a supervision message (student <-> supervisor) with instant notification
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
  v_target_uid uuid;
begin
  if v_clean = '' then raise exception 'Message cannot be empty.'; end if;
  if not public.is_thesis_participant(p_project_id) then raise exception 'Permission denied.'; end if;
  select * into v_proj from public.thesis_projects where id = p_project_id;
  select * into v_sender from public.profiles where id = auth.uid();

  insert into public.thesis_messages (
    project_id, milestone_id, sender_id, sender_role, sender_name, body
  ) values (
    p_project_id,
    p_milestone_id,
    auth.uid(),
    case when public.is_lecturer() then 'lecturer' else 'student' end,
    coalesce(nullif(v_sender.full_name, ''), case when public.is_lecturer() then 'Supervisor' else v_proj.student_name end),
    v_clean
  ) returning id into v_msg_id;

  update public.thesis_projects set updated_at = now() where id = p_project_id;

  if public.is_lecturer() then
    v_target_uid := coalesce(
      v_proj.student_id,
      (select id from public.profiles where index_no = v_proj.student_index_no limit 1)
    );
    perform public.thesis_notify(
      v_target_uid,
      'thesis',
      'Supervisor Message: ' || left(v_proj.title, 70),
      left(v_clean, 240),
      '/thesis?project=' || p_project_id::text
    );
  else
    if v_proj.supervisor_id is not null and v_proj.supervisor_id <> auth.uid() then
      perform public.thesis_notify(
        v_proj.supervisor_id,
        'thesis',
        'Thesis Message from ' || v_proj.student_name,
        left(v_clean, 240),
        '/teach/thesis?project=' || p_project_id::text
      );
    else
      perform public.thesis_notify(
        p.id,
        'thesis',
        'Thesis Message from ' || v_proj.student_name,
        left(v_clean, 240),
        '/teach/thesis?project=' || p_project_id::text
      )
      from public.profiles p
      where p.role = 'lecturer' and p.id <> auth.uid();
    end if;
  end if;

  return v_msg_id;
end;
$$;

-- 7. Tighten execute grants on all new RPCs
do $$
declare f text;
begin
  foreach f in array array[
    'is_thesis_participant(uuid)',
    'create_thesis_project(text, text, text, text, text, text, text, date, jsonb)',
    'claim_my_thesis_projects()',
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
`;


// Assignment Submission Withdraw & Lecturer Reset SQL
export const SUBMISSION_RESET_SQL = `-- =====================================================================
-- PSCM E-Class — Assignment Submission Withdraw & Lecturer Reset
-- Safe to run multiple times (idempotent).
-- Paste into Supabase -> SQL Editor -> New Query -> Run.
-- =====================================================================

-- 1. Allow students to delete their OWN uploaded file in storage ONLY while can_submit() is true
drop policy if exists "submissions student withdraw" on storage.objects;
create policy "submissions student withdraw" on storage.objects for delete to authenticated
  using (
    bucket_id = 'submissions'
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.can_submit(public.try_uuid((storage.foldername(name))[1]))
  );

-- 2. Student self-withdraw before deadline (blocked once deadline passes or work is marked)
create or replace function public.withdraw_my_submission(p_assignment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sub public.submissions%rowtype;
begin
  if not public.can_submit(p_assignment) then
    raise exception 'This assignment is closed or has already been marked, so your submission can no longer be withdrawn.';
  end if;

  select * into v_sub
    from public.submissions
   where assignment_id = p_assignment
     and student_id = auth.uid()
   limit 1;

  if v_sub.id is null then
    raise exception 'No submission found to withdraw.';
  end if;

  if v_sub.marks is not null then
    raise exception 'Your submission has already been marked and cannot be withdrawn.';
  end if;

  delete from public.submissions
   where id = v_sub.id
     and student_id = auth.uid()
     and marks is null;

  return jsonb_build_object(
    'deleted', true,
    'file_path', coalesce(v_sub.file_path, ''),
    'file_name', coalesce(v_sub.file_name, '')
  );
end;
$$;

-- 3. Lecturer deletes/resets a student submission to allow resubmission (with audit log + student notification)
create or replace function public.lecturer_delete_submission(
  p_submission uuid,
  p_reason text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sub public.submissions%rowtype;
  v_assign public.assignments%rowtype;
  v_student public.profiles%rowtype;
  v_reason text := left(trim(coalesce(p_reason, '')), 400);
begin
  perform public.require_lecturer();

  select * into v_sub from public.submissions where id = p_submission;
  if v_sub.id is null then
    raise exception 'Submission not found.';
  end if;

  select * into v_assign from public.assignments where id = v_sub.assignment_id;
  select * into v_student from public.profiles where id = v_sub.student_id;

  delete from public.submissions where id = v_sub.id;

  -- Log to course audit trail if available
  begin
    perform public.log_course_audit(
      v_assign.course_id,
      'submission_reset',
      format(
        'Reset submission for %s (%s) on "%s"%s',
        coalesce(nullif(v_student.full_name, ''), 'Student'),
        coalesce(v_student.index_no, ''),
        coalesce(v_assign.title, 'Assignment'),
        case when v_reason <> '' then ' — ' || v_reason else '' end
      ),
      jsonb_build_object(
        'assignment_id', v_sub.assignment_id,
        'student_id', v_sub.student_id,
        'index_no', coalesce(v_student.index_no, ''),
        'had_marks', v_sub.marks is not null,
        'reason', v_reason
      )
    );
  exception when undefined_function then
    null;
  end;

  -- Notify student immediately in NotificationBell
  if v_sub.student_id is not null and to_regclass('public.notifications') is not null then
    insert into public.notifications (user_id, course_id, kind, title, body, link)
    values (
      v_sub.student_id,
      v_assign.course_id,
      'assignment',
      left('Submission Reset — Please Resubmit: ' || coalesce(v_assign.title, 'Assignment'), 180),
      coalesce(
        nullif(v_reason, ''),
        'Your lecturer cleared your earlier submission so you can upload a corrected file before the deadline.'
      ),
      '/course/' || v_assign.course_id::text
    );
  end if;

  return jsonb_build_object(
    'deleted', true,
    'file_path', coalesce(v_sub.file_path, ''),
    'file_name', coalesce(v_sub.file_name, ''),
    'student_name', coalesce(v_student.full_name, '')
  );
end;
$$;

revoke execute on function public.withdraw_my_submission(uuid) from public, anon;
grant  execute on function public.withdraw_my_submission(uuid) to authenticated;

revoke execute on function public.lecturer_delete_submission(uuid, text) from public, anon;
grant  execute on function public.lecturer_delete_submission(uuid, text) to authenticated;
`;

export const THESIS_GROUP_SQL = `-- ============================================================================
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
end $$;`;

export const WORLDCLASS_SUITE_SQL = `-- ============================================================================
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
grant  execute on function public.verify_skills_transcript(text) to anon, authenticated;`;

export const NEXTGEN_11_SQL = `-- ============================================================================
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
`;
