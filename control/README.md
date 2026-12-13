# Wingfold Control

Private owner and staff console for Wingfold Edu: customers (institutes and individuals), plans, subscriptions, a payment ledger, staff roles and an audit log. It is a separate app with its own Supabase project and its own domain. Do not link it from Wingfold Edu.

## How it is built

- Staff can only read tables. Every change goes through a `cmd_*` database function that checks the role and writes the audit log. A future agent or bot uses the same functions.
- The payments ledger is append-only. A mistake is fixed with a refund and a new entry.
- Plans hold limits and features. A subscription can override them for one customer. Access is worked out from plan, overrides, dates and grace days.
- GST is off by default (Settings).

## Setup (once)

1. Create a NEW Supabase project (not the Wingfold Edu one).
2. In its SQL editor run `supabase/migrations/001_control_foundation.sql`.
3. Authentication, Users: create your own user (email and password).
4. Make yourself the owner, in the SQL editor:
   ```sql
   insert into control_staff(user_id, email, role)
   select id, email, 'owner' from auth.users where email = 'you@example.com';
   ```
5. Vercel: new project from this repo, Root Directory `control`, with
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from the new Supabase project.
6. Sign in. You will be asked to set up 2-step verification (authenticator app) the first time. It is required every time after that.
7. Other people: Staff, Add someone (create their user in Supabase first).

## Development

```
npm install
npm run dev          # http://localhost:3100
npm run typecheck && npm test
TEST_DATABASE_URL=postgres://… npm run test:db
```
