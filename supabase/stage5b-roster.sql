-- ═════════════════════════════════════════════════════════
-- 5단계 보충: 편성 화면(월레 방식) — 앉히기와 확정 DM 분리, 함께했던 사람 목록
--   · 앉히기(자리에 넣기)는 DM을 보내지 않는다.
--   · 공대장이 "편성 확정"을 눌러야 확정 DM을 보낼 수 있다. (raids.roster_confirmed_at)
--   · 확정 뒤에 추가로 앉힌 사람은 DM 미발송으로 표시되고, 다시 한 번에 보낼 수 있다.
--   · 이전 공격대에서 확정(참가)됐던 사람을 "함께했던 사람"으로 보여 주고 바로 앉힐 수 있다.
-- 사용법: stage5-recruit.sql 을 실행한 뒤, Supabase 대시보드 → SQL Editor 에서 이 파일 전체를 붙여넣고 Run.
-- 여러 번 실행해도 안전합니다.
-- ═════════════════════════════════════════════════════════

alter table public.raids add column if not exists roster_confirmed_at timestamptz;

-- ───── 편성 확정 / 확정 풀기 (공대장·관리자·길마) ─────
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
  return ts;
end $$;

-- ───── 편성 보조 정보: 확정 시각 + 함께했던 사람 ─────
-- 함께했던 사람 = 다른 모집에서 "확정(자리에 앉음)"됐던 캐릭터. 가장 최근 정보로 한 줄씩, 이번 모집에 이미 있는 사람은 뺀다.
create or replace function public.get_roster_info(p_raid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  conf timestamptz;
  comp jsonb;
begin
  if not public.can_manage_raid(p_raid) then
    return '{}'::jsonb;
  end if;
  select roster_confirmed_at into conf from public.raids where id = p_raid;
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
  return jsonb_build_object('roster_confirmed_at', conf, 'companions', comp);
end $$;

-- ───── 함께했던 사람을 이번 모집의 자리에 바로 앉히기 ─────
create or replace function public.seat_companion(p_raid uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  src public.raid_signups%rowtype;
  sid uuid;
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  select s.* into src
    from public.raid_signups s
    join public.raids r on r.id = s.raid_id
   where lower(s.char_name) = lower(trim(p_name)) and s.status = 'confirmed' and s.raid_id <> p_raid
   order by r.starts_at desc limit 1;
  if not found then
    raise exception '함께했던 기록을 찾을 수 없습니다.';
  end if;
  if exists (select 1 from public.raid_signups t where t.raid_id = p_raid and lower(t.char_name) = lower(src.char_name) and t.status <> 'cancelled') then
    raise exception '이미 이번 모집에 있는 캐릭터입니다.';
  end if;

  if src.external or src.profile_id is null then
    insert into public.raid_signups (raid_id, profile_id, character_id, role, status, char_name, class, spec, swap_ok, swap_spec, ilvl, memo, external, confirmed_at)
    values (p_raid, null, null, src.role, 'confirmed', src.char_name, src.class, src.spec, src.swap_ok, src.swap_spec, src.ilvl, src.memo, true, now())
    returning id into sid;
  else
    insert into public.raid_signups (raid_id, profile_id, character_id, role, status, char_name, class, spec, swap_ok, swap_spec, ilvl, memo, external, confirmed_at)
    values (p_raid, src.profile_id, (select c.id from public.characters c where c.id = src.character_id), src.role, 'confirmed', src.char_name, src.class, src.spec, src.swap_ok, src.swap_spec, src.ilvl, src.memo, false, now())
    on conflict (raid_id, profile_id) do update
      set character_id = excluded.character_id, role = excluded.role, status = 'confirmed', char_name = excluded.char_name, class = excluded.class,
          spec = excluded.spec, swap_ok = excluded.swap_ok, swap_spec = excluded.swap_spec, ilvl = excluded.ilvl,
          confirmed_at = now(), cancelled_at = null, late_cancel = false, dm_status = null, dm_at = null
    returning id into sid;
  end if;
  return sid;
end $$;

-- ───── 권한 ─────
revoke all on function public.confirm_roster(uuid, boolean) from public, anon;
revoke all on function public.get_roster_info(uuid) from public, anon;
revoke all on function public.seat_companion(uuid, text) from public, anon;
grant execute on function public.confirm_roster(uuid, boolean) to authenticated;
grant execute on function public.get_roster_info(uuid) to authenticated;
grant execute on function public.seat_companion(uuid, text) to authenticated;
