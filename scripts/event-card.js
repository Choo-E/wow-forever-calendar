// 새 길드 일정 알림에 붙일 "일정 카드" 이미지(PNG)를 그린다. 유튜브 썸네일처럼 디스코드에 크게 보인다.
// 그림 그리는 도구(@napi-rs/canvas)가 없으면 null 을 돌려주고, 호출한 쪽이 글자 알림으로 대신한다.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1200;
const H = 630;
const FONT = '"Noto Sans CJK KR", "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';

// 글자를 칸 너비에 맞춰 줄바꿈 (한글은 글자 단위로 자른다)
function wrap(ctx, text, maxWidth, maxLines) {
  const lines = [];
  let cur = '';
  for (const ch of String(text)) {
    if (ch === '\n') {
      lines.push(cur);
      cur = '';
      continue;
    }
    if (ctx.measureText(cur + ch).width > maxWidth && cur) {
      lines.push(cur);
      cur = ch.trim() ? ch : '';
    } else cur += ch;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/.$/, '')}…`;
  }
  return lines;
}

// info: { title, dateText, timeText, note, guildName, dday }
export async function renderEventCard(info) {
  let canvasLib;
  try {
    canvasLib = await import('@napi-rs/canvas');
  } catch {
    return null;
  }
  const { createCanvas, loadImage, GlobalFonts } = canvasLib;
  try {
    GlobalFonts.loadSystemFonts?.();
  } catch {
    /* 글꼴을 못 찾아도 기본 글꼴로 계속 그린다 */
  }

  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');

  // 배경: 어두운 청동색 + 호드 붉은 빛
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1a1210');
  bg.addColorStop(1, '#0b0807');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W - 120, 80, 20, W - 120, 80, 700);
  glow.addColorStop(0, 'rgba(176, 32, 32, 0.55)');
  glow.addColorStop(1, 'rgba(176, 32, 32, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // 금색 테두리
  ctx.strokeStyle = '#e8c05a';
  ctx.lineWidth = 6;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  ctx.strokeStyle = 'rgba(232, 192, 90, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  // 로고 (있으면)
  try {
    const logo = await loadImage(await readFile(join(ROOT, 'public', 'img', 'forever-logo.png')));
    const lh = 90;
    const lw = (logo.width / logo.height) * lh;
    ctx.drawImage(logo, W - 70 - lw, 66, lw, lh);
  } catch {
    /* 로고가 없어도 괜찮다 */
  }

  const left = 80;
  ctx.textBaseline = 'alphabetic';

  // 윗줄: 새 일정 표시 + 길드 이름
  ctx.fillStyle = '#c0392b';
  ctx.fillRect(left, 78, 170, 44);
  ctx.fillStyle = '#fff';
  ctx.font = `bold 26px ${FONT}`;
  ctx.fillText(info.label || '📢 새 일정', left + 16, 109);
  ctx.fillStyle = '#e8c05a';
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText(info.guildName || '', left + 190, 109);

  // 제목 (최대 2줄, 크게)
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 66px ${FONT}`;
  const titleLines = wrap(ctx, info.title, W - left * 2, 2);
  let y = 230;
  for (const line of titleLines) {
    ctx.fillText(line, left, y);
    y += 84;
  }

  // 날짜·시간 (금색, 아주 크게)
  y += 6;
  ctx.fillStyle = '#e8c05a';
  ctx.font = `bold 78px ${FONT}`;
  const when = [info.dateText, info.timeText].filter(Boolean).join('  ');
  ctx.fillText(when, left, y);

  // D-day 배지
  if (info.dday) {
    ctx.font = `bold 40px ${FONT}`;
    const tw = ctx.measureText(info.dday).width;
    const bx = W - 80 - tw - 40;
    const by = H - 150;
    ctx.fillStyle = 'rgba(232, 192, 90, 0.18)';
    ctx.fillRect(bx, by, tw + 40, 64);
    ctx.strokeStyle = '#e8c05a';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, tw + 40, 64);
    ctx.fillStyle = '#e8c05a';
    ctx.fillText(info.dday, bx + 20, by + 46);
  }

  // 설명 (회색, 최대 2줄)
  if (info.note) {
    ctx.fillStyle = '#c9c0b4';
    ctx.font = `30px ${FONT}`;
    const noteLines = wrap(ctx, info.note, W - left * 2 - 220, 2);
    let ny = y + 62;
    for (const line of noteLines) {
      ctx.fillText(line, left, ny);
      ny += 42;
    }
  }

  // 아랫줄 구호
  ctx.fillStyle = 'rgba(232, 192, 90, 0.8)';
  ctx.font = `bold 24px ${FONT}`;
  ctx.fillText('FOR THE HORDE!', left, H - 66);

  return c.toBuffer('image/png');
}
