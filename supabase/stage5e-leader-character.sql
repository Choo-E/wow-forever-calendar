-- ═════════════════════════════════════════════════════════
-- 5단계 보충 4: 공대장도 캐릭터를 1개 이상 등록해야 공격대 모집을 올릴 수 있다.
--   · create_raid 에 '내 캐릭터가 하나도 없으면 거절' 검사만 추가했다. (나머지는 stage5-recruit.sql 과 같다)
-- 사용법: SQL Editor 에 이 파일 전체를 붙여넣고 Run. 여러 번 실행해도 안전.
-- ═════════════════════════════════════════════════════════

create or replace function public.create_raid(p_type text, p_starts_at timestamptz, p_tank int, p_healer int, p_dps int, p_min_ilvl int, p_note text, p_repeat boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  info record;
  rid uuid;
  tid text;
  wd smallint;
  tm time;
  rname text;
begin
  if not public.is_raid_manager() then
    raise exception '공대장·관리자·길마만 모집을 올릴 수 있습니다.';
  end if;
  if not exists (select 1 from public.characters c where c.owner = uid) then
    raise exception '공대장도 캐릭터를 먼저 등록해야 합니다. 멤버 탭에서 캐릭터를 1개 이상 등록한 뒤 모집을 올려 주세요.';
  end if;
  select * into info from public.raid_type_info(p_type);
  if not found then
    raise exception '레이드 종류가 올바르지 않습니다.';
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception '시작 시각은 지금보다 뒤여야 합니다.';
  end if;
  if coalesce(p_tank, 0) < 0 or coalesce(p_healer, 0) < 0 or coalesce(p_dps, 0) < 0 or coalesce(p_min_ilvl, 0) < 0 then
    raise exception '숫자가 올바르지 않습니다.';
  end if;
  rname := info.dungeon || ' ' || info.size || '인';
  wd := extract(dow from (p_starts_at at time zone 'Asia/Seoul'))::smallint;
  tm := (p_starts_at at time zone 'Asia/Seoul')::time;

  if coalesce(p_repeat, false) then
    select x.id into tid from public.raid_templates x
     where x.raid_type = p_type and x.weekday = wd and x.start_time = tm and x.created_by = uid limit 1;
    if tid is null then
      tid := 'tpl-' || replace(gen_random_uuid()::text, '-', '');
      insert into public.raid_templates (id, name, weekday, start_time, dungeon, size, tank_slots, healer_slots, dps_slots, leader_id, raid_type, auto_open, note, min_ilvl, created_by, open_weekday, open_time)
      values (tid, rname, wd, tm, info.dungeon, info.size, p_tank, p_healer, p_dps, uid, p_type, true, nullif(trim(p_note), ''), p_min_ilvl, uid, 1, '00:00');
    else
      update public.raid_templates
         set name = rname, tank_slots = p_tank, healer_slots = p_healer, dps_slots = p_dps, note = nullif(trim(p_note), ''), min_ilvl = p_min_ilvl, auto_open = true, active = true
       where id = tid;
    end if;
  end if;

  insert into public.raids (template_id, name, starts_at, signup_opens_at, dungeon, size, tank_slots, healer_slots, dps_slots, leader_id, raid_type, note, min_ilvl, created_by)
  values (tid, rname, p_starts_at, now(), info.dungeon, info.size, p_tank, p_healer, p_dps, uid, p_type, nullif(trim(p_note), ''), p_min_ilvl, uid)
  on conflict (template_id, starts_at) do update set note = excluded.note
  returning id into rid;
  return rid;
end $$;

revoke all on function public.create_raid(text, timestamptz, int, int, int, int, text, boolean) from public, anon;
grant execute on function public.create_raid(text, timestamptz, int, int, int, int, text, boolean) to authenticated;
