-- =====================================================================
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
