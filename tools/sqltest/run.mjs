// supabase/*.sql을 Supabase 비슷한 환경(역할, auth 스키마, 기본 권한)의 로컬 Postgres(PGlite)에서 실행하고 권한을 시험
//   cd tools/sqltest && npm install && npm test
// SQL을 고치면 Supabase에서 실행하기 전에 먼저 돌려 보기. 새 표·함수를 만들면 아래에 시험도 추가
// 사이트에서 오는 요청은 as()로 흉내: authenticator로 접속 → anon/authenticated 역할 → 사용자 id
// as() 밖의 쿼리는 대시보드 SQL Editor(postgres로 직접 접속)와 같음
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const ROOT = process.argv[2] || '../..';
const db = new PGlite();
const q = async (sql, p) => (await db.query(sql, p)).rows;
const ex = sql => db.exec(sql);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log((cond ? '  ok   ' : '  FAIL ') + name + (extra ? '  ' + extra : '')); };
async function expectErr(name, fn, re) {
  try { await fn(); ok(name, false, '(안 막힘)'); }
  catch (e) { ok(name, re.test(e.message), re.test(e.message) ? '' : e.message); }
  await ex(`reset role; set session authorization postgres`).catch(() => {});
}

await ex(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator noinherit login; grant anon, authenticated, service_role to authenticator;
create schema auth; grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb, raw_app_meta_data jsonb, email text);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, identity_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`);
for (const round of [1, 2])
  for (const f of ['schema.sql', 'cafes.sql', 'lists.sql', 'requests.sql', 'import.sql']) {
    const src = fs.readFileSync(`${ROOT}/supabase/${f}`, 'utf8');
    try { await ex(src); ok(`${round}회차 ${f} 실행`, true); }
    catch (e) {
      ok(`${round}회차 ${f} 실행`, false, e.message);
      const parts = []; let cur = '', inD = false;
      for (const line of src.split('\n')) { cur += line + '\n'; if (((line.match(/\$\$/g) || []).length) % 2) inD = !inD; if (!inD && /;\s*(--.*)?$/.test(line)) { parts.push(cur); cur = ''; } }
      for (const p of parts) { try { await ex(p); } catch (e2) { console.log('    막힌 문장:', e2.message, '\n' + p.trim().split('\n').filter(l => !l.startsWith('--')).slice(0, 6).join('\n')); break; } }
    }
  }

// 데이터: 사용자 3명(관리자 A, 일반 B·C), 역·카페
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b', C = '00000000-0000-0000-0000-00000000000c';
await ex(`insert into auth.users (id, raw_user_meta_data, raw_app_meta_data, email) values
  ('${A}', '{"name":"실명","email":"a@x"}', '{"provider":"kakao"}', 'a@x'), ('${B}', '{}', '{}', null), ('${C}', '{}', '{}', null);
insert into public.profiles (id, nickname, mark, is_admin) values ('${A}','운영자',1,true), ('${B}','손님비',2,false), ('${C}','손님씨',3,false);
insert into public.stations (id, name, lat, lng) values ('st1','성수',37.5445,127.0560);
insert into public.cafes (id, name, lat, lng, station_id, walk) values ('c1','카페하나',37.5450,127.0565,'st1',2), ('c2','카페둘',37.5460,127.0570,'st1',3);`);
ok('카카오 이름·이메일 지움', (await q(`select raw_user_meta_data ? 'name' as n, email from auth.users where id='${A}'`))[0].n === false);

// 사이트에서 오는 요청 흉내: authenticator로 접속 → 역할 바꾸기 → 사용자 id
async function as(uid, fn) {
  await ex(`set session authorization authenticator; set role ${uid ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${uid || ''}', false);`);
  try { return await fn(); } finally { await ex(`reset role; set session authorization postgres; select set_config('request.jwt.claim.sub', '', false);`); }
}

