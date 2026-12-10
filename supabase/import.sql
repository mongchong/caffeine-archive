-- 공공데이터 다시 넣기: 임시 표에 올리고 → 미리 보고 → 한 번에 반영
-- requests.sql 다음에 실행. 여러 번 실행해도 안전하게 작성
-- 순서와 대시보드 사용법은 docs/data.md "다시 넣기"
--
--   1. tools/import_cafes.py --upload  → stations_import, cafes_import 에만 올림 (사이트는 그대로)
--   2. select * from public.preview_cafe_import();     무엇이 몇 곳 바뀌는지
--      select * from public.cafe_import_plan() where action = '...';   하나하나 보기
--   3. select * from public.apply_cafe_import();       한 번에 반영 (오류가 나면 아무것도 안 바뀜)
--
-- 판단 (cafe_import_plan의 action)
--   update          같은 번호가 있음 → 이름·주소·좌표·역만 갱신 (카공·느좋 표시, 숨김은 그대로)
--   back            전에 빠져서 자동으로 숨겼던 카페가 다시 나타남 → 되살림
--   renumber        번호만 바뀐 것 같은 카페 (옛 번호는 빠지고 30m 안에 비슷한 이름의 새 번호) → 옛 카페에 새 내용 (후기 지킴)
--   new             새 카페
--   merge_request   사용자 요청으로 올린 카페(u-) 50m 안에 비슷한 이름의 공공데이터 카페 → 후기·그룹을 옮기고 u- 숨김
--   gone_hide       새 데이터에서 빠졌고 후기·그룹·운영자 표시가 없음 → 숨김 (지우지 않음)
--   gone_check      새 데이터에서 빠졌는데 후기·그룹·운영자 표시가 있음 → 숨기지 않고 운영자 알림 "문 닫았을 수도"
-- 운영자가 직접 숨긴 카페는 건드리지 않음


-- 1. 임시 표 (service_role로만 올림. 사이트에서는 못 봄) -------------------------------

create table if not exists public.stations_import (
  id     text primary key,
  name   text not null,
  lines  text[] not null default '{}',
  lat    double precision not null,
  lng    double precision not null
);

create table if not exists public.cafes_import (
  id          text primary key,
  name        text not null,
  lat         double precision not null,
  lng         double precision not null,
  address     text,
  station_id  text,
  walk        smallint,
  source      text not null default 'semas'
);
create index if not exists cafes_import_lat_idx on public.cafes_import (lat);

alter table public.stations_import enable row level security;
alter table public.cafes_import enable row level security;
revoke all on public.stations_import from anon, authenticated;
revoke all on public.cafes_import from anon, authenticated;

-- 자동 알림(gone_check)은 보낸 사람이 없음. 사용자 요청은 RLS·기본값으로 늘 자기 id가 들어감
alter table public.cafe_requests alter column user_id drop not null;


-- 2. 이름·거리 비교 ----------------------------------------------------------------

-- 비교용 이름: 소문자, 글자·숫자만, 흔한 말(카페·커피·점) 뺌
create or replace function public.cafe_name_key(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
           regexp_replace(lower(coalesce(t, '')), '[^0-9a-z가-힣]', '', 'g'),
           '(카페|커피|coffee|cafe|점$)', '', 'g')
$$;

