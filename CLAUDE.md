# WoW Forever 캘린더

WoW: Forever 관련 일정·패치·이벤트를 모아 보여주는 웹앱. 사용자는 개발 초보(기계공학 전공)이므로 설명은 쉬운 한국어로, 비유를 곁들여 한다.

## 구조
- 공개 사이트는 **정적 파일(`public/`)만** GitHub Pages에 올린다. 서버 없음. 배포 방법은 `DEPLOY.md`
- `.github/workflows/update-and-deploy.yml` — 30분마다 `scripts/build-data.js`를 실행해 `public/data/feed.json`을 갱신·커밋하고 배포
- `src/collect.js` — 출처 목록(`SOURCES`)과 수집·병합 로직. 서버와 build 스크립트가 공유
- `server.js` — 내 컴퓨터 개발용 서버 (`/data/feed.json`을 공개 사이트와 같은 주소로 제공). 외부 의존성 없음
- `src/sources/` — 출처별 수집기 (`wowhead.js`: RSS, `blizzard.js`: 뉴스 페이지 파싱 — **공개판에서는 꺼짐**, `ENABLE_BLIZZARD=1`일 때만 사용)
- `src/classify.js` — 제목 키워드로 패치/이벤트/소식 및 Forever 여부 분류
- `data/schedule.json` — 손으로 관리하는 주요 일정 (출시일 등). 날짜 단위, 한국 시간 기준
- `public/` — 화면 (index.html, style.css, app.js). **길드 앱 구조: 8개 탭** (홈·공지·일정·레이드·이벤트·멤버·회의록·소식). 주소 끝의 `#/탭이름`으로 전환(`showTab`). 데스크톱은 위쪽 탭 메뉴, 모바일(≤680px)은 아래쪽 앱 메뉴(5개 + "더보기")
- 폰 설치형 앱(PWA): `public/manifest.webmanifest`, `public/sw.js`(네트워크 우선·오프라인 대비 캐시), `public/icons/`(자체 제작 엠블럼 "平" 방패). 안드로이드는 "앱 설치" 버튼, 아이폰은 "홈 화면에 추가" 안내가 헤더에 나옴
- 멤버·회의록 탭과 레이드 신청은 **빈 틀(준비 중)**. 로그인·데이터베이스가 없으면 만들 수 없는 기능이다. 회의록·멤버 개인정보는 **절대 이 공개 저장소·공개 화면에 넣지 않는다**
- 기획·진행 상황: `docs/guild-app-draft.md` (10장이 최신 확정안)
- **2단계(로그인·DB) 준비물**: `supabase/schema.sql`(표·접근 규칙(RLS)·함수, 아직 실행 전), `docs/stage2-setup.md`(사용자가 직접 할 일: Supabase·디스코드 앱 가입). 가입은 **승인제**(처음엔 pending). 공개 명단은 표를 직접 열지 않고 `get_roster()` 함수로만 노출. **Supabase 공개용 키(Project URL, publishable/anon key)만 코드에 둘 수 있고, secret/service_role 키·DB 비밀번호·Discord Client Secret은 절대 저장소·대화에 두지 않는다**

## schedule.json 항목 형식
- `date`(시작일) / `endDate`(종료일, 기간 일정일 때만) / `dateText`(날짜 미정일 때 표시할 문구, date는 null)
- `category`: launch(출시), prelaunch(사전 일정), raid(공격대), roadmap(로드맵), beta(베타) — 달력·카드 색이 이 값으로 정해짐
- 오늘이 기간 안에 들어가면 "지금 진행 중" 카드(진행률 막대)로 자동 표시됨

