-- 007: optional rubric scoring of written answers (Edu: assignment-ai task "rubric_score").
-- Students' own writing goes to Groq only (AI-4), on every plan, so the route is Groq for free, basic and pro.
-- Price: 1 credit per batch of 15 answers. The working is in docs/RUBRIC_SCORING_PRICE.md; change the number on the Control
-- price page (no SQL) if the Groq rates or the rupee value of a credit change.
insert into public.ai_tasks (task, label, credits, unit_note, sort) values
  ('asg_rubric', 'Rubric marks for student answers', 1, 'per batch of 15 answers', 35)
on conflict (task) do nothing;
insert into public.ai_routes (task, tier, steps) values
  ('asg_rubric', 'free', '[{"provider":"groq"}]'::jsonb),
  ('asg_rubric', 'basic', '[{"provider":"groq"}]'::jsonb),
  ('asg_rubric', 'pro', '[{"provider":"groq"}]'::jsonb)
on conflict (task, tier) do nothing;
