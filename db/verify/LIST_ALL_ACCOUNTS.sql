-- ============================================================
-- HYT FOUNDATION - LIST EVERY EXISTING ACCOUNT
-- Run in: Supabase Dashboard -> SQL Editor -> New query
-- Project: qlulnldctvcjlzflpupe
-- ============================================================
-- Read-only. Changes nothing.
--
-- Column "can_login" is the important one:
--   YES      = may auth.users row -> makaka-login
--   NO_AUTH  = may profile lang sa public.users, walang auth user
--              -> "Invalid login credentials" kahit tama ang password
-- ============================================================

-- ---------- 1. every account, with login capability ----------
SELECT
  u.role,
  u.email,
  u.full_name,
  u.account_type,
  u.is_active,
  u.application_status,
  u.required_hours,
  u.rendered_hours,
  CASE WHEN a.id IS NULL THEN 'NO_AUTH' ELSE 'YES' END AS can_login,
  (i.user_id IS NOT NULL)                              AS has_identity,
  a.email_confirmed_at,
  a.last_sign_in_at,
  u.created_at::date                                   AS created
FROM public.users u
LEFT JOIN auth.users      a ON lower(a.email) = lower(u.email)
LEFT JOIN auth.identities i ON i.user_id = a.id
ORDER BY u.role, u.created_at, u.email;


-- ---------- 2. summary ----------
SELECT
  u.role,
  COUNT(*)                                                        AS total,
  COUNT(*) FILTER (WHERE a.id IS NOT NULL)                        AS can_login,
  COUNT(*) FILTER (WHERE a.id IS NULL)                            AS orphan_no_auth,
  COUNT(*) FILTER (WHERE u.is_active)                             AS active,
  COUNT(*) FILTER (WHERE NOT u.is_active)                         AS inactive
FROM public.users u
LEFT JOIN auth.users a ON lower(a.email) = lower(u.email)
GROUP BY u.role
ORDER BY u.role;


-- ---------- 3. auth users with no profile row (invisible in the app) ----------
SELECT a.email, a.created_at, a.last_sign_in_at, a.email_confirmed_at
FROM auth.users a
LEFT JOIN public.users u ON lower(u.email) = lower(a.email)
WHERE u.id IS NULL
ORDER BY a.created_at DESC;


-- ---------- 4. profiles with no auth user (cannot log in) ----------
SELECT u.email, u.role, u.full_name, u.is_active, u.application_status, u.created_at::date
FROM public.users u
LEFT JOIN auth.users a ON lower(a.email) = lower(u.email)
WHERE a.id IS NULL
ORDER BY u.created_at DESC;