## guild.json (길드 일정)
- 길드: 오늘도 평화로운 호드 생활 (호드). 사용자가 대화로 알려주는 일정을 `data/guild.json`의 `events`에 추가한다
- 항목: `title`, `date`, `endDate`(기간일 때), `time`(선택, 예 "21:00"), `note`(선택). 날짜는 한국 시간 기준
- 매년 반복 일정: `"repeat": "yearly"` (예: 길드 창립 기념일 11/5). `date`의 연도부터 내년까지 자동으로 펼침. 선택 항목 `since`(창립 연도)를 넣으면 제목에 "(N주년)"이 붙음. 펼치는 규칙은 `public/app.js`와 `scripts/post-discord.js`의 `expandYearly` 두 곳에 같은 코드로 있으니 한쪽을 고치면 다른 쪽도 고칠 것
- `raids`: 정기 레이드 템플릿(보기 전용). `signupOpens`(신청 오픈 요일·시간, 현재 목요일 21:00), `templates[]`(`weekday`: sun~sat, `time`, `dungeon`/`size`/`leader`는 미정이면 null). 레이드 탭이 "다음 시작 시각"과 "신청 오픈까지 남은 시간"을 한국 시간으로 계산해 보여 줌. 공대장 이름 등 개인 정보는 공개 파일이므로 신중히
- `notices`: 사이트에 띄울 **전체 공개** 공지 문구 배열 (없으면 비워 둠). 홈 상단 배너와 공지 탭에 표시
- 달력에는 청록색(`cat-guild`)으로 표시, 달력 아래 "길드 일정" 영역에 예정·진행 중과 접이식 "지난 일정"으로 자동 분류됨
- 공개 사이트이므로 멤버 이름, 디스코드 초대 링크 등 민감한 정보는 넣지 않는다

## 소식 거르기 (포에버만)
- Wowhead RSS는 기사마다 `<category>` 꼬리표(Forever / Live=본섭 / PTR=본섭 테스트 / WoW=전체 공통)를 붙인다. `wowhead.js`가 이를 `scope`(forever · all · retail · other)로 바꾸고, `collect.js`의 `isRelevant`가 **forever와 all만** 남긴다
- 본섭(Live)·PTR·그 외 클래식 등은 저장하지 않으며, 이전에 저장된 글도 다음 실행에서 정리됨
- `scope === 'all'`(모든 와우 공통)은 화면에 보라색 "와우 공통" 배지로 표시
- 꼬리표가 없는 글은 제목·요약에 Forever가 있을 때만 포에버로 취급

## 자동 번역
- `src/translate.js` — 영어→한국어 무료 번역 (1순위 Google 번역 비공식 주소, 2순위 MyMemory). API 키 없음. `GLOSSARY`에 와우 용어 보정 사전
- `src/collect.js`의 `addTranslations` — 새 글만 번역해 `titleKo`/`summaryKo`로 저장 (원문 `titleSrc`/`summarySrc`와 비교해 바뀐 글만 재번역). 한 번에 30건, 연속 3회 실패하면 중단. 실패하면 영어 원문을 그대로 보여줌
- 화면은 한글을 먼저, 원문 제목은 작게 표시 (`.orig`). 비공식 주소라 막힐 수 있으며, 그때는 `translateText` 함수만 Claude API 등으로 교체하면 됨
- 어색한 용어는 `GLOSSARY`에 항목을 추가해 고친다

