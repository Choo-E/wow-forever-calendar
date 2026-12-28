// 공용 게임 자료: 직업 목록 · 직업별 특성(역할) 표 · 전투정보실 조회.
// 직업·특성 표는 데이터베이스(class_specs, supabase/stage5-recruit.sql)에서 한 번만 불러와 기억해 둔다.
(function () {
  const sb = window.sb;
  const CLASSES = ['전사', '성기사', '사냥꾼', '도적', '사제', '주술사', '마법사', '흑마법사', '드루이드'];
  const ROLES = { tank: '탱', healer: '힐', dps: '딜' };
  const ROLE_ICON = { tank: '🛡️', healer: '💚', dps: '⚔️' };
  const KIND = { melee: '근딜', ranged: '원딜' };

  let specsPromise = null;
  // [{ class, spec, role, kind }] — 표가 아직 없으면(SQL 미실행) 빈 배열을 돌려준다
  function specs() {
    if (!sb) return Promise.resolve([]);
    if (!specsPromise) {
      specsPromise = sb
        .from('class_specs')
        .select('class, spec, role, kind')
        .then((r) => (r.error ? [] : r.data || []))
        .catch(() => []);
    }
    return specsPromise;
  }

  // 전투정보실(블리자드 API)에서 캐릭터 정보를 가져온다. 서버 함수(armory-lookup)가 연결돼 있어야 동작한다.
  async function armory(name) {
    if (!sb) throw new Error('로그인 기능이 연결되지 않았습니다.');
    const { data, error } = await sb.functions.invoke('armory-lookup', { body: { name } });
    if (error) {
      let msg = error.message || '조회에 실패했습니다.';
      try {
        const j = await error.context.json();
        if (j && j.error) msg = j.error;
      } catch (_) {
        /* 본문이 없으면 기본 문구 사용 */
      }
      if (/not found|404|Failed to send/i.test(msg)) msg = '전투정보실 조회 기능이 아직 연결되지 않았습니다. 직접 입력해 주세요.';
      throw new Error(msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data; // { class, level, ilvl, spec } (모르는 값은 null)
  }

  const specsOf = (list, cls) => list.filter((s) => s.class === cls);
  const specOptions = (list, cls, selected, placeholder) =>
    `${placeholder ? `<option value="">${placeholder}</option>` : ''}${specsOf(list, cls)
      .map((s) => `<option value="${s.spec}"${s.spec === selected ? ' selected' : ''}>${s.spec} (${ROLES[s.role]}${s.kind ? '·' + KIND[s.kind] : ''})</option>`)
      .join('')}`;

  window.hlGame = { CLASSES, ROLES, ROLE_ICON, KIND, specs, armory, specsOf, specOptions };
})();
