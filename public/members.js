// 멤버 탭: 내 캐릭터 · 가입 승인/등급 관리(호드평화유지단) · 공개 명단.
// 권한은 화면이 아니라 데이터베이스 규칙(RLS)이 최종으로 지킨다. 화면에서 숨기는 것은 편의일 뿐이다.
(function () {
  const $ = (id) => document.getElementById(id);
  const sb = window.sb;
  const rosterBox = $('roster');
  if (!rosterBox) return;
  if (!sb) {
    rosterBox.innerHTML = '<div class="empty">로그인 기능이 연결되지 않아 명단을 불러올 수 없습니다.</div>';
    return;
  }

  const CLASSES = ['전사', '성기사', '사냥꾼', '도적', '사제', '주술사', '마법사', '흑마법사', '드루이드'];
  const ROLES = { tank: '탱', healer: '힐', dps: '딜' };
  const ROLE_ICON = { tank: '🛡️', healer: '💚', dps: '⚔️' };
  const RANK = { pending: '승인 대기', newbie: '신입', member: '정회원', raid_leader: '공대장', officer: '관리자', master: '길마' };
  const ELEVATED = ['raid_leader', 'officer', 'master']; // 관리자 이상 등급은 길마만 바꿀 수 있다

  let ctx = { session: null, userId: null, rank: null, name: '' };
  let rosterPublic = true;
  const isAdmin = () => ctx.rank === 'raid_leader' || ctx.rank === 'officer' || ctx.rank === 'master'; // 공대장은 가입 승인만 (아래 loadAdmin 참고)
  const isFullAdmin = () => ctx.rank === 'officer' || ctx.rank === 'master';

  const safeAvatar = (u) => (typeof u === 'string' && u.startsWith('https://cdn.discordapp.com/') ? u : '');
  const badge = (rank) => `<span class="rank-badge r-${esc(rank)}">${esc(RANK[rank] || rank)}</span>`;
  const roleTag = (r) => `<span class="role-tag role-${esc(r)}">${ROLE_ICON[r] || ''} ${esc(ROLES[r] || r)}</span>`;

  // ───── 알림창(토스트) ─────
  let toastTimer;
  function toast(text, ok = true) {
    let t = $('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.className = ok ? 'ok show' : 'err show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ok ? 'ok' : 'err'), 4500);
  }

  window.hlToast = toast; // 다른 화면 코드(raids.js)도 같은 알림창을 쓴다

  // 데이터베이스 오류를 알아보기 쉬운 한국어로 바꾼다
  function friendly(error) {
    const m = (error && error.message) || String(error);
    if (error && error.code === '23505') return '이미 등록된 캐릭터 이름입니다.';
    if (/최대 10개/.test(m)) return '캐릭터는 최대 10개까지 등록할 수 있습니다.';
    if (/row-level security|permission denied|권한이 없습니다/.test(m)) return '권한이 없습니다.';
    if (/길마만/.test(m)) return '이 작업은 길마만 할 수 있습니다.';
    return m;
  }

  // ───── 공개 명단 ─────
  async function loadRoster() {
    rosterBox.innerHTML = '<div class="empty">불러오는 중…</div>';
    const [res, setting] = await Promise.all([sb.rpc('get_roster'), sb.from('app_settings').select('value').eq('key', 'roster_public').maybeSingle()]);
    if (setting.data) rosterPublic = setting.data.value !== false;
    renderSwitch();
    if (res.error) {
      rosterBox.innerHTML = `<div class="empty">명단을 불러오지 못했습니다. (${esc(friendly(res.error))})</div>`;
      return;
    }
    const rows = res.data || [];
    if (!rows.length) {
      const hidden = !rosterPublic && !(ctx.rank && ctx.rank !== 'pending');
      rosterBox.innerHTML = `<div class="empty">${hidden ? '명단은 길드원에게만 공개되어 있습니다. 로그인하고 승인을 받으면 볼 수 있습니다.' : '아직 등록된 캐릭터가 없습니다.'}</div>`;
      return;
    }
    const count = { tank: 0, healer: 0, dps: 0 };
    rows.forEach((r) => (count[r.role] = (count[r.role] || 0) + 1));
    rosterBox.innerHTML = `
      <div class="role-summary"><span>전체 <b>${rows.length}</b>명</span>${['tank', 'healer', 'dps'].map((k) => `<span>${ROLE_ICON[k]} ${ROLES[k]} <b>${count[k] || 0}</b></span>`).join('')}</div>
      <div class="table-wrap"><table class="roster-table">
        <thead><tr><th>캐릭터</th><th>직업</th><th>역할</th><th>등급</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${r.is_main ? '<span class="star" title="대표 캐릭터">★</span> ' : ''}${esc(r.name)}</td><td>${esc(r.class)}</td><td>${roleTag(r.role)}</td><td>${badge(r.rank)}</td></tr>`).join('')}</tbody>
      </table></div>`;
  }

  // 길마만: 명단을 로그인하지 않은 사람에게도 보여 줄지 정하는 스위치
  function renderSwitch() {
    const box = $('rosterSwitch');
    if (ctx.rank !== 'master') {
      box.innerHTML = rosterPublic ? '' : '<div class="banner">🔒 지금 명단은 <b>길드원에게만</b> 공개되어 있습니다.</div>';
      return;
    }
    box.innerHTML = `<label class="switch-row"><input type="checkbox" id="rosterPublicChk" ${rosterPublic ? 'checked' : ''}> <span>명단을 <b>로그인하지 않은 사람에게도</b> 공개 <small>(끄면 승인된 길드원만 볼 수 있습니다)</small></span></label>`;
    $('rosterPublicChk').onchange = async (e) => {
      const want = e.target.checked;
      const { error } = await sb.rpc('set_setting', { setting_key: 'roster_public', setting_value: want });
      if (error) {
        e.target.checked = !want;
        return toast(friendly(error), false);
      }
      rosterPublic = want;
      toast(want ? '명단을 모두에게 공개합니다.' : '명단을 길드원에게만 공개합니다.');
      loadRoster();
    };
  }

  // ───── 내 캐릭터 ─────
  async function loadMine() {
    const box = $('myChars');
    box.innerHTML = '<div class="empty">불러오는 중…</div>';
    const [{ data, error }, specs] = await Promise.all([
      sb.from('characters').select('id, name, class, role, is_main, spec, swap_ok, swap_spec, ilvl').order('created_at').eq('owner', ctx.userId),
      window.hlGame ? window.hlGame.specs() : Promise.resolve([]),
    ]);
    if (error) {
      // 5단계 SQL 실행 전이면 새 칸이 없어서 실패한다. 예전 칸만으로 다시 시도한다.
      const old = await sb.from('characters').select('id, name, class, role, is_main').eq('owner', ctx.userId).order('created_at');
      if (old.error) {
        box.innerHTML = `<div class="empty">캐릭터를 불러오지 못했습니다. (${esc(friendly(error))})</div>`;
        return;
      }
      return renderMine(box, old.data || [], []);
    }
    renderMine(box, data || [], specs);
  }

  function renderMine(box, list, specs) {
    const G = window.hlGame;
    const hasSpecs = specs.length > 0;
    const specText = (c) => (c.spec ? `${esc(c.spec)}${c.swap_ok && c.swap_spec ? ` <small>(스왑 ${esc(c.swap_spec)})</small>` : ''}` : '');
    const pendingNote = ctx.rank === 'pending' ? '<div class="banner">⏳ 승인 전에도 캐릭터를 등록해 둘 수 있습니다. 길마·관리자가 승인할 때 참고합니다. 명단에는 승인 후에 나타납니다.</div>' : '';
    const classOpts = (G ? G.CLASSES : CLASSES).map((c) => `<option>${c}</option>`).join('');
    box.innerHTML = `${pendingNote}
      <div class="char-list">${list.length ? list.map((c) => `<div class="char-row" data-cid="${esc(c.id)}" data-cname="${esc(c.name)}"><div class="char-info"><b>${c.is_main ? '<span class="star" title="대표 캐릭터">★</span> ' : ''}${esc(c.name)}</b><span>${esc(c.class)}</span>${specText(c) ? `<span>${specText(c)}</span>` : ''}${roleTag(c.role)}${c.ilvl ? `<span class="muted">템렙 ${esc(c.ilvl)}</span>` : ''}</div><div class="char-actions"><a class="btn small armory" href="https://worldofwarcraft.blizzard.com/ko-kr/forever/kr/armory/character/${encodeURIComponent(String(c.name).trim().replace(/\s+/g, '-'))}" target="_blank" rel="noopener noreferrer" title="블리자드 전투정보실에서 이 이름이 보이는지 확인">전투정보실 ↗</a>${c.is_main ? '' : `<button class="btn small" data-main="${esc(c.id)}" type="button">대표로</button>`}<button class="btn small danger" data-del="${esc(c.id)}" type="button">삭제</button></div></div>`).join('') : '<div class="empty">아직 등록한 캐릭터가 없습니다.</div>'}</div>
      <form id="charForm" class="char-form">
        <h3>캐릭터 추가 <small>(${list.length}/10)</small></h3>
        <div class="banner name-rule">✍️ <b>캐릭터 이름은 인게임과 띄어쓰기까지 똑같이</b> 적어 주세요.<br>예) 인게임 이름이 <b>헤 야</b>이면 "헤야"가 아니라 <b>"헤 야"</b>, <b>솔직한 차차술</b>이면 <b>"솔직한 차차술"</b>로 적습니다. 등록할 때 블리자드 전투정보실에서 이름을 확인하고, 없는 이름이면 등록되지 않아요.</div>
        <div class="form-row">
          <label class="grow">이름<input id="cName" type="text" maxlength="30" required autocomplete="off" placeholder="인게임 이름 그대로 (띄어쓰기 포함) 예: 솔직한 차차술"></label>
          ${G ? '<button class="btn" id="cLookup" type="button" title="캐릭터 이름만 치면 블리자드 전투정보실에서 직업·템레벨을 가져옵니다">🔎 전투정보실에서 불러오기</button>' : ''}
        </div>
        ${G ? '<div id="cVerify" class="verify" aria-live="polite"></div>' : ''}
        <div class="form-row">
          <label>직업<select id="cClass" required>${classOpts}</select></label>
          ${hasSpecs ? `<label>특성<select id="cSpec" required></select></label>` : `<label>역할<select id="cRole" required>${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${ROLE_ICON[k]} ${v}</option>`).join('')}</select></label>`}
          ${hasSpecs ? '<label>템레벨<input id="cIlvl" type="number" min="0" max="300" placeholder="선택"></label>' : ''}
        </div>
        ${hasSpecs ? `<div class="form-row">
          <label class="chk"><input id="cSwapOk" type="checkbox"> 스왑 가능</label>
          <label>스왑 특성<select id="cSwapSpec" disabled></select></label>
          <button class="btn" type="submit"${list.length >= 10 ? ' disabled' : ''}>등록</button>
        </div>` : `<div class="form-row"><button class="btn" type="submit"${list.length >= 10 ? ' disabled' : ''}>등록</button></div>`}
        <p class="hint">이름은 인게임과 띄어쓰기까지 똑같이 적어 주세요. "🔎 전투정보실에서 불러오기"를 누르면 직업·특성이 자동으로 채워져요. 같은 이름은 한 번만 등록할 수 있습니다. 여기 적은 특성·스왑·템레벨은 레이드 신청 때 기본값으로 불러옵니다.</p>
      </form>`;

    const form = box.querySelector('#charForm');
    const refreshSpecs = () => {
      if (!hasSpecs) return;
      const cls = $('cClass').value;
      $('cSpec').innerHTML = G.specOptions(specs, cls, null, '특성 선택');
      $('cSwapSpec').innerHTML = G.specOptions(specs, cls, null, '스왑 특성 선택');
    };
    if (hasSpecs) {
      refreshSpecs();
      $('cClass').onchange = refreshSpecs;
      $('cSwapOk').onchange = () => ($('cSwapSpec').disabled = !$('cSwapOk').checked);
    }
    // 이름 확인: 전투정보실(블리자드 API)에서 찾아지면 ✅, 못 찾으면 ❌. 못 찾으면 등록할 수 없다.
    const vbox = $('cVerify');
    let seq = 0;
    let filledFor = '';
    let verified = null; // { name } 확인된 이름
    const verify = async () => {
      const typed = $('cName').value.trim();
      const my = ++seq;
      verified = null;
      if (!G || !vbox) return 'unknown';
      if (!typed) {
        vbox.className = 'verify';
        vbox.textContent = '';
        return null;
      }
      vbox.className = 'verify wait';
      vbox.textContent = '🔎 전투정보실에서 확인 중…';
      try {
        const r = await G.armory(typed);
        if (my !== seq) return null;
        const full = r.name || typed;
        verified = { name: full };
        vbox.className = 'verify ok';
        vbox.innerHTML = `✅ <b>전투정보실에서 확인됨</b> · ${esc(full)} (${esc(r.class || '')}${r.level ? ` · Lv.${esc(r.level)}` : ''})`;
        if (filledFor !== full) {
          filledFor = full;
          if (r.class && G.CLASSES.includes(r.class)) {
            $('cClass').value = r.class;
            refreshSpecs();
          }
          if (hasSpecs && r.spec) $('cSpec').value = r.spec;
          if (hasSpecs && r.ilvl) $('cIlvl').value = r.ilvl;
        }
        return true;
      } catch (err) {
        if (my !== seq) return null;
        if (/찾지 못/.test(err.message || '')) {
          vbox.className = 'verify bad';
          vbox.innerHTML = `❌ <b>전투정보실에서 이 이름을 찾지 못했어요.</b> 인게임 이름과 띄어쓰기까지 똑같은지 확인해 주세요. (예: 헤야 ✗ → 헤 야 ○)`;
          return false;
        }
        vbox.className = 'verify warn';
        vbox.textContent = '⚠️ 지금은 전투정보실을 확인할 수 없어요. 이름이 정확한지 한 번 더 확인하고 등록해 주세요.';
        return 'unknown';
      }
    };
    const lookup = $('cLookup');
    if (lookup) {
      lookup.onclick = async () => {
        if (!$('cName').value.trim()) return toast('먼저 캐릭터 이름을 입력해 주세요.', false);
        lookup.disabled = true;
        filledFor = '';
        await verify();
        lookup.disabled = false;
      };
      let timer = null;
      $('cName').oninput = () => {
        verified = null;
        clearTimeout(timer);
        if (vbox) {
          vbox.className = 'verify';
          vbox.textContent = $('cName').value.trim() ? '입력이 끝나면 전투정보실에서 자동으로 확인해요…' : '';
        }
        timer = setTimeout(verify, 900);
      };
    }

    form.onsubmit = async (e) => {
      e.preventDefault();
      let name = $('cName').value.trim();
      if (!name) return toast('캐릭터 이름을 입력해 주세요.', false);
      const sbtn = form.querySelector('button[type=submit]');
      if (G && sbtn) {
        sbtn.disabled = true;
        sbtn.textContent = '이름 확인 중…';
        let res = verified ? true : await verify();
        if (res === null) res = await verify();
        sbtn.disabled = false;
        sbtn.textContent = '등록';
        if (res === false) return toast(`전투정보실에서 "${name}" 캐릭터를 찾지 못했어요. 인게임 이름과 띄어쓰기까지 똑같은지 확인해 주세요. (예: 헤야 ✗ → 헤 야 ○)`, false);
        if (res === true && verified) name = verified.name; // 전투정보실의 정식 이름(띄어쓰기 포함)으로 저장
        // 전투정보실이 점검 중처럼 확인할 수 없을 때(unknown)는 막지 않고 그대로 등록한다
      }
      const row = { owner: ctx.userId, name, class: $('cClass').value, is_main: list.length === 0 };
      if (hasSpecs) {
        const spec = $('cSpec').value;
        if (!spec) return toast('특성을 골라 주세요.', false);
        const info = specs.find((s) => s.class === row.class && s.spec === spec);
        row.spec = spec;
        row.role = info.role;
        row.swap_ok = $('cSwapOk').checked;
        row.swap_spec = row.swap_ok ? $('cSwapSpec').value || null : null;
        if (row.swap_ok && (!row.swap_spec || row.swap_spec === spec)) return toast('스왑 가능한 다른 특성을 골라 주세요.', false);
        row.ilvl = $('cIlvl').value ? Number($('cIlvl').value) : null;
      } else {
        row.role = $('cRole').value;
      }
      const { error: err } = await sb.from('characters').insert(row);
      if (err) return toast(friendly(err), false);
      toast(`${name} 등록 완료`);
      refreshAll();
    };
    // 이미 등록한 캐릭터: 전투정보실에서 이름이 확인되는지 점검 (못 찾으면 다시 등록하라고 안내)
    if (G && list.length) {
      const cache = (() => { try { return JSON.parse(sessionStorage.getItem('hl-armory-check') || '{}'); } catch (_) { return {}; } })();
      list.forEach(async (c) => {
        const row = box.querySelector('.char-row[data-cid="' + c.id + '"]');
        if (!row) return;
        let bad = cache[c.name] === 0;
        if (cache[c.name] === undefined) {
          try {
            await G.armory(c.name);
            cache[c.name] = 1;
          } catch (err) {
            if (/찾지 못/.test(err.message || '')) { cache[c.name] = 0; bad = true; }
          }
          try { sessionStorage.setItem('hl-armory-check', JSON.stringify(cache)); } catch (_) {}
        }
        if (bad && row.isConnected) {
          row.insertAdjacentHTML('beforeend', '<div class="char-warn">⚠️ 전투정보실에서 이 이름을 찾지 못했어요. 인게임 이름과 <b>띄어쓰기까지</b> 같은지 확인하고, 다르면 <b>삭제한 뒤 정확한 이름으로 다시 등록</b>해 주세요. (예: 헤야 → 헤 야) 레이드 신청 때 이름이 다르면 편성에서 혼선이 생겨요.</div>');
        }
      });
    }
    box.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const { error: err } = await sb.from('characters').delete().eq('id', b.dataset.del);
        if (err) return toast(friendly(err), false);
        toast('삭제했습니다.');
        refreshAll();
      };
    });
    box.querySelectorAll('[data-main]').forEach((b) => {
      b.onclick = async () => {
        const a = await sb.from('characters').update({ is_main: false }).eq('owner', ctx.userId);
        const c = await sb.from('characters').update({ is_main: true }).eq('id', b.dataset.main);
        if (a.error || c.error) return toast(friendly(a.error || c.error), false);
        toast('대표 캐릭터를 바꿨습니다.');
        refreshAll();
      };
    });
  }
  // ───── 가입 승인 · 등급 관리 (호드평화유지단) ─────
  function rankOptions(selected, forPending) {
    const base = forPending ? ['newbie', 'member'] : ['pending', 'newbie', 'member'];
    const list = ctx.rank === 'master' ? [...base, 'raid_leader', 'officer'] : base;
    return list.map((r) => `<option value="${r}"${r === selected ? ' selected' : ''}>${RANK[r]}</option>`).join('');
  }
  const charLine = (cs) => (cs && cs.length ? cs.map((c) => `${esc(c.name)} <small>(${esc(c.class)}·${esc(ROLES[c.role] || c.role)})</small>`).join(', ') : '<small>등록한 캐릭터 없음</small>');
  const avatarImg = (u) => (safeAvatar(u) ? `<img src="${esc(safeAvatar(u))}" alt="" width="28" height="28" class="avatar">` : '<span class="avatar ph"></span>');

  async function loadAdmin() {
    const box = $('adminPanel');
    box.innerHTML = '<div class="empty">불러오는 중…</div>';
    const [p, c] = await Promise.all([
      sb.from('profiles').select('id, display_name, avatar_url, rank, created_at').order('created_at'),
      sb.from('characters').select('owner, name, class, role, is_main').order('created_at'),
    ]);
    if (p.error || c.error) {
      box.innerHTML = `<div class="empty">불러오지 못했습니다. (${esc(friendly(p.error || c.error))})</div>`;
      return;
    }
    const byOwner = new Map();
    (c.data || []).forEach((x) => {
      if (!byOwner.has(x.owner)) byOwner.set(x.owner, []);
      byOwner.get(x.owner).push(x);
    });
    const pending = p.data.filter((x) => x.rank === 'pending');
    const active = isFullAdmin() ? p.data.filter((x) => x.rank !== 'pending') : []; // 공대장은 승인 대기만 본다

    const pendingHtml = pending.length
      ? pending.map((x) => `<div class="admin-card" data-id="${esc(x.id)}">
          <div class="admin-who">${avatarImg(x.avatar_url)}<b>${esc(x.display_name)}</b><small>${esc(new Date(x.created_at).toLocaleDateString('ko-KR'))} 가입 신청</small></div>
          <div class="admin-chars">${charLine(byOwner.get(x.id))}</div>
          <div class="admin-act"><select data-rank>${rankOptions('newbie', true)}</select><button class="btn small" data-approve type="button">승인</button></div>
        </div>`).join('')
      : '<div class="empty">승인을 기다리는 사람이 없습니다.</div>';

    const activeHtml = active.map((x) => {
      const self = x.id === ctx.userId;
      const locked = self || x.rank === 'master' || (ELEVATED.includes(x.rank) && ctx.rank !== 'master');
      return `<tr data-id="${esc(x.id)}">
        <td><span class="admin-who">${avatarImg(x.avatar_url)}<b>${esc(x.display_name)}</b>${self ? ' <small>(나)</small>' : ''}</span></td>
        <td>${badge(x.rank)}</td>
        <td class="admin-chars">${charLine(byOwner.get(x.id))}</td>
        <td>${locked ? '<small>변경 불가</small>' : `<select data-rank>${rankOptions(x.rank, false)}</select> <button class="btn small" data-set type="button">적용</button>`}</td>
      </tr>`;
    }).join('');

    if (!isFullAdmin()) {
      box.innerHTML = `
      <h3 class="sub-title">승인 대기 <span class="count">${pending.length}</span></h3>
      <div class="admin-list">${pendingHtml}</div>
      <p class="hint">공대장은 가입 승인(신입·정회원)을 할 수 있습니다. 등급 변경과 관리자·공대장 지정은 관리자·길마가 합니다.</p>`;
      box.querySelectorAll('[data-approve]').forEach((b) => {
        b.onclick = async () => {
          const row = b.closest('[data-id]');
          b.disabled = true;
          const { error } = await sb.rpc('set_rank', { target: row.dataset.id, new_rank: row.querySelector('[data-rank]').value });
          if (error) {
            b.disabled = false;
            return toast(friendly(error), false);
          }
          toast('승인했습니다.');
          refreshAll();
        };
      });
      return;
    }
    box.innerHTML = `
      <h3 class="sub-title">승인 대기 <span class="count">${pending.length}</span></h3>
      <div class="admin-list">${pendingHtml}</div>
      <h3 class="sub-title">길드원 등급 관리 <span class="count">${active.length}</span></h3>
      <div class="table-wrap"><table class="roster-table admin-table"><thead><tr><th>이름</th><th>등급</th><th>캐릭터</th><th>변경</th></tr></thead><tbody>${activeHtml}</tbody></table></div>
      <p class="hint">${ctx.rank === 'master' ? '관리자·공대장 지정은 길마만 할 수 있습니다. 길마 등급 변경은 데이터베이스에서만 가능합니다.' : '관리자·공대장 지정은 길마만 할 수 있습니다.'}</p>`;

    const apply = async (rowEl, trigger) => {
      const id = rowEl.dataset.id;
      const rank = rowEl.querySelector('[data-rank]').value;
      trigger.disabled = true;
      const { error } = await sb.rpc('set_rank', { target: id, new_rank: rank });
      if (error) {
        trigger.disabled = false;
        return toast(friendly(error), false);
      }
      toast(`등급을 "${RANK[rank]}"(으)로 바꿨습니다.`);
      refreshAll();
    };
    box.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => apply(b.closest('[data-id]'), b)));
    box.querySelectorAll('[data-set]').forEach((b) => (b.onclick = () => apply(b.closest('[data-id]'), b)));
  }

  // ───── 로그인 상태가 바뀔 때 화면 다시 그리기 ─────
  function refreshAll() {
    $('myCharsBlock').hidden = !ctx.userId;
    $('adminBlock').hidden = !isAdmin();
    if (ctx.userId) loadMine();
    if (isAdmin()) loadAdmin();
    loadRoster();
  }
  function onAuth(d) {
    ctx = d || { session: null, userId: null, rank: null, name: '' };
    refreshAll();
  }
  window.addEventListener('hl-auth', (e) => onAuth(e.detail));
  onAuth(window.hlAuthState); // 이 파일이 늦게 불러와진 경우를 위해 지금 상태로도 한 번 그린다
})();
