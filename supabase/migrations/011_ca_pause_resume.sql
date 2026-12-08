-- The Teaching Studio – HITK Pilot Edition
-- Migration 011: Resume continues the countdown from where it stopped (3.15 state table: "Paused →
-- Resume (timer continues from where it stopped)"). Safe to run more than once.
--
-- Before this, resuming restarted the question's full time on the server, so students' phones showed
-- more time than the projector. Now pausing records the moment; resuming moves the question's end (and
-- its opening time, used for response times) later by exactly the length of the pause.

alter table public.ca_sessions add column if not exists paused_at timestamptz;

create or replace function public.ca_session_timing()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_qid uuid;
  v_time integer;
  v_pause interval;
begin
  if new.state = 'paused' and old.state = 'question_open' then
    new.paused_at := now();
  elsif new.state = 'question_open' and old.state = 'paused'
        and new.current_question_index is not distinct from old.current_question_index
        and old.paused_at is not null and old.question_ends_at is not null then
    -- Resume: the same question, with the time it had left
    v_pause := now() - old.paused_at;
    new.question_ends_at := old.question_ends_at + v_pause;
    new.question_opened_at := old.question_opened_at + v_pause;
    new.paused_at := null;
  elsif new.state = 'question_open'
     and (old.state is distinct from 'question_open'
          or new.current_question_index is distinct from old.current_question_index) then
    v_qid := new.question_ids[new.current_question_index + 1];
    select time_sec into v_time from public.questions where id = v_qid;
    new.question_opened_at := now();
    new.question_ends_at := now() + make_interval(secs => coalesce(v_time, new.default_time_sec));
    new.paused_at := null;
  elsif new.state = 'question_closed' and old.state = 'question_open' then
    new.question_ends_at := least(coalesce(new.question_ends_at, now()), now());
  end if;
  if new.state in ('lecture_running', 'waiting_room', 'question_open') and new.started_at is null then
    new.started_at := now();
  end if;
  if new.state in ('completed', 'cancelled') and new.ended_at is null then
    new.ended_at := now();
  end if;
  return new;
end;
$$;
