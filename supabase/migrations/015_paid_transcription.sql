-- EduLoom
-- Migration 015: record paid transcription in the AI usage meter. "Paid transcription" is used only
-- when the teacher asks for it; logging it lets the teacher see how many minutes were sent.
-- Safe to run again.

alter table public.ai_usage drop constraint if exists ai_usage_provider_check;
alter table public.ai_usage add constraint ai_usage_provider_check
  check (provider in ('gemini', 'groq', 'cache', 'paid'));
