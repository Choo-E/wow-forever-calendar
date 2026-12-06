// 디스코드 채널에 "일정판" 메시지를 올리고, 일정이 바뀌면 같은 메시지를 수정한다.
// 새 길드 일정이 등록되면 별도의 알림 메시지도 올린다.
//
// 필요한 것: 환경 변수 DISCORD_WEBHOOK_URL (GitHub Secrets에 저장. 파일에 적지 말 것!)
// 시험: DRY_RUN=1 node scripts/post-discord.js  → 보내지 않고 내용만 출력
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = join(ROOT, 'data', 'discord-state.json');
const WEBHOOK = (process.env.DISCORD_WEBHOOK_URL || '').trim();
const SITE_URL = process.env.SITE_URL || 'https://choo-e.github.io/wow-forever-calendar/';
const DRY_RUN = process.env.DRY_RUN === '1';
const LINK = `👉 [오늘도 평화로운 호드 생활 캘린더 열기](${SITE_URL})`; // 모든 알림의 맨 아랫줄

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const readJson = async (file, fallback) => {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
};

// ───── 날짜 도구 (한국 시간 기준) ─────
const kstDay = (d = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(d));
const dayNum = (ymd) => Date.parse(`${ymd}T00:00:00Z`) / 86400000;
const md = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${m}/${d}(${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
};
const span = (e) => (e.endDate && e.endDate !== e.date ? `${md(e.date)}~${md(e.endDate)}` : md(e.date));
const trunc = (s, n = 1000) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ymdOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);

// 매년 반복 일정(repeat: 'yearly')을 연도별 실제 날짜로 펼친다. (public/app.js 의 expandYearly 와 같은 규칙)
function expandYearly(events, lastYear) {
  const out = [];
  for (const e of events) {
    if (e.repeat !== 'yearly') {
      out.push(e);
      continue;
    }
    const [by, bm, bd] = e.date.split('-');
    const length = e.endDate ? dayNum(e.endDate) - dayNum(e.date) : 0;
    for (let y = Number(by); y <= lastYear; y++) {
      const date = `${y}-${bm}-${bd}`;
      if (ymdOf(dayNum(date)) !== date) continue;
      const years = e.since ? y - Number(e.since) : 0;
      out.push({ ...e, id: `${e.id}-${y}`, date, endDate: length ? ymdOf(dayNum(date) + length) : undefined, title: years > 0 ? `${e.title} (${years}주년)` : e.title, repeat: undefined });
    }
  }
  return out;
}
// 새 일정 알림용 날짜 문구: 매년 반복이면 "매년 11/5", 아니면 일반 날짜
const when = (e) => (e.repeat === 'yearly' ? `매년 ${Number(e.date.split('-')[1])}/${Number(e.date.split('-')[2])}` : span(e));

// ───── 메시지 만들기 ─────
function buildBoard(schedule, guild, today) {
  const t = dayNum(today);
  const endOf = (e) => dayNum(e.endDate || e.date);
  const dLabel = (e) => {
    const s = dayNum(e.date);
    if (endOf(e) < t) return '종료';
    if (s > t) return `D-${s - t}`;
    return e.endDate && e.endDate !== e.date ? `진행 중 · ${endOf(e) - t === 0 ? '오늘 마감' : `마감 D-${endOf(e) - t}`}` : '오늘';
  };

  const dated = schedule.filter((s) => s.date);
  const live = dated.filter((s) => s.endDate && dayNum(s.date) <= t && t <= endOf(s));
  const upcoming = dated.filter((s) => dayNum(s.date) > t || (!s.endDate && dayNum(s.date) === t)).sort((a, b) => dayNum(a.date) - dayNum(b.date));
  const undated = schedule.filter((s) => !s.date);
  const guildEvents = expandYearly(guild.events || [], Number(today.slice(0, 4)) + 1)
    .filter((e) => endOf(e) >= t)
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));

  const featured = schedule.find((s) => s.featured && s.date && dayNum(s.date) >= t) || upcoming[0];
  const fields = [];

  if (live.length) {
    fields.push({
      name: '🔥 지금 진행 중',
      value: trunc(live.map((s) => `**${s.title}**\n${span(s)} · ${dLabel(s)}`).join('\n')),
    });
  }

  fields.push({
    name: `⚔️ 길드 일정`,
    value: guildEvents.length
      ? trunc(guildEvents.slice(0, 8).map((e) => `**${span(e)}** ${e.time ? `${e.time} ` : ''}${e.title} — ${dLabel(e)}${e.note ? `\n> ${e.note}` : ''}${e.url ? `\n> [공식 안내 보기](${e.url})` : ''}`).join('\n'))
      : '예정된 길드 일정이 없습니다.',
  });

  const official = [
    ...upcoming.slice(0, 5).map((s) => `**${span(s)}** ${s.title} — ${dLabel(s)}`),
    ...undated.slice(0, 3).map((s) => `**${s.dateText || '날짜 미정'}** ${s.title}`),
  ];
  if (official.length) fields.push({ name: '🏰 포에버 주요 일정', value: trunc(official.join('\n')) });

  const notices = (guild.notices || []).map((n) => (typeof n === 'string' ? n : n.text)).filter(Boolean);
  if (notices.length) fields.push({ name: '📢 공지', value: trunc(notices.map((n) => `• ${n}`).join('\n')) });

  // 맨 아랫줄: 기준 날짜와 웹앱 링크 (제목 글자를 눌러도, 이 링크를 눌러도 상세 페이지로 이동)
  fields.push({ name: '🔗 상세 일정·달력', value: `${today} 기준 (한국 시간)\n${LINK}` });

  const description = featured
    ? `**${featured.title}** 까지 **${dayNum(featured.date) === t ? 'D-DAY' : `D-${dayNum(featured.date) - t}`}** (${md(featured.date)})`
    : '';

  return {
    allowed_mentions: { parse: [] }, // @everyone 같은 멘션이 우연히 울리지 않게 막음
    embeds: [
      {
        title: `📅 ${guild.name || 'WoW Forever'} · 일정판`,
        url: SITE_URL,
        description,
        color: 0xe8c05a,
        fields,
      },
    ],
  };
}

