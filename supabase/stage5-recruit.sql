-- ════════════════════════════════════════════════════════════════
-- 5단계: 공격대 모집·신청·편성 (월레 방식 + 디스코드)
--   공대장이 모집을 올린다 → 길드원이 캐릭터·특성·스왑 여부로 신청한다 → 공대장이 수락해서 탱/힐/딜 자리를 채운다
--   매주 월요일 0시(한국 시간)에 "자동 반복"을 켜 둔 모집만 그 주 것으로 열린다.
--
-- 사용법: Supabase 대시보드 → SQL Editor → New query → 이 파일 전체를 붙여넣고 Run
-- (schema.sql → stage3-raids.sql → stage4-records.sql 을 먼저 실행한 뒤에 실행한다. 여러 번 실행해도 안전하다.)
--
-- 보안 원칙 (3단계와 같음)
--  1) 신청·수락·편성은 표를 직접 고치지 못하고 아래 함수로만 한다. 함수 안에서 권한·시간을 다시 확인한다.
--  2) 모집을 올리거나 편성할 수 있는 사람: 공대장 · 관리자 · 길마. (남의 모집은 관리자·길마만 건드릴 수 있음)
--  3) 승인된 길드원만 신청자 목록을 볼 수 있다. 디스코드 이름은 그 모집을 관리하는 사람만 본다.
-- ════════════════════════════════════════════════════════════════

-- ───── 1. 직업·특성 표 (엑셀 '목록' 시트와 같은 내용) ─────
create table if not exists public.class_specs (
  class text not null,
  spec  text not null,
  role  text not null check (role in ('tank', 'healer', 'dps')),
  kind  text check (kind in ('melee', 'ranged')),   -- 딜러일 때만: 근딜 / 원딜
  primary key (class, spec)
);
alter table public.class_specs enable row level security;
drop policy if exists "특성표 읽기" on public.class_specs;
create policy "특성표 읽기" on public.class_specs for select to authenticated using (true);

insert into public.class_specs (class, spec, role, kind) values
  ('전사', '무기', 'dps', 'melee'), ('전사', '분노', 'dps', 'melee'), ('전사', '방어', 'tank', null),
  ('성기사', '신성', 'healer', null), ('성기사', '보호', 'tank', null), ('성기사', '징벌', 'dps', 'melee'),
  ('사냥꾼', '야수', 'dps', 'ranged'), ('사냥꾼', '사격', 'dps', 'ranged'), ('사냥꾼', '생존', 'dps', 'ranged'),
  ('도적', '암살', 'dps', 'melee'), ('도적', '전투', 'dps', 'melee'), ('도적', '잠행', 'dps', 'melee'),
  ('사제', '수양', 'healer', null), ('사제', '신성', 'healer', null), ('사제', '암흑 마법', 'dps', 'ranged'),
  ('주술사', '정령 전투', 'dps', 'ranged'), ('주술사', '고양', 'dps', 'melee'), ('주술사', '복원', 'healer', null),
  ('마법사', '비전', 'dps', 'ranged'), ('마법사', '화염', 'dps', 'ranged'), ('마법사', '냉기', 'dps', 'ranged'),
  ('흑마법사', '고통', 'dps', 'ranged'), ('흑마법사', '악마', 'dps', 'ranged'), ('흑마법사', '파괴', 'dps', 'ranged'),
  ('드루이드', '조화', 'dps', 'ranged'), ('드루이드', '야성 전투', 'dps', 'melee'), ('드루이드', '회복', 'healer', null), ('드루이드', '야성 탱킹', 'tank', null)
on conflict (class, spec) do update set role = excluded.role, kind = excluded.kind;

-- ───── 2. 내 캐릭터에 특성·스왑·템레벨을 저장 (신청할 때 기본값으로 불러온다) ─────
alter table public.characters add column if not exists spec text;
alter table public.characters add column if not exists swap_ok boolean not null default false;
alter table public.characters add column if not exists swap_spec text;
alter table public.characters add column if not exists ilvl int check (ilvl is null or ilvl between 0 and 300);
alter table public.characters add column if not exists level int;

