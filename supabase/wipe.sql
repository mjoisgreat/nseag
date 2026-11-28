-- Wipe the whole assembly after the event (GDPR: don't keep data longer than needed).
-- Removes every motion, vote and consent, and all anonymous accounts.
-- Run in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.

delete from auth.users where is_anonymous = true;
truncate public.votes, public.proposals, public.consents;
