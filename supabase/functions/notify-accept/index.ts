// 공대장이 편성을 "확정"한 뒤, 자리에 앉은 길드원에게 확정 DM(디스코드 개인 메시지)을 보낸다.
// (앉히기만으로는 보내지 않는다. 확정 전에는 거절한다.)
//
// 비밀값(Supabase → Edge Functions → Secrets 에만 둔다. 파일·대화·커밋에는 절대 적지 않는다)
//   DISCORD_BOT_TOKEN  디스코드 봇 토큰
// (SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY 는 Supabase 가 자동으로 넣어 준다)
//
// 안전장치: 호출한 사람이 그 레이드를 관리할 수 있는지(공대장·관리자·길마) 데이터베이스 함수로 다시 확인한다.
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

    const { signup_id } = await req.json();
    if (!signup_id) return json({ error: 'signup_id 가 없습니다.' }, 400);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: s, error: e1 } = await admin
      .from('raid_signups')
      .select('id, raid_id, status, profile_id, char_name, class, spec, role, external, roster_ok_at')
      .eq('id', signup_id)
      .single();
    if (e1 || !s) return json({ error: '신청을 찾을 수 없습니다.' }, 200);

    // 호출한 사람의 권한 확인 (그 사람의 로그인 정보로 데이터베이스 함수를 부른다)
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: ok } = await caller.rpc('can_manage_raid', { rid: s.raid_id });
    if (!ok) return json({ error: '이 레이드를 관리할 권한이 없습니다.' }, 200);

    if (s.status !== 'confirmed') return json({ error: '수락된 신청이 아닙니다.' }, 200);
    if (s.external || !s.profile_id) return json({ error: '외부 인원은 디스코드 알림을 보낼 수 없습니다.' }, 200);
    if (!s.roster_ok_at) return json({ error: '먼저 이 사람의 편성을 확정해 주세요.' }, 200);

    const [{ data: p }, { data: r }] = await Promise.all([
      admin.from('profiles').select('discord_id, display_name').eq('id', s.profile_id).single(),
      admin.from('raids').select('name, starts_at, note, leader_id').eq('id', s.raid_id).single(),
    ]);
    if (!p?.discord_id) return json({ error: '이 길드원의 디스코드 ID를 찾을 수 없습니다.' }, 200);
    let leader = '';
    if (r?.leader_id) {
      const { data: l } = await admin.from('profiles').select('display_name').eq('id', r.leader_id).single();
      leader = l?.display_name ?? '';
    }

    const when = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(r!.starts_at));
    const embed = {
      title: '✅ 공격대 편성이 확정되었습니다',
      color: 0x2f9e44,
      description: `**${r!.name}**\n🕒 ${when} (한국 시간)\n👤 ${s.char_name} · ${s.class}${s.spec ? ` · ${s.spec}` : ''} · ${ROLE[s.role] ?? s.role}${leader ? `\n🎖️ 공대장 ${leader}` : ''}${r!.note ? `\n📌 ${r!.note}` : ''}\n\n⏰ 레이드 출발 15분 전에 공초 드리겠습니다. **15분 전에 접속** 부탁드립니다.\n레이드 시간에 **디스코드 음성 채널 참석**을 부탁드립니다. 못 오게 되면 사이트에서 신청을 취소하거나 공대장에게 바로 알려 주세요.`,
      footer: { text: '오늘도 평화로운 호드 생활' },
    };

    const dh = { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' };
    const ch = await fetch('https://discord.com/api/v10/users/@me/channels', { method: 'POST', headers: dh, body: JSON.stringify({ recipient_id: p.discord_id }) });
    let sent = false;
    let reason = '';
    if (ch.ok) {
      const { id } = await ch.json();
      const m = await fetch(`https://discord.com/api/v10/channels/${id}/messages`, { method: 'POST', headers: dh, body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }) });
      sent = m.ok;
      if (!m.ok) {
        const j = await m.json().catch(() => ({}));
        reason = j.code === 50007 ? '상대가 서버 멤버의 DM을 막아 두었습니다.' : `디스코드 오류 ${j.code ?? m.status}`;
      }
    } else {
      reason = `디스코드 오류 ${ch.status}`;
    }

    await admin.from('raid_signups').update({ dm_status: sent ? 'sent' : 'failed', dm_at: new Date().toISOString() }).eq('id', s.id);
    return json(sent ? { ok: true } : { error: reason || 'DM 전송에 실패했습니다.' });
  } catch (err) {
    return json({ error: String((err as Error)?.message ?? err) }, 200);
  }
});
