-- 5단계 보충 9: 신청 취소 시 공대장에게 DM 보냄 표시 (Edge Function notify-cancel 이 기록)
--   · 같은 취소를 두 번 알리지 않기 위한 칸. 여러 번 실행해도 안전.
alter table public.raid_signups add column if not exists cancel_dm_at timestamptz;
