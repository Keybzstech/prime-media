-- Allow short but non-empty reader message subjects.
-- Run after 20261126000100_private_reader_chat.sql.
alter table public.newsroom_chat_conversations
  drop constraint if exists newsroom_chat_conversations_subject_check;

alter table public.newsroom_chat_conversations
  add constraint newsroom_chat_conversations_subject_check
  check (char_length(btrim(subject)) between 1 and 140);