console.log('\n[권한: 프로필]');
await expectErr('일반 사용자가 자기 is_admin 켜기', () => as(B, () => ex(`update public.profiles set is_admin = true where id = '${B}'`)), /permission denied/);
await as(B, () => ex(`update public.profiles set nickname = '손님비비' where id = '${B}'`)); ok('닉네임은 바뀜', (await q(`select nickname from public.profiles where id='${B}'`))[0].nickname === '손님비비');
ok('일반 사용자 is_admin() = false', (await as(B, () => q(`select public.is_admin() v`)))[0].v === false);
ok('관리자 is_admin() = true', (await as(A, () => q(`select public.is_admin() v`)))[0].v === true);
ok('비상 경로: 대시보드(postgres 직접) is_admin() = true', (await q(`select public.is_admin() v`))[0].v === true);
await expectErr('로그인 안 한 사람 is_admin() 호출', () => as(null, () => q(`select public.is_admin()`)), /permission denied/);

console.log('\n[카페 요청]');
await as(B, () => ex(`insert into public.cafe_requests (kind, name, lat, lng, note) values ('add', '새카페', 37.5455, 127.0562, '2층')`));
ok('B 추가 요청 보냄', (await q(`select count(*)::int n from public.cafe_requests`))[0].n === 1);
await expectErr('상태를 approved로 위조', () => as(B, () => ex(`insert into public.cafe_requests (kind, name, lat, lng, status) values ('add','가짜',37.55,127.05,'approved')`)), /permission denied/);
await expectErr('남의 user_id로 위조', () => as(B, () => ex(`insert into public.cafe_requests (user_id, kind, name, lat, lng) values ('${C}','add','가짜',37.55,127.05)`)), /permission denied/);
await expectErr('서울 밖 위치', () => as(B, () => ex(`insert into public.cafe_requests (kind, name, lat, lng) values ('add','부산',35.1,129.0)`)), /check/);
await expectErr('로그인 안 하고 요청', () => as(null, () => ex(`insert into public.cafe_requests (kind, name, lat, lng) values ('add','x',37.55,127.05)`)), /permission denied/);
await as(B, () => ex(`insert into public.cafe_requests (kind, cafe_id) values ('closed', 'c2')`));
await expectErr('같은 신고 두 번', () => as(B, () => ex(`insert into public.cafe_requests (kind, cafe_id) values ('closed', 'c2')`)), /duplicate|unique/);
ok('C는 B의 요청을 못 봄', (await as(C, () => q(`select count(*)::int n from public.cafe_requests`)))[0].n === 0);
ok('B는 자기 요청 2개 봄', (await as(B, () => q(`select count(*)::int n from public.cafe_requests`)))[0].n === 2);
await expectErr('일반 사용자가 목록 함수', () => as(B, () => q(`select public.admin_requests()`)), /not admin/);
await expectErr('일반 사용자가 승인 함수', () => as(B, () => q(`select public.decide_request(1, true)`)), /not admin/);
await expectErr('로그인 안 한 사람이 승인 함수', () => as(null, () => q(`select public.decide_request(1, true)`)), /permission denied/);
ok('B가 보는 알림 수 0', (await as(B, () => q(`select public.pending_requests_count() n`)))[0].n === 0);
ok('관리자 알림 수 2', (await as(A, () => q(`select public.pending_requests_count() n`)))[0].n === 2);
const list = (await as(A, () => q(`select public.admin_requests() j`)))[0].j;
ok('관리자 목록 2개, 닉네임만', list.length === 2 && list[0].nickname === '손님비비' && !('user_id' in list[0]));
const add = list.find(r => r.kind === 'add');
const nid = (await as(A, () => q(`select public.decide_request(${add.id}, true) id`)))[0].id;
const nc = (await q(`select * from public.cafes where id = $1`, [nid]))[0];
ok('추가 승인 → 새 카페, 가까운 역·도보', nc && nc.station_id === 'st1' && nc.walk >= 1 && nc.source === 'request', JSON.stringify({ id: nid, st: nc?.station_id, walk: nc?.walk }));
ok('새 카페가 공개 뷰에 보임', (await as(null, () => q(`select count(*)::int n from public.cafes_public where id = '${nid}'`)))[0].n === 1);
// 비상 경로: 대시보드에서 직접 승인
const closed = list.find(r => r.kind === 'closed');
await q(`select public.decide_request(${closed.id}, true)`);
ok('비상 경로: 대시보드에서 문 닫음 승인 → 숨김', (await q(`select hidden from public.cafes where id='c2'`))[0].hidden === true);
ok('숨긴 카페는 공개 뷰에서 빠짐', (await as(null, () => q(`select count(*)::int n from public.cafes_public where id = 'c2'`)))[0].n === 0);
await expectErr('이미 처리한 요청 다시', () => as(A, () => q(`select public.decide_request(${closed.id}, false)`)), /no such request/);
// 주소로 추가 요청 (위치 없이도 됨, 승인할 때 운영자가 위치를 정함)
await as(B, () => ex(`insert into public.cafe_requests (kind, name, address) values ('add', '주소카페', '서울 성동구 성수이로 1')`));
ok('주소만으로 추가 요청', (await q(`select count(*)::int n from public.cafe_requests where name = '주소카페' and lat is null`))[0].n === 1);
await expectErr('주소도 위치도 없는 추가 요청', () => as(B, () => ex(`insert into public.cafe_requests (kind, name) values ('add', '빈카페')`)), /check/);
await expectErr('위도만 있는 추가 요청', () => as(B, () => ex(`insert into public.cafe_requests (kind, name, lat) values ('add', '반쪽', 37.55)`)), /check/);
await expectErr('신고에 주소 넣기', () => as(B, () => ex(`insert into public.cafe_requests (kind, cafe_id, address) values ('other', 'c1', '어딘가')`)), /check/);
await expectErr('주소 100자 넘음', () => as(B, () => ex(`insert into public.cafe_requests (kind, name, address) values ('add', '긴주소', '${'가'.repeat(101)}')`)), /check/);
const addr = (await as(A, () => q(`select public.admin_requests() j`)))[0].j.find(r => r.name === '주소카페');
ok('관리자 목록에 주소', addr?.address === '서울 성동구 성수이로 1' && addr.lat === null);
await expectErr('위치 없이 주소 요청 승인', () => as(A, () => q(`select public.decide_request(${addr.id}, true)`)), /need location/);
await expectErr('승인 위치가 서울 밖', () => as(A, () => q(`select public.decide_request(${addr.id}, true, 35.1, 129.0)`)), /out of range/);
await expectErr('승인 위치 반쪽', () => as(A, () => q(`select public.decide_request(${addr.id}, true, 37.5448, null)`)), /both/);
await expectErr('일반 사용자가 위치 넣어 승인', () => as(B, () => q(`select public.decide_request(${addr.id}, true, 37.5448, 127.0558)`)), /not admin/);
const aid = (await as(A, () => q(`select public.decide_request(${addr.id}, true, 37.5448, 127.0558) id`)))[0].id;
const ac = (await q(`select * from public.cafes where id = $1`, [aid]))[0];
ok('위치 정해 승인 → 주소·역 들어간 새 카페', ac && ac.address === '서울 성동구 성수이로 1' && ac.station_id === 'st1' && Math.abs(ac.lat - 37.5448) < 1e-9, JSON.stringify({ a: ac?.address, st: ac?.station_id }));
for (let i = 0; i < 5; i++) await as(C, () => ex(`insert into public.cafe_requests (kind, name, lat, lng) values ('add','도배${i}',37.55,127.05)`));
await expectErr('추가 요청 6번째', () => as(C, () => ex(`insert into public.cafe_requests (kind, name, lat, lng) values ('add','도배6',37.55,127.05)`)), /too many/);