-- 비슷한 이름: 흔한 말을 뺀 게 2글자 이상이고, 같거나 한쪽이 다른 쪽을 품음 ("어니언" ↔ "카페 어니언 성수점")
create or replace function public.same_cafe_name(a text, b text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select char_length(x) >= 2 and char_length(y) >= 2 and (x = y or strpos(x, y) > 0 or strpos(y, x) > 0)
  from (select public.cafe_name_key(a) as x, public.cafe_name_key(b) as y) k
$$;

-- 서울 근처에서 쓰는 어림 거리(m)
create or replace function public.cafe_meters(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select sqrt(power((lat2 - lat1) * 111320, 2) + power((lng2 - lng1) * 88300, 2))
$$;


-- 3. 계획 ---------------------------------------------------------------------------

create or replace function public.cafe_import_plan()
returns table (action text, cafe_id text, import_id text, name text, new_name text, dist_m int, reviews int, lists int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  return query
  with imp as (select * from public.cafes_import),
  fresh as (
    select i.* from imp i where not exists (select 1 from public.cafes c where c.id = i.id)
  ),
  gone as (
    select c.* from public.cafes c
    where c.source = 'semas' and not exists (select 1 from imp i where i.id = c.id)
      and (not c.hidden or c.missing_since is not null)     -- 운영자가 숨긴 건 빼고
  ),
  pairs as (
    select g.id as old_id, f.id as new_id, g.name as old_name, f.name as fresh_name,
           public.cafe_meters(g.lat, g.lng, f.lat, f.lng) as d
    from gone g
    join fresh f on f.lat between g.lat - 0.0003 and g.lat + 0.0003 and f.lng between g.lng - 0.0004 and g.lng + 0.0004
    where public.same_cafe_name(g.name, f.name)
  ),
  -- 옛 번호 하나 ↔ 새 번호 하나만 (가까운 것끼리)
  p1 as (select distinct on (old_id) * from pairs where d <= 30 order by old_id, d),
  renum as (select distinct on (new_id) * from p1 order by new_id, d),
  -- 반영 뒤 공공데이터 카페의 번호: 번호가 바뀐 건 옛 번호를 씀
  target as (
    select coalesce(r.old_id, i.id) as id, i.name, i.lat, i.lng
    from imp i left join renum r on r.new_id = i.id
  ),
  req as (
    select distinct on (u.id) u.id as u_id, t.id as t_id, u.name as u_name, t.name as t_name,
           public.cafe_meters(u.lat, u.lng, t.lat, t.lng) as d
    from public.cafes u
    join target t on t.lat between u.lat - 0.0005 and u.lat + 0.0005 and t.lng between u.lng - 0.0006 and u.lng + 0.0006
    where u.source = 'request' and not u.hidden and public.same_cafe_name(u.name, t.name)
      and public.cafe_meters(u.lat, u.lng, t.lat, t.lng) <= 50
    order by u.id, d
  ),
  left_out as (
    select g.*,
           (select count(*) from public.reviews v where v.cafe_id = g.id)::int as rv,
           (select count(*) from public.list_items l where l.cafe_id = g.id)::int as li
    from gone g
    where not exists (select 1 from renum r where r.old_id = g.id)
  )
  select 'update'::text, c.id, i.id, c.name, i.name, null::int, null::int, null::int
    from imp i join public.cafes c on c.id = i.id
    where not (c.hidden and c.missing_since is not null)
  union all
  select 'back', c.id, i.id, c.name, i.name, null, null, null
    from imp i join public.cafes c on c.id = i.id
    where c.hidden and c.missing_since is not null
  union all
  select 'renumber', r.old_id, r.new_id, r.old_name, r.fresh_name, round(r.d)::int,
         (select count(*) from public.reviews v where v.cafe_id = r.old_id)::int, null
    from renum r
  union all
  select 'new', null, f.id, null, f.name, null, null, null
    from fresh f where not exists (select 1 from renum r where r.new_id = f.id)
  union all
  select 'merge_request', q.u_id, q.t_id, q.u_name, q.t_name, round(q.d)::int,
         (select count(*) from public.reviews v where v.cafe_id = q.u_id)::int,
         (select count(*) from public.list_items l where l.cafe_id = q.u_id)::int
    from req q
  union all
  select case when o.rv = 0 and o.li = 0 and o.admin_types = '{}' then 'gone_hide' else 'gone_check' end,
         o.id, null, o.name, null, null, o.rv, o.li
    from left_out o
    where not o.hidden;     -- 이미 자동으로 숨긴 건 그대로
end;
$$;


-- 4. 미리 보기 ------------------------------------------------------------------------

create or replace function public.preview_cafe_import()
returns table (구분 text, 개수 bigint, 예시 text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  n_imp  bigint;
  n_cur  bigint;
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  select count(*) into n_imp from public.cafes_import;
  select count(*) into n_cur from public.cafes where source = 'semas' and not hidden;
  return query
  select x.구분, x.개수, x.예시 from (
    select 0 as ord, '임시 표 카페 수'::text as 구분, n_imp as 개수,
           case when n_imp = 0 then '비어 있어요. 먼저 tools/import_cafes.py --upload'
                when n_cur > 0 and n_imp < n_cur * 0.8 then '지금 지도(' || n_cur || '곳)보다 많이 적어요. 덜 올라갔는지 확인 (반영이 막힘)'
                else '지금 지도의 공공데이터 카페 ' || n_cur || '곳' end as 예시
    union all
    select 1, '임시 표 역 수', (select count(*) from public.stations_import), null
    union all
    select array_position(array['update', 'back', 'renumber', 'new', 'merge_request', 'gone_hide', 'gone_check'], p.action) + 1,
           case p.action
             when 'update' then '그대로 갱신'
             when 'back' then '다시 나타나서 되살림'
             when 'renumber' then '번호만 바뀜 → 옛 카페에 새 내용'
             when 'new' then '새 카페'
             when 'merge_request' then '요청 카페가 공공데이터에 들어옴 → 합침'
             when 'gone_hide' then '빠짐 → 숨김 (후기·그룹 없음)'
             when 'gone_check' then '빠짐 → 운영자 알림 (후기·그룹 있음)'
           end,
           count(*),
           -- 예시는 앞의 8곳만. 전부 보려면 cafe_import_plan()
           case when p.action <> 'update' then array_to_string((array_agg(
             coalesce(p.name, p.new_name) ||
             case when p.action in ('renumber', 'merge_request') then ' → ' || p.new_name || ' ' || p.dist_m || 'm' else '' end
             order by coalesce(p.name, p.new_name)))[1:8], ', ') end
    from public.cafe_import_plan() p
    group by p.action
  ) x
  order by x.ord;
end;
$$;


-- 5. 반영 ----------------------------------------------------------------------------

-- p_force: 임시 표가 지금 지도보다 많이 적을 때(덜 올라간 것 같을 때)도 반영
create or replace function public.apply_cafe_import(p_force boolean default false)
returns table (구분 text, 개수 bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_imp  bigint;
  n_cur  bigint;
  m      record;
begin
  if not public.is_admin() then
    raise exception 'not admin';
  end if;
  select count(*) into n_imp from public.cafes_import;
  select count(*) into n_cur from public.cafes where source = 'semas' and not hidden;
  if n_imp = 0 then
    raise exception 'import table is empty: tools/import_cafes.py --upload 먼저';
  end if;
  if not p_force and n_cur > 0 and n_imp < n_cur * 0.8 then
    raise exception 'import looks incomplete: % rows vs % cafes now. 다 올라간 게 맞으면 apply_cafe_import(true)', n_imp, n_cur;
  end if;

  drop table if exists pg_temp.cafe_plan;
  create temp table cafe_plan on commit drop as select * from public.cafe_import_plan();

  -- 역 (없어진 역은 지우지 않음: 카페가 가리키고 있을 수 있어서)
  insert into public.stations (id, name, lines, lat, lng)
  select id, name, lines, lat, lng from public.stations_import
  on conflict (id) do update set name = excluded.name, lines = excluded.lines, lat = excluded.lat, lng = excluded.lng;

  -- 같은 번호 갱신 + 다시 나타난 건 되살림
  update public.cafes c
     set name = i.name, lat = i.lat, lng = i.lng, address = i.address, station_id = i.station_id, walk = i.walk,
         hidden = case when c.missing_since is not null then false else c.hidden end,
         missing_since = null, updated_at = now()
    from public.cafes_import i
   where c.id = i.id;

  -- 번호만 바뀐 것: 옛 번호에 새 내용
  update public.cafes c
     set name = i.name, lat = i.lat, lng = i.lng, address = i.address, station_id = i.station_id, walk = i.walk,
         hidden = case when c.missing_since is not null then false else c.hidden end,
         missing_since = null, updated_at = now()
    from pg_temp.cafe_plan p join public.cafes_import i on i.id = p.import_id
   where p.action = 'renumber' and c.id = p.cafe_id;

  -- 새 카페
  insert into public.cafes (id, name, lat, lng, address, station_id, walk, source)
  select i.id, i.name, i.lat, i.lng, i.address, i.station_id, i.walk, i.source
    from pg_temp.cafe_plan p join public.cafes_import i on i.id = p.import_id
   where p.action = 'new'
  on conflict (id) do nothing;

  -- 요청 카페 합치기: 후기(같은 사람이 둘 다 썼으면 최근 것만)·그룹·카공느좋 표시를 옮기고 요청 카페는 숨김
  for m in select p.cafe_id as u_id, p.import_id as t_id from pg_temp.cafe_plan p where p.action = 'merge_request' loop
    delete from public.reviews a using public.reviews b
     where a.cafe_id = m.u_id and b.cafe_id = m.t_id and a.user_id = b.user_id and a.updated_at <= b.updated_at;
    delete from public.reviews b using public.reviews a
     where b.cafe_id = m.t_id and a.cafe_id = m.u_id and a.user_id = b.user_id;
    update public.reviews set cafe_id = m.t_id where cafe_id = m.u_id;
    insert into public.list_items (list_id, cafe_id, added_at)
    select list_id, m.t_id, added_at from public.list_items where cafe_id = m.u_id
    on conflict do nothing;
    delete from public.list_items where cafe_id = m.u_id;
    update public.cafes t
       set admin_types = array(select distinct x from unnest(t.admin_types || u.admin_types) x order by x), updated_at = now()
      from public.cafes u
     where t.id = m.t_id and u.id = m.u_id;
    update public.cafes set hidden = true, missing_since = null, updated_at = now() where id = m.u_id;
  end loop;

  -- 빠진 카페
  update public.cafes c set hidden = true, missing_since = coalesce(c.missing_since, now()), updated_at = now()
    from pg_temp.cafe_plan p where p.action = 'gone_hide' and c.id = p.cafe_id;
  update public.cafes c set missing_since = coalesce(c.missing_since, now())
    from pg_temp.cafe_plan p where p.action = 'gone_check' and c.id = p.cafe_id;
  -- 운영자 알림 (이미 기다리는 게 있거나, 이번에 빠진 뒤로 운영자가 "아니에요"라고 한 건 다시 안 올림)
  insert into public.cafe_requests (user_id, kind, cafe_id, note)
  select null, 'closed', p.cafe_id,
         '공공데이터에서 빠졌어요 · 후기 ' || p.reviews || ' · 그룹 ' || p.lists
    from pg_temp.cafe_plan p join public.cafes c on c.id = p.cafe_id
   where p.action = 'gone_check'
     and not exists (select 1 from public.cafe_requests r
                      where r.cafe_id = p.cafe_id and r.user_id is null
                        and (r.status = 'pending' or r.created_at >= c.missing_since));

  delete from public.cafes_import;
  delete from public.stations_import;

  return query
  select p.action, count(*) from pg_temp.cafe_plan p group by p.action order by 1;
end;
$$;

revoke all on function public.cafe_import_plan() from public, anon, authenticated;
revoke all on function public.preview_cafe_import() from public, anon, authenticated;
revoke all on function public.apply_cafe_import(boolean) from public, anon, authenticated;
