-- Decided 2026-12-22: students use no AI in Wingfold Edu and hold no AI credits. "Ask my course", AI practice questions and the practice-credit
-- wallet are removed from the app; this closes the database side too, so nothing can call them any more.
-- Practice from the teacher's own question bank (practice_start_bank, practice_start_adaptive, practice_submit ...) is unchanged.
do $$
declare f text;
begin
  foreach f in array array[
    'ask_today()', 'ask_my_student(uuid)', 'ask_course_status(uuid)', 'ask_course_settings_save(uuid, boolean, timestamptz)', 'ask_course_context(uuid, text)',
    'ask_finish(uuid, text, integer, text, text, integer, integer)', 'ask_top_questions(uuid, integer)',
    'wallet_balance()', 'wallet_packs()', 'wallet_order_create(text)', 'wallet_my_orders()',
    'practice_gen_context(uuid, uuid[], integer)', 'practice_gen_save(uuid, uuid[], jsonb, text, text, integer, integer)'
  ] loop
    if to_regprocedure('public.' || f) is not null then
      execute format('revoke all on function public.%s from public, anon, authenticated', f);
    end if;
  end loop;
end $$;