console.log('\n[후기 신고]');
await as(C, () => ex(`insert into public.reviews (cafe_id, rating, body) values ('c1', 1, '나쁜 글')`));
await as(B, () => ex(`insert into public.reviews (cafe_id, rating, body) values ('c1', 5, '좋아요')`));
const rid = (await q(`select id from public.reviews where user_id = '${C}'`))[0].id;
const rmine = (await q(`select id from public.reviews where user_id = '${B}'`))[0].id;
ok('공개 뷰에 후기 2개, user_id 없음', await as(null, async () => { const r = await q(`select * from public.reviews_public`); return r.length === 2 && !('user_id' in r[0]); }));
await as(B, () => ex(`insert into public.review_reports (review_id, reason, note) values (${rid}, 'abuse', '욕설')`));
await as(A, () => ex(`insert into public.review_reports (review_id, reason) values (${rid}, 'ad')`));
await expectErr('내 후기 신고', () => as(B, () => ex(`insert into public.review_reports (review_id, reason) values (${rmine}, 'ad')`)), /own review/);
await expectErr('같은 후기 두 번 신고', () => as(B, () => ex(`insert into public.review_reports (review_id, reason) values (${rid}, 'ad')`)), /duplicate|unique/);
await expectErr('작성자가 숨김 표 직접 쓰기', () => as(C, () => ex(`insert into public.review_hidden (review_id) values (${rid})`)), /permission denied/);
await expectErr('작성자가 숨김 표 읽기', () => as(C, () => q(`select * from public.review_hidden`)), /permission denied/);
const rr = (await as(A, () => q(`select public.admin_review_reports() j`)))[0].j;
ok('관리자: 후기 하나에 신고 2개로 묶임, 신고자 없음', rr.length === 1 && rr[0].n === 2 && !JSON.stringify(rr).includes('손님비비\",\"reason'), JSON.stringify(rr[0].reasons));
ok('알림 수에 후기 신고 포함', (await as(A, () => q(`select public.pending_requests_count() n`)))[0].n === 6);
await as(A, () => q(`select public.decide_review(${rid}, true)`));
ok('숨김 → 공개 뷰에서 빠짐', (await as(null, () => q(`select count(*)::int n from public.reviews_public`)))[0].n === 1);
ok('숨김 → 카페 통계에서 빠짐(후기 1, 평균 5)', await as(null, async () => { const r = (await q(`select review_count, avg_rating from public.cafes_public where id='c1'`))[0]; return r.review_count === 1 && r.avg_rating === 5; }));
await as(C, () => ex(`update public.reviews set body = '고침' where id = ${rid}`));
ok('작성자가 후기를 고쳐도 숨김 유지', (await as(null, () => q(`select count(*)::int n from public.reviews_public`)))[0].n === 1);
// 비상 경로: 되살리기 (docs/ops.md와 같은 SQL)
await ex(`delete from public.review_hidden where review_id = ${rid}`);
ok('비상 경로: 되살리기 → 다시 보임', (await as(null, () => q(`select count(*)::int n from public.reviews_public`)))[0].n === 2);
await expectErr('일반 사용자가 숨기기 함수', () => as(B, () => q(`select public.decide_review(${rid}, true)`)), /not admin/);

