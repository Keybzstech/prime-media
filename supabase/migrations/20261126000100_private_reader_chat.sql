-- THE PRIME MEDIA — private reader-to-newsroom messaging
-- Readers are authenticated with Supabase anonymous sessions. Each session can
-- access only its own conversation; admin/editor accounts can access the inbox.

begin;

create table if not exists public.newsroom_chat_conversations (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references auth.users(id) on delete cascade,
  reader_name text not null check (char_length(btrim(reader_name)) between 2 and 80),
  subject text not null default 'Message to the newsroom'
    check (char_length(btrim(subject)) between 2 and 140),
  status text not null default 'open' check (status in ('open', 'closed')),
  assigned_to uuid references auth.users(id) on delete set null,
  last_message_at timestamptz not null default now(),
  last_message_role text not null default 'reader'
    check (last_message_role in ('reader', 'staff')),
  last_read_at_reader timestamptz,
  last_read_at_staff timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.newsroom_chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.newsroom_chat_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_role text not null default 'reader' check (sender_role in ('reader', 'staff')),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists newsroom_chat_conversations_reader_recent_idx
  on public.newsroom_chat_conversations (reader_id, last_message_at desc);
create index if not exists newsroom_chat_conversations_inbox_recent_idx
  on public.newsroom_chat_conversations (status, last_message_at desc);
create index if not exists newsroom_chat_messages_conversation_recent_idx
  on public.newsroom_chat_messages (conversation_id, created_at asc);
create index if not exists newsroom_chat_messages_sender_recent_idx
  on public.newsroom_chat_messages (sender_id, created_at desc);

-- A reader has at most one open thread. Closed threads remain available as history.
create unique index if not exists newsroom_chat_one_open_conversation_per_reader_idx
  on public.newsroom_chat_conversations (reader_id)
  where status = 'open';

create or replace function public.is_newsroom_chat_staff()
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
  select
    coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'editor')
    );
$$;

create or replace function public.newsroom_chat_is_staff()
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
  select public.is_newsroom_chat_staff();
$$;

create or replace function public.newsroom_chat_guard_message()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
declare
  recent_message_count integer;
begin
  if auth.uid() is null or new.sender_id <> auth.uid() then
    raise exception 'A valid signed-in sender is required.' using errcode = '42501';
  end if;

  new.body := btrim(new.body);
  if char_length(new.body) < 1 or char_length(new.body) > 4000 then
    raise exception 'Messages must contain between 1 and 4000 characters.' using errcode = '22023';
  end if;

  -- Serialize sends per sender before checking the rolling rate limit.
  perform pg_advisory_xact_lock(hashtext(new.sender_id::text));
  select count(*)::integer
    into recent_message_count
  from public.newsroom_chat_messages m
  where m.sender_id = new.sender_id
    and m.created_at > now() - interval '1 minute';

  if recent_message_count >= 20 then
    raise exception 'Please wait before sending more messages.' using errcode = 'P0001';
  end if;

  new.sender_role := case
    when public.is_newsroom_chat_staff() then 'staff'
    else 'reader'
  end;

  return new;
end;
$$;

create or replace function public.newsroom_chat_after_message()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
begin
  update public.newsroom_chat_conversations c
  set
    last_message_at = new.created_at,
    last_message_role = new.sender_role,
    last_read_at_reader = case
      when new.sender_role = 'reader' then new.created_at
      else c.last_read_at_reader
    end,
    last_read_at_staff = case
      when new.sender_role = 'staff' then new.created_at
      else c.last_read_at_staff
    end,
    updated_at = now()
  where c.id = new.conversation_id;

  return new;
end;
$$;

