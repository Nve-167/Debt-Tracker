create table if not exists public.debt_state (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 data jsonb not null default '{"loans":[],"payments":[],"planSettings":null}'::jsonb,
 version bigint not null default 1,
 updated_at timestamptz not null default now(),
 constraint debt_state_data_object check (jsonb_typeof(data) = 'object')
);
alter table public.debt_state enable row level security;
drop policy if exists debt_owner_select on public.debt_state;
create policy debt_owner_select on public.debt_state for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists debt_owner_insert on public.debt_state;
create policy debt_owner_insert on public.debt_state for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists debt_owner_update on public.debt_state;
create policy debt_owner_update on public.debt_state for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
revoke all on public.debt_state from anon;
grant select,insert,update on public.debt_state to authenticated;

-- Optimistic concurrency control: a stale device may not overwrite a later edit.
create or replace function public.save_debt_state(p_expected_version bigint, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare v_owner uuid := auth.uid(); v_version bigint;
begin
 if v_owner is null then raise exception 'Sign in first'; end if;
 if jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data->'loans') <> 'array'
    or jsonb_typeof(p_data->'payments') <> 'array' then
   raise exception 'Invalid data format';
 end if;
 if p_expected_version = 0 then
   insert into public.debt_state(owner_id,data) values(v_owner,p_data)
     on conflict (owner_id) do nothing returning version into v_version;
 else
   update public.debt_state set data=p_data, version=version+1, updated_at=now()
   where owner_id=v_owner and version=p_expected_version returning version into v_version;
 end if;
 if v_version is null then return jsonb_build_object('ok',false,'conflict',true); end if;
 return jsonb_build_object('ok',true,'version',v_version);
end;
$$;
revoke all on function public.save_debt_state(bigint,jsonb) from public,anon;
grant execute on function public.save_debt_state(bigint,jsonb) to authenticated;
do $$ begin
 alter publication supabase_realtime add table public.debt_state;
exception when duplicate_object then null;
end $$;
