# 개발 메모

## 구조

빌드 도구 없는 정적 사이트. `public/`이 그대로 서빙 루트이고 Cloudflare Pages가 main 푸시 때마다 배포함.

```
public/
  index.html, privacy.html, site.webmanifest   페이지 (루트에 둬야 경로·scope가 맞음)
  _headers          Cloudflare Pages 보안 헤더 (CSP 등). 아래 "보안"
  vendor/           Leaflet, supabase-js 고정 버전 (받은 곳·해시는 vendor/README.md)
  css/              스타일 (index.html에 적힌 순서대로 로드, 순서가 곧 우선순위)
    base.css          변수, 글씨 크기(--fs 배수), 상단
    map.css           필터 칩, 지도, 목록 시트
    cafe.css          카페 상세, 후기 요약
    account.css       로그인·프로필·후기 쓰기 패널
    filters.css       검색칸, 담기 창, 그룹 보기 줄
    me.css            내 프로필, 그룹 색, 설정
    doc.css           개인정보처리방침 등 문서 페이지
    wide.css          넓은 화면
  js/
    config.js         Supabase 주소와 공개 키, CARTO 지도 키 (비어 있으면 데모 모드)
    util.js           여러 파일이 같이 쓰는 $·esc (맨 먼저 불러옴)
    data/cafes.js     카페·역 데이터 읽기 (Supabase 또는 데모 json)
    features/         기능별 독립 모듈 (window.Reviews 등)
      reviews.js        카카오 로그인, 닉네임, 후기 요약, 후기 작성
      lists.js          그룹: 담기 창, 공유 링크, 색
      me.js             내 프로필: 그룹 목록, 새 그룹, 설정, 앱 소개, 의견·오류 보내기
      requests.js       카페 추가 요청, 이슈·후기 신고, 운영자 알림
      geocode.js        도로명 주소 → 지도 자리 (공공데이터 카페 + OpenStreetMap)
      avatars.js        동물 표시 7종
    app/              메인 화면. 모듈이 아닌 일반 스크립트라 전역(state, map 등)을 같이 씀 → 로드 순서 중요
      state.js          상수, state, 화면 공통 도우미
      map.js            Leaflet 지도와 레이어
      view.js           처음 화면, 불러오기, 핀 그리기
      list.js           목록 시트, 필터 칩
      groups.js         그룹 보기, 담기, 공유
      search.js         검색, 역 이동
      cafe.js           카페 상세, 후기 쓰기 진입
      session.js        주소 파라미터, 로그인 상태 반영
      main.js           이벤트 연결, 시트 드래그, 시작
  assets/           아이콘(icons/), 링크 미리보기 og.png
  data/cafes.json   데모용 예시 카페
supabase/
  schema.sql        프로필, 후기, 카카오 정보 지우는 트리거
  cafes.sql         카페, 역, 공개 뷰, 운영자 함수
  lists.sql         그룹(하트·카공·느좋 + 직접 만든 것), 공유, 후기→그룹 동기화
tools/
  import_cafes.py   공공데이터 → Supabase
docs/
  data.md           카페 데이터 넣고 갱신하는 법
```

SQL은 `schema.sql` → `cafes.sql` → `lists.sql` → `requests.sql` → `import.sql` 순서. 모두 여러 번 실행해도 안전함.
SQL을 고치면 Supabase에서 실행하기 전에 `cd tools/sqltest && npm install && npm test`로 로컬 Postgres(PGlite)에서 먼저 실행·권한 시험.
사이트 로그인이 안 될 때 운영은 `docs/ops.md` (대시보드 SQL Editor).
저장소가 공개라 문서·코드에 비밀값(service_role 키, DB 비밀번호, 카카오 Client Secret, 복구 코드)이나 운영자 닉네임을 적지 않음. 보안은 숨기는 게 아니라 DB 권한으로 지킴.

## 기술 선택

- 정적 사이트 + Cloudflare Pages: 서버 없음, 무료
- Supabase 무료 플랜: 후기, 프로필, 그룹, 카페 목록. 카카오 OAuth도 여기서
- Leaflet + CARTO 타일(키 있을 때) / OpenStreetMap 타일(없을 때). Leaflet·supabase-js는 CDN 말고 `public/vendor/`에 둠
- 카페 목록은 공공데이터만. 카카오·네이버 장소 API 결과는 저장 금지라 안 씀

## 익명성

- 카카오 계정은 같은 사람인지 구분하는 데만 씀
- 카카오가 넘기는 이름·사진·이메일은 저장 직전에 트리거(`strip_kakao_profile`)가 지움
- 공개 조회는 `reviews_public`, `cafes_public` 뷰와 `get_shared_list()`로만. 계정 id가 안 나감
- 탈퇴하면 계정, 프로필, 후기, 그룹이 연쇄 삭제
- `js/config.js`에는 공개돼도 되는 키만 (Supabase publishable, CARTO)

## 보안

- 서버가 없어서 권한은 전부 DB 쪽: RLS, 칸 단위 권한(`grant insert (칸들)`), 운영자 함수 안의 `is_admin()` 검사. 화면에서 버튼을 숨기는 건 보안이 아님
- 사용자가 고칠 수 있는 표(`reviews`, `profiles`)에 운영자만 바꿀 값을 칸으로 두지 않기 (예: 후기 숨김은 `review_hidden` 표)
- 외부 스크립트는 안 씀. 라이브러리는 `public/vendor/`에 버전 고정 (CDN 파일이 오염되면 운영자 로그인 권한으로 실행되기 때문)
- `public/_headers`의 CSP: 사이트 안 스크립트만 실행, 연결은 Supabase와 OpenStreetMap 주소 검색(Nominatim, 카페 추가 요청 주소로 자리를 찾을 때 `geocode.js`)만. 아래 경우엔 같이 고치기
  - `config.js`의 Supabase 주소를 바꿀 때 → `connect-src`
  - 지도 타일·폰트 주소를 바꿀 때 → `img-src`·`font-src`·`style-src`
  - `index.html`·`privacy.html` 맨 위 글씨 크기 한 줄을 고칠 때 → `script-src`의 해시 (아래로 다시 계산)
    `python3 -c "import hashlib,base64,re;s=open('public/index.html').read();print(base64.b64encode(hashlib.sha256(re.search(r'<script>(.*?)</script>',s,re.S).group(1).encode()).digest()).decode())"`
- Cloudflare 대시보드에서 스크립트를 끼워 넣는 기능(Web Analytics 자동 삽입, Rocket Loader, 이메일 주소 숨기기)을 켜면 CSP에 막힘
- 배포 뒤 확인: 브라우저 개발자 도구 콘솔에 `Content Security Policy` 오류가 없는지, 로그인·후기 쓰기·지도 타일이 되는지

## 로컬 실행

```
python3 -m http.server 8000 -d public
```

http://localhost:8000. `index.html`을 파일로 직접 열면 데이터를 못 읽음.
카카오 로그인까지 보려면 Supabase URL Configuration의 Redirect URLs에 `http://localhost:8000/**` (다 보면 지우기).
`python3 -m http.server`는 `_headers`를 안 붙이므로 CSP는 배포된 사이트에서 확인.
