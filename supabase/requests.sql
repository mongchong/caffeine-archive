-- 카페 추가 요청과 이슈 신고 → 운영자 승인
-- lists.sql 다음에 실행. 여러 번 실행해도 안전하게 작성
--
-- 구조
--   cafe_requests   사용자가 보낸 요청
--     kind 'add'       지도에 없는 카페 추가 (이름·위치·메모)
--     kind 'closed'    문 닫았어요
--     kind 'not_cafe'  카페가 아니에요
--     kind 'other'     그 밖에 정보가 틀려요 (메모로)
--
-- 보낸 사람은 자기 요청만 보고, 운영자(profiles.is_admin)는 전부 봄. 공개 화면엔 안 나감
-- 승인하면: add → cafes에 새 카페(가까운 역·도보 분 계산), closed·not_cafe → 카페 숨김, other → 확인 표시만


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
grant insert (kind, cafe_id, name, lat, lng, note) on public.cafe_requests to authenticated;

-- 한 사람이 기다리는 요청은 추가 5개, 신고 20개까지
create or replace function public.cafe_requests_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.cafe_requests
      where user_id = new.user_id and status = 'pending' and (kind = 'add') = (new.kind = 'add'))
     >= case when new.kind = 'add' then 5 else 20 end then
    raise exception 'too many requests';
  end if;
  return new;
end;
$$;

drop trigger if exists cafe_requests_limit on public.cafe_requests;
create trigger cafe_requests_limit before insert on public.cafe_requests for each row execute function public.cafe_requests_limit();


-- 2. 운영자 함수 -------------------------------------------------------------------

-- 기다리는 요청 수 (알림 배지)
create or replace function public.pending_requests_count()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.is_admin() then (select count(*)::int from public.cafe_requests where status = 'pending') else 0 end;
$$;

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
      'id', r.id, 'kind', r.kind, 'cafe_id', r.cafe_id, 'name', r.name, 'lat', r.lat, 'lng', r.lng,
      'note', r.note, 'created_at', r.created_at, 'nickname', p.nickname,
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
create or replace function public.decide_request(p_id bigint, p_ok boolean)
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
    insert into public.cafes (id, name, lat, lng, station_id, walk, source)
    values (cid, btrim(r.name), r.lat, r.lng,
            case when sd <= 1500 then sid end,
            case when sd <= 1500 then greatest(1, round(sd * 1.3 / 67))::smallint end,
            'request')
    on conflict (id) do nothing;
  elsif p_ok and r.kind in ('closed', 'not_cafe') then
    update public.cafes set hidden = true, updated_at = now() where id = r.cafe_id;
  end if;

  update public.cafe_requests
     set status = case when p_ok then 'approved' else 'rejected' end,
         decided_at = now(),
         new_cafe_id = cid
   where id = p_id;
  return cid;
end;
$$;

revoke all on function public.pending_requests_count() from public, anon;
revoke all on function public.admin_requests() from public, anon;
revoke all on function public.decide_request(bigint, boolean) from public, anon;
grant execute on function public.pending_requests_count() to authenticated;
grant execute on function public.admin_requests() to authenticated;
grant execute on function public.decide_request(bigint, boolean) to authenticated;
