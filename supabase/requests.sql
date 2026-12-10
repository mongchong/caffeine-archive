-- 카페 추가 요청과 이슈 신고 → 운영자 승인
-- lists.sql 다음에 실행. 여러 번 실행해도 안전하게 작성
-- 후기 신고(3번)는 schema.sql·cafes.sql의 숨긴 후기 처리가 먼저 들어가 있어야 함
--
-- 구조
--   cafe_requests   사용자가 보낸 요청
--     kind 'add'       지도에 없는 카페 추가 (이름 + 주소나 지도 위치 중 하나 이상 + 메모)
--     kind 'closed'    문 닫았어요
--     kind 'not_cafe'  카페가 아니에요
--     kind 'other'     그 밖에 정보가 틀려요 (메모로)
--
-- 보낸 사람은 자기 요청만 보고, 운영자(profiles.is_admin)는 전부 봄. 공개 화면엔 안 나감
-- 승인하면: add → cafes에 새 카페(가까운 역·도보 분 계산. 주소만 온 건 운영자가 지도에서 위치를 정해서 승인), closed·not_cafe → 카페 숨김, other → 확인 표시만


-- 1. 요청 -------------------------------------------------------------------------

create table if not exists public.cafe_requests (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('add', 'closed', 'not_cafe', 'other')),
  cafe_id     text references public.cafes (id) on delete cascade,      -- 신고한 카페 (add는 비어 있음)
  name        text check (char_length(btrim(name)) between 1 and 30),  -- add만
  lat         double precision check (lat between 37.40 and 37.72),    -- add만. 서울 근처만
  lng         double precision check (lng between 126.76 and 127.19),
  note        text check (char_length(note) <= 100),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  new_cafe_id text,                                                     -- add를 승인해서 생긴 카페
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  constraint cafe_requests_shape check (
    (kind = 'add' and name is not null and lat is not null and lng is not null and cafe_id is null)
    or (kind <> 'add' and cafe_id is not null)
  )
);

-- 주소 (add만). 지도 위치 대신 또는 같이. 처음 만든 뒤에 더한 칸이라 alter로
alter table public.cafe_requests add column if not exists address text check (char_length(btrim(address)) between 1 and 100);
-- add: 이름 + 주소나 위치(위도·경도 둘 다) 중 하나 이상
alter table public.cafe_requests drop constraint if exists cafe_requests_shape;
alter table public.cafe_requests add constraint cafe_requests_shape check (
  (kind = 'add' and name is not null and cafe_id is null
     and (lat is null) = (lng is null)
     and (address is not null or lat is not null))
  or (kind <> 'add' and cafe_id is not null and address is null)
);

create index if not exists cafe_requests_pending_idx on public.cafe_requests (created_at) where status = 'pending';
-- 같은 사람이 같은 카페에 같은 신고를 여러 번 쌓지 않게
create unique index if not exists cafe_requests_once_idx on public.cafe_requests (user_id, cafe_id, kind) where status = 'pending' and cafe_id is not null;

alter table public.cafe_requests enable row level security;

drop policy if exists "own requests read"   on public.cafe_requests;
drop policy if exists "own requests write"  on public.cafe_requests;
drop policy if exists "own requests delete" on public.cafe_requests;
create policy "own requests read"   on public.cafe_requests for select to authenticated using (user_id = auth.uid());
create policy "own requests write"  on public.cafe_requests for insert to authenticated with check (user_id = auth.uid() and status = 'pending');
create policy "own requests delete" on public.cafe_requests for delete to authenticated using (user_id = auth.uid() and status = 'pending');

revoke all on public.cafe_requests from anon, authenticated;
grant select, delete on public.cafe_requests to authenticated;
grant insert (kind, cafe_id, name, address, lat, lng, note) on public.cafe_requests to authenticated;

-- 한 사람이 기다리는 요청은 추가 5개, 신고 20개까지
create or replace function public.cafe_requests_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lim int := case when new.kind = 'add' then 5 else 20 end;   -- if 조건 안에 case를 쓰면 plpgsql이 case의 then에서 조건이 끝난 줄 앎
begin
  if (select count(*) from public.cafe_requests
      where user_id = new.user_id and status = 'pending' and (kind = 'add') = (new.kind = 'add')) >= lim then
    raise exception 'too many requests';
  end if;
  return new;