## 디스코드 일정판
- `scripts/post-discord.js` — 웹훅으로 채널에 일정판 메시지를 올리고, 일정이 바뀌면 같은 메시지를 수정. 새 길드 일정(id 기준)이 생기면 알림 메시지도 올림
- 웹훅 주소는 **GitHub Secrets의 `DISCORD_WEBHOOK_URL`** 에만 둔다. 파일·대화·커밋에 절대 적지 않는다 (저장소가 공개)
- `data/discord-state.json` — 일정판 메시지 ID와 내용 해시, 이미 알린 일정 id (봇이 자동 커밋)
- 새 길드 일정에는 반드시 고유한 `id`를 붙인다 (알림 중복 방지용)
- 새 패치·핫픽스 소식도 같은 채널에 알림 (`isPatchAlert`: 사이트 분류가 patch이고 제목에 hotfix/patch notes/tuning/fix/PTR 등이 있고 interview/guide/datamine 등은 제외). 한 번에 최대 5건, 처음 실행 때는 기존 글을 알리지 않고 기록만 함 (`seenItems`)
- 알림 기준이 어긋나면 `PATCH_ALERT_INCLUDE` / `PATCH_ALERT_EXCLUDE` 정규식을 고친다
- 시험: `DRY_RUN=1 node scripts/post-discord.js` (전송 없이 내용만 출력)
- 새 길드 일정 알림에는 일정마다 **이미지 카드(PNG)** 가 붙는다: `scripts/event-card.js`가 `@napi-rs/canvas`로 그린다(워크플로가 글꼴 `fonts-noto-cjk`와 함께 설치, 저장소에는 의존성을 두지 않음). 도구가 없으면 글자 알림으로 대신한다. 카드 모양 시험: `DRY_RUN=1 CARD_PREVIEW_DIR=폴더 node scripts/post-discord.js` (먼저 `npm install --no-save @napi-rs/canvas`)
- 길드 일정 항목에 `url`(https)을 적으면 사이트 카드·디스코드에 "공식 안내 보기" 링크가 붙는다

