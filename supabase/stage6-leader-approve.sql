-- ═════════════════════════════════════════════════════════
-- 6단계: 공대장도 "가입 승인"을 할 수 있게 한다.
--   · 공대장(raid_leader)은 '승인 대기(pending)' 사람을 신입/정회원으로 올리는 일만 할 수 있다.
--   · 이미 승인된 길드원의 등급 바꾸기, 관리자·공대장 지정은 그대로 관리자·길마만 한다.
--   · 공대장이 볼 수 있는 것도 '승인 대기 사람의 프로필과 그 사람이 등록한 캐릭터'뿐이다.
--   여러 번 실행해도 안전.
-- ═════════════════════════════════════════════════════════

-- 공대장이 이 사람을 볼 수 있는가: (내가 공대장) 그리고 (그 사람이 승인 대기)
create or replace function public.leader_sees_pending(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_rank() = 'raid_leader', false)
     and exists (select 1 from public.profiles p where p.id = target and p.rank = 'pending');
$$;
revoke all on function public.leader_sees_pending(uuid) from public, anon;
grant execute on function public.leader_sees_pending(uuid) to authenticated;

drop policy if exists "공대장은 승인 대기 프로필 보기" on public.profiles;
create policy "공대장은 승인 대기 프로필 보기" on public.profiles for select to authenticated
  using (public.leader_sees_pending(id));

drop policy if exists "공대장은 승인 대기 캐릭터 보기" on public.characters;
create policy "공대장은 승인 대기 캐릭터 보기" on public.characters for select to authenticated
  using (public.leader_sees_pending(owner));

create or replace function public.set_rank(target uuid, new_rank public.guild_rank) returns void
language plpgsql security definer set search_path = '' as $$
declare
  caller_rank public.guild_rank := public.my_rank();
  old_rank    public.guild_rank;
begin
  if caller_rank is null or caller_rank not in ('raid_leader', 'officer', 'master') then
    raise exception '권한이 없습니다.';
  end if;
  select p.rank into old_rank from public.profiles p where p.id = target;
  if old_rank is null then
    raise exception '대상을 찾을 수 없습니다.';
  end if;
  -- 공대장은 "승인 대기 → 신입/정회원" 만 할 수 있다.
  if caller_rank = 'raid_leader' and not (old_rank = 'pending' and new_rank in ('newbie', 'member')) then
    raise exception '공대장은 가입 승인(신입·정회원)만 할 수 있습니다.';
  end if;
  -- 간부 이상 등급을 주거나 바꾸는 일, 길마의 등급을 바꾸는 일은 길마만 할 수 있다.
  if (new_rank in ('officer', 'master', 'raid_leader') or old_rank in ('officer', 'master', 'raid_leader')) and caller_rank <> 'master' then
    raise exception '길마만 할 수 있습니다.';
  end if;
  update public.profiles
     set rank = new_rank,
         approved_at = case when old_rank = 'pending' and new_rank <> 'pending' then now() else approved_at end,
         approved_by = case when old_rank = 'pending' and new_rank <> 'pending' then (select auth.uid()) else approved_by end
   where id = target;
end $$;