end;
$$;

drop trigger if exists cafe_requests_limit on public.cafe_requests;
create trigger cafe_requests_limit before insert on public.cafe_requests for each row execute function public.cafe_requests_limit();


-- 2. 운영자 함수 -------------------------------------------------------------------

-- 알림 배지 수(pending_requests_count)는 후기 신고까지 세야 해서 3번 끝에

-- 기다리는 요청 목록. 보낸 사람은 닉네임만
create or replace function public.admin_requests()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  return coalesce((
    select json_agg(json_build_object(
      'id', r.id, 'kind', r.kind, 'cafe_id', r.cafe_id, 'name', r.name, 'address', r.address, 'lat', r.lat, 'lng', r.lng,
      'note', r.note, 'created_at', r.created_at, 'nickname', p.nickname, 'auto', r.user_id is null,
      'cafe_name', c.name, 'cafe_lat', c.lat, 'cafe_lng', c.lng
    ) order by r.created_at)
    from public.cafe_requests r
    left join public.profiles p on p.id = r.user_id
    left join public.cafes c on c.id = r.cafe_id
    where r.status = 'pending'
  ), '[]'::json);
end;
$$;

-- 승인(p_ok = true) 또는 거부
-- 추가 요청은 p_lat·p_lng로 운영자가 위치를 정할 수 있음(주소만 온 요청은 꼭). 안 주면 요청한 위치
-- 예전 두 인자 함수는 지움(인자 기본값이 있는 새 함수와 겹치지 않게)
drop function if exists public.decide_request(bigint, boolean);
create or replace function public.decide_request(p_id bigint, p_ok boolean,
                                                 p_lat double precision default null, p_lng double precision default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r      public.cafe_requests;
  sid    text;
  sd     double precision;
  cid    text;
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  select * into r from public.cafe_requests where id = p_id and status = 'pending' for update;
  if not found then
    raise exception 'no such request';
  end if;

  if p_ok and r.kind = 'add' then
    if (p_lat is null) <> (p_lng is null) then
      raise exception 'need both lat and lng';
    end if;
    if p_lat is not null then
      if p_lat not between 37.40 and 37.72 or p_lng not between 126.76 and 127.19 then
        raise exception 'location out of range';
      end if;
      r.lat := p_lat;
      r.lng := p_lng;
    end if;
    if r.lat is null then
      raise exception 'need location';
    end if;
    -- 가까운 역 (1.5km 안). 걷는 분은 직선거리 × 1.3 ÷ 분당 67m (tools/import_cafes.py와 같은 어림)
    select s.id, 6371000 * 2 * asin(sqrt(
             power(sin(radians(s.lat - r.lat) / 2), 2) +
             cos(radians(r.lat)) * cos(radians(s.lat)) * power(sin(radians(s.lng - r.lng) / 2), 2))) as d
      into sid, sd
      from public.stations s
      where s.lat between r.lat - 0.02 and r.lat + 0.02 and s.lng between r.lng - 0.025 and r.lng + 0.025
      order by 2
      limit 1;
    cid := 'u-' || r.id;
    insert into public.cafes (id, name, address, lat, lng, station_id, walk, source)
    values (cid, btrim(r.name), nullif(btrim(r.address), ''), r.lat, r.lng,
            case when sd <= 1500 then sid end,
            case when sd <= 1500 then greatest(1, round(sd * 1.3 / 67))::smallint end,
            'request')
    on conflict (id) do nothing;
  elsif p_ok and r.kind in ('closed', 'not_cafe') then
    update public.cafes set hidden = true, missing_since = null, updated_at = now() where id = r.cafe_id;
  end if;

  update public.cafe_requests
     set status = case when p_ok then 'approved' else 'rejected' end,
         decided_at = now(),
         new_cafe_id = cid
   where id = p_id;
  return cid;
end;
$$;

revoke all on function public.admin_requests() from public, anon;
revoke all on function public.decide_request(bigint, boolean, double precision, double precision) from public, anon;
grant execute on function public.admin_requests() to authenticated;
grant execute on function public.decide_request(bigint, boolean, double precision, double precision) to authenticated;


-- 3. 후기 신고 --------------------------------------------------------------------
-- schema.sql의 review_hidden 표가 있어야 함 (schema.sql → cafes.sql → … → 이 파일)
-- 신고가 들어와도 바로 숨기지 않음. 운영자가 보고 숨기거나 그대로 둠

create table if not exists public.review_reports (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  review_id   bigint not null references public.reviews (id) on delete cascade,
  reason      text not null check (reason in ('abuse', 'ad', 'unrelated', 'privacy', 'other')),
  note        text check (char_length(note) <= 100),
  status      text not null default 'pending' check (status in ('pending', 'hidden', 'kept')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);

create index if not exists review_reports_pending_idx on public.review_reports (review_id) where status = 'pending';
create unique index if not exists review_reports_once_idx on public.review_reports (user_id, review_id) where status = 'pending';

alter table public.review_reports enable row level security;
drop policy if exists "own reports read"  on public.review_reports;
drop policy if exists "own reports write" on public.review_reports;
create policy "own reports read"  on public.review_reports for select to authenticated using (user_id = auth.uid());
create policy "own reports write" on public.review_reports for insert to authenticated with check (user_id = auth.uid() and status = 'pending');

revoke all on public.review_reports from anon, authenticated;
grant select on public.review_reports to authenticated;
grant insert (review_id, reason, note) on public.review_reports to authenticated;

-- 자기 후기는 신고 못 함, 기다리는 신고는 한 사람당 20개까지
create or replace function public.review_reports_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.reviews where id = new.review_id and user_id = new.user_id) then
    raise exception 'own review';
  end if;
  if (select count(*) from public.review_reports where user_id = new.user_id and status = 'pending') >= 20 then
    raise exception 'too many requests';
  end if;
  return new;
end;
$$;

drop trigger if exists review_reports_check on public.review_reports;
create trigger review_reports_check before insert on public.review_reports for each row execute function public.review_reports_check();

-- 신고된 후기 목록 (후기 하나에 한 줄, 신고 사유를 모아서). 신고한 사람은 안 보여 줌
create or replace function public.admin_review_reports()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  return coalesce((
    select json_agg(x order by x.first_at)
    from (
      select rp.review_id as id,
             count(*)::int as n,
             array_agg(rp.reason) as reasons,
             array_remove(array_agg(rp.note), null) as notes,
             min(rp.created_at) as first_at,
             r.cafe_id, c.name as cafe_name, r.rating, r.body, r.tags, r.must_try,
             p.nickname, p.mark
      from public.review_reports rp
      join public.reviews r on r.id = rp.review_id
      left join public.profiles p on p.id = r.user_id
      left join public.cafes c on c.id = r.cafe_id
      where rp.status = 'pending'
      group by rp.review_id, r.cafe_id, c.name, r.rating, r.body, r.tags, r.must_try, p.nickname, p.mark
    ) x
  ), '[]'::json);
end;
$$;

-- 숨기기(p_hide = true) 또는 그대로 두기. 그 후기에 쌓인 신고를 한꺼번에 처리
create or replace function public.decide_review(p_review bigint, p_hide boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  if not exists (select 1 from public.reviews where id = p_review) then
    raise exception 'no such review';   -- 대시보드에서 번호를 잘못 쳤을 때
  end if;
  if p_hide then
    insert into public.review_hidden (review_id, reason)
    select p_review, string_agg(distinct reason, ',') from public.review_reports where review_id = p_review and status = 'pending'
    on conflict (review_id) do nothing;
  end if;
  update public.review_reports
     set status = case when p_hide then 'hidden' else 'kept' end, decided_at = now()
   where review_id = p_review and status = 'pending';
end;
$$;

-- 알림 배지: 기다리는 카페 요청 + 신고된 후기 수
create or replace function public.pending_requests_count()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.is_admin() then
    (select count(*)::int from public.cafe_requests where status = 'pending')
    + (select count(distinct review_id)::int from public.review_reports where status = 'pending')
  else 0 end;
$$;

revoke all on function public.pending_requests_count() from public, anon;
revoke all on function public.admin_review_reports() from public, anon;
revoke all on function public.decide_review(bigint, boolean) from public, anon;
grant execute on function public.pending_requests_count() to authenticated;
grant execute on function public.admin_review_reports() to authenticated;
grant execute on function public.decide_review(bigint, boolean) to authenticated;
