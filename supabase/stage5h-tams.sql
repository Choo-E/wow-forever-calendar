-- ═════════════════════════════════════════════════════════
-- 5단계 보충 7: 골팟 모집에 "탐수" 추가 — 4 → "4탐", 4+ → "4+탐"
--   · 제목 예) 하이잘 정상 20인 1월2일 올분 골팟 (50/10) 4탐 마부 필요, 도핑 필요, 모집합니다.
--   · 주사위팟에는 탐수가 붙지 않는다. 탐수는 숫자(1~2자리) 뒤에 + 를 붙일 수 있다.
--   · stage5f, stage5g 를 먼저 실행한 뒤 이 파일을 실행. 여러 번 실행해도 안전.
-- ═════════════════════════════════════════════════════════

alter table public.raid_templates add column if not exists loot_tams text;
alter table public.raids add column if not exists loot_tams text;

-- 인자가 바뀌는 함수는 옛 모양을 먼저 지운다
drop function if exists public.make_raid_title(text, int, timestamptz, text, text, boolean, boolean);
drop function if exists public.create_raid(text, timestamptz, int, int, int, int, text, boolean, text, text, boolean, boolean);

create or replace function public.make_raid_title(p_dungeon text, p_size int, p_starts timestamptz, p_rule text, p_detail text, p_enchant boolean, p_doping boolean, p_tams text default null) returns text
language sql stable set search_path = '' as $$
  select p_dungeon || ' ' || p_size || '인 '
      || to_char(p_starts at time zone 'Asia/Seoul', 'FMMM') || '월' || to_char(p_starts at time zone 'Asia/Seoul', 'FMDD') || '일 '
      || case when p_rule in ('올분골팟', '골팟') then '올분 골팟' || coalesce(' (' || nullif(trim(p_detail), '') || ')', '') || coalesce(' ' || nullif(trim(p_tams), '') || '탐', '')
             when p_rule = '무득분골팟' then '무득분 골팟' || coalesce(' (' || nullif(trim(p_detail), '') || ')', '') || coalesce(' ' || nullif(trim(p_tams), '') || '탐', '')
             else '주사위팟' end
      || ' ' || case when coalesce(p_enchant, false) then '마부 필요' else '마부 불필요' end
      || ', ' || case when coalesce(p_doping, false) then '도핑 필요' else '도핑 불필요' end
      || ', 모집합니다.';
$$;

