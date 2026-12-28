// 길드원이 신청을 취소하면, 그 모집의 공대장(그리고 모집을 올린 사람)에게 디스코드 DM으로 알린다.
//
// 비밀값(Supabase → Edge Functions → Secrets): DISCORD_BOT_TOKEN (notify-accept 와 같은 것)
// 호출: 신청을 취소한 길드원의 화면이 cancel_signup 직후에 { raid_id } 로 부른다.
//
// 안전장치
//   · 호출한 사람의 로그인 정보로 "본인이 방금 취소한 신청"만 알린다 (남의 이름으로 DM을 만들 수 없다).
//   · 같은 취소를 두 번 알리지 않는다 (raid_signups.cancel_dm_at 에 기록).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLE: Record<string, string> = { tank: '🛡️ 탱', healer: '💚 힐', dps: '⚔️ 딜' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const botToken = Deno.env.get('DISCORD_BOT_TOKEN');
    if (!botToken) return json({ error: '디스코드 봇 토큰이 아직 설정되지 않았습니다.' }, 200);

    const { raid_id } = await req.json();
    if (!raid_id) return json({ error: 'raid_id 가 없습니다.' }, 400);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(jwt);
    const uid = u?.user?.id;
    if (!uid) return json({ error: '로그인이 필요합니다.' }, 200);

    // 본인이 취소한 가장 최근 신청 (아직 알리지 않은 것, 최근 30분 이내)
    const { data: s } = await admin
      .from('raid_signups')
      .select('id, status, char_name, class, spec, role, late_cancel, cancelled_at, cancel_dm_at')
      .eq('raid_id', raid_id).eq('profile_id', uid).eq('status', 'cancelled')
      .order('cancelled_at', { ascending: false }).limit(1).maybeSingle();
    if (!s) return json({ error: '취소된 신청을 찾을 수 없습니다.' }, 200);
    if (s.cancel_dm_at) return json({ ok: true, already: true });
    if (!s.cancelled_at || Date.now() - new Date(s.cancelled_at).getTime() > 30 * 60 * 1000) return json({ error: '오래된 취소는 알리지 않습니다.' }, 200);

    const [{ data: r }, { data: me }] = await Promise.all([
      admin.from('raids').select('name, starts_at, leader_id, created_by').eq('id', raid_id).single(),
      admin.from('profiles').select('display_name').eq('id', uid).single(),
    ]);
    if (!r) return json({ error: '모집을 찾을 수 없습니다.' }, 200);

    // 받는 사람: 공대장 + 모집을 올린 사람 (중복 제거, 취소한 본인은 제외)
    const ids = [...new Set([r.leader_id, r.created_by].filter((x): x is string => !!x && x !== uid))];
    if (!ids.length) return json({ ok: true, skipped: '받을 사람이 없습니다.' });
    const { data: targets } = await admin.from('profiles').select('id, discord_id').in('id', ids);

    const when = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(r.starts_at));
    const embed = {
      title: s.late_cancel ? '🚨 공격대 신청 취소 (시작 3시간 이내)' : '⚠️ 공격대 신청이 취소되었습니다',
      color: s.late_cancel ? 0xe03131 : 0xf08c00,
      description: `**${r.name}**\n🕒 ${when} (한국 시간)\n\n👤 취소한 사람: **${me?.display_name ?? '알 수 없음'}**\n🎮 ${s.char_name} · ${s.class}${s.spec ? ` · ${s.spec}` : ''} · ${ROLE[s.role] ?? s.role}${s.late_cancel ? '\n\n⏰ 확정된 사람이 시작 3시간 안에 취소했습니다. 자리를 다시 채워 주세요.' : ''}\n\n편성 화면에서 빈자리를 확인해 주세요.`,
      footer: { text: '오늘도 평화로운 호드 생활' },
    };

    const dh = { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' };
    let sent = 0;
    const reasons: string[] = [];
    for (const t of targets ?? []) {
      if (!t.discord_id) { reasons.push('디스코드 ID 없음'); continue; }
      const ch = await fetch('https://discord.com/api/v10/users/@me/channels', { method: 'POST', headers: dh, body: JSON.stringify({ recipient_id: t.discord_id }) });
      if (!ch.ok) { reasons.push(`디스코드 오류 ${ch.status}`); continue; }
      const { id } = await ch.json();
      const m = await fetch(`https://discord.com/api/v10/channels/${id}/messages`, { method: 'POST', headers: dh, body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }) });
      if (m.ok) sent++;
      else {
        const j = await m.json().catch(() => ({}));
        reasons.push(j.code === 50007 ? '상대가 서버 멤버의 DM을 막아 두었습니다.' : `디스코드 오류 ${j.code ?? m.status}`);
      }
    }
    if (sent > 0) await admin.from('raid_signups').update({ cancel_dm_at: new Date().toISOString() }).eq('id', s.id);
    return json(sent > 0 ? { ok: true, sent } : { error: reasons.join(', ') || 'DM 전송에 실패했습니다.' });
  } catch (err) {
    return json({ error: String((err as Error)?.message ?? err) }, 200);
  }
});