// ───── 디스코드 호출 ─────
async function call(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok && res.status !== 404) throw new Error(`디스코드 응답 오류 ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

// ───── 실행 ─────
const [schedule, guild, state] = await Promise.all([
  readJson(join(ROOT, 'data', 'schedule.json'), []),
  readJson(join(ROOT, 'data', 'guild.json'), { name: '', notices: [], events: [] }),
  readJson(STATE_FILE, { messageId: null, hash: null, seen: null }),
]);

const today = kstDay();
const board = buildBoard(schedule, guild, today);
const hash = createHash('sha256').update(JSON.stringify(board)).digest('hex');

// 새 길드 일정 알림 (처음 실행할 때는 기존 일정을 "본 것"으로만 기록하고 알리지 않는다)
const ids = (guild.events || []).map((e) => e.id).filter(Boolean);
const firstRun = state.seen === null;
const newEvents = firstRun ? [] : (guild.events || []).filter((e) => e.id && !state.seen.includes(e.id));

// 새 패치·핫픽스 소식 알림 (feed.json 은 같은 워크플로에서 바로 앞 단계가 만든다)
// 처음 실행할 때는 이미 있는 글을 "본 것"으로만 기록하고 알리지 않는다.
const feed = await readJson(join(ROOT, 'public', 'data', 'feed.json'), { items: [] });
const feedIds = (feed.items || []).map((i) => i.id);
const seenItems = state.seenItems || null;
// 알림은 사이트 분류(patch)보다 더 엄격하게: 진짜 패치·핫픽스·조정 소식만. 인터뷰·영상·데이터마이닝 글은 뺀다.
const PATCH_ALERT_INCLUDE = /hotfix|핫픽스|patch notes|패치 ?노트|\btuning\b|\bfix(ed|es)\b|\bptr\b/i;
const PATCH_ALERT_EXCLUDE = /interview|playthrough|podcast|guide|discovered|datamin|cadence|preview|recap/i;
const isPatchAlert = (i) => i.category === 'patch' && PATCH_ALERT_INCLUDE.test(i.title) && !PATCH_ALERT_EXCLUDE.test(i.title);
const newPatches = seenItems ? (feed.items || []).filter((i) => isPatchAlert(i) && !seenItems.includes(i.id)) : [];
const MAX_PATCH_LINES = 5;

function buildPatchAlert(items) {
  const shown = items.slice(0, MAX_PATCH_LINES);
  const lines = shown.map((i) => `• [${i.titleKo || i.title}](${i.url}) — ${i.sourceName}`);
  if (items.length > shown.length) lines.push(`…외 ${items.length - shown.length}건은 사이트에서 확인하세요`);
  lines.push('', LINK);
  return {
    allowed_mentions: { parse: [] },
    embeds: [{ title: '🛠️ 새 패치·핫픽스 소식', description: lines.join('\n'), color: 0x4f86d6, url: SITE_URL }],
  };
}

// ───── 새 일정 알림: 일정마다 이미지 카드를 붙인다 (그림 도구가 없으면 글자 알림으로 대신) ─────
const cardInfo = (e, label) => {
  const diff = dayNum(e.date) - dayNum(today);
  return {
    label: label || '📢 새 일정',
    title: e.title.replace(/^[^\p{L}\p{N}「]+/u, ''),
    dateText: span(e),
    timeText: e.time || '',
    note: e.note || '',
    guildName: guild.name || '',
    dday: diff > 0 ? `D-${diff}` : diff === 0 ? 'D-DAY' : '',
  };
};

async function sendEventAlert(events, heading = '📢 **새 길드 일정이 등록되었습니다**', label) {
  const shown = events.slice(0, 10);
  const cards = [];
  try {
    const { renderEventCard } = await import('./event-card.js');
    for (const e of shown) cards.push(await renderEventCard(cardInfo(e, label)));
  } catch (err) {
    console.log('이미지 카드 생성 실패, 글자 알림으로 대신합니다:', err.message);
  }
  const hasCards = cards.length === shown.length && cards.every(Boolean);

  if (!hasCards) {
    const lines = events.map((e) => `• **${when(e)}** ${e.time ? `${e.time} ` : ''}${e.title}${e.note ? ` (${e.note})` : ''}${e.url ? `\n  🔗 ${e.url}` : ''}`);
    await call('POST', WEBHOOK, { allowed_mentions: { parse: [] }, content: `${heading}\n${lines.join('\n')}\n\n${LINK}` });
    return false;
  }

  const embeds = shown.map((e, i) => ({
    title: `${(label || '📢').split(' ')[0]} ${e.title}`,
    url: /^https:\/\//.test(e.url || '') ? e.url : SITE_URL,
    description: `**${when(e)}** ${e.time || ''}${e.note ? `\n${e.note}` : ''}${/^https:\/\//.test(e.url || '') ? `\n[공식 안내 보기](${e.url})` : ''}`,
    color: 0xc0392b,
    image: { url: `attachment://event${i}.png` },
  }));
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ allowed_mentions: { parse: [] }, content: `${heading}\n${LINK}`, embeds, attachments: cards.map((_, i) => ({ id: i, filename: `event${i}.png` })) }));
  cards.forEach((buf, i) => form.append(`files[${i}]`, new Blob([buf], { type: 'image/png' }), `event${i}.png`));
  const res = await fetch(WEBHOOK, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`디스코드 응답 오류 ${res.status} ${(await res.text()).slice(0, 200)}`);
  return true;
}

