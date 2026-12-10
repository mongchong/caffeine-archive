# 카페 데이터

서울 카페 전부를 Supabase `cafes` 표에 넣어 두고, 지도는 화면에 보이는 만큼만 불러옴.
카공/느좋 표시는 운영자가 직접 붙이거나, 후기에서 자동으로 붙음.

## 출처

| 데이터 | 어디서 | 파일 |
|---|---|---|
| 카페 | 공공데이터포털 `소상공인시장진흥공단_상가(상권)정보` | 압축 안의 서울 CSV |
| 역 | 서울 열린데이터광장 `서울시 역사마스터 정보` | CSV 내려받기 |

둘 다 이용 제한 없는 공공데이터. 카카오·네이버 장소 검색 결과는 저장이 금지라 쓰지 않음.

## 넣기와 다시 넣기 (처음도, 분기마다 새 데이터가 나올 때도 같은 순서)

데이터는 **임시 표에 올리고 → 미리 보고 → 한 번에 반영**해요. 올리는 동안이나 중간에 실패해도 사이트는 그대로고,
반영은 한 번에 되거나(전부) 안 되거나(하나도 안 바뀜) 둘 중 하나예요. 카페는 지우지 않아요.

### 0. 처음 한 번: SQL

Supabase SQL Editor에서 `supabase/import.sql` 실행 (`requests.sql` 다음. `cafes.sql`도 바뀌었으면 그것부터).
임시 표 `stations_import`·`cafes_import`와 미리 보기·반영 함수가 생겨요.

### 1. 정리하고 임시 표에 올리기

받은 CSV 두 개를 `data-raw/`에 두고 (깃에는 안 올라감)

```
SUPABASE_URL=https://프로젝트.supabase.co SUPABASE_SERVICE_ROLE_KEY=비밀키 \
  python tools/import_cafes.py data-raw/상가정보_서울.csv data-raw/역사마스터.csv --upload
```

- 비밀키: 대시보드 **Project Settings → API Keys → Secret keys** (`sb_secret_…`). 예전 방식이면 **Legacy API Keys**의 `service_role`
- 비밀키는 이 명령에만 붙여 쓰고 어디에도(파일·메모·채팅) 저장하지 않기. 저장소가 공개예요
- 업종별 개수, 역에서 먼 카페 수가 같이 찍혀요. `out/`에 CSV도 남아요
- 키를 쓰기 싫으면: `--upload` 없이 돌린 뒤 대시보드 **Table Editor → `stations_import` → Insert → Import data from CSV**로 `out/stations.csv`, 이어서 `cafes_import`에 `out/cafes.csv` (각 표가 비어 있는지 먼저 확인)

### 2. 미리 보기 (아무것도 안 바뀜)

대시보드 왼쪽 **SQL Editor → New query**에

```sql
select * from public.preview_cafe_import();
```

| 구분 | 뜻 |
|---|---|
| 임시 표 카페 수 | 지금 지도보다 많이 적으면(80% 아래) 덜 올라간 것. 반영이 막혀요 |
| 그대로 갱신 | 같은 번호. 이름·주소·좌표·역만 새로. 카공·느좋 표시, 숨김은 그대로 |
| 다시 나타나서 되살림 | 전에 빠져서 자동으로 숨겼던 카페 |
| 번호만 바뀜 → 옛 카페에 새 내용 | 옛 번호가 빠지고 30m 안에 비슷한 이름의 새 번호. 후기가 붙은 옛 번호를 지켜요 |
| 새 카페 | |
| 요청 카페가 공공데이터에 들어옴 → 합침 | 사용자 요청으로 올린 카페(`u-`) 50m 안에 비슷한 이름. 후기·그룹·표시를 공공데이터 카페로 옮기고 요청 카페는 숨겨요. 같은 사람이 둘 다 썼으면 최근 후기만 |
| 빠짐 → 숨김 | 새 데이터에 없고 후기·그룹·운영자 표시도 없음. 숨기기만 (되살리기 가능) |
| 빠짐 → 운영자 알림 | 새 데이터에 없는데 후기·그룹·표시가 있음. 안 숨기고 사이트 알림에 "문 닫았을 수도" |

