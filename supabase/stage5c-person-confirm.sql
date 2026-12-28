-- ═════════════════════════════════════════════════════════
-- 5단계 보충 2: 사람마다 따로 "확정" + 한꺼번에 확정
--   · 자리에 앉은 사람마다 확정을 따로 누를 수 있다. (raid_signups.roster_ok_at)
--   · 확정된 사람에게만 확정 DM을 보낼 수 있다. (서버 함수 notify-accept 가 확인)
--   · 아래쪽 "한꺼번에 확정"은 앉은 사람 전원을 한 번에 확정한다. (confirm_roster)
--   · 자리에서 빠지면(상태가 confirmed 가 아니게 되면) 그 사람의 확정은 자동으로 풀린다.
-- 사용법: stage5b-roster.sql 을 실행한 뒤, Supabase 대시보드 → SQL Editor 에서 이 파일 전체를 붙여넣고 Run.
-- 여러 번 실행해도 안전합니다.
-- ═════════════════════════════════════════════════════════

alter table public.raid_signups add column if not exists roster_ok_at timestamptz;

-- 자리에서 빠지면 확정도 풀기
create or replace function public.clear_ok_on_unseat() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from 'confirmed' then
    new.roster_ok_at := null;
  end if;
  return new;
end $$;

drop trigger if exists trg_clear_ok_on_unseat on public.raid_signups;
create trigger trg_clear_ok_on_unseat
  before update of status on public.raid_signups
  for each row execute function public.clear_ok_on_unseat();

-- ───── 한 사람 확정 / 확정 취소 ─────
create or replace function public.confirm_signup(p_signup uuid, p_on boolean) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
  ts timestamptz;
begin
  select raid_id into rid from public.raid_signups where id = p_signup;
  if rid is null then
    raise exception '신청을 찾을 수 없습니다.';
  end if;
  if not public.can_manage_raid(rid) then
    raise exception '권한이 없습니다.';
  end if;
  update public.raid_signups
     set roster_ok_at = case when coalesce(p_on, false) then coalesce(roster_ok_at, now()) else null end
   where id = p_signup and status = 'confirmed'
   returning roster_ok_at into ts;
  if not found then
    raise exception '자리에 앉은 사람만 확정할 수 있습니다.';
  end if;
  return ts;
end $$;

-- ───── 한꺼번에 확정 / 한꺼번에 풀기 ─────
create or replace function public.confirm_roster(p_raid uuid, p_on boolean) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  ts timestamptz;
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  update public.raids
     set roster_confirmed_at = case when coalesce(p_on, false) then coalesce(roster_confirmed_at, now()) else null end
   where id = p_raid and status <> 'cancelled'
   returning roster_confirmed_at into ts;
  if not found then
    raise exception '모집을 찾을 수 없습니다.';
  end if;
  update public.raid_signups
     set roster_ok_at = case when coalesce(p_on, false) then coalesce(roster_ok_at, now()) else null end
   where raid_id = p_raid and status = 'confirmed';
  return ts;
end $$;

-- ───── 편성 보조 정보: 확정된 사람 목록 + 함께했던 사람 ─────
create or replace function public.get_roster_info(p_raid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  conf timestamptz;
  oks jsonb;
  comp jsonb;
begin
  if not public.can_manage_raid(p_raid) then
    return '{}'::jsonb;
  end if;
  select roster_confirmed_at into conf from public.raids where id = p_raid;
  select coalesce(jsonb_agg(s.id), '[]'::jsonb) into oks
    from public.raid_signups s
   where s.raid_id = p_raid and s.status = 'confirmed' and s.roster_ok_at is not null;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.times desc, x.last_at desc), '[]'::jsonb) into comp
  from (
    select distinct on (lower(s.char_name))
           s.char_name, s.class, s.spec, s.role, cs.kind, s.swap_ok, s.swap_spec, s.ilvl, s.external,
           p.display_name as who,
           (select count(distinct s2.raid_id) from public.raid_signups s2
             where lower(s2.char_name) = lower(s.char_name) and s2.status = 'confirmed' and s2.raid_id <> p_raid)::int as times,
           r.starts_at as last_at
    from public.raid_signups s
    join public.raids r on r.id = s.raid_id
    left join public.profiles p on p.id = s.profile_id
    left join public.class_specs cs on cs.class = s.class and cs.spec = s.spec
    where s.status = 'confirmed' and s.char_name is not null and s.raid_id <> p_raid
      and not exists (select 1 from public.raid_signups t
                       where t.raid_id = p_raid and t.status <> 'cancelled'
                         and (lower(t.char_name) = lower(s.char_name) or (s.profile_id is not null and t.profile_id = s.profile_id)))
    order by lower(s.char_name), r.starts_at desc
  ) x;
  return jsonb_build_object('roster_confirmed_at', conf, 'confirmed_ids', oks, 'companions', comp);
end $$;

-- ───── 권한 ─────
revoke all on function public.confirm_signup(uuid, boolean) from public, anon;
revoke all on function public.confirm_roster(uuid, boolean) from public, anon;
revoke all on function public.get_roster_info(uuid) from public, anon;
grant execute on function public.confirm_signup(uuid, boolean) to authenticated;
grant execute on function public.confirm_roster(uuid, boolean) to authenticated;
grant execute on function public.get_roster_info(uuid) to authenticated;