if (DRY_RUN || !WEBHOOK) {
  if (!DRY_RUN) console.log('DISCORD_WEBHOOK_URL 이 없어 디스코드 전송을 건너뜁니다.');
  // 시험용: CARD_PREVIEW_DIR 를 지정하면 새 일정 카드 이미지를 그 폴더에 저장한다 (전송은 안 함)
  if (process.env.CARD_PREVIEW_DIR) {
    const previewEvents = newEvents.length ? newEvents : (guild.events || []).slice(-2); // 새 일정이 없으면 최근 2건으로 시험
    const { renderEventCard } = await import('./event-card.js');
    const { writeFile: wf, mkdir } = await import('node:fs/promises');
    await mkdir(process.env.CARD_PREVIEW_DIR, { recursive: true });
    for (const [i, e] of previewEvents.entries()) {
      const buf = await renderEventCard(cardInfo(e));
      if (buf) await wf(join(process.env.CARD_PREVIEW_DIR, `event${i}.png`), buf);
      console.log(buf ? `카드 저장: event${i}.png (${e.title})` : '그림 도구(@napi-rs/canvas)가 없어 카드를 만들지 못했습니다.');
    }
  }
  console.log(JSON.stringify(board, null, 2));
  if (newEvents.length) console.log('새 일정 알림 대상:', newEvents.map((e) => e.title).join(', '));
  const sample = seenItems ? newPatches : (feed.items || []).filter(isPatchAlert);
  console.log(`패치 알림 대상(${seenItems ? '신규' : '첫 실행이면 알리지 않고 기록만 함 — 아래는 현재 패치로 분류되는 글'}): ${sample.length}건`);
  sample.slice(0, 8).forEach((i) => console.log(` - ${i.date.slice(0, 10)} ${i.title}`));
  process.exit(0);
}

const next = { ...state, seen: ids, seenItems: feedIds };