create or replace function public.create_raid(p_type text, p_starts_at timestamptz, p_tank int, p_healer int, p_dps int, p_min_ilvl int, p_note text, p_repeat boolean,
                                         p_loot_rule text default '주사위팟', p_loot_detail text default null, p_need_enchant boolean default false, p_need_doping boolean default false, p_tams text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  info record;
  rid uuid;
  tid text;
  wd smallint;
  tm time;
  rname text;
  rtitle text;
  lrule text := coalesce(nullif(trim(p_loot_rule), ''), '주사위팟');
  ldetail text := nullif(trim(p_loot_detail), '');
  ltams text := nullif(replace(trim(coalesce(p_tams, '')), ' ', ''), '');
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
  if lrule = '골팟' then
    lrule := '올분골팟';                               -- 예전 값은 올분 골팟으로 본다
  end if;
  if lrule not in ('주사위팟', '올분골팟', '무득분골팟') then
    raise exception '템 룰은 주사위팟 / 올분 골팟 / 무득분 골팟 중에서 골라 주세요.';
  end if;
  if lrule = '주사위팟' then
    ldetail := null;
    ltams := null;
  elsif ldetail is not null and ldetail !~ '^[0-9][0-9/ .,~-]{0,19}$' then
    raise exception '골팟 금액은 50/10 처럼 숫자와 / 로 적어 주세요.';
  end if;
  rname := info.dungeon || ' ' || info.size || '인';
  rtitle := public.make_raid_title(info.dungeon, info.size, p_starts_at, lrule, ldetail, coalesce(p_need_enchant, false), coalesce(p_need_doping, false), ltams);
  wd := extract(dow from (p_starts_at at time zone 'Asia/Seoul'))::smallint;
  tm := (p_starts_at at time zone 'Asia/Seoul')::time;

  if coalesce(p_repeat, false) then
    select x.id into tid from public.raid_templates x
     where x.raid_type = p_type and x.weekday = wd and x.start_time = tm and x.created_by = uid limit 1;
    if tid is null then
      tid := 'tpl-' || replace(gen_random_uuid()::text, '-', '');
      insert into public.raid_templates (id, name, weekday, start_time, dungeon, size, tank_slots, healer_slots, dps_slots, leader_id, raid_type, auto_open, note, min_ilvl, created_by, open_weekday, open_time, loot_rule, loot_detail, need_enchant, need_doping, loot_tams)
      values (tid, rname, wd, tm, info.dungeon, info.size, p_tank, p_healer, p_dps, uid, p_type, true, nullif(trim(p_note), ''), p_min_ilvl, uid, 1, '00:00', lrule, ldetail, coalesce(p_need_enchant, false), coalesce(p_need_doping, false), ltams);
    else
      update public.raid_templates
         set name = rname, tank_slots = p_tank, healer_slots = p_healer, dps_slots = p_dps, note = nullif(trim(p_note), ''), min_ilvl = p_min_ilvl, auto_open = true, active = true,
             loot_rule = lrule, loot_detail = ldetail, need_enchant = coalesce(p_need_enchant, false), need_doping = coalesce(p_need_doping, false), loot_tams = ltams
       where id = tid;
    end if;
  end if;

  if ltams is not null and ltams !~ '^[0-9]{1,2}\+?$' then
    raise exception '탐수는 4 또는 4+ 처럼 숫자(뒤에 + 가능)로 적어 주세요.';
  end if;
  insert into public.raids (template_id, name, starts_at, signup_opens_at, dungeon, size, tank_slots, healer_slots, dps_slots, leader_id, raid_type, note, min_ilvl, created_by, loot_rule, loot_detail, need_enchant, need_doping, loot_tams)
  values (tid, rtitle, p_starts_at, now(), info.dungeon, info.size, p_tank, p_healer, p_dps, uid, p_type, nullif(trim(p_note), ''), p_min_ilvl, uid, lrule, ldetail, coalesce(p_need_enchant, false), coalesce(p_need_doping, false), ltams)
  on conflict (template_id, starts_at) do update set note = excluded.note
  returning id into rid;
  return rid;
end $$;

create or replace function public.get_recruit_defaults(p_type text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  info record;
  t public.raid_templates%rowtype;
  r public.raids%rowtype;
  lj jsonb;
begin
  if not public.is_raid_manager() then
    raise exception '권한이 없습니다.';
  end if;
  select * into info from public.raid_type_info(p_type);
  if not found then
    raise exception '레이드 종류가 올바르지 않습니다.';
  end if;
  select * into t from public.raid_templates x where x.raid_type = p_type and (x.created_by = uid or x.leader_id = uid) order by x.created_at desc limit 1;
  if found then
    -- 템 룰·마부·도핑은 가장 최근에 올린 같은 종류 모집의 값을 우선한다 (지난주 값이 다음 모집의 기본값)
    select to_jsonb(x) into lj from public.raids x
     where x.raid_type = p_type and (x.created_by = uid or x.leader_id = uid) and x.loot_rule is not null order by x.starts_at desc limit 1;
    return jsonb_build_object('weekday', t.weekday, 'time', to_char(t.start_time, 'HH24:MI'), 'tank', t.tank_slots, 'healer', t.healer_slots, 'dps', t.dps_slots,
                              'min_ilvl', t.min_ilvl, 'note', t.note, 'auto_open', t.auto_open, 'template_id', t.id, 'dungeon', info.dungeon, 'size', info.size,
                              'loot_rule', coalesce(lj->>'loot_rule', t.loot_rule, '주사위팟'),
                              'loot_detail', case when lj is not null then lj->>'loot_detail' else t.loot_detail end,
                              'need_enchant', coalesce((lj->>'need_enchant')::boolean, t.need_enchant, false),
                              'need_doping', coalesce((lj->>'need_doping')::boolean, t.need_doping, false),
                              'tams', case when lj is not null then lj->>'loot_tams' else t.loot_tams end);
  end if;
  select * into r from public.raids x where x.raid_type = p_type and (x.created_by = uid or x.leader_id = uid) order by x.starts_at desc limit 1;
  if found then
    return jsonb_build_object('weekday', extract(dow from (r.starts_at at time zone 'Asia/Seoul'))::int, 'time', to_char(r.starts_at at time zone 'Asia/Seoul', 'HH24:MI'),
                              'tank', r.tank_slots, 'healer', r.healer_slots, 'dps', r.dps_slots, 'min_ilvl', r.min_ilvl, 'note', r.note, 'auto_open', false,
                              'template_id', null, 'dungeon', info.dungeon, 'size', info.size,
                              'loot_rule', coalesce(r.loot_rule, '주사위팟'), 'loot_detail', r.loot_detail, 'need_enchant', coalesce(r.need_enchant, false), 'need_doping', coalesce(r.need_doping, false), 'tams', r.loot_tams);
  end if;
  return jsonb_build_object('weekday', null, 'time', '20:00', 'tank', info.tank, 'healer', info.healer, 'dps', info.dps,
                            'min_ilvl', null, 'note', null, 'auto_open', false, 'template_id', null, 'dungeon', info.dungeon, 'size', info.size,
                            'loot_rule', '주사위팟', 'loot_detail', null, 'need_enchant', false, 'need_doping', false, 'tams', null);
end $$;

create or replace function public.open_week_raids() returns int
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  week_start date := date_trunc('week', now() at time zone 'Asia/Seoul')::date;   -- 이번 주 월요일 (한국 시간)
  d date;
  start_ts timestamptz;
  made int := 0;
  n_ins int;
begin
  perform pg_advisory_xact_lock(hashtext('open_week_raids'));
  for t in select * from public.raid_templates where active and auto_open and raid_type is not null loop
    d := week_start + ((t.weekday + 6) % 7);                          -- 일요일(0)은 그 주의 마지막 날
    start_ts := (d + t.start_time) at time zone 'Asia/Seoul';
    if start_ts > now() then
      insert into public.raids (template_id, name, starts_at, signup_opens_at, signup_closes_at, dungeon, size, tank_slots, healer_slots, dps_slots,
                                leader_id, raid_type, note, min_ilvl, created_by, loot_rule, loot_detail, need_enchant, need_doping, loot_tams)
      values (t.id, case when t.loot_rule is null then t.name else public.make_raid_title(t.dungeon, t.size, start_ts, t.loot_rule, t.loot_detail, t.need_enchant, t.need_doping, t.loot_tams) end, start_ts, week_start::timestamp at time zone 'Asia/Seoul',
              case when t.close_minutes_before is null then null else start_ts - make_interval(mins => t.close_minutes_before) end,
              t.dungeon, t.size, t.tank_slots, t.healer_slots, t.dps_slots, t.leader_id, t.raid_type, t.note, t.min_ilvl, t.created_by, t.loot_rule, t.loot_detail, t.need_enchant, t.need_doping, t.loot_tams)
      on conflict (template_id, starts_at) do nothing;
      get diagnostics n_ins = row_count;
      made := made + n_ins;
    end if;
  end loop;
  return made;
end $$;

revoke all on function public.create_raid(text, timestamptz, int, int, int, int, text, boolean, text, text, boolean, boolean, text) from public, anon;
grant execute on function public.create_raid(text, timestamptz, int, int, int, int, text, boolean, text, text, boolean, boolean, text) to authenticated;
revoke all on function public.get_recruit_defaults(text) from public, anon;
grant execute on function public.get_recruit_defaults(text) to authenticated;
revoke all on function public.open_week_raids() from public, anon, authenticated;