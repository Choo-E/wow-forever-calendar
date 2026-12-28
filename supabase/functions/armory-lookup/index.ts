// 캐릭터 이름으로 블리자드 전투정보실(공식 API)에서 직업·레벨·템레벨·(가능하면) 특성을 가져온다.
//
// 비밀값(Supabase → Edge Functions → Secrets 에만 둔다. 파일·대화·커밋에는 절대 적지 않는다)
//   BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET   (https://develop.battle.net 에서 만든 API 클라이언트)
//   BLIZZARD_REGION   선택. 기본값 kr (us / eu / kr / tw)
//
// ⚠️ WoW Forever API 는 아직 공식 문서가 없다(커뮤니티가 확인한 경로를 쓴다). 응답 모양이 바뀌면 이 함수만 고치면 된다.
//   - 캐릭터는 "이름 성" 형태이고 주소(slug)는 {이름}-{성} 소문자. 공백은 '-' 로 바꾼다.
//   - 레벨 10 이상이고 로그아웃한 뒤에야 조회된다.
//   - 특성(active_spec)은 응답에 없다 → /specializations 의 사용 포인트가 가장 많은 트리로 추정한다(못 찾으면 null).
// 첫 시험 때는 body 에 { "name": "...", "debug": true } 를 넣으면 응답의 키 목록을 같이 돌려줘서 모양을 확인할 수 있다.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

let cached: { token: string; exp: number } | null = null;
async function getToken(id: string, secret: string) {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const r = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${id}:${secret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw new Error('블리자드 인증에 실패했습니다. (클라이언트 ID/시크릿을 확인해 주세요)');
  const j = await r.json();
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return cached.token;
}

// 응답 안에서 이름·사용 포인트 쌍을 찾아 가장 많이 쓴 특성 이름을 고른다 (모양을 몰라도 동작하게 재귀로 훑는다)
function guessSpec(node: unknown): string | null {
  const found: { name: string; points: number }[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') {
      const o = n as Record<string, any>;
      const name = o.specialization_name ?? o.specialization?.name ?? o.tree_name ?? o.name;
      const pts = o.spent_points ?? o.points_spent ?? o.total_points;
      if (typeof name === 'string' && typeof pts === 'number') found.push({ name, points: pts });
      Object.values(o).forEach(walk);
    }
  };
  walk(node);
  found.sort((a, b) => b.points - a.points);
  return found.length && found[0].points > 0 ? found[0].name : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    const id = Deno.env.get('BLIZZARD_CLIENT_ID');
    const secret = Deno.env.get('BLIZZARD_CLIENT_SECRET');
    if (!id || !secret) return json({ error: '블리자드 API 키가 아직 설정되지 않았습니다.' });
    const region = (Deno.env.get('BLIZZARD_REGION') ?? 'kr').toLowerCase();

    // 로그인한 사람만 쓸 수 있다 (남이 키를 소모하지 못하게)
    const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: u } = await caller.auth.getUser();
    if (!u?.user) return json({ error: '로그인이 필요합니다.' });

    const { name, debug } = await req.json();
    const slug = String(name ?? '').trim().toLowerCase().replace(/\s+/g, '-');
    if (!slug || slug.length > 40) return json({ error: '캐릭터 이름을 확인해 주세요.' });

    const token = await getToken(id, secret);
    const base = `https://${region}.api.blizzard.com/profile/wow/character/${encodeURIComponent(slug)}`;
    const q = `?namespace=profile-forever-${region}&locale=ko_KR`;
    const get = (path: string) => fetch(`${base}${path}${q}`, { headers: { Authorization: `Bearer ${token}` } });

    const pr = await get('');
    if (pr.status === 404) return json({ error: '캐릭터를 찾지 못했습니다. (이름·성을 정확히 / 레벨 10 이상 / 로그아웃 후에 조회됩니다)' });
    if (!pr.ok) return json({ error: `전투정보실 조회에 실패했습니다. (${pr.status})` });
    const profile = await pr.json();

    let ilvl: number | null = profile.equipped_item_level ?? profile.average_item_level ?? null;
    let eqDebug: unknown = null;
    if (ilvl == null) {
      const er = await get('/equipment');
      if (debug) {
        const j = er.ok ? await er.clone().json() : null;
        const first = j && typeof j === 'object' ? ((j as any).equipped_items ?? [])[0] : null;
        eqDebug = { status: er.status, keys: j ? Object.keys(j) : null, firstItemKeys: first ? Object.keys(first) : null, firstLevel: first?.level ?? null, firstSlot: first?.slot ?? null, count: j ? ((j as any).equipped_items ?? []).length : null };
      }
      if (er.ok) {
        const items = ((await er.json()).equipped_items ?? []).filter((i: any) => !['SHIRT', 'TABARD'].includes(i.slot?.type));
        const lv = items.map((i: any) => i.level?.value).filter((x: unknown) => typeof x === 'number') as number[];
        if (lv.length) ilvl = Math.round(lv.reduce((a, b) => a + b, 0) / lv.length);
      }
    }

    let spec: string | null = profile.active_spec?.name ?? null;
    let specRaw: unknown = null;
    if (!spec) {
      const sr = await get('/specializations');
      if (sr.ok) {
        specRaw = await sr.json();
        spec = guessSpec(specRaw);
      }
    }

    const fullName = [profile.name, profile.surname].filter((x: unknown) => typeof x === 'string' && x).join(' ');
    const out: Record<string, unknown> = { name: fullName || null, class: profile.character_class?.name ?? null, level: profile.level ?? null, ilvl, spec };
    if (debug) out.debug = { profileKeys: Object.keys(profile), specKeys: specRaw && typeof specRaw === 'object' ? Object.keys(specRaw as object) : null, equipment: eqDebug };
    return json(out);
  } catch (err) {
    return json({ error: String((err as Error)?.message ?? err) });
  }
});
