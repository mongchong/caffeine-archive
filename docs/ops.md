# 비상 운영 안내서

사이트에 로그인이 안 될 때(카카오·Supabase 로그인 문제, 잘못된 배포 등)에도
**Supabase 대시보드**에서 평소와 같은 운영을 할 수 있게 모아 둔 SQL.

평소에는 사이트 상단 "알림"에서 하면 됨. 여기 SQL은 사이트와 **같은 DB 함수**를 부르므로 결과도 같음.

저장소가 공개라 이 문서에도 누구나 볼 수 있음. **비밀번호·키·복구 코드·운영자 닉네임은 여기 적지 않기.**
여기 있는 SQL은 대시보드에 로그인한 사람만 실행할 수 있어서 알려져도 상관없음.

## 0. 들어가기

1. https://supabase.com/dashboard → 프로젝트 → 왼쪽 **SQL Editor** → **New query**
2. 처음 한 번은 아래를 실행해서 `is_admin`이 `true`인지 확인

   ```sql
   select session_user, public.is_admin();
   ```

   - `true`면 아래 함수들을 그대로 쓸 수 있음
   - `false`면 `session_user`에 나온 이름을 `supabase/cafes.sql`의 `is_admin()` 안 목록(`'postgres', 'supabase_admin'`)에 넣고 cafes.sql을 다시 실행
3. SQL Editor 위쪽의 역할(Role) 선택은 기본값(postgres) 그대로 둠. `authenticated`·`anon`으로 바꾸면 일반 사용자처럼 막힘

> 왜 대시보드에선 운영자로 인정되나: 사이트·API 요청은 늘 `authenticator` 계정으로 DB에 접속해서 이 조건에 들 수 없음.
> 대시보드는 DB 관리자 계정으로 접속하고, 그 계정은 원래 DB 전체 권한이 있어서 새로 열리는 권한은 없음.

## 1. 기다리는 것 보기

카페 추가 요청 · 이슈 신고

```sql
select r.id, r.kind, coalesce(r.name, c.name) as 카페, r.address as 주소, r.note as 메모, p.nickname as 보낸사람,
       r.created_at, r.lat, r.lng, r.cafe_id
from public.cafe_requests r
left join public.cafes c on c.id = r.cafe_id
left join public.profiles p on p.id = r.user_id
where r.status = 'pending'
order by r.created_at;
```

- kind: `add` 추가 / `closed` 문 닫음 / `not_cafe` 카페 아님 / `other` 정보가 틀림
- 추가 요청 위치 보기: `https://map.kakao.com/link/map/요청,위도,경도` (lat, lng 값을 넣어 브라우저에서 열기)
- 주소만 온 추가 요청(lat이 비어 있음)은 승인할 때 위치를 같이 넣어야 함. 주소를 카카오맵에서 찾아 자리를 우클릭(휴대폰은 길게 누르기) → 위도·경도 확인

신고된 후기 (후기 하나에 한 줄)

```sql
select rp.review_id, count(*) as 신고수, string_agg(rp.reason, ', ') as 사유,
       string_agg(rp.note, ' / ') as 메모, c.name as 카페, p.nickname as 작성자, r.rating, r.body
from public.review_reports rp
join public.reviews r on r.id = rp.review_id
left join public.cafes c on c.id = r.cafe_id
left join public.profiles p on p.id = r.user_id
where rp.status = 'pending'
group by rp.review_id, c.name, p.nickname, r.rating, r.body
order by min(rp.created_at);
```

- reason: `abuse` 욕설·비하 / `ad` 광고 / `unrelated` 상관없음 / `privacy` 개인정보 / `other` 그 밖
- 신고한 사람은 일부러 안 보여 줌 (사이트 알림함과 같음)

## 2. 처리하기

숫자는 위에서 본 `id`(카페 요청) 또는 `review_id`(후기)로 바꿔서 실행.

