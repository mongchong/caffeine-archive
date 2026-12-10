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
  for (const f of ['schema.sql', 'cafes.sql', 'lists.sql', 'requests.sql']) {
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
