# 5단계 설정 안내 — 공격대 모집·신청·편성

사용자가 직접 할 일입니다. **비밀값(봇 토큰, 블리자드 시크릿)은 아래 지정한 칸에만 붙여넣고, 대화·파일·커밋에는 절대 적지 마세요.**

## A. 꼭 해야 하는 것 (이것만 해도 모집·신청·편성은 동작)

1. Supabase 대시보드 → **SQL Editor** → New query
2. `supabase/stage5-recruit.sql` 파일 전체를 붙여넣고 **Run**
   - 여러 번 실행해도 안전합니다.
   - ⚠️ 이 파일을 실행한 뒤에는 `stage3-raids.sql` 을 다시 실행하지 마세요. (3단계 파일은 이전 버전 함수를 다시 만들어서 5단계와 부딪힙니다.)
3. 사이트의 **레이드 탭**을 새로 고침

## B. 수락하면 디스코드 DM이 가게 하려면 (선택, 권장)

디스코드 DM은 **봇**이 보냅니다. 봇이 길드원과 같은 서버에 있어야 합니다.

1. https://discord.com/developers/applications → **New Application** (이름 예: `호드 공대 알림`)
2. 왼쪽 **Bot** 메뉴 → **Reset Token** → 나온 토큰을 복사 (한 번만 보입니다)
3. 왼쪽 **OAuth2 → URL Generator** → SCOPES 에서 `bot` 체크 (권한 체크는 필요 없음) → 아래 생성된 주소를 열어 **우리 길드 디스코드 서버에 초대**
4. Supabase 대시보드 → **Edge Functions → Secrets** → `DISCORD_BOT_TOKEN` = (복사한 토큰)
5. Supabase 대시보드 → **Edge Functions → Deploy a new function → Via Editor**
   - 이름: `notify-accept`
   - 내용: `supabase/functions/notify-accept/index.ts` 전체를 붙여넣고 Deploy

길드원이 DM을 못 받는 경우: 디스코드 → 서버 이름 우클릭 → **개인정보 보호 설정 → "서버 멤버가 보내는 다이렉트 메시지 허용"** 을 켜야 합니다. 못 보내면 편성 화면에 "DM 실패"가 뜨고, "DM 다시 보내기" 버튼이 나옵니다.

## C. 캐릭터 이름만 치면 직업·템레벨이 자동으로 채워지게 (선택)

1. https://develop.battle.net → 로그인 → **API Access → Create Client** (Redirect URL은 `https://choo-e.github.io/wow-forever-calendar/` 아무 주소나 가능)
2. 나온 **Client ID / Client Secret** 을 Supabase **Edge Functions → Secrets** 에 `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET` 으로 저장
3. 같은 방식으로 함수 배포: 이름 `armory-lookup`, 내용 `supabase/functions/armory-lookup/index.ts`
4. 지역을 바꾸려면 `BLIZZARD_REGION` (기본 `kr`)

⚠️ WoW Forever API는 아직 블리자드 공식 문서가 없습니다. 직업·템레벨은 대체로 되지만 **특성은 응답에 없어서 "talent 포인트가 가장 많은 트리"로 추정**합니다. 못 찾으면 특성만 직접 고르면 됩니다. 처음 한 번은 실제 캐릭터로 시험해서 결과가 맞는지 확인해야 합니다.

## D. 월요일 0시 자동 열기

`stage5-recruit.sql` 이 `pg_cron` 으로 **매주 월요일 0시(한국 시간)** 에 "자동 반복"이 켜진 모집을 그 주 것만 엽니다.
- 못 켜졌어도 레이드 탭을 여는 순간 같은 일을 하므로 기능은 유지됩니다. (다만 열린 시각이 월요일 0시로 기록되어, 신청은 그때부터 가능한 것으로 처리됩니다.)
- 켜려면 Supabase → **Integrations → Cron** 에서 활성화한 뒤 SQL 파일을 다시 실행.

## 쓰는 법 (공대장)

1. 레이드 탭 맨 아래 **공격대 모집 올리기** → 종류(10/20/40인) 선택 → 날짜·시각·탱힐딜 인원 → **📣 모집 올리기**
2. 매주 같은 시간이면 **매주 자동 반복** 체크 (다음 주부터는 월요일 0시에 알아서 열리고, 값은 전주 그대로)
3. 길드원이 신청하면 모집 카드의 **🛠️ 편성 관리**에서 **✅ 수락** → 자리가 채워지고 DM이 갑니다
4. 신청 없이 넣을 사람은 **외부 인원 추가**에서 이름으로 조회·추가
