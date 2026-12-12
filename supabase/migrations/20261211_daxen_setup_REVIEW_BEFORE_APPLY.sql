
-- =====================================================
-- DAXEN SAFE PROFILE SETUP
-- Existing user_data is intentionally untouched.
-- =====================================================

-- 1. Create user_profiles.
create table if not exists public.user_profiles (
    user_id uuid primary key
        references auth.users(id) on delete cascade,

    selected_mode text
        check (selected_mode in ('free', 'pro', 'business')),

    subscription_plan text not null default 'free'
        check (subscription_plan in ('free', 'pro', 'business')),

    updated_at timestamptz not null default now()
);

-- 2. Ensure required columns exist.
alter table public.user_profiles
    add column if not exists selected_mode text;

alter table public.user_profiles
    add column if not exists subscription_plan text
        not null default 'free';

alter table public.user_profiles
    add column if not exists updated_at timestamptz
        not null default now();

-- 3. Enable RLS.
alter table public.user_profiles
    enable row level security;

-- 4. Remove only DAXEN profile policies.
drop policy if exists "Users can read own DAXEN profile"
    on public.user_profiles;

drop policy if exists "Users can insert own DAXEN profile"
    on public.user_profiles;

drop policy if exists "Users can update own DAXEN profile"
    on public.user_profiles;

-- 5. Create profile access policies.
create policy "Users can read own DAXEN profile"
    on public.user_profiles
    for select
    to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can insert own DAXEN profile"
    on public.user_profiles
    for insert
    to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users can update own DAXEN profile"
    on public.user_profiles
    for update
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

-- 6. Protect subscription_plan.
create or replace function public.daxen_guard_subscription_plan()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if coalesce(auth.role(), '') <> 'service_role' then

        if tg_op = 'INSERT'
           and new.subscription_plan <> 'free' then
            raise exception
                'Subscription plan can only be assigned by a trusted server process';
        end if;

        if tg_op = 'UPDATE'
           and new.subscription_plan is distinct from old.subscription_plan then
            raise exception
                'Subscription plan can only be changed by a trusted server process';
        end if;

    end if;

    return new;
end;
$$;

drop trigger if exists daxen_guard_subscription_plan
    on public.user_profiles;

create trigger daxen_guard_subscription_plan
before insert or update on public.user_profiles
for each row
execute function public.daxen_guard_subscription_plan();

-- 7. Set explicit table permissions.
revoke all on public.user_profiles from anon, authenticated;

grant select, insert, update
on public.user_profiles
to authenticated;

-- =====================================================
-- END OF DAXEN SAFE PROFILE SETUP
-- =====================================================