console.log('\n[공공데이터 다시 넣기]');
const svc = async fn => { await ex(`set session authorization authenticator; set role service_role`); try { return await fn(); } finally { await ex(`reset role; set session authorization postgres`); } };
await ex(`
insert into public.cafes (id, name, lat, lng, address, station_id, walk, source, admin_types, hidden, missing_since) values
  ('sb-1', '어니언 성수', 37.5440, 127.0570, '옛 주소', 'st1', 2, 'semas', '{카공}', false, null),
  ('sb-2', '블루보틀', 37.5450, 127.0580, null, 'st1', 3, 'semas', '{}', false, null),
  ('sb-3', '문닫은카페', 37.5452, 127.0590, null, 'st1', 3, 'semas', '{}', false, null),
  ('sb-4', '후기있는폐업', 37.5454, 127.0600, null, 'st1', 3, 'semas', '{}', false, null),
  ('sb-5', '운영자가숨김', 37.5456, 127.0610, null, 'st1', 3, 'semas', '{}', true, null),
  ('sb-6', '돌아온카페', 37.5458, 127.0620, null, 'st1', 3, 'semas', '{}', true, now() - interval '90 days'),
  ('sb-8', '중복카페', 37.5470, 127.0640, null, 'st1', 4, 'semas', '{}', false, null),
  ('u-99', '테스트로스터리', 37.5460, 127.0590, null, 'st1', 3, 'request', '{느좋}', false, null),
  ('u-98', '중복카페', 37.5471, 127.0641, null, 'st1', 4, 'request', '{}', false, null);
insert into public.reviews (user_id, cafe_id, rating, body, updated_at) values
  ('${B}', 'sb-2', 4, '블루보틀 후기', now()),
  ('${C}', 'sb-4', 3, '폐업 후기', now()),
  ('${B}', 'u-99', 5, '요청카페 후기', now()),
  ('${B}', 'sb-8', 2, '옛 후기', now() - interval '10 days'),
  ('${B}', 'u-98', 5, '새 후기', now());
insert into public.list_items (list_id, cafe_id) select id, 'u-99' from public.lists where user_id = '${B}' and kind = 'heart';
`);
await expectErr('일반 사용자가 임시 표 보기', () => as(B, () => q(`select * from public.cafes_import`)), /permission denied/);
await expectErr('로그인 안 한 사람이 임시 표에 넣기', () => as(null, () => ex(`insert into public.cafes_import (id, name, lat, lng) values ('sb-x','x',37.5,127)`)), /permission denied/);
await expectErr('일반 사용자가 미리 보기', () => as(B, () => q(`select * from public.preview_cafe_import()`)), /permission denied/);
await expectErr('관리자도 사이트에선 반영 못 함', () => as(A, () => q(`select * from public.apply_cafe_import()`)), /permission denied/);
await expectErr('빈 임시 표 반영', () => q(`select * from public.apply_cafe_import()`), /empty/);
await svc(() => ex(`insert into public.cafes_import (id, name, lat, lng, address, station_id, walk) values ('sb-1', '어니언 성수점', 37.5440, 127.0570, '새 주소', 'st1', 2)`));
ok('service_role은 임시 표에 올림', (await q(`select count(*)::int n from public.cafes_import`))[0].n === 1);
await expectErr('덜 올라간 것 같으면 반영 막힘', () => q(`select * from public.apply_cafe_import()`), /incomplete/);
await svc(() => ex(`insert into public.stations_import (id, name, lines, lat, lng) values ('st1', '성수', '{2}', 37.5445, 127.0560), ('st2', '뚝섬', '{2}', 37.5470, 127.0470);
insert into public.cafes_import (id, name, lat, lng, address, station_id, walk) values
  ('sb-2n', '블루보틀 성수점', 37.54505, 127.05805, '블루 주소', 'st1', 3),
  ('sb-6', '돌아온카페', 37.5458, 127.0620, null, 'st1', 3),
  ('sb-7', '테스트로스터리 2호점', 37.54615, 127.05905, null, 'st2', 5),
  ('sb-8', '중복카페', 37.5470, 127.0640, null, 'st1', 4),
  ('sb-9', '완전새카페', 37.5480, 127.0650, null, 'st2', 6)`));