## 규칙
- 날짜는 공식 공지를 직접 확인한 뒤 적는다 (미국/한국 날짜가 하루 다를 수 있어 한국 기준으로 기록하고 note에 미국 기준을 병기)
- 새 출처는 `src/sources/`에 수집기를 만들고 `src/collect.js`의 `SOURCES`에 한 줄 추가
- 기사 본문은 복사하지 않고 제목·요약·링크만 보여준다 (저작권)
- 블리자드 페이지 구조가 바뀌면 `blizzard.js`가 먼저 깨진다. 실패해도 이전 캐시를 유지하는 것이 정상 동작
- 실행: `node server.js` (http://localhost:3000)

## 배포 시 주의 (캐시)
- GitHub Pages는 파일을 브라우저에 최대 10분 보관한다. 화면 파일(`style.css`, `app.js`, `auth.js`, `members.js`, `config.js`)을 고쳤으면 `public/index.html`의 `?v=` 값을 **반드시 새 값으로 올린다.** 안 올리면 한동안 옛 파일과 새 파일이 섞여 동작이 깨질 수 있다
- 서비스 워커(`public/sw.js`)를 고치면 `CACHE` 이름의 번호도 올린다

## 로그인·멤버 (2단계)
- `public/config.js`: Supabase 공개용 주소·키만 둔다. secret/service_role 키, DB 비밀번호, Discord Client Secret은 절대 두지 않는다
- `public/auth.js`: 디스코드 로그인, 헤더 로그인 버튼, 내 계정 카드. 로그인 상태가 바뀌면 `hl-auth` 이벤트와 `window.hlAuthState`로 알림
- `public/members.js`: 내 캐릭터 등록·삭제, 가입 승인·등급 관리(간부·길마), 공개 명단(`get_roster` 함수), 명단 공개 스위치(길마). 권한은 화면이 아니라 DB 규칙(RLS)이 최종으로 지킨다
- 데이터베이스 설계는 `supabase/schema.sql`. 바꿨으면 Supabase SQL Editor에서 다시 실행해야 반영된다

## 레이드 신청 (3단계)
- `supabase/stage3-raids.sql`: 템플릿(`raid_templates`)·레이드(`raids`)·신청(`raid_signups`) 표와 함수. **신청 표는 직접 읽기·쓰기 불가, 반드시 함수로만** (`signup_raid`, `cancel_signup`, `set_signup_status`, `update_raid`, `save_template`, `get_raids`, `get_raid_signups`, `ensure_raids`). 바꿨으면 Supabase SQL Editor에서 다시 실행(여러 번 실행해도 안전)
- 선착순: `signup_raid`가 레이드 한 줄을 `for update`로 잠그고 역할별 정원을 센다. 정원이 null이면 제한 없음, 가득 차면 대기. 취소하면 같은 역할 대기 1순위가 자동 승급, 시작 3시간 이내 취소는 `late_cancel`로 공대장에게만 표시
- 레이드는 `ensure_raids`가 앞으로 14일치를 템플릿에서 자동 생성(신청 오픈 = 레이드 직전의 오픈 요일·시각, 기본 목요일 21:00 KST). 템플릿을 저장하면 앞으로 열릴 레이드에도 던전·정원·공대장·마감이 반영된다(이미 정해진 오픈 시각은 그대로)
- 화면: `public/raids.js` (신청·취소·신청자 목록·공대장 확정·레이드별/템플릿 설정). 20초마다 자동 새로고침(입력 중에는 제외)
- 시험할 때 신청을 지금 열려면 SQL로 `signup_opens_at`을 앞당기고, 끝나면 반드시 원래대로 되돌린다
- 미시험: 여러 사람의 동시 신청·대기 승급(부계정 필요), "늦은 취소" 표시, 공대장 계급 사용자의 관리

## 공격대 모집·신청·편성 (5단계, 3단계를 대체)
- `supabase/stage5-recruit.sql`: 직업·특성 표 `class_specs`(엑셀 '목록' 시트와 동일), 캐릭터에 특성·스왑·템레벨 칸, 모집(raids)·반복 설정(raid_templates)·신청(raid_signups)에 칸 추가, 함수 `create_raid`·`get_recruit_defaults`·`update_raid`·`cancel_raid`·`get_my_templates`·`set_template_auto`·`apply_raid`·`cancel_signup`·`set_signup_status`·`edit_signup`·`add_external`·`remove_external`·`get_raids`·`get_raid_signups`·`ensure_raids`·`open_week_raids`. **stage5 실행 후에는 stage3 를 다시 실행하지 않는다** (같은 이름 함수를 옛 모양으로 되돌림)
- 흐름: 공대장(공대장·관리자·길마)이 10인 지하 심굴 / 20인 하이잘 정상 / 40인 오닉시아 중 골라 모집 → 길드원이 캐릭터·특성·스왑·템렙으로 신청(선착순 자동 확정 없음) → 공대장이 **수락**해야 탱/힐/딜 자리에 채워짐 → 디스코드 DM
- 같은 종류로 전에 올린 값(시간·탱힐딜 인원·최소 템렙·문구)이 기본값으로 올라온다. "매주 자동 반복"을 켜면 템플릿이 생기고 `open_week_raids`가 **월요일 0시(KST)에 그 주 것만** 연다 (pg_cron `0 15 * * 0` UTC + 화면 진입 시 `ensure_raids`가 같은 일을 하는 안전판)
- 외부 인원은 `raid_signups.external = true`, profile/character 없이 이름·직업·특성만 저장. 신청 표는 신청 당시 캐릭터 정보를 복사해 저장(snapshot)
- 편성 화면(`public/raids.js`)의 "비어 있는 자리": 역할별 부족 인원 + 가능한 직업 + 스왑으로 메울 수 있는 사람 + 근딜/원딜 수, 직업별 현황표(엑셀 '요약' 시트 대응)
- `public/gamedata.js`: 직업 목록·특성 표 로더·전투정보실 조회(`armory-lookup`) 공용
- Edge Function(`supabase/functions/`): `notify-accept`(수락 DM, 비밀값 `DISCORD_BOT_TOKEN`), `armory-lookup`(블리자드 API, `BLIZZARD_CLIENT_ID/SECRET`). 배포·비밀값 설정은 `docs/stage5-setup.md`. **비밀값은 Supabase Secrets에만 둔다**
- 2026-12-28 `stage5-recruit.sql` 을 Supabase(운영)에 실행 완료. 되돌림 방식의 함수 시험(모집 생성·반복 저장·신청·수락·외부 인원·편성 집계·주간 열기)과 pg_cron 예약(`open-week-raids`, `0 15 * * 0`) 확인
- 2026-12-28 **편성 화면 개편(월레 방식)** — `supabase/stage5b-roster.sql` 운영 실행 완료(`raids.roster_confirmed_at`, `confirm_roster`, `get_roster_info`, `seat_companion`; 되돌림 시험 통과). 편성안은 **하나만**. 흐름: 역할별 자리 카드(탱/힐/딜, ＋/− 로 정원 조절) → 아래 "앉힐 사람"(신청자 / 이전에 함께했던 사람 / 외부 인원 추가)에서 **앉히기(DM 안 감)** → 공대장이 **편성 확정** → "확정 DM 보내기"로 길드원에게 한 번에 전송(사람별 DM 전송됨/못 받음/실패 표시, 확정 뒤 추가된 사람은 "못 받음"으로 남아 다시 보냄). 외부 인원은 DM 없음. `notify-accept` 는 확정 전에는 거절하며 2026-12-28 대시보드 편집기로 재배포함(Verify JWT 꺼짐 유지)
- DM 봇: 앱 "오늘도 평화로운 호드생활", 토큰은 Supabase Secrets `DISCORD_BOT_TOKEN`. "오늘도 평화로운 호드생활" 서버에만 초대됨("오평호! 공격대!" 서버는 미초대)
- 2026-12-28 **사람별 확정**(`supabase/stage5c-person-confirm.sql`, 운영 실행 완료): 자리에 앉은 사람마다 카드의 [확정] → 확정된 사람만 [확정 DM 보내기] 가능, DM 보내면 "✉️ DM 보냄" 표시. 아래 "한꺼번에 확정"·"확정 DM 한꺼번에 보내기"도 따로 있음. `raid_signups.roster_ok_at`(자리에서 빠지면 트리거가 자동으로 풀음), `confirm_signup`, `confirm_roster`(전원), `get_roster_info`가 `confirmed_ids` 반환. `notify-accept` 는 사람별 `roster_ok_at` 을 확인(재배포 완료). 편성 화면 부가 기능: 끌어서 앉히기, 캐릭터 이름 직업색 바탕, 직업별 현황 표(편성됨·미편성 대기·탱/힐/근딜/원딜·구성원), 전투정보실 버튼(`/ko-kr/forever/kr/armory/character/이름`, 공백→`-`)
- 2026-12-28 **길드원 화면 제한**(`supabase/stage5d-member-view.sql`, 운영 실행 완료): 일반 길드원은 `get_raids`/`get_raid_signups` 에서 신청 명단(모두 "신청됨")만 받고, 누가 앉았는지·외부 인원·탱힐딜 앉은 수는 공대장·관리자·길마만 받는다. 내 신청 상태: 공대장 검토 중(signed, 앉았어도 확정 전까지) → ✅ 편성 확정(공대장이 내 [확정]을 누른 뒤). 일반 길드원 계정으로 보는 실제 화면은 **미시험**(부계정 필요)
- 2026-12-28 **모집 옵션·제목 자동 생성**(`stage5e`~`stage5g`, 운영 실행 완료): 공대장도 캐릭터 1개 이상 등록해야 `create_raid` 가능. 모집 양식에 템 룰(주사위팟 / 올분 골팟 / 무득분 골팟 + 골팟 금액 `50/10`), 마부 필요, 도핑 필요를 고르면 서버 `make_raid_title()` 이 제목을 만든다(예: "하이잘 정상 20인 1월2일 올분 골팟 (50/10) 마부 필요, 도핑 필요, 모집합니다."). 값은 `raids`·`raid_templates` 의 `loot_rule/loot_detail/need_enchant/need_doping`, 다음 모집 기본값은 `get_recruit_defaults` 가 가장 최근 같은 종류 모집 값으로 채움. 월요일 자동 열기도 같은 제목을 만든다. 실제 모집을 올려 본 시험·지난 값 기본값 시험은 **미시험**. 캐릭터 이름은 전투정보실 API(`armory-lookup`, 블리자드 키는 Supabase Secrets)로 확인되어야 등록됨. 템레벨은 포에버 API에 없어 자동 입력 안 됨
- 배포가 안 올라가는 것 같으면 GitHub Actions 실행이 "바뀐 데이터 저장" 단계에서 실패했을 수 있음 → 빈 커밋(`git commit --allow-empty`)을 푸시해 다시 돌린다- 미시험: 새 편성 화면의 실제 모양(가짜 모집으로 확인 필요), 확정 DM 실제 전송, 폰 화면, 실제 사이트 화면에서 신청→수락(로그인 상태), 다른 사람 계정 입장, DM 전송(서버 함수 배포 전), 전투정보실 응답 모양(특성 추정), 월요일 0시 실제 자동 열기, 폰 화면

- 2026-12-29 **공대장도 가입 승인 가능**(`supabase/stage6-leader-approve.sql`, 운영 실행 완료): 공대장(`raid_leader`)은 승인 대기(pending) 사람을 신입/정회원으로 올리는 일만 할 수 있고, 볼 수 있는 것도 승인 대기 사람의 프로필·캐릭터뿐(`leader_sees_pending` + RLS). 이미 승인된 길드원의 등급 변경, 관리자·공대장 지정은 그대로 관리자·길마 전용. 멤버 탭의 `isAdmin`(승인 화면 보임)과 `isFullAdmin`(등급 관리까지) 구분

## 공지·회의록·출석 (4단계)
- `supabase/stage4-records.sql`: `meetings`(회의록), `meeting_revisions`(확정 후 수정 이력, 트리거가 자동 기록), `raid_results`, `raid_attendance` 표와 함수(`get_past_raids`, `get_raid_attendance`, `record_attendance`, `save_raid_result`, `get_attendance_stats`). 바꿨으면 Supabase SQL Editor에서 다시 실행(여러 번 실행해도 안전)
- **회의록은 호드평화유지단(간부·길마)만** 읽고 쓴다 (RLS `is_officer()`). 확정 후 고치면 고치기 전 내용이 `meeting_revisions`에 남는다. 공개 저장소·공개 화면에는 회의 내용이 절대 들어가지 않는다
- 출석·결과 표는 함수로만 쓴다. 길드원은 결과 요약과 출석 합계만, 사람별 기록과 통계는 간부·길마와 그 레이드 공대장만 본다. 출석률 = (참석+지각) ÷ (참석+지각+노쇼)
- 화면: `public/notices.js`(공지: 전체 공개/길드원 전용/호드평화유지단 전용, 고정, 두 번 눌러 삭제), `public/minutes.js`(회의록 작성·확정·이력·공지로 올리기·**캔버스로 이미지 만들기**: 내부용/공지용 요약, 브라우저 안에서만 생성), `public/records.js`(지난 레이드 결과·출석·통계)
- 새 회의록은 차수가 자동 증가하고 이전 회의의 끝나지 않은 후속 조치가 이월된다
- 시험할 때 과거 레이드가 필요하면 SQL로 이름이 `[시험]`으로 시작하는 가짜 레이드를 넣고, 끝나면 그 이름으로만 지운다
- 미시험: 일반 길드원·공대장 계급 사용자 입장, 길드원 전용 공지가 승인된 길드원에게 보이는지, PNG 저장 버튼 실제 다운로드, 비로그인에게 공개 공지의 작성자 내부 ID가 같이 내려가는 점(숨길지 결정 필요)
- 다가오는 일정 알림: 길드 일정(id 필요)은 **하루 전 낮 12시부터(📅 내일 일정)** 와 **당일 오전 8시부터(🔔 오늘 일정)** 이미지 카드로 자동 알림. 하루 전 알림을 놓친 일정은 당일 아무 때나 한 번 올림. 올린 기록은 data/discord-state.json 의 reminded. 시간이 있는 일정은 시작 시각이 지나면 당일 알림을 건너뜀