-- ───── 3. 반복 설정(템플릿)·모집(레이드)에 칸 추가 ─────
alter table public.raid_templates add column if not exists raid_type text check (raid_type is null or raid_type in ('10', '20', '40'));
alter table public.raid_templates add column if not exists auto_open boolean not null default false;
alter table public.raid_templates add column if not exists note text;
alter table public.raid_templates add column if not exists min_ilvl int;
alter table public.raid_templates add column if not exists created_by uuid references public.profiles (id) on delete set null;

alter table public.raids add column if not exists raid_type text check (raid_type is null or raid_type in ('10', '20', '40'));
alter table public.raids add column if not exists note text;
alter table public.raids add column if not exists min_ilvl int;
alter table public.raids add column if not exists extra_needs text;     -- "추가 소집 인원" 메모 (예: 전탱, 복술)
alter table public.raids add column if not exists created_by uuid references public.profiles (id) on delete set null;

-- ───── 4. 신청 표: 신청 당시의 캐릭터 정보를 같이 저장하고, 길드 밖 사람(외부인)도 담을 수 있게 한다 ─────
alter table public.raid_signups alter column profile_id drop not null;
alter table public.raid_signups alter column character_id drop not null;
alter table public.raid_signups add column if not exists char_name text;
alter table public.raid_signups add column if not exists class text;
alter table public.raid_signups add column if not exists spec text;
alter table public.raid_signups add column if not exists swap_ok boolean not null default false;
alter table public.raid_signups add column if not exists swap_spec text;
alter table public.raid_signups add column if not exists ilvl int;
alter table public.raid_signups add column if not exists memo text;
alter table public.raid_signups add column if not exists external boolean not null default false;
alter table public.raid_signups add column if not exists confirmed_at timestamptz;
alter table public.raid_signups add column if not exists dm_status text;          -- sent / failed / null
alter table public.raid_signups add column if not exists dm_at timestamptz;

-- 예전 신청에도 이름·직업을 채워 넣는다
update public.raid_signups s
   set char_name = c.name, class = c.class
  from public.characters c
 where s.character_id = c.id and s.char_name is null;

create unique index if not exists raid_signups_char_unique on public.raid_signups (raid_id, lower(char_name)) where status <> 'cancelled' and char_name is not null;

-- ───── 5. 도우미 ─────
-- 모집을 올릴 수 있는 사람: 공대장 · 관리자 · 길마
create or replace function public.is_raid_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_rank() in ('raid_leader', 'officer', 'master'), false);
$$;

-- 레이드 종류 정보: 던전 이름·인원·기본 정원 (엑셀 '목록' 시트의 역할별 목표 인원과 같다)
create or replace function public.raid_type_info(p_type text) returns table (dungeon text, size int, tank int, healer int, dps int)
language sql immutable set search_path = '' as $$
  select v.dungeon, v.size, v.tank, v.healer, v.dps from (values
    ('10', '지하 심굴', 10, 2, 2, 6),
    ('20', '하이잘 정상', 20, 2, 5, 13),
    ('40', '오닉시아의 둥지', 40, 3, 10, 27)
  ) v(t, dungeon, size, tank, healer, dps) where v.t = p_type
$$;

-- ───── 6. 낡은 함수 정리 (반환 형태가 바뀌어서 먼저 지운다) ─────
drop function if exists public.get_raids();
drop function if exists public.get_raid_signups(uuid);
drop function if exists public.signup_raid(uuid, uuid, text);
drop function if exists public.update_raid(uuid, text, int, int, int, int, uuid, boolean);
drop function if exists public.save_template(text, text, int, int, int, int, uuid, smallint, time, int);

-- ───── 7. 이번 주 자동 모집 (월요일 0시 한국 시간에 그 주 것만 연다) ─────
-- 시스템용: 로그인 확인 없이 돈다. 화면에서 직접 부르지 못하게 권한을 막아 둔다.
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
                                leader_id, raid_type, note, min_ilvl, created_by)
      values (t.id, t.name, start_ts, week_start::timestamp at time zone 'Asia/Seoul',
              case when t.close_minutes_before is null then null else start_ts - make_interval(mins => t.close_minutes_before) end,
              t.dungeon, t.size, t.tank_slots, t.healer_slots, t.dps_slots, t.leader_id, t.raid_type, t.note, t.min_ilvl, t.created_by)
      on conflict (template_id, starts_at) do nothing;
      get diagnostics n_ins = row_count;
      made := made + n_ins;
    end if;
  end loop;
  return made;