const plan = await q(`select * from public.cafe_import_plan()`);
const act = (a, id) => plan.find(p => p.action === a && (p.cafe_id === id || p.import_id === id));
ok('계획: 같은 번호 갱신', !!act('update', 'sb-1') && !!act('update', 'sb-8'));
ok('계획: 번호만 바뀜 sb-2 ← sb-2n', act('renumber', 'sb-2')?.import_id === 'sb-2n', JSON.stringify(act('renumber', 'sb-2')));
ok('계획: 새 카페는 sb-7·sb-9만', plan.filter(p => p.action === 'new').map(p => p.import_id).sort().join() === 'sb-7,sb-9');
ok('계획: 요청 카페 합침 u-99 → sb-7, u-98 → sb-8', act('merge_request', 'u-99')?.import_id === 'sb-7' && act('merge_request', 'u-98')?.import_id === 'sb-8');
ok('계획: 후기 없는 빠짐 → 숨김 sb-3', !!act('gone_hide', 'sb-3'));
ok('계획: 후기 있는 빠짐 → 알림 sb-4', act('gone_check', 'sb-4')?.reviews === 1);
ok('계획: 운영자가 숨긴 sb-5는 안 건드림', !plan.some(p => p.cafe_id === 'sb-5'));
ok('계획: 자동 숨김이 다시 나타남 sb-6', !!act('back', 'sb-6'));
const pv = await q(`select * from public.preview_cafe_import()`);
ok('미리 보기 표', pv.length >= 8 && pv[0].구분 === '임시 표 카페 수' && pv.some(r => r.구분.startsWith('번호만') && /블루보틀/.test(r.예시)), JSON.stringify(pv.map(r => r.구분 + ':' + r.개수)));
ok('미리 보기는 아무것도 안 바꿈', (await q(`select address from public.cafes where id='sb-1'`))[0].address === '옛 주소');
const res = await q(`select * from public.apply_cafe_import()`);
ok('반영 결과 표', res.some(r => r.구분 === 'new' && Number(r.개수) === 2), JSON.stringify(res));
const cf = Object.fromEntries((await q(`select * from public.cafes where id like 'sb-%' or id like 'u-%'`)).map(c => [c.id, c]));
ok('갱신: 주소 바뀌고 카공 표시 그대로', cf['sb-1'].address === '새 주소' && cf['sb-1'].admin_types.join() === '카공');
ok('번호만 바뀜: 옛 번호에 새 이름, 새 번호는 안 생김', cf['sb-2'].name === '블루보틀 성수점' && !cf['sb-2n']);
ok('번호만 바뀜: 후기 그대로', (await q(`select count(*)::int n from public.reviews where cafe_id='sb-2'`))[0].n === 1);
ok('빠짐: sb-3 숨김·빠진 때 기록', cf['sb-3'].hidden && cf['sb-3'].missing_since);
ok('빠짐: sb-4 안 숨김', !cf['sb-4'].hidden && cf['sb-4'].missing_since);
const auto = (await as(A, () => q(`select public.admin_requests() j`)))[0].j.filter(r => r.auto);
ok('빠짐: 운영자 알림에 자동 신고', auto.length === 1 && auto[0].cafe_id === 'sb-4' && auto[0].kind === 'closed' && /후기 1/.test(auto[0].note), JSON.stringify(auto));
ok('운영자가 숨긴 건 그대로', cf['sb-5'].hidden && !cf['sb-5'].missing_since);
ok('다시 나타난 건 되살림', !cf['sb-6'].hidden && !cf['sb-6'].missing_since);
ok('새 카페·새 역', !!cf['sb-9'] && cf['sb-9'].station_id === 'st2' && (await q(`select count(*)::int n from public.stations where id='st2'`))[0].n === 1);
ok('합침: 요청 카페 숨김', cf['u-99'].hidden && cf['u-98'].hidden);
ok('합침: 후기·그룹·느좋 표시가 옮겨감', (await q(`select count(*)::int n from public.reviews where cafe_id='sb-7'`))[0].n === 1
  && (await q(`select count(*)::int n from public.list_items where cafe_id='sb-7'`))[0].n === 1
  && (await q(`select count(*)::int n from public.list_items where cafe_id='u-99'`))[0].n === 0
  && cf['sb-7'].admin_types.join() === '느좋');
