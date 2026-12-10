// 카페 추가 요청 · 이슈 신고 · 운영자 알림함
//   추가 요청: 이름·주소·메모 칸 + 지도 가운데 핀으로 위치 고르기(선택). 주소나 위치 중 하나는 있어야 함
//             위치를 고르면 근처 비슷한 카페를 먼저 보여 줌. 주소만 온 건 운영자가 승인할 때 위치를 정함
//   이슈 신고: 카페 화면에서 문 닫았어요 / 카페가 아니에요 / 정보가 틀려요
//   운영자: 상단 "알림"에서 기다리는 요청을 보고 승인·거부 (supabase/requests.sql)
// 카카오·네이버 장소 검색은 약관상 저장할 수 없어서 이름과 위치는 사람이 직접 넣음
// (운영자의 주소 찾기는 공공데이터 카페 주소와 OpenStreetMap 주소 검색만 씀)
window.Requests = (() => {
  const LIVE = Reviews.live;
  const LS = 'caffeine-demo-requests';
  const MAX_NAME = 30;
  const MAX_NOTE = 100;
  const MAX_ADDR = 100;
  const KINDS = { closed: '문 닫았어요', not_cafe: '카페가 아니에요', other: '정보가 틀려요' };
  const REASONS = { abuse: '욕설·비하가 있어요', ad: '광고·홍보예요', unrelated: '이 카페와 상관없어요', privacy: '개인정보가 담겼어요', other: '그 밖의 문제' };
  const LS_RR = 'caffeine-demo-review-reports';
  const LS_HIDDEN = 'caffeine-demo-hidden-reviews';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const when = t => { const d = new Date(t); return `${d.getMonth() + 1}.${d.getDate()}`; };

  // ---------- 데모 저장소 ----------
  const demo = {
    all() { try { return JSON.parse(localStorage.getItem(LS)) || []; } catch { return []; } },
    save(a) { try { localStorage.setItem(LS, JSON.stringify(a)); } catch {} },
    get(k) { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } },
    put(k, a) { try { localStorage.setItem(k, JSON.stringify(a)); } catch {} }
  };

  // ---------- 데이터 ----------
  async function send(row) {
    if (!LIVE) {
      const a = demo.all();
      const dup = row.cafe_id && a.some(r => r.status === 'pending' && r.cafe_id === row.cafe_id && r.kind === row.kind);
      if (dup) throw Object.assign(new Error('dup'), { code: '23505' });
      const c = row.cafe_id ? state.cache.get(row.cafe_id) : null;
      a.push({ ...row, id: Date.now(), status: 'pending', created_at: new Date().toISOString(),
        nickname: Reviews.me().profile?.nickname, cafe_name: c?.name, cafe_lat: c?.lat, cafe_lng: c?.lng });
      demo.save(a);
      return;
    }
    const db = await Reviews.db();
    const { error } = await db.from('cafe_requests').insert(row);
    if (error) throw error;
  }

  // 운영자인지: 실제 서비스는 profiles.is_admin, 데모는 로그인한 사람이면 (확인용)
  const isAdmin = () => !!Reviews.me().profile && (!LIVE || !!Reviews.me().profile.is_admin);

  // 카페 요청 + 신고된 후기 (후기는 kind 'review', 후기 하나에 한 줄)
  async function pending() {
    if (!LIVE) {
      const reqs = demo.all().filter(r => r.status === 'pending');
      const all = JSON.parse(localStorage.getItem('caffeine-demo-reviews') || '[]');
      const by = {};
      demo.get(LS_RR).filter(x => x.status === 'pending').forEach(x => {
        const r = all.find(v => v.id === x.review_id);
        if (!r) return;
        const g = by[x.review_id] || (by[x.review_id] = { id: x.review_id, n: 0, reasons: [], notes: [], first_at: x.created_at,
          cafe_id: r.cafe_id, cafe_name: state.cache.get(r.cafe_id)?.name, rating: r.rating, body: r.body, tags: r.tags, must_try: r.must_try,
          nickname: r.user_id === 'demo' ? Reviews.me().profile?.nickname : r.nickname });
        g.n++; g.reasons.push(x.reason); if (x.note) g.notes.push(x.note);
      });
      return [...reqs, ...Object.values(by).map(g => ({ ...g, kind: 'review', created_at: g.first_at }))];
    }
    const db = await Reviews.db();
    const [a, b] = await Promise.all([db.rpc('admin_requests'), db.rpc('admin_review_reports')]);
    if (a.error) throw a.error;
    if (b.error) console.error(b.error);   // 후기 신고 SQL을 아직 안 돌렸어도 카페 요청은 보이게
    return [...(a.data || []), ...(b.data || []).map(g => ({ ...g, kind: 'review', created_at: g.first_at }))];
  }

  async function count() {
    if (!LIVE) return pending().then(a => a.length);
    const db = await Reviews.db();
    const { data, error } = await db.rpc('pending_requests_count');
    if (error) throw error;
    return data || 0;
  }

  async function sendReviewReport(row) {
    if (!LIVE) {
      const a = demo.get(LS_RR);
      if (a.some(x => x.status === 'pending' && x.review_id === row.review_id)) throw Object.assign(new Error('dup'), { code: '23505' });
      a.push({ ...row, status: 'pending', created_at: new Date().toISOString() });
      demo.put(LS_RR, a);
      return;
    }
    const db = await Reviews.db();
    const { error } = await db.from('review_reports').insert(row);
    if (error) throw error;
  }

  async function decideReview(id, hide) {
    if (!LIVE) {
      if (hide) demo.put(LS_HIDDEN, [...new Set([...demo.get(LS_HIDDEN), id])]);
      demo.put(LS_RR, demo.get(LS_RR).map(x => x.review_id === id && x.status === 'pending' ? { ...x, status: hide ? 'hidden' : 'kept' } : x));
      return;
    }
    const db = await Reviews.db();
    const { error } = await db.rpc('decide_review', { p_review: id, p_hide: hide });
    if (error) throw error;
  }

  async function decide(id, ok, at) {
    if (!LIVE) {
      const a = demo.all();
      const r = a.find(x => x.id === id);
      if (r) { r.status = ok ? 'approved' : 'rejected'; demo.save(a); }
      return;
    }
    const db = await Reviews.db();
    const { error } = await db.rpc('decide_request', { p_id: id, p_ok: ok, ...(at ? { p_lat: at.lat, p_lng: at.lng } : {}) });
    if (error) throw error;
  }

  function explain(err) {
    const m = String(err?.message || err);
    if (/own review/.test(m)) return '내 후기는 신고할 수 없어요. 고치거나 지워 주세요.';
    if (/too many requests/.test(m)) return '기다리는 요청이 많아요. 운영자가 확인한 뒤에 다시 보내 주세요.';
    if (err?.code === '23505') return '이미 같은 신고를 보냈어요. 운영자가 확인할 때까지 기다려 주세요.';
    if (/need location/.test(m)) return '위치를 먼저 정해 주세요.';
    if (/out of range|lat|lng/.test(m)) return '서울 안의 위치만 요청할 수 있어요.';
    if (/address|shape|check/.test(m)) return '이름과, 주소나 위치 중 하나를 넣어 주세요.';
    if (/cafe_requests|review_reports|schema cache|42P01/.test(m + err?.code)) return 'DB 설정이 아직이에요. Supabase에서 requests.sql을 실행해 주세요.';
    return '보내지 못했어요. 잠시 뒤 다시 해 주세요.';
  }

  // ---------- 추가 요청 ----------
  let picking = null;   // { admin: 요청 }이면 운영자가 승인할 위치 고르기
  let picked = null;    // { name, address, note, lat, lng, near: [] }

  function openAdd(name = '') {
    Reviews.member({}, () => {
      picked = { name: String(name).trim().slice(0, MAX_NAME), address: '', note: '', lat: null, lng: null, near: [] };
      showAddForm();
    });
  }

  function startPick(opts = {}) {
    Reviews.close();
    window.closeCafe?.(false);
    picking = opts;
    if (opts.at) map.setView([opts.at.lat, opts.at.lng], 18);
    else if (map.getZoom() < 17) map.setZoom(17, { animate: false });
    document.body.dataset.picking = '1';
    const ui = document.createElement('div');
    ui.id = 'pick-ui';
    const a = opts.admin;
    // 운영자는 주소 칸으로 자리를 찾아 핀을 옮겨 놓고, 맞는지 보고 승인
    const what = a ? `<b>${esc(a.name)}</b> 자리에 <b>가운데 핀</b>을 맞춰 주세요
        <span class="pick-find"><input type="search" id="pick-addr" value="${esc(a.address || '')}" placeholder="도로명 주소" maxlength="${MAX_ADDR}" enterkeyhint="search" autocomplete="off"><button type="button" data-pick="find">찾기</button></span>
        <small id="pick-found" aria-live="polite"></small>`
      : '지도를 움직여서 <b>가운데 핀</b>을 카페 자리에 맞춰 주세요';
    ui.innerHTML = `
      <div class="pick-pin" aria-hidden="true"><i></i></div>
      <div class="pick-bar" role="dialog" aria-label="카페 위치 고르기">
        <p>${what}</p>
        <div><button type="button" data-pick="cancel">${a ? '알림으로' : '돌아가기'}</button><button type="button" class="pick-ok" data-pick="ok">${a ? '여기로 승인' : '여기예요'}</button></div>
      </div>`;
    document.body.appendChild(ui);
    placePin();
    if (a && !opts.at && a.address) findPlace();
  }

  // 핀을 화면 가운데가 아니라 지도 가운데에 (위에 머리말이 있어서 둘이 다름. 고른 자리 = map.getCenter())
  function placePin() {
    const pin = $('.pick-pin');
    if (!pin) return;
    const r = map.getContainer().getBoundingClientRect();
    pin.style.left = `${r.left + r.width / 2}px`;
    pin.style.top = `${r.top + r.height / 2}px`;
  }
  addEventListener('resize', () => { if (picking) placePin(); });

  // ---------- 주소로 자리 찾기 (운영자) ----------
  // 1) 같은 도로명·건물번호의 카페(공공데이터) 2) OpenStreetMap 주소 검색에서 건물까지 맞은 것
  // 3) 같은 길 앞뒤 번호 카페 사이로 짐작 4) OSM에서 길까지만. 카카오·네이버 결과는 저장 금지라 안 씀
  const OSM = 'https://nominatim.openstreetmap.org/search';
  function parseAddr(text) {
    const t = String(text).replace(/\s+/g, ' ').trim();
    const m = t.match(/(\S+(?:로|길))\s?(\d+)(?:-(\d+))?/);
    if (!m) return null;
    const gu = (t.match(/(\S+구)\s/) || [])[1] || '';
    return { road: m[1], main: +m[2], sub: m[3] ? +m[3] : null, num: m[3] ? `${m[2]}-${m[3]}` : m[2], gu };
  }
  // 카페 주소에서 그 길의 건물번호
  function numOn(address, road) {
    const m = String(address).match(new RegExp('(?:^|\\s)' + road.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' (\\d+)(?:-(\\d+))?'));
    return m ? { main: +m[1], sub: m[2] ? +m[2] : null } : null;
  }
  async function fromCafes(p) {
    let rows = [];
    try { rows = await Cafes.byAddress(`${p.gu ? p.gu + ' ' : ' '}${p.road} `); } catch (e) { console.error(e); }
    const on = rows.map(c => ({ c, n: numOn(c.address, p.road) })).filter(x => x.n);
    const same = on.find(x => x.n.main === p.main && x.n.sub === p.sub) || on.find(x => x.n.main === p.main);
    if (same) return { exact: { at: same.c, how: `같은 건물에 있는 카페(${same.c.name}) 자리예요` } };
    // 도로명 건물번호는 길을 따라 대략 10m마다 하나, 홀짝이 길의 양쪽
    const side = on.filter(x => x.n.main % 2 === p.main % 2);
    const pool = side.length ? side : on;
    const lo = pool.filter(x => x.n.main < p.main).sort((a, b) => b.n.main - a.n.main)[0];
    const hi = pool.filter(x => x.n.main > p.main).sort((a, b) => a.n.main - b.n.main)[0];
    if (lo && hi && hi.n.main - lo.n.main <= 80) {
      const k = (p.main - lo.n.main) / (hi.n.main - lo.n.main);
      return { near: { at: { lat: lo.c.lat + (hi.c.lat - lo.c.lat) * k, lng: lo.c.lng + (hi.c.lng - lo.c.lng) * k },
        how: `같은 길 ${lo.n.main}번·${hi.n.main}번 카페 사이로 짐작한 자리예요`, zoom: 18 } };
    }
    const one = [lo, hi].filter(x => x && Math.abs(x.n.main - p.main) <= 20).sort((a, b) => Math.abs(a.n.main - p.main) - Math.abs(b.n.main - p.main))[0];
    if (one) return { near: { at: one.c, how: `같은 길 ${one.n.main}번 카페 근처예요. 몇 집 떨어져 있을 수 있어요`, zoom: 18 } };
    return {};
  }
  async function fromOsm(text, p) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const q = new URLSearchParams({ q: text, format: 'jsonv2', countrycodes: 'kr', addressdetails: '1', limit: '5', 'accept-language': 'ko' });
      const rows = await fetch(`${OSM}?${q}`, { signal: ctl.signal }).then(r => r.ok ? r.json() : []);
      const ok = r => +r.lat && +r.lon && Math.abs(+r.lat - 37.55) < 0.6 && Math.abs(+r.lon - 126.99) < 0.7;   // 서울 근처만
      const at = r => ({ lat: +r.lat, lng: +r.lon });
      const house = p && rows.find(r => ok(r) && r.address?.road === p.road && String(r.address?.house_number || '').split(/[;,]/).includes(p.num));
      if (house) return { exact: { at: at(house), how: '지도 검색(OpenStreetMap)으로 찾은 건물이에요' } };
      const road = rows.find(r => ok(r) && (!p || r.address?.road === p.road || r.name === p.road));
      if (road) return { near: { at: at(road), how: '길까지만 찾았어요. 핀을 건물에 맞춰 주세요', zoom: 17 } };
      return {};
    } catch (e) { if (e.name !== 'AbortError') console.error(e); return {}; }
    finally { clearTimeout(timer); }
  }
  let findSeq = 0;
  async function findPlace() {
    const input = $('#pick-addr'), out = $('#pick-found');
    if (!input || !out) return;
    const text = input.value.trim();
    if (!text) { out.textContent = '주소를 적어 주세요'; return; }
    const seq = ++findSeq;
    out.textContent = '찾는 중이에요…';
    const p = parseAddr(text);
    const [db, osm] = await Promise.all([p ? fromCafes(p) : {}, fromOsm(text, p)]);
    if (seq !== findSeq || !$('#pick-found')) return;
    const got = db.exact || osm.exact || db.near || osm.near;
    if (!got) {
      out.textContent = p ? '주소로 자리를 못 찾았어요. 지도에서 직접 골라 주세요' : '도로명 주소(예: 동교로 146)로 적어 주세요. 못 찾으면 지도에서 직접 골라 주세요';
      return;
    }
    // 줌 애니메이션 중에 옮기면 Leaflet이 무시해서, 끝난 뒤에
    const go = () => map.setView([got.at.lat, got.at.lng], got.zoom || 18);
    if (map._animatingZoom) map.once('zoomend', go); else go();
    out.textContent = got.how;
  }

  function endPick() {
    $('#pick-ui')?.remove();
    delete document.body.dataset.picking;
    const was = picking;
    picking = null;
    return was;
  }

  function cancelPick() {
    const was = endPick();
    if (was?.admin) return openInbox();
    if (picked) showAddForm();
  }

  // 고른 자리 50m 안의 카페 (혹시 이미 있는 카페인지)
  async function nearby(lat, lng) {
    const dy = 0.00045, dx = 0.00057;   // 약 50m
    try {
      const rows = await Cafes.inBox({ s: lat - dy, n: lat + dy, w: lng - dx, e: lng + dx }, 20);
      remember(rows);
      return rows.filter(c => map.distance([lat, lng], [c.lat, c.lng]) <= 50).slice(0, 5);
    } catch (e) { console.error(e); return []; }
  }

  async function confirmPick() {
    const c = map.getCenter();
    const at = { lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) };
    const was = endPick();
    if (was?.admin) return approveAt(was.admin, at);
    if (!picked) return;
    Object.assign(picked, at, { near: await nearby(at.lat, at.lng) });
    showAddForm();
  }

  // 지금 칸에 적힌 걸 picked에 (위치 고르러 갔다 와도 그대로 남게)
  function keepFields() {
    if (!picked) return;
    picked.name = $('#req-name')?.value ?? picked.name;
    picked.address = $('#req-addr')?.value ?? picked.address;
    picked.note = $('#req-note')?.value ?? picked.note;
  }

  function addFormHTML() {
    const p = picked;
    const near = p.near.length ? `
      <div class="req-near">
        <p>고른 자리 근처에 이런 카페가 있어요. 혹시 이 중에 있나요?</p>
        ${p.near.map(c => `<button type="button" class="req-near-c" data-req-open="${esc(c.id)}">${esc(c.name)} ›</button>`).join('')}
      </div>` : '';
    const where = p.lat != null
      ? `<p class="req-where">골랐어요 <button type="button" data-req="pick">다시 고르기</button> <button type="button" data-req="unpick">빼기</button></p>`
      : `<button type="button" class="req-pick" data-req="pick">지도에서 고르기</button>`;
    return `
      <header class="w-head">
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>카페 추가 요청</small>
        <h2>지도에 없는 카페</h2>
      </header>
      <div class="w-body">
        <label class="req-f"><span class="w-label">카페 이름 <small class="req">필수</small></span>
          <input id="req-name" maxlength="${MAX_NAME}" value="${esc(p.name)}" placeholder="간판에 적힌 이름" autocomplete="off"></label>
        <label class="req-f"><span class="w-label">주소 <small>주소나 지도 위치 중 하나는 꼭</small></span>
          <input id="req-addr" maxlength="${MAX_ADDR}" value="${esc(p.address)}" placeholder="예: 서울 마포구 와우산로 21 2층" autocomplete="off"></label>
        <div class="req-f"><span class="w-label">지도 위치 <small>알면 더 빨리 올라가요</small></span>
          ${where}</div>
        ${near}
        <label class="req-f"><span class="w-label">메모 <small>안 써도 돼요</small></span>
          <input id="req-note" maxlength="${MAX_NOTE}" value="${esc(p.note)}" placeholder="예: 골목 안쪽이에요, 간판이 작아요" autocomplete="off"></label>
        <p class="w-hint">운영자가 확인하면 지도에 올라가요.</p>
      </div>
      <footer class="w-foot">
        <p class="w-err" hidden></p>
        <button type="button" class="w-send" data-req="send-add">보내기</button>
      </footer>`;
  }

  function showAddForm() {
    Reviews.show(addFormHTML(), 'req-add');
    if (!picked.name) $('#req-name')?.focus();
  }

  // 운영자: 주소만 온 요청은 지도에서 위치를 정해서 승인 (위치가 있는 것도 옮겨서 승인 가능)
  async function approveAt(r, at) {
    try {
      await decide(r.id, true, at);
      inbox = inbox.filter(x => x !== r);
      Reviews.toast('승인했어요. 지도에 올라갔어요');
      refreshBell();
      refreshView();
    } catch (er) {
      console.error(er);
      Reviews.toast(explain(er));
    }
    lookMarker?.remove();
  }

  // ---------- 이슈 신고 ----------
  let reporting = null;   // { cafe, kind }

  function openReport(cafe) {
    Reviews.member({ cafe: cafe.id }, () => {
      reporting = { cafe, kind: null };
      Reviews.show(reportHTML(), 'req-report');
    });
  }

  function reportHTML() {
    const { cafe, kind } = reporting;
    return `
      <header class="w-head">
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>이슈 신고하기</small>
        <h2>${esc(cafe.name)}</h2>
      </header>
      <div class="w-body">
        <div class="w-q"><span class="w-label">무엇이 달라요?</span>
          <div class="w-opts">${Object.entries(KINDS).map(([k, label]) =>
            `<button type="button" class="opt${kind === k ? ' on' : ''}" aria-pressed="${kind === k}" data-req-kind="${k}">${esc(label)}</button>`).join('')}</div>
        </div>
        <label class="req-f"><span class="w-label">메모 <small>${kind === 'other' ? '무엇이 틀린지 알려 주세요' : '안 써도 돼요'}</small></span>
          <input id="req-note" maxlength="${MAX_NOTE}" placeholder="${kind === 'other' ? '예: 이름이 바뀌었어요' : '예: 11월에 문 닫았어요'}" autocomplete="off"></label>
        <p class="w-hint">운영자가 확인하고 지도에서 고쳐요. 누가 보냈는지는 운영자만 알아요.</p>
      </div>
      <footer class="w-foot">
        <p class="w-err" hidden></p>
        <button type="button" class="w-send" data-req="send-report"${kind ? '' : ' disabled'}>${kind ? '보내기' : '무엇이 다른지 골라 주세요'}</button>
      </footer>`;
  }

  // ---------- 후기 신고 ----------
  let rvReport = null;   // { id, who, reason }

  function openReviewReport(id, who) {
    Reviews.member({ cafe: state.open }, () => {
      rvReport = { id: Number(id), who, reason: null };
      Reviews.show(reviewReportHTML(), 'req-rv');
    });
  }

  function reviewReportHTML() {
    const { who, reason } = rvReport;
    return `
      <header class="w-head">
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>후기 신고하기</small>
        <h2>${esc(who || '탈퇴한 사람')}님의 후기</h2>
      </header>
      <div class="w-body">
        <div class="w-q"><span class="w-label">어떤 문제가 있나요?</span>
          <div class="w-opts">${Object.entries(REASONS).map(([k, label]) =>
            `<button type="button" class="opt${reason === k ? ' on' : ''}" aria-pressed="${reason === k}" data-rv-reason="${k}">${esc(label)}</button>`).join('')}</div>
        </div>
        <label class="req-f"><span class="w-label">메모 <small>${reason === 'other' ? '무엇이 문제인지 알려 주세요' : '안 써도 돼요'}</small></span>
          <input id="req-note" maxlength="${MAX_NOTE}" placeholder="예: 다른 카페 이야기예요" autocomplete="off"></label>
        <p class="w-hint">운영자가 보고 숨길지 정해요. 신고한 사람은 운영자에게도 알려지지 않아요.
          단순히 생각이 다른 후기는 숨기지 않아요.</p>
      </div>
      <footer class="w-foot">
        <p class="w-err" hidden></p>
        <button type="button" class="w-send" data-req="send-rv"${reason ? '' : ' disabled'}>${reason ? '보내기' : '어떤 문제인지 골라 주세요'}</button>
      </footer>`;
  }

  // ---------- 운영자 알림 ----------
  async function refreshBell() {
    const b = $('#bell');
    if (!b) return;
    if (!isAdmin()) { b.hidden = true; return; }
    b.hidden = false;
    let n = 0;
    try { n = await count(); } catch (e) { console.error(e); }
    b.innerHTML = `알림${n ? `<b>${n > 99 ? '99+' : n}</b>` : ''}`;
    b.setAttribute('aria-label', n ? `운영자 알림 ${n}개` : '운영자 알림');
  }

  let inbox = [];
  async function openInbox() {
    if (!isAdmin()) return;
    try { inbox = await pending(); } catch (e) {
      console.error(e);
      return Reviews.toast(/not admin/.test(e?.message) ? '운영자 계정만 볼 수 있어요' : explain(e));
    }
    Reviews.show(inboxHTML(), 'req-inbox');
  }

  function reviewItemHTML(r) {
    const tally = {};
    (r.reasons || []).forEach(k => { tally[k] = (tally[k] || 0) + 1; });
    const reasons = Object.entries(tally).map(([k, n]) => `${esc(REASONS[k] || k)}${n > 1 ? ` ${n}` : ''}`).join(' · ');
    const content = [
      r.body && `<p class="inb-quote">${esc(r.body)}</p>`,
      r.must_try && `<p class="inb-note">이거 드세요: ${esc(r.must_try)}</p>`,
      r.tags?.length && `<p class="inb-note">${r.tags.map(t => '#' + esc(t)).join(' ')}</p>`
    ].filter(Boolean).join('') || '<p class="inb-note">글 없이 별점·선택만 있어요</p>';
    return `<li class="inb">
      <div class="inb-top"><i class="inb-k review">후기 신고 ${r.n}</i><small>${when(r.created_at)}</small></div>
      <b class="inb-name">${esc(r.cafe_name || r.cafe_id)} · ${esc(r.nickname || '탈퇴한 사람')} <span class="rv-stars">${'★'.repeat(r.rating || 0)}</span></b>
      ${content}
      <p class="inb-why">${reasons}</p>
      ${(r.notes || []).map(n => `<p class="inb-note">“${esc(n)}”</p>`).join('')}
      <div class="inb-act">
        <button type="button" data-inb="cafe" data-id="${esc(r.id)}" data-k="review">카페 보기</button>
        <button type="button" class="ok" data-inb="ok" data-id="${esc(r.id)}" data-k="review">숨기기</button>
        <button type="button" class="no" data-inb="no" data-id="${esc(r.id)}" data-k="review">그대로 두기</button>
      </div></li>`;
  }

  function itemHTML(r) {
    if (r.kind === 'review') return reviewItemHTML(r);
    // 보낸 사람이 없는 건 공공데이터를 다시 넣을 때 자동으로 올라온 것 (supabase/import.sql)
    const who = `<small>${r.auto ? '공공데이터 다시 넣기' : esc(r.nickname || '탈퇴한 사람')} · ${when(r.created_at)}</small>`;
    const note = r.note ? `<p class="inb-note">${esc(r.note)}</p>` : '';
    // 주소만 온 요청은 위치가 없어서, 카카오맵에서 주소를 찾아 보고 지도에서 자리를 정해 승인
    if (r.kind === 'add') return `<li class="inb">
      <div class="inb-top"><i class="inb-k add">추가 요청</i>${who}</div>
      <b class="inb-name">${esc(r.name)}</b>
      ${r.address ? `<p class="inb-addr">${esc(r.address)}</p>` : ''}${note}
      <div class="inb-act">
        ${r.lat != null ? `<button type="button" data-inb="look" data-id="${r.id}">지도에서 보기</button>
        <button type="button" class="ok" data-inb="ok" data-id="${r.id}">승인</button>`
        : `<a class="inb-link" href="https://map.kakao.com/?q=${encodeURIComponent(r.address || r.name)}" target="_blank" rel="noopener">주소 찾아보기</a>
        <button type="button" class="ok" data-inb="place" data-id="${r.id}">위치 정해 승인</button>`}
        <button type="button" class="no" data-inb="no" data-id="${r.id}">거부</button>
      </div></li>`;
    const hides = r.kind !== 'other';
    return `<li class="inb">
      <div class="inb-top"><i class="inb-k ${esc(r.kind)}">${r.auto ? '문 닫았을 수도' : esc(KINDS[r.kind] || r.kind)}</i>${who}</div>
      <b class="inb-name">${esc(r.cafe_name || r.cafe_id)}</b>${note}
      <div class="inb-act">
        <button type="button" data-inb="cafe" data-id="${r.id}">카페 보기</button>
        <button type="button" class="ok" data-inb="ok" data-id="${r.id}">${hides ? '승인 (숨기기)' : '확인했어요'}</button>
        <button type="button" class="no" data-inb="no" data-id="${r.id}">${r.auto ? '아직 열어요' : '거부'}</button>
      </div></li>`;
  }

  function inboxHTML() {
    return `
      <header class="w-head">
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>운영자</small>
        <h2>알림 ${inbox.length ? inbox.length + '개' : ''}</h2>
      </header>
      <div class="w-body">
        ${inbox.length ? `<ul class="inb-list">${inbox.map(itemHTML).join('')}</ul>`
          : '<p class="w-hint">기다리는 요청이 없어요.</p>'}
        ${LIVE ? '' : '<p class="w-demo">데모 모드라 승인해도 지도엔 반영되지 않아요.</p>'}
      </div>`;
  }

  // 추가 요청 위치를 지도에 잠깐 표시
  let lookMarker = null;
  function look(lat, lng) {
    Reviews.close();
    lookMarker?.remove();
    lookMarker = L.marker([lat, lng], {
      icon: L.divIcon({ className: 'req-look', iconSize: null, html: '<b>요청한 자리</b>' }), interactive: false, zIndexOffset: 3000
    }).addTo(map);
    panAbove([lat, lng], 18);
    Reviews.toast('다 봤으면 상단 알림을 다시 눌러 주세요');
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', async e => {
    const add = e.target.closest('[data-req-add]');
    if (add) return openAdd(add.dataset.name || '');

    const rr = e.target.closest('[data-rv-report]');
    if (rr) return openReviewReport(rr.dataset.rvReport, rr.dataset.who);

    const pk = e.target.closest('[data-pick]');
    if (pk) {
      if (pk.dataset.pick === 'find') return findPlace();
      return pk.dataset.pick === 'ok' ? confirmPick() : cancelPick();
    }

    const p = $('#panel');
    if (!p.contains(e.target)) return;

    const op = e.target.closest('[data-req-open]');
    if (op) { Reviews.close(); return openCafe(op.dataset.reqOpen); }

    const kb = e.target.closest('[data-req-kind]');
    if (kb && reporting) {
      const note = $('#req-note')?.value || '';
      reporting.kind = kb.dataset.reqKind;
      p.innerHTML = reportHTML();
      $('#req-note').value = note;
      return;
    }

    const rsn = e.target.closest('[data-rv-reason]');
    if (rsn && rvReport) {
      const note = $('#req-note')?.value || '';
      rvReport.reason = rsn.dataset.rvReason;
      p.innerHTML = reviewReportHTML();
      $('#req-note').value = note;
      return;
    }

    const rb = e.target.closest('[data-req]');
    if (rb) {
      const act = rb.dataset.req;
      const err = p.querySelector('.w-err');
      const fail = m => { if (err) { err.textContent = m; err.hidden = false; } else Reviews.toast(m); };
      if (act === 'pick') {
        keepFields();
        return startPick(picked.lat != null ? { at: picked } : {});
      }
      if (act === 'unpick') {
        keepFields();
        Object.assign(picked, { lat: null, lng: null, near: [] });
        return showAddForm();
      }
      if (act === 'send-add') {
        keepFields();
        const name = picked.name.trim(), address = picked.address.trim();
        if (!name) { $('#req-name').focus(); return fail('카페 이름을 적어 주세요.'); }
        if (!address && picked.lat == null) { $('#req-addr').focus(); return fail('주소를 적거나 지도에서 위치를 골라 주세요.'); }
        rb.disabled = true;
        try {
          await send({ kind: 'add', name, address: address || null, lat: picked.lat, lng: picked.lng, note: picked.note.trim() || null });
          picked = null;
          Reviews.close();
          Reviews.toast('보냈어요. 운영자가 확인하면 지도에 올라가요');
          refreshBell();
        } catch (er) { console.error(er); rb.disabled = false; fail(explain(er)); }
        return;
      }
      if (act === 'send-rv' && rvReport?.reason) {
        const note = $('#req-note').value.trim();
        if (rvReport.reason === 'other' && !note) { $('#req-note').focus(); return fail('무엇이 문제인지 메모로 알려 주세요.'); }
        rb.disabled = true;
        try {
          await sendReviewReport({ review_id: rvReport.id, reason: rvReport.reason, note: note || null });
          Reviews.close();
          Reviews.toast('알려 줘서 고마워요. 운영자가 확인할게요');
          refreshBell();
        } catch (er) { console.error(er); rb.disabled = false; fail(explain(er)); }
        return;
      }
      if (act === 'send-report' && reporting?.kind) {
        const note = $('#req-note').value.trim();
        if (reporting.kind === 'other' && !note) { $('#req-note').focus(); return fail('무엇이 틀린지 메모로 알려 주세요.'); }
        rb.disabled = true;
        try {
          await send({ kind: reporting.kind, cafe_id: reporting.cafe.id, note: note || null });
          Reviews.close();
          Reviews.toast('알려 줘서 고마워요. 운영자가 확인할게요');
          refreshBell();
        } catch (er) { console.error(er); rb.disabled = false; fail(explain(er)); }
        return;
      }
    }

    const ib = e.target.closest('[data-inb]');
    if (ib) {
      const isRv = ib.dataset.k === 'review';
      const r = inbox.find(x => String(x.id) === ib.dataset.id && (x.kind === 'review') === isRv);
      if (!r) return;
      const act = ib.dataset.inb;
      if (act === 'look') return look(r.lat, r.lng);
      if (act === 'place') return startPick({ admin: r, at: r.lat != null ? r : null });
      if (act === 'cafe') { Reviews.close(); return openCafe(r.cafe_id); }
      const ok = act === 'ok';
      if (isRv) {
        if (ok && !confirm('이 후기를 숨길까요? 카페 화면과 별점 통계에서 빠져요.')) return;
        ib.disabled = true;
        try {
          await decideReview(r.id, ok);
          inbox = inbox.filter(x => x !== r);
          p.innerHTML = inboxHTML();
          Reviews.toast(ok ? '후기를 숨겼어요' : '그대로 두었어요');
          refreshBell();
          if (ok) refreshView();
        } catch (er) {
          console.error(er);
          ib.disabled = false;
          Reviews.toast('처리하지 못했어요. 잠시 뒤 다시 해 주세요');
        }
        return;
      }
      const what = r.kind === 'add' ? `"${r.name}"을(를) 지도에 올릴까요?`
        : r.kind === 'other' ? '확인했다고 표시할까요? (지도는 그대로예요)'
        : `"${r.cafe_name || ''}"을(를) 지도에서 숨길까요?`;
      if (ok && !confirm(what)) return;
      ib.disabled = true;
      try {
        await decide(r.id, ok);
        inbox = inbox.filter(x => x !== r);
        p.innerHTML = inboxHTML();
        Reviews.toast(ok ? (r.kind === 'add' ? '지도에 올렸어요' : r.kind === 'other' ? '확인했어요' : '숨겼어요') : '거부했어요');
        lookMarker?.remove();
        refreshBell();
        if (ok && LIVE) {
          if (r.cafe_id && state.open === r.cafe_id) closeCafe();
          if (r.cafe_id) state.cache.delete(r.cafe_id);
          refreshView();
        }
      } catch (er) {
        console.error(er);
        ib.disabled = false;
        Reviews.toast('처리하지 못했어요. 잠시 뒤 다시 해 주세요');
      }
    }
  });

  // 메모·이름 칸에서 엔터는 보내기 대신 키보드만 닫음 (한글 조합 중 실수 방지)
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'pick-addr' && !e.isComposing) { e.preventDefault(); e.target.blur(); return findPlace(); }
    if (e.key === 'Enter' && ['req-name', 'req-addr', 'req-note'].includes(e.target.id)) { e.preventDefault(); e.target.blur(); }
  });

  return { openAdd, openReport, openInbox, refreshBell, isAdmin };
})();
