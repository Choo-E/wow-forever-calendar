// 레이드 탭: 공격대 모집(공대장) · 신청(길드원) · 수락·편성(공대장).
// 월레(wor.run)의 "신청 → 수락 → 탱/힐/딜 자리 채우기" 흐름을 디스코드 중심(폰 화면 우선)으로 옮긴 것이다.
// 권한·시간 판정은 모두 데이터베이스 함수(supabase/stage5-recruit.sql)가 한다. 이 화면은 보여 주고 요청만 보낸다.
(function () {
  const $ = (id) => document.getElementById(id);
  const sb = window.sb;
  const box = $('raidSignup');
  if (!box || !sb) return;

  const G = window.hlGame;
  const ROLES = G.ROLES;
  const ICON = G.ROLE_ICON;
  const KIND = G.KIND;
  const STATUS = { signed: '공대장 검토 중', waitlist: '대기', confirmed: '✅ 편성 확정', declined: '이번엔 선정되지 않았어요', cancelled: '취소' };
  const STATUS_LIST = { signed: '신청됨', waitlist: '대기', confirmed: '신청됨', declined: '선정 안 됨', cancelled: '취소' }; // 길드원 명단: 편성은 공대장만 본다
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  const LOOT_RULES = ['주사위팟', '올분골팟', '무득분골팟'];
  const TYPES = { 10: '지하 심굴 10인', 20: '하이잘 정상 20인', 40: '오닉시아의 둥지 40인' };
  const toast = (t, ok = true) => (window.hlToast ? window.hlToast(t, ok) : undefined);

  let ctx = { userId: null, rank: null };
  let raids = [];
  let chars = [];
  let specs = [];
  let leaders = [];
  let dbMissing = false;
  const openRaids = new Set(); // 펼쳐 둔 "편성/신청자" 칸
  const openApply = new Set(); // 펼쳐 둔 신청 양식
  const signupCache = {}; // raidId -> 신청자 목록
  const isMember = () => Boolean(ctx.userId && ctx.rank && ctx.rank !== 'pending');
  const isOfficer = () => ctx.rank === 'officer' || ctx.rank === 'master';
  const isRaidMgr = () => ['raid_leader', 'officer', 'master'].includes(ctx.rank);

  // ───── 한국 시간 표기 ─────
  const kst = (iso, opts) => Object.fromEntries(new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hourCycle: 'h23', ...opts }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  const fmtDate = (iso) => {
    const p = kst(iso, { month: 'numeric', day: 'numeric', weekday: 'short' });
    return `${p.month}/${p.day}(${p.weekday})`;
  };
  const fmtTime = (iso) => {
    const p = kst(iso, { hour: '2-digit', minute: '2-digit' });
    return `${p.hour}:${p.minute}`;
  };
  const fmtLeft = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000));
    if (m >= 1440) return `${Math.floor(m / 1440)}일 ${Math.floor((m % 1440) / 60)}시간`;
    if (m >= 60) return `${Math.floor(m / 60)}시간 ${m % 60}분`;
    return `${m}분`;
  };
  const slotText = (n, max) => (max == null ? `${n}` : `${n}/${max}`);
  const errText = (error) => {
    const m = (error && error.message) || String(error);
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(m))) return '__missing__';
    return m;
  };
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const roleOf = (cls, spec) => (specs.find((s) => s.class === cls && s.spec === spec) || {}).role || null;

  // ───── 불러오기 ─────
  // 같은 요청이 겹쳐 나가지 않게 한 번에 하나만 실행하고, 실행 중에 새 요청이 오면 끝난 뒤 한 번 더 한다.
  let running = null;
  let again = false;
  function load() {
    if (running) {
      again = true;
      return running;
    }
    running = doLoad().finally(() => {
      running = null;
      if (again) {
        again = false;
        load();
      }
    });
    return running;
  }

  async function doLoad() {
    syncBanner();
    $('raidSignupBlock').hidden = !isMember();
    $('raidAdminBlock').hidden = !isRaidMgr();
    if (!isMember()) return;
    const ens = await sb.rpc('ensure_raids');
    if (ens.error && errText(ens.error) === '__missing__') {
      dbMissing = true;
      box.innerHTML = '<div class="empty">레이드 모집 기능을 준비하고 있습니다. 잠시 후 다시 확인해 주세요.</div>';
      return;
    }
    dbMissing = false;
    const [r, c, sp] = await Promise.all([sb.rpc('get_raids'), sb.from('characters').select('id, name, class, role, is_main, spec, swap_ok, swap_spec, ilvl').eq('owner', ctx.userId).order('created_at'), G.specs()]);
    if (r.error) {
      box.innerHTML = `<div class="empty">레이드 목록을 불러오지 못했습니다. (${esc(errText(r.error))})</div>`;
      return;
    }
    raids = r.data || [];
    if (raids.length && raids[0].applicant_count === undefined) {
      // 화면은 새 버전인데 데이터베이스(5단계 SQL)가 아직 옛 버전인 경우
      dbMissing = true;
      box.innerHTML = '<div class="empty">레이드 모집 기능을 준비하고 있습니다. (관리자: stage5-recruit.sql 실행 필요)</div>';
      return;
    }
    chars = c.data || [];
    specs = sp;
    render();
    if (isRaidMgr()) loadAdmin();
  }

  // 로그인 상태에 맞게 안내 줄을 바꾼다
  function syncBanner() {
    const b = $('raidBanner');
    const panel = document.querySelector('[data-panel="raid"]');
    panel.classList.toggle('signup-live', isMember());
    if (isMember()) {
      b.hidden = true;
    } else if (ctx.userId) {
      b.hidden = false;
      b.innerHTML = '⏳ <b>승인 대기 중입니다.</b> 길마·관리자의 승인을 받으면 이 화면에서 레이드를 신청할 수 있습니다.';
    } else {
      b.hidden = false;
      b.innerHTML = '🔑 <b>레이드 신청은 로그인 후 이용할 수 있습니다.</b> 디스코드로 로그인하고 길마·관리자의 승인을 받으면 이 화면에서 직접 신청합니다.';
    }
  }

  // ───── 신청 양식 (길드원) ─────
  function applyForm(r) {
    if (!chars.length) return '<span class="muted">신청하려면 먼저 <a href="#/member">멤버 탭</a>에서 캐릭터를 등록해 주세요.</span>';
    if (!specs.length) return '<span class="muted">신청 기능을 준비하고 있습니다. (직업·특성 표 연결 전)</span>';
    const main = chars.find((c) => c.is_main) || chars[0];
    const cur = raids.find((x) => x.id === r.id);
    return `<form class="apply-form" data-raid="${esc(r.id)}">
      <div class="form-row">
        <label>캐릭터<select name="char">${chars.map((c) => `<option value="${esc(c.id)}"${c.id === main.id ? ' selected' : ''}>${c.is_main ? '★ ' : ''}${esc(c.name)} (${esc(c.class)})</option>`).join('')}</select></label>
        <label>특성<select name="spec" required></select></label>
        <label>템레벨<input name="ilvl" type="number" min="0" max="300" placeholder="예: 58"></label>
      </div>
      <div class="form-row">
        <label class="chk"><input name="swapok" type="checkbox"> 스왑 가능</label>
        <label>스왑 특성<select name="swapspec" disabled></select></label>
        <label class="grow">한마디 (선택)<input name="memo" type="text" maxlength="80" placeholder="예: 20시 정각 시작 가능"></label>
      </div>
      <div class="form-row"><button class="btn" type="submit">${cur && cur.my_signup_id ? '신청 내용 바꾸기' : '신청하기'}</button>${r.min_ilvl ? `<span class="muted">조건: 템레벨 ${esc(r.min_ilvl)} 이상</span>` : ''}</div>
    </form>`;
  }

  // 양식을 열거나 캐릭터를 바꿀 때 그 캐릭터의 기본 특성·스왑·템레벨을 채운다
  function fillApplyForm(f) {
    const c = chars.find((x) => x.id === f.char.value);
    if (!c) return;
    f.spec.innerHTML = G.specOptions(specs, c.class, c.spec, '특성 선택');
    f.swapspec.innerHTML = G.specOptions(specs, c.class, c.swap_spec, '스왑 특성 선택');
    f.swapok.checked = Boolean(c.swap_ok);
    f.swapspec.disabled = !c.swap_ok;
    f.ilvl.value = c.ilvl || '';
  }

  // ───── 레이드 카드 ─────
  function actionHtml(r) {
    const now = Date.now();
    const opens = new Date(r.signup_opens_at).getTime();
    const starts = new Date(r.starts_at).getTime();
    const closes = new Date(r.signup_closes_at || r.starts_at).getTime();
    const parts = [];
    if (r.my_signup_id) {
      const st = r.my_status;
      parts.push(`<span class="my-status st-${esc(st)}">내 신청: <b>${esc(STATUS[st] || st)}</b> · ${ICON[r.my_role] || ''} ${esc(ROLES[r.my_role] || '')}</span>`);
      if (now < starts && st !== 'declined') parts.push(`<button class="btn small danger" type="button" data-act="cancel" data-raid="${esc(r.id)}">❌ 신청 취소하기</button>`);
    }
    if (!r.my_signup_id || r.my_status === 'signed' || r.my_status === 'waitlist') {
      if (now < opens) parts.push(`<span class="muted">신청 오픈 <b>${esc(fmtDate(r.signup_opens_at))} ${esc(fmtTime(r.signup_opens_at))}</b> · 오픈까지 ${esc(fmtLeft(opens - now))}</span>`);
      else if (now >= closes) parts.push('<span class="muted">신청이 마감되었습니다.</span>');
      else parts.push(`<details class="apply" data-raid="${esc(r.id)}"${openApply.has(r.id) ? ' open' : ''}><summary class="btn small">${r.my_signup_id ? '신청 내용 바꾸기' : '✍️ 신청하기'}</summary>${applyForm(r)}</details>`);
    }
    return parts.join(' ');
  }

  function chips(r) {
    const cls = (n, max) => (max != null && n >= max ? ' full' : '');
    if (!r.can_manage) {
      // 일반 길드원: 모집 인원과 신청 인원만 (누가 앉았는지는 공대장만 본다)
      return `<div class="slots">
      <span class="slot">🛡️ 탱 ${r.tank_slots ?? '-'}</span><span class="slot">💚 힐 ${r.healer_slots ?? '-'}</span><span class="slot">⚔️ 딜 ${r.dps_slots ?? '-'}</span>
      <span class="slot wait">✍️ 신청 ${r.applicant_count}명</span></div>`;
    }
    return `<div class="slots">
      <span class="slot${cls(r.tank_count, r.tank_slots)}">🛡️ 탱 ${slotText(r.tank_count, r.tank_slots)}</span>
      <span class="slot${cls(r.healer_count, r.healer_slots)}">💚 힐 ${slotText(r.healer_count, r.healer_slots)}</span>
      <span class="slot${cls(r.dps_count, r.dps_slots)}">⚔️ 딜 ${slotText(r.dps_count, r.dps_slots)}</span>
      ${r.applicant_count ? `<span class="slot wait">✍️ 수락 대기 ${r.applicant_count}</span>` : ''}
      ${r.waitlist_count ? `<span class="slot wait">⏳ 대기 ${r.waitlist_count}</span>` : ''}
    </div>`;
  }

  function card(r) {
    const mark = r.can_manage ? '<span class="manager-tag" title="이 레이드를 관리할 수 있습니다">관리</span>' : '';
    const meta = [r.dungeon ? esc(r.dungeon) : '던전 미정', r.size ? `${r.size}인` : '정원 미정', r.leader_name ? `공대장 ${esc(r.leader_name)}` : '공대장 미정', r.min_ilvl ? `템렙 ${esc(r.min_ilvl)}+` : ''].filter(Boolean).join(' · ');
    const dd = kst(r.starts_at, { month: 'numeric', day: 'numeric', weekday: 'long' });
    const total = r.tank_count + r.healer_count + r.dps_count + r.applicant_count + r.waitlist_count;
    return `<article class="raid-card" data-raid="${esc(r.id)}">
      <div class="raid-head">
        <div class="event-date"><span class="m">${esc(dd.month)}월</span><span class="d">${esc(dd.day)}</span><span class="m">${esc(dd.weekday)}</span></div>
        <div class="raid-main">
          <h3>${esc(r.name)} <small>${esc(fmtTime(r.starts_at))} 시작</small> ${mark}${r.can_manage ? ` <button class="btn tiny" type="button" data-act="edittitle" data-raid="${esc(r.id)}" title="모집 글(제목) 수정">✏️ 글 수정</button>` : ''}</h3>
          ${r.can_manage ? `<div class="title-edit" data-raid="${esc(r.id)}" hidden>
            <input class="title-input" type="text" maxlength="200" value="${esc(r.name)}" aria-label="모집 글(제목)">
            <button class="btn small" type="button" data-act="savetitle" data-raid="${esc(r.id)}">저장</button>
            <button class="btn small" type="button" data-act="canceltitle" data-raid="${esc(r.id)}">취소</button>
          </div>` : ''}
          <p class="raid-meta">${meta}</p>
          ${r.note ? `<p class="raid-note">📌 ${esc(r.note)}</p>` : ''}
          ${chips(r)}
        </div>
      </div>
      <div class="raid-act">${actionHtml(r)}</div>
      <details class="raid-list" data-raid="${esc(r.id)}"${openRaids.has(r.id) ? ' open' : ''}><summary>${r.can_manage ? '🛠️ 편성 관리' : '명단 보기'} · ${total}명</summary><div class="list-body"></div></details>
    </article>`;
  }

  // 목록을 다시 그릴 때 화면이 움찔하지 않게 한다: 높이를 잡아 두고, 펼친 편성 칸이 다시 채워진 뒤 스크롤 위치를 되돌린다.
  async function render() {
    if (dbMissing) return;
    const y = window.scrollY;
    box.style.minHeight = `${box.offsetHeight}px`;
    box.innerHTML = raids.length ? raids.map(card).join('') : '<div class="empty">모집 중인 공격대가 없습니다.</div>';
    box.querySelectorAll('details.apply[open] form').forEach(fillApplyForm);
    const jobs = [];
    openRaids.forEach((id) => {
      const d = box.querySelector(`details[data-raid="${CSS.escape(id)}"].raid-list`);
      if (d) jobs.push(loadSignups(id, d));
    });
    window.scrollTo(0, y);
    try { await Promise.all(jobs); } catch (_) { /* 개별 오류는 칸 안에 표시된다 */ }
    box.style.minHeight = '';
    window.scrollTo(0, y);
  }

  // ───── 명단 · 편성 ─────
  async function loadSignups(id, details) {
    const body = details.querySelector('.list-body');
    const r = raids.find((x) => x.id === id);
    const { data, error } = await sb.rpc('get_raid_signups', { p_raid: id });
    if (error) {
      body.innerHTML = `<div class="empty">불러오지 못했습니다. (${esc(errText(error))})</div>`;
      return;
    }
    signupCache[id] = data;
    if (r && r.can_manage) {
      const inf = await sb.rpc('get_roster_info', { p_raid: id });
      infoCache[id] = inf.error || !inf.data || !('companions' in inf.data) ? null : inf.data; // 데이터베이스 준비 전이면 null
    }
    paint(id, details);
  }

  // 받아 둔 데이터로 편성 칸을 다시 그린다 (탭 전환처럼 서버에 다시 묻지 않아도 될 때)
  function paint(id, details) {
    const d = details || box.querySelector(`details[data-raid="${CSS.escape(id)}"].raid-list`);
    const r = raids.find((x) => x.id === id);
    if (!d || !r || !signupCache[id]) return;
    const body = d.querySelector('.list-body');
    const manage = Boolean(r.can_manage);
    body.innerHTML = manage ? manageHtml(r, signupCache[id], infoCache[id]) : plainHtml(r, signupCache[id]);
    if (manage) {
      const af = body.querySelector('.ext-form');
      if (af) refreshExtSpecs(af);
    }
  }

  const specTxt = (s) => `${esc(s.spec || '특성 미정')}${s.swap_ok && s.swap_spec ? ` <small class="muted">(스왑 ${esc(s.swap_spec)})</small>` : ''}`;
  const kindTxt = (s) => (s.role === 'dps' && s.kind ? `·${KIND[s.kind]}` : '');

  // 일반 길드원이 보는 명단 (수락된 사람 + 신청자)
  function plainHtml(r, rows) {
    const act = rows.filter((s) => s.status !== 'cancelled');
    if (!act.length) return '<div class="empty">아직 신청한 사람이 없습니다.</div>';
    const row = (s) => `<tr${s.is_me ? ' class="me-row"' : ''}>
      <td><b>${esc(s.character_name)}</b>${s.is_me ? ' <small>(나)</small>' : ''}</td><td>${esc(s.class)} · ${specTxt(s)}</td>
      <td>${ICON[s.role] || ''} ${esc(ROLES[s.role] || s.role)}${kindTxt(s)}</td><td><span class="st-badge st-${esc(s.status)}">${esc(s.is_me ? STATUS[s.status] || s.status : STATUS_LIST[s.status] || s.status)}</span></td></tr>`;
    return `<div class="table-wrap"><table class="roster-table"><thead><tr><th>캐릭터</th><th>직업·특성</th><th>역할</th><th>상태</th></tr></thead><tbody>${act.map(row).join('')}</tbody></table></div>`;
  }

  // 공대장이 보는 편성 화면 (월레 방식: 위는 역할별 자리, 아래는 앉힐 사람)
  // "앉히기"는 DM을 보내지 않는다. 공대장이 "편성 확정"을 눌러야 확정 DM(한 번에/한 명씩)을 보낼 수 있다.
  const candTab = {}; // raidId -> 'apply' | 'comp' | 'ext'
  const infoCache = {}; // raidId -> { roster_confirmed_at, companions } 또는 null(데이터베이스 준비 전)
  const stamp = (iso) => `${fmtDate(iso)} ${fmtTime(iso)}`;

  // 와우 직업 고유 색을 "글자 바탕색"으로 쓴다 (사제는 흰색, 주술사는 파랑이라 글자만 흰색)
  const CLS_COLOR = { 전사: '#C69B6D', 성기사: '#F48CBA', 사냥꾼: '#AAD372', 도적: '#FFF468', 사제: '#FFFFFF', 주술사: '#0070DD', 마법사: '#3FC7EB', 흑마법사: '#8788EE', 드루이드: '#FF7C0A' };
  const clsStyle = (c) => (CLS_COLOR[c] ? `background:${CLS_COLOR[c]};color:${c === '주술사' ? '#fff' : '#14110a'}` : '');
  // 블리자드 전투정보실(와우 포에버·한국) 캐릭터 주소. 이름의 공백은 -로 바뀐다.
  const armoryLink = (name) => `<a class="btn small armory" href="https://worldofwarcraft.blizzard.com/ko-kr/forever/kr/armory/character/${encodeURIComponent(String(name).trim().replace(/\s+/g, '-'))}" target="_blank" rel="noopener noreferrer" draggable="false" title="블리자드 전투정보실에서 보기">전투정보실 ↗</a>`;
  const nameChip = (name, cls) => `<b class="cn" style="${clsStyle(cls)}">${esc(name)}</b>`;

  // 사람마다 따로 확정: 자리에 앉은 사람 → [확정] → [확정 DM 보내기] 순서. 한꺼번에 확정도 따로 있다.
  function seatTags(s, ok) {
    const t = [];
    if (s.external) t.push('<span class="rb-tag">외부</span>');
    t.push(ok ? '<span class="rb-tag ok">✅ 확정</span>' : '<span class="rb-tag mute">확정 전</span>');
    if (!s.external && ok) {
      if (s.dm_status === 'sent') t.push('<span class="rb-tag ok">✉️ DM 보냄</span>');
      else if (s.dm_status === 'failed') t.push('<span class="rb-tag bad">⚠️ DM 실패</span>');
      else t.push('<span class="rb-tag warn">📭 DM 못 받음</span>');
    }
    if (s.swap_ok) t.push('<span class="rb-tag mute">스왑 가능</span>');
    return t.join('');
  }

  function seatCard(s, r, ok, canOk) {
    const rid = esc(r.id);
    const sid = esc(s.signup_id);
    const out = s.external
      ? `<button class="btn small danger" type="button" data-act="rmext" data-id="${sid}" data-raid="${rid}">빼기</button>`
      : `<button class="btn small" type="button" data-act="setst" data-st="signed" data-id="${sid}" data-raid="${rid}">빼기</button>`;
    let main = '';
    if (canOk && !ok) {
      main = `<button class="btn small primary" type="button" data-act="confirmone" data-on="1" data-id="${sid}" data-raid="${rid}">확정</button>`;
    } else if (ok && !s.external && s.dm_status !== 'sent') {
      main = `<button class="btn small primary" type="button" data-act="dm" data-id="${sid}" data-raid="${rid}">${s.dm_status === 'failed' ? '확정 DM 다시' : '확정 DM 보내기'}</button>`;
    }
    const undo = ok && s.dm_status !== 'sent' ? `<button class="btn small" type="button" data-act="confirmone" data-on="0" data-id="${sid}" data-raid="${rid}">확정 취소</button>` : '';
    return `<div class="rb-seat" draggable="true" data-drag="seat" data-id="${sid}" data-raid="${rid}" data-ext="${s.external ? 1 : 0}">
      <div class="rb-main">
        ${nameChip(s.character_name, s.class)}
        <span class="rb-sub">${esc(s.class)} · ${specTxt(s)}${kindTxt(s)}${s.ilvl ? ` · 템 ${esc(s.ilvl)}` : ''}</span>
        <span class="rb-tags">${seatTags(s, ok)}</span>
      </div>
      <div class="rb-act">${armoryLink(s.character_name)}${main}${undo}${out}</div>
    </div>`;
  }
  function manageHtml(r, rows, info) {
    const live = rows.filter((s) => s.status !== 'cancelled');
    const conf = live.filter((s) => s.status === 'confirmed');
    const pend = live.filter((s) => s.status !== 'confirmed');
    const lateCancels = rows.filter((s) => s.status === 'cancelled');
    const canOk = Boolean(info && info.confirmed_ids); // 데이터베이스(stage5c)가 준비돼 있어야 사람별 확정이 된다
    const okSet = new Set((info && info.confirmed_ids) || []);
    const isOk = (s) => okSet.has(s.signup_id);
    const rid = esc(r.id);
    const slotOf = { tank: r.tank_slots, healer: r.healer_slots, dps: r.dps_slots };
    const size = r.size || (r.tank_slots || 0) + (r.healer_slots || 0) + (r.dps_slots || 0) || null;
    const emptySeats = size ? Math.max(size - conf.length, 0) : null;
    const members = conf.filter((s) => !s.external);
    const okMembers = members.filter(isOk);
    const unsent = okMembers.filter((s) => s.dm_status !== 'sent');
    const sentN = okMembers.length - unsent.length;
    const unOk = conf.filter((s) => !isOk(s));
    const okN = conf.length - unOk.length;
    const avg = (() => {
      const v = conf.map((s) => s.ilvl).filter((x) => x != null);
      return v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : '-';
    })();

    const head = `<div class="rb-head">
      <span>정원 <b>${size ?? '-'}</b></span><span>앉음 <b>${conf.length}</b></span><span class="${emptySeats ? 'lack' : ''}">빈자리 <b>${emptySeats ?? '-'}</b></span>
      <span>평균 템렙 <b>${avg}</b></span><span>길드원 ${members.length} · 외부 ${conf.length - members.length}</span>
      <span class="${unOk.length ? 'lack' : 'ok'}">확정 <b>${okN}</b>/${conf.length}</span>
      ${okMembers.length ? `<span class="${unsent.length ? 'lack' : 'ok'}">DM 보냄 <b>${sentN}</b>/${okMembers.length}${unsent.length ? ` · 못 받음 ${unsent.length}` : ''}</span>` : ''}
    </div>
    `;

    // 역할별 자리판
    const roles = ['tank', 'healer', 'dps']
      .map((role) => {
        const mine = conf.filter((s) => s.role === role);
        const max = slotOf[role];
        const diff = max == null ? 0 : mine.length - max;
        const state = max == null ? '' : diff < 0 ? `<em class="lack">부족 ${-diff}명</em>` : diff === 0 ? '<em class="ok">충족</em>' : `<em class="over">초과 +${diff}</em>`;
        const empties = max == null ? 0 : Math.max(max - mine.length, 0);
        const adj = `<span class="rb-adj"><button class="btn small" type="button" aria-label="${ROLES[role]} 자리 줄이기" data-act="slot" data-role="${role}" data-d="-1" data-raid="${rid}">−</button><button class="btn small" type="button" aria-label="${ROLES[role]} 자리 늘리기" data-act="slot" data-role="${role}" data-d="1" data-raid="${rid}">＋</button></span>`;
        return `<section class="rb-role rb-${role}" data-drop="role" data-role="${role}" data-raid="${rid}">
          <h5><span class="rb-ico big">${ICON[role]}</span> ${ROLES[role]} <b>${slotText(mine.length, max)}</b> ${state}${adj}</h5>
          <div class="rb-grid">
            ${mine.map((s) => seatCard(s, r, isOk(s), canOk)).join('')}
            ${Array.from({ length: empties }, () => `<div class="rb-seat vacant"><span class="rb-ico">${ICON[role]}</span><div class="rb-main"><b>빈자리</b><span class="rb-sub">${ROLES[role]}</span></div></div>`).join('')}
          </div>
        </section>`;
      })
      .join('');

    // 한꺼번에: 전원 확정 / 확정된 길드원에게 DM 한 번에
    const confirmBar = `<div class="rb-confirm${conf.length && !unOk.length ? ' done' : ''}">
          <div><b>${conf.length && !unOk.length ? '✅ 앉은 사람 모두 확정됨' : '한꺼번에 확정 · 확정 DM'}</b>
          <p class="muted">사람마다 카드의 <b>확정</b> 버튼으로 따로 확정할 수도 있고, 여기서 한꺼번에 할 수도 있어요. 확정된 길드원에게만 확정 DM이 가요. (외부 인원은 디스코드에 없어 DM이 가지 않아요)${okMembers.length ? ` · DM ${sentN}/${okMembers.length}명 보냄${unsent.length ? ` · <b class="lack">못 받은 사람 ${unsent.length}명</b>` : ''}` : ''}</p></div>
          <div class="rb-confirm-act">
            <button class="btn primary" type="button" data-act="confirmroster" data-on="1" data-raid="${rid}"${canOk && unOk.length ? '' : ' disabled'}>✔️ 한꺼번에 확정${unOk.length ? ` (${unOk.length}명)` : ''}</button>
            <button class="btn primary" type="button" data-act="dmall" data-raid="${rid}"${unsent.length ? '' : ' disabled'}>📨 확정 DM 한꺼번에 보내기${unsent.length ? ` (${unsent.length}명)` : ''}</button>
            ${okN ? `<button class="btn small" type="button" data-act="confirmroster" data-on="0" data-raid="${rid}">전체 확정 풀기</button>` : ''}
          </div>
        </div>`;
    // 어떤 직업이 부족한가: 부족한 역할마다 채울 수 있는 직업, 스왑으로 메울 수 있는 사람
    const gaps = ['tank', 'healer', 'dps']
      .map((role) => {
        const max = slotOf[role];
        if (max == null) return '';
        const need = max - conf.filter((s) => s.role === role).length;
        if (need <= 0) return '';
        const classes = [...new Set(specs.filter((s) => s.role === role).map((s) => s.class))];
        const swappers = live.filter((s) => s.swap_ok && s.swap_spec && roleOf(s.class, s.swap_spec) === role && s.role !== role).map((s) => `${esc(s.character_name)}(${esc(s.spec)}→${esc(s.swap_spec)})`);
        const dpsKinds = role === 'dps' ? ` · 지금 근딜 ${conf.filter((s) => s.role === 'dps' && s.kind === 'melee').length} / 원딜 ${conf.filter((s) => s.role === 'dps' && s.kind === 'ranged').length}` : '';
        return `<li><b>${ICON[role]} ${ROLES[role]} ${need}명 부족</b> — 가능한 직업: ${classes.map(esc).join('·')}${dpsKinds}${swappers.length ? `<br><small class="muted">스왑으로 메울 수 있는 사람: ${swappers.join(', ')}</small>` : ''}</li>`;
      })
      .filter(Boolean);
    const gapHtml = `<div class="gap-box"><h5>비어 있는 자리</h5>${gaps.length ? `<ul>${gaps.join('')}</ul>` : '<p class="muted">역할별 정원이 모두 찼습니다. 👍</p>'}${r.extra_needs ? `<p>📣 추가 소집: <b>${esc(r.extra_needs)}</b></p>` : ''}</div>`;

    // 앉힐 사람: 신청자 / 함께했던 사람 / 외부 인원
    const roleSel = (s) => `<select class="role-pick" data-id="${esc(s.signup_id)}" data-raid="${rid}" aria-label="역할 변경">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}"${k === s.role ? ' selected' : ''}>${ICON[k]} ${v}</option>`).join('')}</select>`;
    const sbtn = (s, st, label, cls = '') => `<button class="btn small ${cls}" type="button" data-act="setst" data-id="${esc(s.signup_id)}" data-st="${st}" data-raid="${rid}">${label}</button>`;
    const order = { signed: 1, waitlist: 2, declined: 3 };
    const apps2 = [...pend].sort((a, b) => (order[a.status] || 9) - (order[b.status] || 9));
    const appItem = (s) => `<div class="rb-cand st-${esc(s.status)}" draggable="true" data-drag="signup" data-id="${esc(s.signup_id)}" data-raid="${rid}">
      <div class="rb-main">
        ${nameChip(s.character_name, s.class)} ${s.status === 'waitlist' ? '<span class="rb-tag">예비</span>' : s.status === 'declined' ? '<span class="rb-tag">반려</span>' : ''}
        <span class="rb-sub">${esc(s.class)} · ${specTxt(s)}${kindTxt(s)}${s.ilvl ? ` · 템 ${esc(s.ilvl)}` : ''}${s.who ? ` · ${esc(s.who)}` : ''}</span>
        ${s.memo ? `<span class="rb-sub">💬 ${esc(s.memo)}</span>` : ''}
      </div>
      <div class="rb-act">${armoryLink(s.character_name)}${roleSel(s)}
        ${s.status === 'declined' ? sbtn(s, 'signed', '다시 신청으로') : `${sbtn(s, 'confirmed', '앉히기', 'primary')}${s.status === 'signed' ? sbtn(s, 'waitlist', '예비로') : ''}${sbtn(s, 'declined', '반려', 'danger')}`}
      </div>
    </div>`;
    const comps = (info && info.companions) || [];
    const compItem = (c) => `<div class="rb-cand" draggable="true" data-drag="comp" data-name="${esc(c.char_name)}" data-raid="${rid}">
      <div class="rb-main">
        ${nameChip(c.char_name, c.class)} ${c.external ? '<span class="rb-tag">외부</span>' : ''}
        <span class="rb-sub">${ICON[c.role] || ''} ${esc(c.class)} · ${esc(c.spec || '특성 미정')}${c.role === 'dps' && c.kind ? `·${KIND[c.kind]}` : ''}${c.ilvl ? ` · 템 ${esc(c.ilvl)}` : ''}</span>
        <span class="rb-sub">🤝 ${esc(c.times)}번 함께 · 마지막 ${esc(fmtDate(c.last_at))}${c.who ? ` · ${esc(c.who)}` : ''}</span>
      </div>
      <div class="rb-act">${armoryLink(c.char_name)}<button class="btn small primary" type="button" data-act="seatcomp" data-name="${esc(c.char_name)}" data-raid="${rid}">앉히기</button></div>
    </div>`;
    const tab = candTab[r.id] || 'apply';
    const tabBtn = (k, label) => `<button class="rb-tab${tab === k ? ' on' : ''}" type="button" data-act="ctab" data-tab="${k}" data-raid="${rid}">${label}</button>`;
    const panel =
      tab === 'comp'
        ? info
          ? comps.length
            ? `<p class="hint">이전 공격대에서 함께했던 사람이에요. 앉히기를 누르면 그때 정보 그대로 자리에 들어가요.</p>${comps.map(compItem).join('')}`
            : '<div class="empty">함께했던 기록이 아직 없어요. (확정된 공격대가 생기면 여기에 나와요)</div>'
          : '<div class="empty">이 기능은 준비 중이에요. (관리자: stage5b-roster.sql 실행 필요)</div>'
        : tab === 'ext'
          ? extForm(r)
          : apps2.length
            ? apps2.map(appItem).join('')
            : '<div class="empty">신청자가 없어요. 모집글을 올리거나 "함께했던 사람"에서 앉혀 보세요.</div>';
    const cands = `<section class="rb-cands" data-drop="out" data-raid="${rid}"><h4 class="sub-title">앉힐 사람</h4><p class="hint">👆 카드를 끌어서 위쪽 탱커·힐러·딜러 칸에 놓으면 앉아요. 앉은 사람을 이 칸으로 끌어오면 자리에서 빠져요.</p>
      <div class="rb-tabs">${tabBtn('apply', `길드 신청자 ${pend.filter((s) => s.status !== 'declined').length}`)}${tabBtn('comp', `함께했던 사람${info ? ` ${comps.length}` : ''}`)}${tabBtn('ext', '외부 인원 추가')}</div>
      <div class="rb-panel">${panel}</div></section>`;

    // 직업별 현황 (엑셀 "직업" 표): 직업별 확정 인원 + 역할(탱·힐·근딜·원딜)별 인원 + 현재 구성원
    const roleCols = [['탱', (s) => s.role === 'tank'], ['힐', (s) => s.role === 'healer'], ['근딜', (s) => s.role === 'dps' && s.kind !== 'ranged'], ['원딜', (s) => s.role === 'dps' && s.kind === 'ranged']];
    const cnt = (n) => (n ? `<b>${n}</b>` : '<span class="zero">-</span>');
    const classRows = G.CLASSES.map((c) => {
      const cf = conf.filter((s) => s.class === c);
      const cp = pend.filter((s) => s.class === c && s.status !== 'declined');
      return `<tr><td><span class="cn cls-pill" style="${clsStyle(c)}">${esc(c)}</span></td><td>${cf.length}</td><td>${cp.length}</td>${roleCols.map(([, f]) => `<td>${cnt(cf.filter(f).length)}</td>`).join('')}<td class="cls-names">${cf.map((s) => nameChip(s.character_name, c)).join(' ')}</td></tr>`;
    }).join('');
    const pendAll = pend.filter((s) => s.status !== 'declined').length;
    const classTable = `<div class="table-wrap class-sum"><table class="roster-table compact"><thead><tr><th>직업</th><th>편성됨</th><th>미편성 대기</th>${roleCols.map(([n]) => `<th class="rh rh-${n}">${n}</th>`).join('')}<th>현재 구성원</th></tr></thead><tbody>${classRows}</tbody><tfoot><tr><td>합계</td><td>${conf.length}</td><td>${pendAll}</td>${roleCols.map(([, f]) => `<td>${conf.filter(f).length}</td>`).join('')}<td></td></tr></tfoot></table></div>`;    const lateHtml = lateCancels.length ? `<p class="hint">⚠️ 시작 3시간 이내에 취소한 사람: ${lateCancels.map((s) => `${esc(s.character_name)}${s.who ? ` (${esc(s.who)})` : ''}`).join(', ')}</p>` : '';
    const dbNote = info && info.confirmed_ids ? '' : '<p class="hint">⚠️ 사람별 확정·함께했던 사람 기능은 데이터베이스 업데이트(stage5b-roster.sql, stage5c-person-confirm.sql) 후에 켜져요.</p>';

    return `<div class="rb">${dbNote}${head}<div class="rb-roles">${roles}</div>${confirmBar}${gapHtml}${cands}<h4 class="sub-title">직업별 현황</h4>${classTable}${lateHtml}${settingsForm(r)}</div>`;
  }

  // 신청을 안 받은 외부 인원을 이름으로 찾아 바로 넣기
  function extForm(r) {
    return `<form class="raid-edit ext-form" data-raid="${esc(r.id)}">
      <h4>외부 인원 추가 <small>(신청을 받지 않은 사람을 바로 명단에 넣습니다)</small></h4>
      <div class="form-row">
        <label class="grow">캐릭터 이름<input name="cname" type="text" maxlength="30" required placeholder="정확한 이름"></label>
        <button class="btn" type="button" data-act="lookup">🔎 전투정보실 조회</button>
      </div>
      <div class="form-row">
        <label>직업<select name="class">${G.CLASSES.map((c) => `<option>${c}</option>`).join('')}</select></label>
        <label>특성<select name="spec" required></select></label>
        <label>템레벨<input name="ilvl" type="number" min="0" max="300" placeholder="선택"></label>
      </div>
      <div class="form-row">
        <label class="chk"><input name="swapok" type="checkbox"> 스왑 가능</label>
        <label>스왑 특성<select name="swapspec" disabled></select></label>
        <label class="grow">메모<input name="memo" type="text" maxlength="80" placeholder="선택"></label>
        <button class="btn" type="submit">편성에 추가</button>
      </div>
    </form>`;
  }

  function refreshExtSpecs(f) {
    const cls = f.class.value;
    f.spec.innerHTML = G.specOptions(specs, cls, null, '특성 선택');
    f.swapspec.innerHTML = G.specOptions(specs, cls, null, '스왑 특성 선택');
  }

  // 이 모집의 정원·조건·공대장 설정
  function settingsForm(r) {
    const numInput = (name, label, val) => `<label>${label}<input type="number" min="0" name="${name}" value="${val == null ? '' : esc(val)}" placeholder="제한 없음"></label>`;
    return `<form class="raid-edit settings-form" data-raid="${esc(r.id)}">
      <h4>이 모집 설정</h4>
      <div class="form-row">
        ${numInput('tank', '🛡️ 탱', r.tank_slots)}${numInput('healer', '💚 힐', r.healer_slots)}${numInput('dps', '⚔️ 딜', r.dps_slots)}${numInput('minilvl', '최소 템렙', r.min_ilvl)}
        ${isOfficer() ? `<label>공대장<select name="leader"><option value="">미정</option>${leaders.map((l) => `<option value="${esc(l.id)}"${l.id === r.leader_id ? ' selected' : ''}>${esc(l.display_name)}</option>`).join('')}</select></label>` : ''}
      </div>
      <div class="form-row">
        <label class="grow">안내 문구<input name="note" type="text" maxlength="120" value="${esc(r.note || '')}" placeholder="예: 디스코드 참석 필수, DBM 설치"></label>
        <label class="grow">추가 소집 (부족한 직업)<input name="extra" type="text" maxlength="80" value="${esc(r.extra_needs || '')}" placeholder="예: 전탱, 복술"></label>
      </div>
      <div class="form-row">
        <label class="chk"><input name="remember" type="checkbox" checked> 다음 주에도 이 값으로 (반복 모집일 때)</label>
        <button class="btn small" type="submit">저장</button>
        <button class="btn small danger" type="button" data-act="cancelraid" data-raid="${esc(r.id)}">모집 취소</button>
      </div>
    </form>`;
  }

  // ───── 클릭·제출 처리 ─────
  async function after(msg, raidId) {
    if (raidId) openRaids.add(raidId);
    if (msg) toast(msg);
    await load();
  }

  // 수락하면 디스코드로 알림(DM)을 보낸다. 서버 함수(notify-accept)가 연결돼 있어야 동작한다.
  async function sendDm(signupId) {
    const { data, error } = await sb.functions.invoke('notify-accept', { body: { signup_id: signupId } });
    if (error) {
      let msg = error.message || '';
      try {
        const j = await error.context.json();
        if (j && j.error) msg = j.error;
      } catch (_) {
        /* 본문 없음 */
      }
      return { ok: false, text: /Failed to send|not found|404/i.test(msg) ? '디스코드 알림이 아직 연결되지 않았습니다.' : msg };
    }
    if (data && data.error) return { ok: false, text: data.error };
    return { ok: true };
  }

  box.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList.contains('role-pick')) return changeRole(t);
    const f = t.form;
    if (!f) return;
    if (f.classList.contains('apply-form')) {
      if (t.name === 'char') fillApplyForm(f);
      if (t.name === 'swapok') f.swapspec.disabled = !t.checked;
    }
    if (f.classList.contains('ext-form')) {
      if (t.name === 'class') refreshExtSpecs(f);
      if (t.name === 'swapok') f.swapspec.disabled = !t.checked;
    }
  });

  async function changeRole(sel) {
    const s = (signupCache[sel.dataset.raid] || []).find((x) => x.signup_id === sel.dataset.id);
    if (!s) return;
    const { error } = await sb.rpc('edit_signup', { p_signup: s.signup_id, p_spec: s.spec, p_role: sel.value, p_ilvl: s.ilvl, p_swap_ok: s.swap_ok, p_swap_spec: s.swap_spec });
    if (error) return toast(errText(error), false);
    after('역할을 바꿨습니다.', sel.dataset.raid);
  }

  // ── 끌어서 앉히기 (컴퓨터 화면용. 폰에서는 버튼을 쓴다) ──
  let drag = null;
  // 끄는 동안에는 브라우저가 마우스 휠을 막으므로, 화면 위·아래 가장자리로 가져가면 저절로 스크롤한다.
  let dragY = null;
  let scrollTimer = null;
  const onDragMove = (e) => { dragY = e.clientY; };
  const stopAutoScroll = () => {
    document.removeEventListener('dragover', onDragMove);
    if (scrollTimer) clearInterval(scrollTimer);
    scrollTimer = null;
    dragY = null;
  };
  const startAutoScroll = () => {
    stopAutoScroll();
    document.addEventListener('dragover', onDragMove);
    scrollTimer = setInterval(() => {
      if (dragY == null) return;
      const edge = Math.min(160, window.innerHeight / 4);
      let dy = 0;
      if (dragY < edge) dy = -Math.ceil((edge - dragY) / 4);
      else if (dragY > window.innerHeight - edge) dy = Math.ceil((dragY - (window.innerHeight - edge)) / 4);
      if (dy) window.scrollBy(0, dy);
    }, 16);
  };
  document.addEventListener('drop', stopAutoScroll);
  box.addEventListener('dragstart', (e) => {
    const d = e.target.closest && e.target.closest('[data-drag]');
    if (!d) return;
    drag = { ...d.dataset };
    startAutoScroll();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', d.dataset.id || d.dataset.name || '');
    d.classList.add('dragging');
    box.classList.add('is-dragging');
  });
  box.addEventListener('dragend', () => {
    drag = null;
    stopAutoScroll();
    box.classList.remove('is-dragging');
    box.querySelectorAll('.dragging, .drop-hot').forEach((x) => x.classList.remove('dragging', 'drop-hot'));
  });
  const dropZone = (e) => {
    const z = drag && e.target.closest && e.target.closest('[data-drop]');
    if (!z || z.dataset.raid !== drag.raid) return null;
    if (z.dataset.drop === 'out' && drag.drag !== 'seat') return null; // 빼기는 앉은 사람만
    return z;
  };
  box.addEventListener('dragover', (e) => {
    const z = dropZone(e);
    if (!z) return;
    e.preventDefault();
    box.querySelectorAll('.drop-hot').forEach((x) => x !== z && x.classList.remove('drop-hot'));
    z.classList.add('drop-hot');
  });
  box.addEventListener('drop', async (e) => {
    const z = dropZone(e);
    if (!z) return;
    e.preventDefault();
    const d = drag;
    box.querySelectorAll('.drop-hot').forEach((x) => x.classList.remove('drop-hot'));
    const raidId = d.raid;
    const rows = signupCache[raidId] || [];
    const setRole = async (s, role) => {
      if (s.role === role) return null;
      const { error } = await sb.rpc('edit_signup', { p_signup: s.signup_id, p_spec: s.spec, p_role: role, p_ilvl: s.ilvl, p_swap_ok: s.swap_ok, p_swap_spec: s.swap_spec });
      return error;
    };
    let err = null;
    let msg = '자리에 앉혔어요. (DM은 편성 확정 뒤에 보내요)';
    if (z.dataset.drop === 'out') {
      const s = rows.find((x) => x.signup_id === d.id);
      if (!s) return;
      const res = d.ext === '1' ? await sb.rpc('remove_external', { p_signup: s.signup_id }) : await sb.rpc('set_signup_status', { p_signup: s.signup_id, p_status: 'signed' });
      err = res.error;
      msg = '자리에서 뺐어요.';
    } else if (d.drag === 'comp') {
      const c = ((infoCache[raidId] || {}).companions || []).find((x) => x.char_name === d.name);
      const res = await sb.rpc('seat_companion', { p_raid: raidId, p_name: d.name });
      err = res.error;
      if (!err && c && c.role !== z.dataset.role) {
        err = await setRole({ signup_id: res.data, spec: c.spec, role: c.role, ilvl: c.ilvl, swap_ok: c.swap_ok, swap_spec: c.swap_spec }, z.dataset.role);
      }
    } else {
      const s = rows.find((x) => x.signup_id === d.id);
      if (!s) return;
      err = await setRole(s, z.dataset.role);
      if (!err && s.status !== 'confirmed') {
        const res = await sb.rpc('set_signup_status', { p_signup: s.signup_id, p_status: 'confirmed' });
        err = res.error;
      } else if (!err) {
        msg = '역할 자리를 옮겼어요.';
      }
    }
    if (err) return toast(errText(err), false);
    return after(msg, raidId);
  });
  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.classList.contains('apply-form')) {
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      const { error } = await sb.rpc('apply_raid', {
        p_raid: f.dataset.raid, p_character: f.char.value, p_spec: f.spec.value, p_swap_ok: f.swapok.checked,
        p_swap_spec: f.swapok.checked ? f.swapspec.value || null : null, p_ilvl: num(f.ilvl.value), p_memo: f.memo.value,
      });
      btn.disabled = false;
      if (error) return toast(errText(error), false);
      openApply.delete(f.dataset.raid);
      return after('신청이 접수되었습니다. 공대장이 편성을 확정하면 디스코드로 알려 드립니다.');
    }
    if (f.classList.contains('ext-form')) {
      const { error } = await sb.rpc('add_external', {
        p_raid: f.dataset.raid, p_name: f.cname.value, p_class: f.class.value, p_spec: f.spec.value, p_ilvl: num(f.ilvl.value),
        p_swap_ok: f.swapok.checked, p_swap_spec: f.swapok.checked ? f.swapspec.value || null : null, p_memo: f.memo.value,
      });
      if (error) return toast(errText(error), false);
      return after('외부 인원을 편성에 넣었습니다.', f.dataset.raid);
    }
    if (f.classList.contains('settings-form')) {
      const { error } = await sb.rpc('update_raid', {
        p_raid: f.dataset.raid, p_tank: num(f.tank.value), p_healer: num(f.healer.value), p_dps: num(f.dps.value), p_min_ilvl: num(f.minilvl.value),
        p_note: f.note.value, p_extra_needs: f.extra.value, p_leader: f.leader ? f.leader.value || null : null, p_change_leader: Boolean(f.leader), p_remember: f.remember.checked,
      });
      if (error) return toast(errText(error), false);
      return after('설정을 저장했습니다.', f.dataset.raid);
    }
  });

  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'lookup') {
      const f = b.closest('form');
      const name = f.cname.value.trim();
      if (!name) return toast('캐릭터 이름을 먼저 입력해 주세요.', false);
      b.disabled = true;
      try {
        const r = await G.armory(name);
        if (r.class && G.CLASSES.includes(r.class)) {
          f.class.value = r.class;
          refreshExtSpecs(f);
        }
        if (r.spec) f.spec.value = r.spec;
        if (r.ilvl) f.ilvl.value = r.ilvl;
        toast(`${name}: ${[r.class, r.spec, r.ilvl ? `템렙 ${r.ilvl}` : null].filter(Boolean).join(' · ') || '조회 완료'}${r.spec ? '' : ' (특성은 직접 골라 주세요)'}`);
      } catch (err) {
        toast(err.message, false);
      }
      b.disabled = false;
      return;
    }
    if (act === 'ctab') {
      candTab[b.dataset.raid] = b.dataset.tab;
      return paint(b.dataset.raid);
    }
    // 모집 글(제목) 고치기: 공대장·관리자·길마. 예) "탱커 구합니다", "원딜 구해요"로 중간에 바꾸기
    if (act === 'edittitle' || act === 'canceltitle') {
      const wrap = box.querySelector(`.title-edit[data-raid="${CSS.escape(b.dataset.raid)}"]`);
      if (!wrap) return;
      wrap.hidden = act === 'canceltitle';
      if (act === 'edittitle') {
        const inp = wrap.querySelector('input');
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
      return;
    }
    if (act === 'savetitle') {
      const wrap = box.querySelector(`.title-edit[data-raid="${CSS.escape(b.dataset.raid)}"]`);
      const name = wrap ? wrap.querySelector('input').value.trim() : '';
      if (!name) return toast('모집 글을 비워 둘 수 없어요.', false);
      b.disabled = true;
      const { error } = await sb.rpc('rename_raid', { p_raid: b.dataset.raid, p_name: name });
      b.disabled = false;
      if (error) return toast(errText(error), false);
      return after('모집 글을 수정했어요.');
    }
    b.disabled = true;
    const fail = (error) => {
      b.disabled = false;
      toast(errText(error), false);
    };
    if (act === 'cancel') {
      if (!confirm('정말 신청을 취소할까요?\n취소하면 공대장에게 디스코드로 바로 알림이 갑니다.')) {
        b.disabled = false;
        return;
      }
      const { error } = await sb.rpc('cancel_signup', { p_raid: b.dataset.raid });
      if (error) return fail(error);
      // 공대장에게 DM (실패해도 취소 자체는 이미 끝났다)
      let dmNote = '';
      try {
        const { data: res, error: fe } = await sb.functions.invoke('notify-cancel', { body: { raid_id: b.dataset.raid } });
        if (fe || (res && res.error)) dmNote = ' (공대장 DM 전송은 실패했어요. 디스코드로 직접 알려 주세요.)';
      } catch (e) {
        dmNote = ' (공대장 DM 전송은 실패했어요. 디스코드로 직접 알려 주세요.)';
      }
      return after(`신청을 취소했습니다. 공대장에게 알렸어요.${dmNote}`.replace('공대장에게 알렸어요. (', '('));
    }
    if (act === 'setst') {
      const { error } = await sb.rpc('set_signup_status', { p_signup: b.dataset.id, p_status: b.dataset.st });
      if (error) return fail(error);
      // 앉히기는 DM을 보내지 않는다. DM은 "편성 확정" 뒤에 따로 보낸다.
      return after(b.dataset.st === 'confirmed' ? '자리에 앉혔어요. (DM은 편성 확정 뒤에 보내요)' : '상태를 바꿨습니다.', b.dataset.raid);
    }
    if (act === 'seatcomp') {
      const { error } = await sb.rpc('seat_companion', { p_raid: b.dataset.raid, p_name: b.dataset.name });
      if (error) return fail(error);
      return after(`${b.dataset.name} 님을 자리에 앉혔어요.`, b.dataset.raid);
    }
    if (act === 'confirmone') {
      const { error } = await sb.rpc('confirm_signup', { p_signup: b.dataset.id, p_on: b.dataset.on === '1' });
      if (error) return fail(error);
      return after(b.dataset.on === '1' ? '확정했어요. 이제 확정 DM을 보낼 수 있어요.' : '확정을 취소했어요.', b.dataset.raid);
    }
    if (act === 'confirmroster') {
      const on = b.dataset.on === '1';
      if (!on && !confirm('앉은 사람 전원의 확정을 풀까요? 이미 보낸 DM은 그대로 남아요.')) {
        b.disabled = false;
        return;
      }
      const { error } = await sb.rpc('confirm_roster', { p_raid: b.dataset.raid, p_on: on });
      if (error) return fail(error);
      return after(on ? '앉은 사람 전원을 확정했어요. 이제 확정 DM을 보낼 수 있어요.' : '전체 확정을 풀었어요.', b.dataset.raid);
    }
    if (act === 'slot') {
      const r = raids.find((x) => x.id === b.dataset.raid);
      const key = { tank: 'tank_slots', healer: 'healer_slots', dps: 'dps_slots' }[b.dataset.role];
      const have = (signupCache[r.id] || []).filter((s) => s.status === 'confirmed' && s.role === b.dataset.role).length;
      const next = Math.max(0, (r[key] ?? have) + Number(b.dataset.d));
      const v = { tank: r.tank_slots, healer: r.healer_slots, dps: r.dps_slots, [b.dataset.role]: next };
      const { error } = await sb.rpc('update_raid', {
        p_raid: r.id, p_tank: v.tank, p_healer: v.healer, p_dps: v.dps, p_min_ilvl: r.min_ilvl, p_note: r.note, p_extra_needs: r.extra_needs,
        p_leader: null, p_change_leader: false, p_remember: true,
      });
      if (error) return fail(error);
      return after(null, r.id);
    }
    if (act === 'dmall') {
      const okIds = new Set(((infoCache[b.dataset.raid] || {}).confirmed_ids) || []);
      const rows = (signupCache[b.dataset.raid] || []).filter((s) => s.status === 'confirmed' && !s.external && okIds.has(s.signup_id) && s.dm_status !== 'sent');
      if (!rows.length) {
        b.disabled = false;
        return toast('보낼 사람이 없어요.');
      }
      if (!confirm(`확정 DM을 ${rows.length}명에게 보낼까요?\n(이미 받은 사람은 제외돼요)`)) {
        b.disabled = false;
        return;
      }
      let ok = 0;
      const bad = [];
      for (let i = 0; i < rows.length; i++) {
        b.textContent = `보내는 중 ${i + 1}/${rows.length}`;
        const res = await sendDm(rows[i].signup_id);
        if (res.ok) ok++;
        else bad.push(`${rows[i].character_name}: ${res.text}`);
        await new Promise((ok2) => setTimeout(ok2, 300));
      }
      toast(bad.length ? `${ok}명에게 보냈고 ${bad.length}명은 못 보냈어요. (${bad[0]})` : `${ok}명에게 확정 DM을 보냈어요.`, !bad.length);
      return after(null, b.dataset.raid);
    }
    if (act === 'dm') {
      const dm = await sendDm(b.dataset.id);
      if (!dm.ok) {
        b.disabled = false;
        toast(`알림을 못 보냈어요: ${dm.text}`, false);
        return;
      }
      return after('디스코드로 알림을 보냈어요.', b.dataset.raid);
    }
    if (act === 'rmext') {
      const { error } = await sb.rpc('remove_external', { p_signup: b.dataset.id });
      if (error) return fail(error);
      return after('명단에서 뺐습니다.', b.dataset.raid);
    }
    if (act === 'cancelraid') {
      if (!confirm('이 모집을 취소할까요? 신청한 사람들에게는 목록에서 사라집니다.')) {
        b.disabled = false;
        return;
      }
      const { error } = await sb.rpc('cancel_raid', { p_raid: b.dataset.raid });
      if (error) return fail(error);
      openRaids.delete(b.dataset.raid);
      return after('모집을 취소했습니다.');
    }
  });

  // 펼침/접힘을 기억하고, 펼치면 목록·양식을 채운다 (toggle 이벤트는 위로 전달되지 않아서 capture 사용)
  box.addEventListener(
    'toggle',
    (e) => {
      const d = e.target;
      if (!d.matches) return;
      if (d.matches('details.raid-list')) {
        const id = d.dataset.raid;
        if (d.open) {
          openRaids.add(id);
          loadSignups(id, d);
        } else openRaids.delete(id);
      } else if (d.matches('details.apply')) {
        const id = d.dataset.raid;
        if (d.open) {
          openApply.add(id);
          const f = d.querySelector('form');
          if (f) fillApplyForm(f);
        } else openApply.delete(id);
      }
    },
    true,
  );

  // ───── 모집 올리기 · 내 반복 모집 (공대장·관리자·길마) ─────
  let draft = { type: '10' };

  async function loadAdmin() {
    const adminBox = $('raidAdmin');
    if (adminBox.querySelector('form.recruit-form input:focus, form.recruit-form select:focus')) return; // 입력 중에는 다시 그리지 않는다
    const [t, l] = await Promise.all([
      sb.rpc('get_my_templates'),
      isOfficer() ? sb.from('profiles').select('id, display_name, rank').in('rank', ['raid_leader', 'officer', 'master']).order('display_name') : Promise.resolve({ data: [] }),
    ]);
    leaders = l.data || [];
    if (t.error) {
      adminBox.innerHTML = `<div class="empty">설정을 불러오지 못했습니다. (${errText(t.error) === '__missing__' ? '5단계 데이터베이스 설정 전' : esc(errText(t.error))})</div>`;
      return;
    }
    const tpls = t.data || [];
    if (!chars.length) {
      // 공대장도 캐릭터를 최소 1개 등록해야 모집을 올릴 수 있다 (데이터베이스도 같은 규칙으로 막는다)
      adminBox.innerHTML = '<div class="banner">🧑‍✈️ <b>공격대 모집을 올리려면 먼저 내 캐릭터를 1개 이상 등록해야 해요.</b><br><a href="#/member">멤버 탭에서 캐릭터 등록하기 →</a> (인게임 이름 그대로, 띄어쓰기까지 정확히)</div>';
      return;
    }
    const keep = adminBox.querySelector('form.recruit-form');
    if (!keep) {
      adminBox.innerHTML = `${recruitForm()}<div id="tplList"></div>`;
      await applyDefaults(draft.type);
    }
    $('tplList').innerHTML = `<h4 class="sub-title">내 반복 모집 <small class="muted">(체크하면 매주 월요일 0시(한국 시간)에 그 주 모집이 자동으로 열립니다)</small></h4>${
      tpls.length
        ? `<div class="tpl-list">${tpls
            .map(
              (x) => `<div class="tpl-row">
          <div><b>매주 ${esc(WEEK[x.weekday])}요일 ${esc(x.start_time)}</b> · ${esc(x.name)}<br><small class="muted">탱 ${esc(x.tank_slots ?? '-')} · 힐 ${esc(x.healer_slots ?? '-')} · 딜 ${esc(x.dps_slots ?? '-')}${x.min_ilvl ? ` · 템렙 ${esc(x.min_ilvl)}+` : ''}${x.leader_name ? ` · 공대장 ${esc(x.leader_name)}` : ''}</small></div>
          <label class="chk"><input type="checkbox" data-tpl="${esc(x.id)}"${x.auto_open ? ' checked' : ''}> 자동 열기</label>
          <button class="btn small danger" type="button" data-tpldel="${esc(x.id)}">삭제</button>
        </div>`,
            )
            .join('')}</div>`
        : '<p class="muted">아직 반복 모집이 없습니다. 위에서 모집을 올릴 때 "매주 자동 반복"을 체크하면 여기에 생깁니다.</p>'
    }`;
  }

  function recruitForm() {
    return `<form class="raid-edit recruit-form">
      <h4>새 공격대 모집 올리기</h4>
      <div class="type-pick">${Object.entries(TYPES)
        .map(([k, v]) => `<label class="type-opt"><input type="radio" name="type" value="${k}"${k === draft.type ? ' checked' : ''}><span>${esc(v)}</span></label>`)
        .join('')}</div>
      <div class="form-row">
        <label>날짜<input name="date" type="date" required></label>
        <label>시작 시각 <small>(한국 시간)</small><input name="time" type="time" required value="20:00"></label>
        <label>최소 템렙<input name="minilvl" type="number" min="0" max="300" placeholder="없음"></label>
      </div>
      <div class="form-row">
        <label>🛡️ 탱<input name="tank" type="number" min="0" required></label>
        <label>💚 힐<input name="healer" type="number" min="0" required></label>
        <label>⚔️ 딜<input name="dps" type="number" min="0" required></label>
        <label class="grow">안내 문구<input name="note" type="text" maxlength="120" placeholder="예: 디스코드 참석 필수, DBM 설치"></label>
      </div>
      <div class="form-row loot-row">
        <div class="loot-pick"><span class="lbl">탐수</span>
          <input name="lootcount" type="text" maxlength="3" placeholder="예: 4 또는 4+" inputmode="text" style="width:8em"></div>
      </div>
      <div class="form-row loot-row">
        <div class="loot-pick"><span class="lbl">템 룰</span>
          <label class="type-opt"><input type="radio" name="lootrule" value="주사위팟" checked><span>🎲 주사위팟</span></label>
          <label class="type-opt"><input type="radio" name="lootrule" value="올분골팟"><span>💰 올분 골팟</span></label>
          <label class="type-opt"><input type="radio" name="lootrule" value="무득분골팟"><span>💰 무득분 골팟</span></label></div>
        <label class="loot-detail" style="display:none">골팟 금액 <small>(예: 50/10)</small><input name="lootdetail" type="text" maxlength="20" placeholder="50/10" inputmode="numeric"></label>
      </div>
      <div class="form-row">
        <label class="chk"><input name="enchant" type="checkbox"> 🧪 마부(마법부여) 필요</label>
        <label class="chk"><input name="doping" type="checkbox"> ⚗️ 도핑 필요</label>
      </div>
      <div class="form-row"><label class="grow">모집 제목 <small>(자동으로 만들어져요)</small><input name="raidtitle" type="text" readonly class="title-preview"></label></div>
      <div class="form-row">
        <label class="chk"><input name="repeat" type="checkbox"> 매주 자동 반복 (월요일 0시에 그 주 모집이 자동으로 열림)</label>
        <button class="btn" type="submit">📣 모집 올리기</button>
      </div>
      <p class="hint" id="recruitHint"></p>
    </form>`;
  }

  // 같은 종류로 전에 올린 값을 기본값으로 채운다 (처음이면 종류별 기본 정원)
  async function applyDefaults(type) {
    const f = document.querySelector('form.recruit-form');
    if (!f) return;
    const { data, error } = await sb.rpc('get_recruit_defaults', { p_type: type });
    if (error || !data) return;
    f.tank.value = data.tank ?? '';
    f.healer.value = data.healer ?? '';
    f.dps.value = data.dps ?? '';
    f.minilvl.value = data.min_ilvl ?? '';
    f.note.value = data.note || '';
    f.time.value = data.time || '20:00';
    f.repeat.checked = Boolean(data.auto_open);
    const lr = f.querySelector(`input[name="lootrule"][value="${LOOT_RULES.includes(data.loot_rule) ? data.loot_rule : data.loot_rule === '골팟' ? '올분골팟' : '주사위팟'}"]`);
    if (lr) lr.checked = true;
    f.lootdetail.value = data.loot_detail || '';
    f.lootcount.value = data.tams || '';
    f.enchant.checked = Boolean(data.need_enchant);
    f.doping.checked = Boolean(data.need_doping);
    if (data.weekday != null) {
      // 그 요일의 가장 가까운 날짜
      const now = new Date(Date.now() + 9 * 3600 * 1000); // 한국 시각 기준 날짜 계산
      let add = (data.weekday - now.getUTCDay() + 7) % 7;
      const d = new Date(now.getTime() + add * 86400000);
      f.date.value = d.toISOString().slice(0, 10);
    }
    $('recruitHint').textContent = data.template_id ? '지난번에 올린 값을 불러왔습니다. 바꿔도 됩니다.' : '';
    updateTitle(f);
  }

  // 모집 제목 미리보기. 서버(make_raid_title)가 만드는 제목과 같은 모양이다.
  // 예) 하이잘 정상 20인 1월2일 올분 골팟 (50/10) 마부 필요, 도핑 필요, 모집합니다.
  function buildTitle(f) {
    const base = TYPES[f.type.value] || '';
    const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(f.date.value || '');
    const day = m ? `${Number(m[1])}월${Number(m[2])}일` : '날짜 미정';
    const lr = f.querySelector('input[name="lootrule"]:checked').value;
    const detail = f.lootdetail.value.trim();
    const tams = f.lootcount.value.replace(/\s/g, '');
    const rule = (lr === '주사위팟' ? '주사위팟' : `${lr === '무득분골팟' ? '무득분' : '올분'} 골팟${detail ? ` (${detail})` : ''}`) + (tams ? ` ${tams}탐` : '');
    return `${base} ${day} ${rule} ${f.enchant.checked ? '마부 필요' : '마부 불필요'}, ${f.doping.checked ? '도핑 필요' : '도핑 불필요'}, 모집합니다.`;
  }
  function updateTitle(f) {
    if (!f || !f.raidtitle) return;
    const gold = f.querySelector('input[name="lootrule"]:checked').value !== '주사위팟';
    f.querySelectorAll('.loot-detail').forEach((box) => { box.style.display = gold ? '' : 'none'; });
    f.raidtitle.value = buildTitle(f);
  }
  $('raidAdmin').addEventListener('input', (e) => {
    const f = e.target.closest && e.target.closest('form.recruit-form');
    if (f) updateTitle(f);
  });

  $('raidAdmin').addEventListener('change', async (e) => {
    const t = e.target;
    if (t.name === 'type') {
      draft.type = t.value;
      applyDefaults(t.value);
    }
    if (t.dataset.tpl) {
      const { error } = await sb.rpc('set_template_auto', { p_id: t.dataset.tpl, p_auto: t.checked, p_delete: false });
      if (error) {
        t.checked = !t.checked;
        return toast(errText(error), false);
      }
      toast(t.checked ? '매주 자동으로 열리게 켰습니다.' : '자동 열기를 껐습니다.');
    }
  });

  $('raidAdmin').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-tpldel]');
    if (!b) return;
    if (!confirm('이 반복 모집을 삭제할까요? 이미 올라간 모집과 신청은 그대로 남습니다.')) return;
    const { error } = await sb.rpc('set_template_auto', { p_id: b.dataset.tpldel, p_auto: false, p_delete: true });
    if (error) return toast(errText(error), false);
    toast('반복 모집을 삭제했습니다.');
    $('raidAdmin').innerHTML = '';
    loadAdmin();
  });

  $('raidAdmin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!f.classList.contains('recruit-form')) return;
    const startsAt = new Date(`${f.date.value}T${f.time.value}:00+09:00`);
    if (Number.isNaN(startsAt.getTime())) return toast('날짜와 시각을 확인해 주세요.', false);
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    const { error } = await sb.rpc('create_raid', {
      p_type: f.type.value, p_starts_at: startsAt.toISOString(), p_tank: num(f.tank.value), p_healer: num(f.healer.value), p_dps: num(f.dps.value),
      p_min_ilvl: num(f.minilvl.value), p_note: f.note.value, p_repeat: f.repeat.checked,
      p_loot_rule: f.querySelector('input[name="lootrule"]:checked').value, p_loot_detail: f.lootdetail.value.trim() || null,
      p_need_enchant: f.enchant.checked, p_need_doping: f.doping.checked,
      p_tams: f.lootcount.value.replace(/\s/g, '') || null,
    });
    btn.disabled = false;
    if (error) return toast(errText(error), false);
    toast(f.repeat.checked ? '모집을 올렸습니다. 다음 주부터는 월요일 0시에 자동으로 열립니다.' : '모집을 올렸습니다.');
    $('raidAdmin').innerHTML = '';
    load();
  });

  // ───── 시작·갱신 ─────
  function onAuth(d) {
    ctx = d ? { userId: d.userId, rank: d.rank } : { userId: null, rank: null };
    load();
  }
  window.addEventListener('hl-auth', (e) => onAuth(e.detail));
  // 날짜·시간 칸은 어디를 눌러도 선택창이 열리게 한다 (작은 달력 아이콘만 누르게 두지 않는다)
  document.addEventListener('click', (e) => {
    const i = e.target.closest && e.target.closest('input[type="date"], input[type="time"]');
    if (i && typeof i.showPicker === 'function') {
      try { i.showPicker(); } catch (_) { /* 이미 열려 있으면 무시 */ }
    }
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#/raid' && isMember()) load();
  });
  // 현황이 자주 바뀐다. 레이드 탭을 보고 있고 입력 중이 아닐 때만 20초마다 새로 고친다.
  setInterval(() => {
    if (document.hidden || location.hash !== '#/raid' || !isMember()) return;
    if (box.querySelector('details.apply[open]')) return; // 신청 양식을 쓰는 중
    if (document.activeElement && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) && (box.contains(document.activeElement) || $('raidAdmin').contains(document.activeElement))) return;
    load();
  }, 20000);
  onAuth(window.hlAuthState);
})();
