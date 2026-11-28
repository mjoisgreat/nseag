-- NSE AG database schema for Supabase.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.

-- ---------- tables ----------
create table if not exists public.consents (
  user_id      uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  consented_at timestamptz not null default now()
);

create table if not exists public.proposals (
  id            uuid primary key default gen_random_uuid(),
  author        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nick          text not null default '' check (char_length(nick) <= 24),
  kind          text not null default 'Motion'
                check (kind in ('Motion', 'Amendment', 'Point of Order', 'Very Serious Proposal')),
  title         text not null check (char_length(title) between 3 and 80),
  body          text not null default '' check (char_length(body) <= 400),
  created_at    timestamptz not null default now(),
  for_count     int not null default 0,
  against_count int not null default 0,
  abstain_count int not null default 0
);

create table if not exists public.votes (
  voter       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  proposal_id uuid not null references public.proposals(id) on delete cascade,
  choice      text not null check (choice in ('for', 'against', 'abstain')),
  created_at  timestamptz not null default now(),
  primary key (voter, proposal_id)
);

-- ---------- API access (explicit, so it works even if automatic grants are off) ----------
grant usage on schema public to anon, authenticated;
grant select on public.proposals to anon, authenticated;
grant insert, delete on public.proposals to authenticated;
grant select, insert, update, delete on public.votes to authenticated;
grant select, insert, update, delete on public.consents to authenticated;
revoke update on public.proposals from anon, authenticated;
revoke all on public.votes, public.consents from anon;

-- ---------- row level security ----------
alter table public.consents  enable row level security;
alter table public.proposals enable row level security;
alter table public.votes     enable row level security;

-- consents: each person sees and manages only their own
create policy "consents_select_own" on public.consents for select to authenticated using (user_id = auth.uid());
create policy "consents_insert_own" on public.consents for insert to authenticated with check (user_id = auth.uid());
create policy "consents_update_own" on public.consents for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "consents_delete_own" on public.consents for delete to authenticated using (user_id = auth.uid());

-- proposals: everyone reads; only consenting people create; only the author deletes; nobody updates from the client
create policy "proposals_select_all" on public.proposals for select to anon, authenticated using (true);
create policy "proposals_insert_own" on public.proposals for insert to authenticated
  with check (author = auth.uid() and exists (select 1 from public.consents c where c.user_id = auth.uid()));
create policy "proposals_delete_own" on public.proposals for delete to authenticated using (author = auth.uid());

-- votes: private ballots. Each person sees and changes only their own; totals are public via the counters.
create policy "votes_select_own" on public.votes for select to authenticated using (voter = auth.uid());
create policy "votes_insert_own" on public.votes for insert to authenticated
  with check (voter = auth.uid() and exists (select 1 from public.consents c where c.user_id = auth.uid()));
create policy "votes_update_own" on public.votes for update to authenticated using (voter = auth.uid()) with check (voter = auth.uid());
create policy "votes_delete_own" on public.votes for delete to authenticated using (voter = auth.uid());

-- ---------- vote counters (kept by the database, not the browser) ----------
create or replace function public.bump_vote_counts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update public.proposals set
      for_count     = greatest(0, for_count     - (old.choice = 'for')::int),
      against_count = greatest(0, against_count - (old.choice = 'against')::int),
      abstain_count = greatest(0, abstain_count - (old.choice = 'abstain')::int)
    where id = old.proposal_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    update public.proposals set
      for_count     = for_count     + (new.choice = 'for')::int,
      against_count = against_count + (new.choice = 'against')::int,
      abstain_count = abstain_count + (new.choice = 'abstain')::int
    where id = new.proposal_id;
  end if;
  return null;
end $$;

drop trigger if exists votes_counts on public.votes;
create trigger votes_counts after insert or update or delete on public.votes
  for each row execute function public.bump_vote_counts();

-- ---------- max 3 motions per person ----------
create or replace function public.limit_proposals() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.proposals where author = new.author) >= 3 then
    raise exception 'limit_reached';
  end if;
  new.for_count := 0; new.against_count := 0; new.abstain_count := 0;
  return new;
end $$;

drop trigger if exists proposals_limit on public.proposals;
create trigger proposals_limit before insert on public.proposals
  for each row execute function public.limit_proposals();

-- ---------- "Delete all my data" (GDPR right to erasure) ----------
-- Deletes the anonymous account; consents, proposals and votes go with it (on delete cascade).
create or replace function public.delete_my_data() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

-- ---------- live updates ----------
alter table public.proposals replica identity full;
alter publication supabase_realtime add table public.proposals;
