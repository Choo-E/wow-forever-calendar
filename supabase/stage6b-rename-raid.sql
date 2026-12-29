-- 6단계 보충: 공대장이 모집 중간에 모집 글(제목)을 고칠 수 있게 한다.
--   · 모집 글은 raids.name. 이 모집만 바뀌고, 반복 설정(템플릿)의 이름과 다음 주 모집은 그대로다.
--   · 그 모집을 관리할 수 있는 사람(공대장·관리자·길마)만 가능. 여러 번 실행해도 안전.
create or replace function public.rename_raid(p_raid uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  nm text := nullif(trim(p_name), '');
begin
  if not public.can_manage_raid(p_raid) then
    raise exception '권한이 없습니다.';
  end if;
  if nm is null or char_length(nm) > 200 then
    raise exception '모집 글은 1~200자로 적어 주세요.';
  end if;
  update public.raids set name = nm where id = p_raid and status <> 'cancelled';
  if not found then
    raise exception '모집을 찾을 수 없습니다.';
  end if;
end $$;

revoke all on function public.rename_raid(uuid, text) from public, anon;
grant execute on function public.rename_raid(uuid, text) to authenticated;