// ───── 다가오는 일정 알림: 하루 전(낮 12시부터)과 당일(오전 8시부터)에 이미지 카드를 올린다 ─────
// 하루 전 알림을 놓친 일정(늦게 등록한 일정 등)은 당일 아무 때나 한 번 올린다. 같은 알림은 두 번 올리지 않는다.
const kstNow = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
const [nowH, nowM] = kstNow.split(':').map(Number);
const todayN = dayNum(today);
const reminded = new Set(state.reminded || []);
const justAnnounced = new Set(newEvents.map((e) => e.id));
const dueTomorrow = [];
const dueToday = [];
if (!firstRun) {
  for (const e of expandYearly(guild.events || [], Number(today.slice(0, 4)) + 1)) {
    if (!e.id) continue;
    const diff = dayNum(e.date) - todayN;
    if (diff === 1 && !reminded.has(`${e.id}@D1`)) {
      if (justAnnounced.has(e.id)) reminded.add(`${e.id}@D1`);
      else if (nowH >= 12) dueTomorrow.push(e);
    } else if (diff === 0 && !reminded.has(`${e.id}@D0`)) {
      const started = e.time && nowH * 60 + nowM >= Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3, 5));
      if (justAnnounced.has(e.id) || started) reminded.add(`${e.id}@D0`);
      else if (!reminded.has(`${e.id}@D1`) || nowH >= 8) dueToday.push(e);
    }
  }
}
if (dueTomorrow.length) {
  const sent = await sendEventAlert(dueTomorrow, '📅 **내일 길드 일정이 있습니다**', '📅 내일 일정');
  dueTomorrow.forEach((e) => reminded.add(`${e.id}@D1`));
  console.log(`내일 일정 알림 ${dueTomorrow.length}건 전송 (${sent ? '이미지 카드' : '글자만'})`);
}
if (dueToday.length) {
  const sent = await sendEventAlert(dueToday, '🔔 **오늘 길드 일정이 있습니다**', '🔔 오늘 일정');
  dueToday.forEach((e) => reminded.add(`${e.id}@D0`));
  console.log(`오늘 일정 알림 ${dueToday.length}건 전송 (${sent ? '이미지 카드' : '글자만'})`);
}
// 지난 알림 기록은 오래되면 정리 (최근 200개만 보관)
next.reminded = [...reminded].slice(-200);

if (newPatches.length) {
  await call('POST', WEBHOOK, buildPatchAlert(newPatches));
  console.log(`새 패치·핫픽스 알림 ${newPatches.length}건 전송`);
}

// ───── 공지 링크 카드: data/announcements.json 의 항목을 한 번씩 올린다 ─────
// 같은 실행에서 배포가 끝나기 전에는 페이지·썸네일 주소가 아직 열리지 않으므로, 둘 다 열릴 때만 올리고 아니면 다음 실행(30분 뒤)으로 미룬다.
const announced = new Set(state.announced || []);
const reachable = async (url) => {
  try {
    return (await fetch(url, { method: 'GET', headers: { 'Cache-Control': 'no-cache' } })).ok;
  } catch {
    return false;
  }
};
for (const a of await readJson(join(ROOT, 'data', 'announcements.json'), [])) {
  if (!a.id || announced.has(a.id)) continue;
  if (!(await reachable(a.url)) || (a.image && !(await reachable(a.image)))) {
    console.log(`공지 "${a.id}": 페이지가 아직 열리지 않아 다음 실행으로 미룹니다.`);
    continue;
  }
  await call('POST', WEBHOOK, {
    allowed_mentions: { parse: [] },
    embeds: [{ title: a.title, url: a.url, description: a.description, color: Number(a.color) || 0xb3261e, ...(a.image ? { image: { url: a.image } } : {}) }],
  });
  announced.add(a.id);
  console.log(`공지 카드 전송: ${a.id}`);
}
next.announced = [...announced];

if (newEvents.length) {
  const sent = await sendEventAlert(newEvents);
  console.log(`새 일정 알림 ${newEvents.length}건 전송 (${sent ? '이미지 카드' : '글자만'})`);
}

if (hash === state.hash && state.messageId) {
  console.log('일정판 내용이 그대로여서 수정하지 않습니다.');
} else {
  let messageId = state.messageId;
  let edited = false;
  if (messageId) {
    const res = await call('PATCH', `${WEBHOOK}/messages/${messageId}`, board);
    edited = res.ok; // 404면 메시지가 삭제된 것이므로 새로 올린다
  }
  if (!edited) {
    const res = await call('POST', `${WEBHOOK}?wait=true`, board);
    messageId = (await res.json()).id;
    console.log('일정판 메시지를 새로 올렸습니다. 이 메시지를 채널에 고정(핀)해 두세요.');
  } else {
    console.log('일정판 메시지를 수정했습니다.');
  }
  next.messageId = messageId;
  next.hash = hash;
}

await writeFile(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`);