end $$;

-- 화면을 연 길드원이 부르는 안전판 (cron 이 못 돌았어도 이번 주 것은 보장된다)
create or replace function public.ensure_raids() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member() then
    return;
  end if;
  perform public.open_week_raids();
end $$;

-- ───── 8. 모집 올리기 ─────
-- 이전에 올린 같은 종류 모집의 값을 기본값으로 돌려준다 (없으면 종류별 기본 정원)
create or replace function public.get_recruit_defaults(p_type text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  info record;
  t public.raid_templates%rowtype;
  r public.raids%rowtype;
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
    return jsonb_build_object('weekday', t.weekday, 'time', to_char(t.start_time, 'HH24:MI'), 'tank', t.tank_slots, 'healer', t.healer_slots, 'dps', t.dps_slots,
                              'min_ilvl', t.min_ilvl, 'note', t.note, 'auto_open', t.auto_open, 'template_id', t.id, 'dungeon', info.dungeon, 'size', info.size);
  end if;
  select * into r from public.raids x where x.raid_type = p_type and (x.created_by = uid or x.leader_id = uid) order by x.starts_at desc limit 1;
  if found then
    return jsonb_build_object('weekday', extract(dow from (r.starts_at at time zone 'Asia/Seoul'))::int, 'time', to_char(r.starts_at at time zone 'Asia/Seoul', 'HH24:MI'),
                              'tank', r.tank_slots, 'healer', r.healer_slots, 'dps', r.dps_slots, 'min_ilvl', r.min_ilvl, 'note', r.note, 'auto_open', false,
                              'template_id', null, 'dungeon', info.dungeon, 'size', info.size);
  end if;
  return jsonb_build_object('weekday', null, 'time', '20:00', 'tank', info.tank, 'healer', info.healer, 'dps', info.dps,
                            'min_ilvl', null, 'note', null, 'auto_open', false, 'template_id', null, 'dungeon', info.dungeon, 'size', info.size);
end $$;

-- 모집 올리기. p_repeat 가 true 면 "매주 자동 반복"으로 저장해서 다음 주부터 월요일 0시에 알아서 열린다.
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

-- 모집 수정. p_remember 가 true 면 반복 설정에도 같은 값을 저장해서 다음 주에 그대로 올라온다.
create or replace function public.update_raid(p_raid uuid, p_tank int, p_healer int, p_dps int, p_min_ilvl int, p_note text, p_extra_needs text,
                                              p_leader uuid, p_change_leader boolean, p_remember boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.raids%rowtype;
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  if p_change_leader and not public.is_officer() then
    raise exception '공대장 지정은 관리자·길마만 할 수 있습니다.';
  end if;
  if coalesce(p_tank, 0) < 0 or coalesce(p_healer, 0) < 0 or coalesce(p_dps, 0) < 0 or coalesce(p_min_ilvl, 0) < 0 then
    raise exception '숫자가 올바르지 않습니다.';
  end if;
  update public.raids
     set tank_slots = p_tank, healer_slots = p_healer, dps_slots = p_dps, min_ilvl = p_min_ilvl,
         note = nullif(trim(p_note), ''), extra_needs = nullif(trim(p_extra_needs), ''),
         leader_id = case when p_change_leader then p_leader else leader_id end
   where id = p_raid
   returning * into r;
  if coalesce(p_remember, false) and r.template_id is not null then
    update public.raid_templates
       set tank_slots = p_tank, healer_slots = p_healer, dps_slots = p_dps, min_ilvl = p_min_ilvl, note = nullif(trim(p_note), ''),
           leader_id = r.leader_id
     where id = r.template_id;
  end if;
end $$;

create or replace function public.cancel_raid(p_raid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  update public.raids set status = 'cancelled' where id = p_raid;
end $$;

-- 내 반복 모집 목록 / 자동 반복 켜기·끄기·삭제
create or replace function public.get_my_templates() returns table (
  id text, name text, raid_type text, weekday smallint, start_time text, tank_slots int, healer_slots int, dps_slots int,
  min_ilvl int, note text, auto_open boolean, leader_name text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.raid_type, t.weekday, to_char(t.start_time, 'HH24:MI'), t.tank_slots, t.healer_slots, t.dps_slots,
         t.min_ilvl, t.note, t.auto_open, p.display_name
  from public.raid_templates t
  left join public.profiles p on p.id = t.leader_id
  where t.active and t.raid_type is not null
    and (public.is_officer() or (public.is_raid_manager() and (t.created_by = (select auth.uid()) or t.leader_id = (select auth.uid()))))
  order by t.weekday, t.start_time;
$$;

create or replace function public.set_template_auto(p_id text, p_auto boolean, p_delete boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
begin
  if not exists (select 1 from public.raid_templates t where t.id = p_id
                  and (public.is_officer() or (public.is_raid_manager() and (t.created_by = uid or t.leader_id = uid)))) then
    raise exception '권한이 없거나 설정을 찾을 수 없습니다.';
  end if;
  if coalesce(p_delete, false) then
    update public.raid_templates set active = false, auto_open = false where id = p_id;   -- 지난 모집 기록은 남기고 반복만 끈다
  else
    update public.raid_templates set auto_open = p_auto where id = p_id;
  end if;
end $$;

-- ───── 9. 레이드 목록 ─────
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
         (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.role = 'tank'   and s.status = 'confirmed'),
         (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.role = 'healer' and s.status = 'confirmed'),
         (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.role = 'dps'    and s.status = 'confirmed'),
         (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.status = 'signed'),
         (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.status = 'waitlist'),
         ms.id, ms.status, ms.role,
         public.can_manage_raid(r.id)
  from public.raids r
  left join public.profiles p on p.id = r.leader_id
  left join public.raid_signups ms on ms.raid_id = r.id and ms.profile_id = (select auth.uid()) and ms.status <> 'cancelled'
  where public.is_member() and r.status <> 'cancelled' and r.starts_at > now() - interval '12 hours'
  order by r.starts_at;
$$;

-- ───── 10. 신청자·편성 목록 ─────
create or replace function public.get_raid_signups(p_raid uuid) returns table (
  signup_id uuid, character_name text, class text, spec text, role text, kind text, swap_ok boolean, swap_spec text, ilvl int,
  status text, external boolean, memo text, signed_at timestamptz, late_cancel boolean, is_me boolean, who text, dm_status text)
language sql stable security definer set search_path = '' as $$
  select s.id, coalesce(s.char_name, c.name), coalesce(s.class, c.class), s.spec, s.role, cs.kind, s.swap_ok, s.swap_spec, s.ilvl,
         s.status, s.external, s.memo, s.signed_at,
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
    and (s.status <> 'cancelled' or (s.late_cancel and public.can_manage_raid(p_raid)))
  order by case s.status when 'confirmed' then 1 when 'signed' then 2 when 'waitlist' then 3 when 'declined' then 4 else 5 end, s.signed_at;
$$;

-- ───── 11. 신청 (공대장이 수락해야 자리가 정해진다. 선착순 자동 확정은 하지 않는다) ─────
create or replace function public.apply_raid(p_raid uuid, p_character uuid, p_spec text, p_swap_ok boolean, p_swap_spec text, p_ilvl int, p_memo text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.raids%rowtype;
  c public.characters%rowtype;
  new_role text;
  cur public.raid_signups%rowtype;
begin
  if not public.is_member() then
    raise exception '승인된 길드원만 신청할 수 있습니다.';
  end if;
  select * into r from public.raids where id = p_raid for update;
  if not found or r.status <> 'open' then
    raise exception '신청할 수 없는 모집입니다.';
  end if;
  if now() < r.signup_opens_at then
    raise exception '아직 신청이 열리지 않았습니다.';
  end if;
  if now() >= coalesce(r.signup_closes_at, r.starts_at) then
    raise exception '신청이 마감되었습니다.';
  end if;
  select * into c from public.characters where id = p_character and owner = uid;
  if not found then
    raise exception '내 캐릭터가 아닙니다.';
  end if;
  select cs.role into new_role from public.class_specs cs where cs.class = c.class and cs.spec = p_spec;
  if new_role is null then
    raise exception '직업과 특성이 맞지 않습니다.';
  end if;
  if coalesce(p_swap_ok, false) then
    if p_swap_spec is null or p_swap_spec = p_spec or not exists (select 1 from public.class_specs cs where cs.class = c.class and cs.spec = p_swap_spec) then
      raise exception '스왑 가능한 다른 특성을 골라 주세요.';
    end if;
  end if;
  if p_ilvl is not null and (p_ilvl < 0 or p_ilvl > 300) then
    raise exception '템레벨이 올바르지 않습니다.';
  end if;

  select * into cur from public.raid_signups where raid_id = p_raid and profile_id = uid and status <> 'cancelled';
  if found and cur.status = 'confirmed' then
    raise exception '이미 수락된 신청입니다. 바꾸려면 공대장에게 말해 주세요.';
  end if;
  if found and cur.status = 'declined' then
    raise exception '이 모집은 신청이 반려되었습니다. 공대장에게 문의해 주세요.';
  end if;

  insert into public.raid_signups (raid_id, profile_id, character_id, role, status, char_name, class, spec, swap_ok, swap_spec, ilvl, memo)
  values (p_raid, uid, p_character, new_role, 'signed', c.name, c.class, p_spec, coalesce(p_swap_ok, false), case when coalesce(p_swap_ok, false) then p_swap_spec end, p_ilvl, nullif(trim(p_memo), ''))
  on conflict (raid_id, profile_id) do update
    set character_id = excluded.character_id, role = excluded.role,
        status = case when public.raid_signups.status = 'waitlist' then 'waitlist' else 'signed' end,
        char_name = excluded.char_name, class = excluded.class, spec = excluded.spec, swap_ok = excluded.swap_ok, swap_spec = excluded.swap_spec,
        ilvl = excluded.ilvl, memo = excluded.memo, signed_at = now(), cancelled_at = null, late_cancel = false;

  -- 다음 신청부터는 이 캐릭터의 기본값으로 불러온다
  update public.characters
     set spec = p_spec, role = new_role, swap_ok = coalesce(p_swap_ok, false), swap_spec = case when coalesce(p_swap_ok, false) then p_swap_spec end,
         ilvl = coalesce(p_ilvl, ilvl)
   where id = p_character;
  return 'signed';
end $$;

-- 신청 취소 (수락된 뒤 시작 3시간 이내에 취소하면 공대장에게만 "늦은 취소"로 표시)
create or replace function public.cancel_signup(p_raid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.raids%rowtype;
  s public.raid_signups%rowtype;
begin
  select * into r from public.raids where id = p_raid for update;
  if not found then
    raise exception '모집을 찾을 수 없습니다.';
  end if;
  select * into s from public.raid_signups where raid_id = p_raid and profile_id = uid and status <> 'cancelled';
  if not found then
    raise exception '취소할 신청이 없습니다.';
  end if;
  if now() >= r.starts_at then
    raise exception '이미 시작한 레이드는 취소할 수 없습니다.';
  end if;
  update public.raid_signups
     set status = 'cancelled', cancelled_at = now(),
         late_cancel = (s.status = 'confirmed' and r.starts_at - now() < interval '3 hours')
   where id = s.id;
end $$;

-- ───── 12. 공대장: 수락 / 대기 / 반려 / 신청으로 되돌리기 ─────
create or replace function public.set_signup_status(p_signup uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
begin
  if p_status not in ('confirmed', 'signed', 'waitlist', 'declined') then
    raise exception '상태가 올바르지 않습니다.';
  end if;
  select raid_id into rid from public.raid_signups where id = p_signup;
  if rid is null then
    raise exception '신청을 찾을 수 없습니다.';
  end if;
  if not public.can_manage_raid(rid) then
    raise exception '권한이 없습니다.';
  end if;
  perform 1 from public.raids where id = rid for update;
  update public.raid_signups
     set status = p_status,
         confirmed_at = case when p_status = 'confirmed' then coalesce(confirmed_at, now()) else null end,
         dm_status = case when p_status = 'confirmed' then dm_status else null end
   where id = p_signup and status <> 'cancelled';
end $$;

-- 공대장이 신청자의 직업 역할·특성·템레벨을 고친다 (엑셀의 '역할변경' 칸)
create or replace function public.edit_signup(p_signup uuid, p_spec text, p_role text, p_ilvl int, p_swap_ok boolean, p_swap_spec text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.raid_signups%rowtype;
  cls text;
begin
  select * into s from public.raid_signups where id = p_signup;
  if not found then
    raise exception '신청을 찾을 수 없습니다.';
  end if;
  if not public.can_manage_raid(s.raid_id) then
    raise exception '권한이 없습니다.';
  end if;
  if p_role not in ('tank', 'healer', 'dps') then
    raise exception '역할이 올바르지 않습니다.';
  end if;
  cls := coalesce(s.class, (select c.class from public.characters c where c.id = s.character_id));
  if p_spec is not null and not exists (select 1 from public.class_specs cs where cs.class = cls and cs.spec = p_spec) then
    raise exception '직업과 특성이 맞지 않습니다.';
  end if;
  update public.raid_signups
     set spec = p_spec, role = p_role, ilvl = p_ilvl, swap_ok = coalesce(p_swap_ok, false), swap_spec = case when coalesce(p_swap_ok, false) then p_swap_spec end
   where id = p_signup;
end $$;

-- ───── 13. 신청 없이 외부 인원을 바로 편성에 넣기 (공대장) ─────
create or replace function public.add_external(p_raid uuid, p_name text, p_class text, p_spec text, p_ilvl int, p_swap_ok boolean, p_swap_spec text, p_memo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_role text;
  sid uuid;
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception '캐릭터 이름을 입력해 주세요.';
  end if;
  select cs.role into new_role from public.class_specs cs where cs.class = p_class and cs.spec = p_spec;
  if new_role is null then
    raise exception '직업과 특성이 맞지 않습니다.';
  end if;
  if exists (select 1 from public.raid_signups s where s.raid_id = p_raid and lower(s.char_name) = lower(trim(p_name)) and s.status <> 'cancelled') then
    raise exception '이미 명단에 있는 캐릭터입니다.';
  end if;
  insert into public.raid_signups (raid_id, profile_id, character_id, role, status, char_name, class, spec, swap_ok, swap_spec, ilvl, memo, external, confirmed_at)
  values (p_raid, null, null, new_role, 'confirmed', trim(p_name), p_class, p_spec, coalesce(p_swap_ok, false), case when coalesce(p_swap_ok, false) then p_swap_spec end, p_ilvl, nullif(trim(p_memo), ''), true, now())
  returning id into sid;
  return sid;
end $$;

create or replace function public.remove_external(p_signup uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
begin
  select raid_id into rid from public.raid_signups where id = p_signup and external;
  if rid is null then
    raise exception '외부 인원 신청을 찾을 수 없습니다.';
  end if;
  if not public.can_manage_raid(rid) then
    raise exception '권한이 없습니다.';
  end if;
  delete from public.raid_signups where id = p_signup;
end $$;

-- ───── 13-2. 4단계(출석)와 맞추기: 이제는 "수락된(confirmed)" 사람만 출석 대상이다. 외부 인원은 계정이 없어 제외 ─────
create or replace function public.get_raid_attendance(p_raid uuid) returns table (
  profile_id uuid, display_name text, character_name text, class text, role text, signup_status text, attendance text)
language sql stable security definer set search_path = '' as $$
  select s.profile_id, p.display_name, coalesce(s.char_name, c.name), coalesce(s.class, c.class), s.role, s.status, a.attendance
  from public.raid_signups s
  join public.profiles p on p.id = s.profile_id
  left join public.characters c on c.id = s.character_id
  left join public.raid_attendance a on a.raid_id = s.raid_id and a.profile_id = s.profile_id
  where s.raid_id = p_raid and s.status = 'confirmed' and s.profile_id is not null and public.can_manage_raid(p_raid)
  order by coalesce(s.char_name, c.name);
$$;

create or replace function public.record_attendance(p_raid uuid, p_rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.raids%rowtype;
  x record;
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  select * into r from public.raids where id = p_raid;
  if not found then
    raise exception '레이드를 찾을 수 없습니다.';
  end if;
  if now() < r.starts_at then
    raise exception '시작 전에는 출석을 기록할 수 없습니다.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception '형식이 올바르지 않습니다.';
  end if;
  for x in select * from jsonb_to_recordset(p_rows) as t(profile_id uuid, attendance text) loop
    if not exists (select 1 from public.raid_signups s where s.raid_id = p_raid and s.profile_id = x.profile_id and s.status = 'confirmed') then
      raise exception '이 레이드에 수락된 사람이 아닙니다.';
    end if;
    if x.attendance is null or x.attendance = '' then
      delete from public.raid_attendance where raid_id = p_raid and profile_id = x.profile_id;
    elsif x.attendance in ('attended', 'late', 'noshow') then
      insert into public.raid_attendance (raid_id, profile_id, attendance) values (p_raid, x.profile_id, x.attendance)
      on conflict (raid_id, profile_id) do update set attendance = excluded.attendance, recorded_at = now();
    else
      raise exception '출석 값이 올바르지 않습니다.';
    end if;
  end loop;
end $$;

create or replace function public.get_past_raids(p_limit int default 20) returns table (
  id uuid, name text, starts_at timestamptz, dungeon text, size int, status text,
  summary text, cleared text, attended_count int, late_count int, noshow_count int, signup_count int, can_manage boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, r.starts_at, r.dungeon, r.size, r.status, rr.summary, rr.cleared,
         (select count(*)::int from public.raid_attendance a where a.raid_id = r.id and a.attendance = 'attended'),
         (select count(*)::int from public.raid_attendance a where a.raid_id = r.id and a.attendance = 'late'),
         (select count(*)::int from public.raid_attendance a where a.raid_id = r.id and a.attendance = 'noshow'),
         (select count(*)::int from public.raid_signups s where s.raid_id = r.id and s.status = 'confirmed'),
         public.can_manage_raid(r.id)
  from public.raids r
  left join public.raid_results rr on rr.raid_id = r.id
  where public.is_member() and r.starts_at <= now() and r.status <> 'cancelled'
  order by r.starts_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

-- ───── 14. 함수 실행 권한 ─────
revoke all on function public.open_week_raids() from public, anon, authenticated;       -- 시스템(cron)만
revoke all on function
  public.is_raid_manager(), public.raid_type_info(text), public.ensure_raids(), public.get_recruit_defaults(text),
  public.create_raid(text, timestamptz, int, int, int, int, text, boolean),
  public.update_raid(uuid, int, int, int, int, text, text, uuid, boolean, boolean), public.cancel_raid(uuid),
  public.get_my_templates(), public.set_template_auto(text, boolean, boolean),
  public.get_raids(), public.get_raid_signups(uuid),
  public.apply_raid(uuid, uuid, text, boolean, text, int, text), public.cancel_signup(uuid),
  public.set_signup_status(uuid, text), public.edit_signup(uuid, text, text, int, boolean, text),
  public.add_external(uuid, text, text, text, int, boolean, text, text), public.remove_external(uuid)
  from public, anon;
grant execute on function
  public.is_raid_manager(), public.raid_type_info(text), public.ensure_raids(), public.get_recruit_defaults(text),
  public.create_raid(text, timestamptz, int, int, int, int, text, boolean),
  public.update_raid(uuid, int, int, int, int, text, text, uuid, boolean, boolean), public.cancel_raid(uuid),
  public.get_my_templates(), public.set_template_auto(text, boolean, boolean),
  public.get_raids(), public.get_raid_signups(uuid),
  public.apply_raid(uuid, uuid, text, boolean, text, int, text), public.cancel_signup(uuid),
  public.set_signup_status(uuid, text), public.edit_signup(uuid, text, text, int, boolean, text),
  public.add_external(uuid, text, text, text, int, boolean, text, text), public.remove_external(uuid)
  to authenticated;

-- ───── 15. 월요일 0시(한국 시간) 자동 열기 예약 ─────
-- 한국 월요일 00:00 = UTC 일요일 15:00. pg_cron 확장이 켜져 있어야 한다. 못 켜도 화면을 여는 순간 ensure_raids 가 같은 일을 하므로 기능은 유지된다.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule('open-week-raids') where exists (select 1 from cron.job where jobname = 'open-week-raids');
  perform cron.schedule('open-week-raids', '0 15 * * 0', 'select public.open_week_raids()');
exception when others then
  raise notice 'pg_cron 예약은 건너뜁니다 (%). 대시보드 → Integrations → Cron 에서 켠 뒤 이 파일을 다시 실행하세요.', sqlerrm;
end $$;
