-- ═════════════════════════════════════════════════════════
-- 5단계 보충 3: 일반 길드원에게는 "신청 명단"만, 전체 편성은 공대장(관리자·길마)만
--   · 길드원이 받는 명단에서는 누가 자리에 앉았는지(편성)를 숨긴다. 모두 "신청됨"으로만 보인다.
--   · 외부 인원·반려된 사람은 길드원 명단에 나오지 않는다.
--   · 탱/힐/딜 앉은 인원 수도 공대장에게만 나간다. (길드원에게는 신청 인원 합계만)
--   · 내 신청 상태: signed(공대장 검토 중) / confirmed(편성 확정: 공대장이 내 [확정]을 누른 뒤) / waitlist / declined
-- 사용법: stage5c 를 실행한 뒤 SQL Editor 에 이 파일 전체를 붙여넣고 Run. 여러 번 실행해도 안전.
-- ═════════════════════════════════════════════════════════

create or replace function public.get_raids() returns table (
  id uuid, name text, starts_at timestamptz, signup_opens_at timestamptz, signup_closes_at timestamptz,
  dungeon text, size int, tank_slots int, healer_slots int, dps_slots int,
  leader_id uuid, leader_name text, status text, raid_type text, note text, min_ilvl int, extra_needs text,
  tank_count int, healer_count int, dps_count int, applicant_count int, waitlist_count int,
  my_signup_id uuid, my_status text, my_role text, can_manage boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, r.starts_at, r.signup_opens_at, r.signup_closes_at,
         r.dungeon, r.size, r.tank_slots, r.healer_slots, r.dps_slots,
         r.leader_id, p.display_name, r.status, r.raid_type, r.note, r.min_ilvl, r.extra_needs,
         case when public.can_manage_raid(r.id) then (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.role = 'tank'   and s.status = 'confirmed') else 0 end,
         case when public.can_manage_raid(r.id) then (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.role = 'healer' and s.status = 'confirmed') else 0 end,
         case when public.can_manage_raid(r.id) then (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.role = 'dps'    and s.status = 'confirmed') else 0 end,
         case when public.can_manage_raid(r.id)
              then (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.status = 'signed')
              else (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.status in ('signed','confirmed','waitlist') and not s.external) end,
         case when public.can_manage_raid(r.id) then (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.status = 'waitlist') else 0 end,
         ms.id,
         case when ms.status = 'confirmed' and ms.roster_ok_at is null and not public.can_manage_raid(r.id) then 'signed' else ms.status end,
         ms.role,
         public.can_manage_raid(r.id)
  from public.raids r
  left join public.profiles p on p.id = r.leader_id
  left join public.raid_signups ms on ms.raid_id = r.id and ms.profile_id = (select auth.uid()) and ms.status <> 'cancelled'
  where public.is_member() and r.status <> 'cancelled' and r.starts_at > now() - interval '12 hours'
  order by r.starts_at;
$$;

create or replace function public.get_raid_signups(p_raid uuid) returns table (
  signup_id uuid, character_name text, class text, spec text, role text, kind text, swap_ok boolean, swap_spec text, ilvl int,
  status text, external boolean, memo text, signed_at timestamptz, late_cancel boolean, is_me boolean, who text, dm_status text)
language sql stable security definer set search_path = '' as $$
  select s.id, coalesce(s.char_name, c.name), coalesce(s.class, c.class), s.spec, s.role, cs.kind, s.swap_ok, s.swap_spec, s.ilvl,
         case when public.can_manage_raid(p_raid) then s.status
              when s.profile_id = (select auth.uid()) then (case when s.status = 'confirmed' and s.roster_ok_at is null then 'signed' else s.status end)
              when s.status = 'waitlist' then 'waitlist'
              else 'signed' end,
         s.external, s.memo, s.signed_at,
         case when public.can_manage_raid(p_raid) then s.late_cancel else false end,
         s.profile_id is not null and s.profile_id = (select auth.uid()),
         case when public.can_manage_raid(p_raid) then p.display_name else null end,
         case when public.can_manage_raid(p_raid) then s.dm_status else null end
  from public.raid_signups s
  left join public.characters c on c.id = s.character_id
  left join public.profiles   p on p.id = s.profile_id
  left join public.class_specs cs on cs.class = coalesce(s.class, c.class) and cs.spec = s.spec
  where s.raid_id = p_raid
    and public.is_member()
    and (
      public.can_manage_raid(p_raid)
      or (s.status in ('signed','confirmed','waitlist') and not s.external)
      or (s.profile_id = (select auth.uid()) and s.status = 'declined')
    )
    and (s.status <> 'cancelled' or (s.late_cancel and public.can_manage_raid(p_raid)))
  order by case when public.can_manage_raid(p_raid) then case s.status when 'confirmed' then 1 when 'signed' then 2 when 'waitlist' then 3 when 'declined' then 4 else 5 end else 1 end, s.signed_at;
$$;

revoke all on function public.get_raids() from public, anon;
revoke all on function public.get_raid_signups(uuid) from public, anon;
grant execute on function public.get_raids() to authenticated;
grant execute on function public.get_raid_signups(uuid) to authenticated;
