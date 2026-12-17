-- Prime Media Stage 10: durable editorial claim reviews and append-only decision audit.
-- Additive only. This does not approve, authorize, schedule or publish articles.
begin;

create table if not exists public.newsroom_editorial_claim_reviews (
  id uuid primary key default gen_random_uuid(),
  article_id text not null,
  claim_id text not null,
  claim_text text not null check (length(btrim(claim_text)) between 1 and 12000),
  status text not null default 'unresolved'
    check (status in ('verified','disputed','unresolved')),
  evidence_matches jsonb not null default '[]'::jsonb
    check (jsonb_typeof(evidence_matches) = 'array'),
  updated_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (article_id, claim_id)
);

create table if not exists public.newsroom_editorial_claim_review_audit (
  id uuid primary key default gen_random_uuid(),
  article_id text not null,
  claim_id text not null,
  claim_text text not null,
  new_status text not null check (new_status in ('verified','disputed','unresolved')),
  evidence_matches jsonb not null default '[]'::jsonb
    check (jsonb_typeof(evidence_matches) = 'array'),
  changed_by uuid not null references auth.users(id) on delete restrict,
  changed_at timestamptz not null default now()
);

create index if not exists newsroom_claim_reviews_article_idx
  on public.newsroom_editorial_claim_reviews(article_id, updated_at desc);
create index if not exists newsroom_claim_audit_article_idx
  on public.newsroom_editorial_claim_review_audit(article_id, changed_at desc);

create or replace function public.set_newsroom_claim_review_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

drop trigger if exists newsroom_claim_review_updated_at
  on public.newsroom_editorial_claim_reviews;
create trigger newsroom_claim_review_updated_at
before update on public.newsroom_editorial_claim_reviews
for each row execute function public.set_newsroom_claim_review_updated_at();

alter table public.newsroom_editorial_claim_reviews enable row level security;
alter table public.newsroom_editorial_claim_review_audit enable row level security;

revoke all on public.newsroom_editorial_claim_reviews from anon, authenticated;
revoke all on public.newsroom_editorial_claim_review_audit from anon, authenticated;
grant select, insert, update on public.newsroom_editorial_claim_reviews to authenticated;
grant select, insert on public.newsroom_editorial_claim_review_audit to authenticated;

drop policy if exists newsroom_claim_reviews_staff_select
  on public.newsroom_editorial_claim_reviews;
create policy newsroom_claim_reviews_staff_select
on public.newsroom_editorial_claim_reviews
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = (select auth.uid())
    and p.role in ('admin','subadmin')
));

drop policy if exists newsroom_claim_reviews_staff_insert
  on public.newsroom_editorial_claim_reviews;
create policy newsroom_claim_reviews_staff_insert
on public.newsroom_editorial_claim_reviews
for insert to authenticated
with check (
  updated_by = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.role in ('admin','subadmin')
  )
);

drop policy if exists newsroom_claim_reviews_staff_update
  on public.newsroom_editorial_claim_reviews;
create policy newsroom_claim_reviews_staff_update
on public.newsroom_editorial_claim_reviews
for update to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = (select auth.uid())
    and p.role in ('admin','subadmin')
))
with check (
  updated_by = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.role in ('admin','subadmin')
  )
);

drop policy if exists newsroom_claim_audit_staff_select
  on public.newsroom_editorial_claim_review_audit;
create policy newsroom_claim_audit_staff_select
on public.newsroom_editorial_claim_review_audit
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = (select auth.uid())
    and p.role in ('admin','subadmin')
));

drop policy if exists newsroom_claim_audit_staff_insert
  on public.newsroom_editorial_claim_review_audit;
create policy newsroom_claim_audit_staff_insert
on public.newsroom_editorial_claim_review_audit
for insert to authenticated
with check (
  changed_by = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.role in ('admin','subadmin')
  )
);

comment on table public.newsroom_editorial_claim_reviews is
  'Persistent editorial claim screening decisions. Status is an editorial annotation only and never constitutes publication approval.';
comment on table public.newsroom_editorial_claim_review_audit is
  'Append-only client-visible editorial decision history. No authenticated update or delete grants or policies are provided.';

notify pgrst, 'reload schema';
commit;
