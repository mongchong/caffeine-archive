# 카페인 아카이브 (caffeine-archive)

지하철역 기준 카페 지도 + 익명 후기. 카공/느좋 두 종류로 분류. 모바일 우선.

## 구조

- 빌드 도구 없는 정적 사이트. 사이트 파일은 `public/`에 있고 이 폴더가 서빙 루트. Cloudflare Pages가 이 폴더로 배포(main 푸시 시 자동). GitHub Pages는 꺼 둠
- `public/` 구성: `index.html`·`privacy.html`·`site.webmanifest`(루트) / `css/`(base·map·cafe·account·filters·me·doc·wide, index.html 로드 순서대로 이어 붙는 하나의 스타일) / `js/app/`(state·map·view·list·groups·search·cafe·session·main: 지도·필터·목록·상세, 전역 공유라 로드 순서 중요) / `js/features/`(`lists.js` 그룹, `me.js` 내 프로필, `reviews.js` 로그인·프로필·후기, `requests.js` 카페 추가 요청·신고·운영자 알림, `geocode.js` 도로명 주소 → 지도 자리, `avatars.js`) / `js/data/cafes.js` 카페·역 읽기 / `js/config.js` / `js/util.js`(`$`·`esc`, 모든 스크립트보다 먼저) / `assets/`(아이콘·og.png) / `data/cafes.json`
- README는 사용자에게 보여 주는 소개글(목적: 카공·느좋 정보를 같이 모으는 지도, 길찾기 앱 아님). 개발 메모는 `docs/dev.md`
- 앱 안 소개 "카페인 아카이브는요"(`me.js` `aboutHTML`, 상단 로고 옆 ? 버튼과 설정의 안내 칸에서 열림)는 README를 짧게 줄인 것. README 소개를 바꾸면 같이 고치기
- 카페와 역: Supabase `cafes`, `stations` 표 (서울 카페 공공데이터를 `tools/import_cafes.py`로 넣음). 공개 조회는 `cafes_public` 뷰. 자세한 건 `docs/data.md`
- `public/data/cafes.json`은 config가 비어 있을 때 쓰는 데모 데이터
- 후기·프로필: Supabase. 스키마는 `supabase/schema.sql` → `cafes.sql` → `lists.sql` → `requests.sql` → `import.sql` 순서, 키는 `public/js/config.js` (비어 있으면 localStorage 데모 모드)
- 카공/느좋: 운영자 지정(`admin_types`, `profiles.is_admin`) 또는 후기 자동 분류(뷰에서 계산)
- 로그인: 카카오 OAuth(Supabase). 카카오 프로필 정보는 화면에 쓰지 않고 DB에도 남기지 않음. 공개 표시는 사이트 전용 닉네임 + 동물 표시 7종(`js/features/avatars.js`, mark 1–7, 예전 8은 고양이로)
- 후기는 별점(rating)만 필수, 나머지는 전부 선택. 카페당 사용자당 1개(upsert)
- 후기 목표: 사진 없이 사진처럼, 간편하게. 질문은 `reviews.js`의 `Q`(공간·편의·시간·메뉴·분위기 칸, 접혀 있음). 소음은 칸 채우기, 분위기는 해시태그(5개·12자·한글/영문/숫자, DB `valid_tags`로도 검사). 예전 추구미(`styles`)는 태그로 보여 주고 고쳐 올리면 태그로 옮김
- 카페 후기 요약 맨 위 "글로 그린 사진" 한 줄(`pictureLine`): 넓이·층·자리 종류·빛·소음·태그 중 많이 고른 것
- 그룹: 사용자별 카페 폴더. 기본 ♥(하트)·카공·느좋(이름 변경·삭제 불가) + 직접 만든 것. 카페 창의 ♥ 버튼: 아직 ♥·직접 만든 그룹 어디에도 없으면 ♥ 그룹에 바로 담고 담기 창(♥ + 직접 만든 그룹)을 띄움. ♥나 직접 만든 그룹 어디든 담겨 있으면 하트가 채워짐. 카공·느좋은 후기 체크로만(자동). 하트는 이모지 말고 글자 ♥︎(U+FE0E)로 표시. 기본 비공개, 공유하면 `?list=share_id` 링크로 누구나 열람(닉네임만 표시). 카페 하나는 `?cafe=id` 링크
- 후기에서 카공·느좋을 고르면 내 기본 카공·느좋 그룹에 자동으로 담김(DB 트리거 `sync_review_lists`). 고치면서 빼면 그룹에서도 빠지고, 후기를 지워도 그룹은 그대로
- 검색(`search.js`, `Cafes.search`): 카페 이름이나 주소에 든 글자로 찾음(각각 최대 40곳, 이름으로 찾은 게 먼저). 주소로만 찾은 카페는 목록에 주소를 같이 보여 줌. 공공데이터 주소는 도로명이라 동 이름(연남동)은 이름에 들어간 것만 나옴
- 도로명 주소 → 자리(`js/features/geocode.js`): 같은 도로명·건물번호 카페(공공데이터) → OpenStreetMap Nominatim 건물 → 같은 길 앞뒤 번호 사이 짐작 → Nominatim 길. `sure`는 건물까지 맞은 것만. Nominatim 규칙(초당 1번, 자동완성 금지)대로 칸을 다 적은 뒤에만, 같은 주소는 기억. 카카오 주소 검색은 결과 저장 금지라 안 씀
- 카페 추가 요청·이슈 신고(`js/features/requests.js`, `supabase/requests.sql`의 `cafe_requests`): 추가 요청은 검색 결과 없을 때·앱 소개에서, 이름·도로명 주소(둘 다 필수, 도로명 형식은 화면에서 검사)·메모 칸. 주소 칸을 다 적으면 지도에서 자리를 찾아(`Geocode.find`) 건물까지 맞으면 위치도 같이 보내고, 대략이거나 못 찾으면 지도 가운데 핀으로 맞추게 함(선택). 자리 근처 50m 카페를 먼저 보여 줌. DB는 주소나 위치 중 하나만 필수(`cafe_requests_shape`, 예전 요청 호환). 신고는 카페 화면 맨 아래(문 닫았어요·카페가 아니에요·정보가 틀려요). 운영자(`is_admin`)만 상단 "알림"(기다리는 수 배지)에서 승인·거부: 추가 승인 → `cafes`에 `u-요청id`(위치 없이 온 건 운영자가 "주소로 찾기" → 같은 방법으로 찾아 핀을 꽂아 두고 맞는지 보고 승인, `decide_request`의 `p_lat`·`p_lng`)(source `request`, 가까운 역·도보 분 계산), 문 닫음·카페 아님 승인 → 숨김. 데모 모드에선 로그인하면 알림이 보임
- 공공데이터 다시 넣기(`supabase/import.sql`, `docs/data.md`): `import_cafes.py --upload`는 임시 표(`cafes_import`·`stations_import`)에만 올리고, 대시보드에서 `preview_cafe_import()` → `apply_cafe_import()`로 한 번에 반영. 카페는 지우지 않음: 빠진 카페는 후기·그룹·운영자 표시가 없으면 숨기고(`cafes.missing_since`), 있으면 운영자 알림(보낸 사람 없는 `cafe_requests`, 화면엔 "문 닫았을 수도"). 번호만 바뀐 카페(30m·비슷한 이름)는 옛 번호를 지키고, 공공데이터에 들어온 요청 카페(`u-`, 50m)는 후기·그룹을 옮기고 숨김. 운영자가 직접 숨기거나 되살린 건 `missing_since`를 비워서 다음에도 그대로
- 비상 운영: 사이트 로그인이 안 될 때 대시보드 SQL Editor에서 같은 운영 함수를 씀(`docs/ops.md`). `is_admin()`은 DB 관리자 계정 직접 접속(`session_user` postgres)도 운영자로 봄. 운영 함수를 바꾸면 ops.md도 같이
- SQL 시험: `tools/sqltest`(`npm test`, PGlite)로 supabase/*.sql을 두 번씩 실행하고 권한 시험. SQL을 고치면 Supabase에서 돌리기 전에 먼저, 새 표·함수엔 시험 추가. 저장소가 공개라 비밀값·운영자 닉네임은 어디에도 적지 않기
- 후기 신고: 카페 화면 후기마다 "신고"(내 후기엔 없음, DB도 막음) → 사유 5가지(`review_reports`). 운영자 알림함에 후기 하나당 한 줄로 모여 숨기기·그대로 두기. 숨김은 `reviews`의 칸이 아니라 따로 `review_hidden` 표(작성자가 자기 행을 고칠 수 있어서). `reviews_public`·`cafes_public` 통계에서 빠짐
- 그룹의 카공·느좋은 개인 폴더일 뿐, 지도의 카공·느좋 분류에는 안 섞임
- 그룹은 상단 토글이 아니라 내 프로필(`js/features/me.js`)에서 보고 고름. 프로필은 "내 후기 / 기본 그룹 / 내가 만든 그룹" 세 칸. "내 후기"는 후기 쓴 카페를 그룹처럼 여는 자동 목록(`REVIEWS_GROUP`, DB 표 없음, 이름 바꾸기·공유·지우기 없음). 그룹마다 색(`lists.color`, 기본 팔레트 10색 `PALETTE` + 사용자가 추가한 색은 그 기기 localStorage). 새 그룹은 만들 때 색을 고르고, 안 쓴 색이 먼저 골라져 있음(`nextColor`). 기본 그룹은 이름은 고정, 색은 변경 가능(트리거 `lists_guard`). 내 프로필 각 줄의 "고치기"로 이름(직접 만든 그룹만)·색을 바꿈. 직접 만든 그룹 지우기(내 프로필 ×, 그룹 화면 "지우기"): 비어 있으면 바로, 카페가 담겨 있으면 물어보고(`Lists.removeAsk`)
- 화면: 목록 시트는 3단계(`body[data-sheet]` = peek/half/full). 로고 누르면 처음 화면. 카페 상세는 이름 옆 하트(담기)·공유 아이콘, 카카오맵 버튼이 앞
- 내가 후기 쓴 카페는 지도 핀에 별 딱지, 점은 노랗게, 목록엔 "내 후기"
- 분류 안 된 카페 점은 테두리 없는 연한 점(`dotStyle`): 연한 라떼색 = 후기 없음, 진한 커피색 = 후기 있음, 노랑 = 내 후기. 테두리 있는 동그라미는 몰리면 눈이 불편해서 안 씀
- 지도 확대 단계: 줌 15부터 분류 안 된 카페도 점, 16부터 후기 있는 카페 옆에 ★별점, 17부터 밑에 카페 이름(`drawTags`, `RATING_ZOOM`·`NAME_ZOOM`). 이름표가 겹치면 핀·후기 많은 곳 먼저, 나머지는 이름 생략
- 처음 화면: 들어올 때 위치를 물어보고, 허용하면 내 위치 근처를 줌 15로(로고도 같음). 거부·실패·역 범위 밖이면 홍대입구 근처를 줌 15로(`startView`, `locateAtStart`). 링크로 들어왔거나 그사이 지도를 움직였으면 안 옮김. 위치는 정확도 높게 20초 동안 지켜보며 더 정확한 값이 오면 바꾸고, 3km보다 부정확한 값(와이파이·IP 짐작)은 안 씀. 내 위치 버튼으로 받은 위치도 로고 화면에 씀. 위치를 거부해 뒀으면 내 위치 버튼이 다시 허용하는 방법을 기기별로 보여 줌(`showLocateHelp`). 설정에서 내 위치 켜기·끄기(`caffeine-loc`, 이 기기 localStorage, `App.setLocation`): 끄면 묻지도 쓰지도 않고 "나" 표식도 지움. 브라우저 권한 자체는 사이트가 못 바꿔서, 켜 둔 채 브라우저가 막고 있으면 설정에 다시 허용하는 방법 링크
- 위치 고르기 핀(`.pick-pin`)은 화면 가운데가 아니라 지도 가운데에 둠(`placePin`, 위에 머리말이 있어서 다름). 고른 자리는 `map.getCenter()`
- 내 위치 표식은 잉크색 점 + 퍼지는 테두리 + "나"(`.me-loc`). 노란 점(내 후기)·노란 핀(선택한 카페)과 겹치지 않게
- 개인정보처리방침 `public/privacy.html` (실제 저장하는 것만 적음. 저장 항목이 바뀌면 같이 고치기). 로그인 창·설정·README에서 링크
- 카페인 아카이브 아이콘·`site.webmanifest`·링크 미리보기 `assets/og.png`(1200×630). og 태그는 사이트 공통이라 카페별 미리보기는 안 됨 → 공유할 때 글로 카페 이름·역을 같이 보냄
- 보안 헤더·외부 라이브러리: `public/_headers`(Cloudflare Pages가 읽는 CSP 등), `public/vendor/`(Leaflet·supabase-js 고정 버전, 받은 곳·해시는 `vendor/README.md`)
- 의견·오류 보내기(`me.js` `feedbackHTML`, 설정 › 안내와 앱 소개에서): 운영자 메일(`MAIL`)로 mailto + 주소 복사. 사이트엔 저장 안 함. 메일 주소를 바꾸면 privacy.html 8번·README도
- 설정: 내 위치 켜기·끄기, 글씨 크기 4단계(`html[data-fs]`, CSS의 `--fs` 배수, 이 기기 localStorage). 헤더·지도 핀은 고정 크기

## 지켜야 할 것

- 익명성: 공개 조회는 `reviews_public` 뷰로만. user_id나 카카오 정보가 화면이나 공개 쿼리에 나가면 안 됨
- `public/js/config.js`에는 anon/publishable 키만. service_role 키 금지 (가져오기 스크립트는 환경변수로만 받음)
- 카카오·네이버 장소 API 결과는 DB에 저장 금지(약관). 카페 목록은 공공데이터로만
- 디자인 톤: 종이색 배경(#ece5d8), 진한 잉크색 테두리, 오프셋 그림자, 살짝 기울인 요소. 파란 계열·둥근 카드·균일한 8px 간격 지양
- 문구와 버튼은 ~요 말투로 통일(단어만 있는 버튼은 그대로). 교과서 같은 안내문 지양
- 모든 사용자 입력은 `esc()`로 이스케이프
- 외부 CDN 스크립트 추가 금지. 라이브러리는 `public/vendor/`에 버전 고정(`vendor/README.md`). 불러오는 외부 주소(Supabase·타일·폰트)나 맨 위 인라인 스크립트를 바꾸면 `_headers` CSP도 같이 (`docs/dev.md` 보안)
- 운영자만 바꿀 값은 사용자가 고칠 수 있는 표의 칸으로 두지 않기. 운영자 기능은 DB 함수 안에서 `is_admin()` 검사

## 커밋·브랜치

- 커밋 메시지: `타입: 내용` 형식, 내용은 한글로. 예) `fix: 하트 버튼이 두 번 눌리는 문제 수정`
  - 타입: `feat`(기능 추가) · `fix`(버그 수정) · `docs`(문서, CLAUDE.md·README 포함) · `style`(화면·CSS만 바뀜) · `refactor`(동작은 그대로, 구조만) · `chore`(설정·도구·데이터 등 그 밖의 것)
  - 첫 줄은 짧게. 여러 파일을 고쳤으면 한 줄 띄우고 본문에 `-` 목록으로
- 브랜치 작업 순서
  1. 시작 전: `main`으로 옮겨 `git pull`, 거기서 작업 이름으로 새 브랜치(영어 소문자-하이픈, 예: `fix-heart-button`)
  2. `main`에 바로 커밋·푸시하지 않기 (푸시하면 바로 배포됨)
  3. 작업 단위마다 커밋 → 브랜치 푸시 → `main`으로 PR
  4. PR 머지는 사용자가 함
  5. 머지된 뒤: `main`으로 옮겨 `git pull`, 머지된 로컬 브랜치는 `git branch -d`로 정리

## 확인

```
python3 -m http.server 8000 -d public
```

휴대폰 폭(390px)에서 먼저 확인.