예시 칸엔 앞의 8곳만 나와요. 하나하나 보려면

```sql
select * from public.cafe_import_plan() where action = 'renumber';       -- 번호만 바뀐 것
select * from public.cafe_import_plan() where action = 'merge_request';  -- 합칠 요청 카페
select * from public.cafe_import_plan() where action = 'gone_check';     -- 알림으로 갈 것
```

(action: `update` `back` `renumber` `new` `merge_request` `gone_hide` `gone_check`. 운영자가 직접 숨긴 카페는 어디에도 안 나오고 그대로예요)

이상한 짝이 있으면 반영하지 말고 그 카페를 먼저 손보거나(예: 요청 카페 이름 고치기) 알려 주세요.

### 3. 반영

```sql
select * from public.apply_cafe_import();
```

- 끝나면 바뀐 개수가 나오고 임시 표는 비워져요
- `import looks incomplete`로 막히면 덜 올라간 거예요. 1번을 다시. 정말 카페가 그만큼 줄어든 거면 `select * from public.apply_cafe_import(true);`
- 사이트는 새로고침하면 바로 반영돼요

### 4. 알림 확인

사이트에서 운영자로 로그인 → 상단 **알림**. "문 닫았을 수도" 항목마다 카페를 보고
**승인 (숨기기)** 또는 **아직 열어요**. "아직 열어요"로 둔 카페는 다음 분기에도 빠져 있으면 다시 안 물어봐요.

### 되돌리기

```sql
-- 자동으로 숨긴 카페 보기 (최근 것부터)
select id, name, address, missing_since from public.cafes where hidden and missing_since is not null order by missing_since desc;
-- 하나 되살리기 (운영자 결정으로 남아서 다음에 빠져도 그대로)
select public.set_cafe_hidden('sb-...', false);
```

## 운영자

```sql
update public.profiles set is_admin = true where nickname = '내닉네임';
```

운영자로 로그인하면 카페 상세에 `카공 표시` `느좋 표시` `숨기기` 버튼이 생김.

## 자동 분류 기준

후기에서 카공(또는 느좋) 표가 2개 이상이고, 그 카페 후기의 절반 이상이 골랐으면 붙음.
숫자는 `supabase/cafes.sql`의 `cafes_public` 뷰에서 조정.

## 화면에서 불러오는 방식

- 카공/느좋이 붙은 카페: 처음에 전부 받아서 핀으로 늘 표시
- 나머지 카페: 줌 15 이상에서 화면 안에 있는 것만 받아서 작은 점으로 (최대 1200곳)
- 역을 고르면 그 역에 묶인 카페 전부, 검색은 이름·주소 각각 최대 40곳
- `public/js/config.js`가 비어 있으면 예전처럼 `public/data/cafes.json` 데모로 돌아감

## 첫 화면 채우기

처음 화면은 내 위치(허용했을 때)나 홍대입구 근처를 줌 15로 열어요. 카공·느좋 표시가 붙은 카페는 늘 핀으로 보여서,
운영자가 아는 카페부터 몇 곳 붙여 두면 첫인상이 확 달라져요.

방법 1. 사이트에서: 운영자 계정으로 카페를 열고 `카공 표시` / `느좋 표시`.

방법 2. SQL Editor에서 한꺼번에:

```sql
-- 이름으로 찾기 (같은 이름 지점이 많으면 주소로 골라내기)
select id, name, address from cafes where name like '%카페이름%';

-- 찾은 id에 표시 붙이기
update cafes set admin_types = '{카공}'       where id = 'sb-...';
update cafes set admin_types = '{느좋}'       where id = 'sb-...';
update cafes set admin_types = '{카공,느좋}'  where id = 'sb-...';

-- 지금 표시된 카페 수
select count(*) from cafes_public where types <> '{}';
```

후기에서 카공·느좋 표가 2개 이상 + 절반 이상이면 운영자 표시 없이도 자동으로 붙음.
