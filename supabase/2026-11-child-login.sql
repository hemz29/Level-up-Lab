-- Child sign-in: a child can sign in with their own email (added by their parent) and reach
-- only their own progress. Safe to run more than once. (Also included in schema.sql.)

alter table public.children add column if not exists child_email text
  check (child_email is null or child_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
create unique index if not exists children_child_email_idx on public.children (lower(child_email)) where child_email is not null;

-- true when the signed-in person is this child (their verified sign-in email matches)
create or replace function public.is_child(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.children c
    where c.id = cid and c.child_email is not null and lower(c.child_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- the child can see their own row (to find it), but not change it
drop policy if exists "child sees self" on public.children;
create policy "child sees self" on public.children for select
  using (child_email is not null and lower(child_email) = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists "own child state" on public.child_state;
create policy "own child state" on public.child_state for all
  using (public.owns_child(child_id) or public.is_child(child_id)) with check (public.owns_child(child_id) or public.is_child(child_id));

drop policy if exists "own child images" on public.child_images;
create policy "own child images" on public.child_images for all
  using (public.owns_child(child_id) or public.is_child(child_id)) with check (public.owns_child(child_id) or public.is_child(child_id));

drop policy if exists "own child stats" on public.child_stats;
create policy "own child stats" on public.child_stats for all
  using (public.owns_child(child_id) or public.is_child(child_id)) with check (public.owns_child(child_id) or public.is_child(child_id));

drop policy if exists "own feedback" on public.feedback;
create policy "own feedback" on public.feedback for all
  using (public.owns_child(child_id) or public.is_child(child_id)) with check (public.owns_child(child_id) or public.is_child(child_id));