create or replace function public.newsroom_chat_mark_read(p_conversation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
declare
  affected integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in before opening a private conversation.' using errcode = '42501';
  end if;

  if public.is_newsroom_chat_staff() then
    update public.newsroom_chat_conversations
    set last_read_at_staff = now(), updated_at = now()
    where id = p_conversation_id;
  else
    update public.newsroom_chat_conversations
    set last_read_at_reader = now(), updated_at = now()
    where id = p_conversation_id
      and reader_id = auth.uid();
  end if;

  get diagnostics affected = row_count;
  if affected = 0 then
    raise exception 'Conversation not found or access denied.' using errcode = '42501';
  end if;

  return true;
end;
$$;

create or replace function public.newsroom_chat_set_status(
  p_conversation_id uuid,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
declare
  affected integer;
begin
  if not public.is_newsroom_chat_staff() then
    raise exception 'Administrator or editor access is required.' using errcode = '42501';
  end if;

  if p_status is null or p_status not in ('open', 'closed') then
    raise exception 'Status must be open or closed.' using errcode = '22023';
  end if;

  update public.newsroom_chat_conversations
  set status = p_status, updated_at = now()
  where id = p_conversation_id;

  get diagnostics affected = row_count;
  if affected = 0 then
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

-- Remove direct UPDATE/DELETE paths. Conversation status and read receipts are
-- changed only through the narrowly scoped security-definer RPCs above.
revoke all on public.newsroom_chat_conversations from anon, authenticated;
revoke all on public.newsroom_chat_messages from anon, authenticated;
grant select on public.newsroom_chat_conversations to authenticated;
grant insert (reader_id, reader_name, subject)
  on public.newsroom_chat_conversations to authenticated;
grant select on public.newsroom_chat_messages to authenticated;
grant insert (conversation_id, sender_id, body)
  on public.newsroom_chat_messages to authenticated;

alter table public.newsroom_chat_conversations enable row level security;
alter table public.newsroom_chat_messages enable row level security;
-- Full row images allow realtime clients to refresh status and read-receipt fields.
alter table public.newsroom_chat_conversations replica identity full;

drop policy if exists newsroom_chat_conversations_select_private
  on public.newsroom_chat_conversations;
create policy newsroom_chat_conversations_select_private
  on public.newsroom_chat_conversations
  for select to authenticated
  using (reader_id = auth.uid() or public.is_newsroom_chat_staff());

drop policy if exists newsroom_chat_conversations_insert_reader
  on public.newsroom_chat_conversations;
create policy newsroom_chat_conversations_insert_reader
  on public.newsroom_chat_conversations
  for insert to authenticated
  with check (
    reader_id = auth.uid()
    and not public.is_newsroom_chat_staff()
    and char_length(btrim(reader_name)) between 2 and 80
  );

drop policy if exists newsroom_chat_messages_select_private
  on public.newsroom_chat_messages;
create policy newsroom_chat_messages_select_private
  on public.newsroom_chat_messages
  for select to authenticated
  using (
    public.is_newsroom_chat_staff()
    or exists (
      select 1
      from public.newsroom_chat_conversations c
      where c.id = conversation_id
        and c.reader_id = auth.uid()
    )
  );

drop policy if exists newsroom_chat_messages_insert_private
  on public.newsroom_chat_messages;
create policy newsroom_chat_messages_insert_private
  on public.newsroom_chat_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (
      public.is_newsroom_chat_staff()
      or exists (
        select 1
        from public.newsroom_chat_conversations c
        where c.id = conversation_id
          and c.reader_id = auth.uid()
          and c.status = 'open'
      )
    )
  );

revoke all on function public.is_newsroom_chat_staff() from public, anon;
revoke all on function public.newsroom_chat_is_staff() from public, anon;
revoke all on function public.newsroom_chat_guard_message() from public, anon, authenticated;
revoke all on function public.newsroom_chat_after_message() from public, anon, authenticated;
revoke all on function public.newsroom_chat_mark_read(uuid) from public, anon;
revoke all on function public.newsroom_chat_set_status(uuid, text) from public, anon;
grant execute on function public.is_newsroom_chat_staff() to authenticated;
grant execute on function public.newsroom_chat_is_staff() to authenticated;
grant execute on function public.newsroom_chat_mark_read(uuid) to authenticated;
grant execute on function public.newsroom_chat_set_status(uuid, text) to authenticated;

-- Sender identity and conversation timestamps are assigned by the database,
-- not trusted from browser-supplied sender_role values.
drop trigger if exists newsroom_chat_messages_guard
  on public.newsroom_chat_messages;
create trigger newsroom_chat_messages_guard
  before insert on public.newsroom_chat_messages
  for each row execute function public.newsroom_chat_guard_message();

drop trigger if exists newsroom_chat_messages_after_insert
  on public.newsroom_chat_messages;
create trigger newsroom_chat_messages_after_insert
  after insert on public.newsroom_chat_messages
  for each row execute function public.newsroom_chat_after_message();

-- Enable row-level realtime delivery if the standard Supabase publication exists.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'newsroom_chat_conversations'
    ) then
      execute 'alter publication supabase_realtime add table public.newsroom_chat_conversations';
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'newsroom_chat_messages'
    ) then
      execute 'alter publication supabase_realtime add table public.newsroom_chat_messages';
    end if;
  end if;
end;
$$;

commit;
