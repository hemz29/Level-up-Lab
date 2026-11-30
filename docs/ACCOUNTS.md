# Parent and student sign-in

Accounts switch on when the Supabase settings are in Vercel. Until then the app runs in
single-device mode (progress only in that browser).

- **Parent** signs in with their email: sees their children, adds children, Parent area, reports.
- **Student** signs in with their own email, which a parent adds in Parent → Account. They go
  straight to their own lab; they can't see other children or the parent's account settings.
- Another family (e.g. a cousin) signs up with their own parent email and adds their own child.

Row-level security (supabase/schema.sql) lets a parent reach only their own children, and a student
only their own progress (`is_child`: their verified sign-in email matches `children.child_email`).

## Setup

1. On the device that has the progress now: Parent → **Download backup**.
2. Supabase project → SQL Editor → New query → paste `supabase/schema.sql` → Run (safe to re-run).
3. Supabase → Authentication → URL Configuration: Site URL `https://levelup-lab.vercel.app`, and add
   `https://levelup-lab.vercel.app/**` to Redirect URLs.
4. Supabase → Project Settings → API keys: copy the Project URL, the anon (publishable) key and the
   service_role (secret) key.
5. Vercel → Settings → Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, and `ADMIN_EMAILS` (the owner's email). Redeploy.
6. Sign in as Parent, add the child, Parent → **Restore from backup** with the file from step 1,
   then Parent → Account → add the child's email.
7. On the child's device: Student → their email → open the link.

Sign-in emails use Supabase's built-in sender, which has a low hourly limit. Sign-ins are remembered on
each device, so this rarely matters; for many families set up custom SMTP (Authentication → Emails).