```sql
-- 카페 요청 승인: add → 지도에 새 카페(가까운 역·도보 자동), closed·not_cafe → 카페 숨김, other → 확인 표시만
select public.decide_request(12, true);

-- 주소만 온 추가 요청 승인: 위도, 경도를 같이 (요청한 위치를 고쳐서 올릴 때도 이렇게)
select public.decide_request(13, true, 37.5448, 127.0558);

-- 카페 요청 거부
select public.decide_request(12, false);

-- 신고된 후기 숨기기
select public.decide_review(34, true);

-- 신고된 후기 그대로 두기
select public.decide_review(34, false);
```

## 3. 되돌리기

```sql
-- 숨긴 후기 목록
select h.review_id, h.reason, h.hidden_at, c.name as 카페, r.body
from public.review_hidden h
join public.reviews r on r.id = h.review_id
left join public.cafes c on c.id = r.cafe_id
order by h.hidden_at desc;

-- 숨긴 후기 되살리기
delete from public.review_hidden where review_id = 34;

-- 숨긴 카페 목록
select id, name, address, updated_at from public.cafes where hidden order by updated_at desc limit 50;

-- 카페 되살리기 / 숨기기
select public.set_cafe_hidden('sb-12345', false);
select public.set_cafe_hidden('sb-12345', true);

-- 승인해서 생긴 카페(u-요청번호)를 잘못 올렸으면 숨기기
select public.set_cafe_hidden('u-12', true);
```

## 4. 그 밖에 자주 쓸 것

```sql
-- 카페 찾기
select id, name, address, hidden from public.cafes where name like '%카페이름%' limit 20;

-- 카공·느좋 표시 (빈 배열이면 표시 없앰)
select public.set_cafe_types('sb-12345', array['카공']);
select public.set_cafe_types('sb-12345', array[]::text[]);

-- 운영자 지정 / 해제 (닉네임은 사이트에서 보이는 이름)
update public.profiles set is_admin = true  where nickname = '내닉네임';
update public.profiles set is_admin = false where nickname = '내닉네임';

-- 지금 운영자 목록
select nickname, mark from public.profiles where is_admin;
```

## 5. 사이트 로그인이 안 될 때 볼 곳

차례대로:

1. **Supabase 상태**: https://status.supabase.com — 장애면 기다리기
2. **최근 배포 탓인지**: 문제가 배포 직후에 생겼으면 Cloudflare 대시보드 → Workers & Pages → 이 프로젝트 → Deployments에서 이전 배포로 **Rollback**. 그다음 원인 PR을 되돌림
3. **브라우저 콘솔**: `Content Security Policy` 오류가 있으면 `public/_headers`가 무언가를 막는 것 (`docs/dev.md` 보안)
4. **Supabase → Authentication**
   - Providers → Kakao가 켜져 있는지, REST API 키·Client Secret이 맞는지
   - URL Configuration → Site URL이 `https://caffeine-archive.pages.dev`인지, Redirect URLs에 이 사이트 주소가 있는지
5. **카카오 개발자 콘솔** (https://developers.kakao.com) → 내 애플리케이션
   - 앱이 정지·제한되지 않았는지
   - 카카오 로그인 활성화, Redirect URI가 `https://fabaqjejnqcrkhswivgi.supabase.co/auth/v1/callback`인지

## 6. 계정 지키기 (모두 2단계 인증)

이 사이트를 움직이는 열쇠는 넷. 하나라도 뺏기면 그 범위만큼 운영 권한도 넘어감.

| 계정 | 뺏기면 |
|---|---|
| **GitHub** | main에 코드를 올리면 바로 배포됨 → 사이트를 마음대로 바꿈 |
| **Supabase** | DB 전체 (이 안내서의 모든 일) |
| **Cloudflare** | 사이트 배포·도메인 |
| **카카오(운영자 계정)** | 사이트 안 운영자 알림함 |

- 2단계 인증 복구 코드는 이 넷 중 어느 서비스에도 두지 않기
- Supabase 프로젝트의 DB 비밀번호·service_role 키는 어디에도 붙여 넣지 않기 (이 안내서는 대시보드 로그인만으로 충분)