const dup = await q(`select body from public.reviews where user_id='${B}' and cafe_id in ('sb-8','u-98')`);
ok('합침: 같은 사람 후기는 최근 것만', dup.length === 1 && dup[0].body === '새 후기', JSON.stringify(dup));
ok('반영 뒤 임시 표 비움', (await q(`select (select count(*) from public.cafes_import) + (select count(*) from public.stations_import) n`))[0].n == 0);
// 다음 분기: sb-4가 여전히 없고, 운영자가 "아니에요"(거부)라고 했으면 다시 안 올림
await q(`select public.decide_request(${auto[0].id}, false)`);
await svc(() => ex(`insert into public.cafes_import (id, name, lat, lng, station_id, walk) select id, name, lat, lng, station_id, walk from public.cafes where source = 'semas' and not hidden and id <> 'sb-4'`));
await q(`select * from public.apply_cafe_import()`);
ok('다음 분기: 거부한 자동 알림은 다시 안 생김', (await q(`select count(*)::int n from public.cafe_requests where user_id is null and status='pending'`))[0].n === 0);
await q(`select public.set_cafe_hidden('sb-3', false)`);
ok('운영자가 되살리면 빠진 표시 지움', (await q(`select missing_since from public.cafes where id='sb-3'`))[0].missing_since === null);

console.log('\n[탈퇴]');
await as(C, () => q(`select public.delete_me()`)).catch(e => console.log('  (delete_me)', e.message));
ok('탈퇴 → 요청·신고·후기 같이 삭제', (await q(`select (select count(*) from public.cafe_requests where user_id='${C}') + (select count(*) from public.reviews where user_id='${C}') n`))[0].n == 0);

console.log('\n[docs/ops.md의 SQL]');
const ops = fs.readFileSync(`${ROOT}/docs/ops.md`, 'utf8');
const blocks = [...ops.matchAll(/```sql\n([\s\S]*?)```/g)].map(m => m[1]);
for (const st of blocks.join('\n').split(/;\s*\n/).map(x => x.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)) {
  const one = st.split('\n')[0].slice(0, 60);
  try { await q(st); ok('대시보드에서: ' + one, true); }
  catch (e) { ok('대시보드에서: ' + one, /no such (request|review)/.test(e.message), e.message); }   // 예시 번호라 없는 것은 괜찮음
}
console.log(`\n${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
