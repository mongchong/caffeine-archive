// 그룹: 카페를 모아 두는 폴더. 기본으로 카공·느좋이 있고, 링크로 공유할 수 있음
window.Lists = (() => {
  const LIVE = Reviews.live;
  const LS = 'caffeine-demo-lists';
  const MAX_NAME = 20;

  // 그룹 색: 기본 팔레트 10색 + 사용자가 직접 추가한 색(이 기기에 저장) + 이미 그룹에 쓰고 있는 색
  // BASE_COLORS(앞 4색)는 색 없는 예전 그룹의 기본색이라 순서 그대로 둠
  const BASE_COLORS = ['#56622b', '#c2452d', '#d9a21b', '#2e6f66'];
  const PALETTE = [...BASE_COLORS, '#d1495b', '#b5653a', '#8a5a3b', '#7a4a6e', '#8a9a5b', '#4a4440'];
  const COLOR_KEY = 'caffeine-colors';
  const HEX = /^#[0-9a-f]{6}$/;
  const customColors = () => { try { return (JSON.parse(localStorage.getItem(COLOR_KEY)) || []).filter(c => HEX.test(c)); } catch { return []; } };
  function addColor(c) {
    c = String(c).toLowerCase();
    if (!HEX.test(c)) return;
    const a = customColors().filter(x => x !== c);
    a.push(c);
    try { localStorage.setItem(COLOR_KEY, JSON.stringify(a.slice(-12))); } catch {}
  }
  function palette(lists = []) {
    return [...new Set([...PALETTE, ...customColors(), ...lists.map(l => l.color).filter(Boolean)])];
  }
  // 새 그룹에 먼저 골라 둘 색: 팔레트에서 아직 안 쓴 색, 다 썼으면 돌려 쓰기
  function nextColor(lists = []) {
    const used = new Set(lists.map(l => l.color));
    return PALETTE.find(c => !used.has(c)) || PALETTE[lists.length % PALETTE.length];
  }
  // 색을 안 고른 그룹: 하트는 분홍빛 빨강, 카공은 올리브, 느좋은 다홍, 나머지는 만든 순서대로 기본색 돌려 쓰기
  const HEART_COLOR = '#d1495b';
  function colorOf(l, i = 0) {
    if (l?.color) return l.color;
    if (l?.kind === 'heart') return HEART_COLOR;
    if (l?.kind === 'study') return BASE_COLORS[0];
    if (l?.kind === 'mood') return BASE_COLORS[1];
    return BASE_COLORS[(i + 2) % BASE_COLORS.length];
  }
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // ---------- 데모 저장소 ----------
  const demo = {
    all() {
      let a;
      try { a = JSON.parse(localStorage.getItem(LS)); } catch {}
      if (!Array.isArray(a)) {
        a = [
          { id: 'd-heart', name: '하트', kind: 'heart', share_id: null, items: [] },
          { id: 'd-study', name: '카공', kind: 'study', share_id: null, items: [] },
          { id: 'd-mood', name: '느좋', kind: 'mood', share_id: null, items: [] }
        ];
        demo.save(a);
      }
      // 예전 데모 데이터에 하트 그룹이 없으면 앞에 넣어 줌
      if (!a.some(l => l.kind === 'heart')) {
        a.unshift({ id: 'd-heart', name: '하트', kind: 'heart', share_id: null, items: [] });
        demo.save(a);
      }
      return a;
    },
    save(a) { try { localStorage.setItem(LS, JSON.stringify(a)); } catch {} },
    edit(id, f) { const a = demo.all(); const l = a.find(x => x.id === id); if (l) f(l, a); demo.save(a); return l; }
  };

  // ---------- 데이터 ----------
  let ensured = false;

  async function mine() {
    if (!LIVE) return demo.all().map((l, i) => ({ ...l, color: colorOf(l, i) }));
    const db = await Reviews.db();
    if (!ensured) {
      const { error } = await db.rpc('ensure_default_lists');
      if (!error) ensured = true;
    }
    const cols = 'id,name,kind,share_id,created_at,list_items(cafe_id,added_at)';
    let { data, error } = await db.from('lists').select('color,' + cols).order('created_at', { ascending: true });
    // lists.sql을 아직 새로 안 돌려서 color 열이 없으면 색 없이라도 불러옴
    if (error && noColorColumn(error)) {
      ({ data, error } = await db.from('lists').select(cols).order('created_at', { ascending: true }));
    }
    if (error) throw error;
    // 기본 그룹(하트·카공·느좋)이 맨 앞
    const rank = l => ({ heart: 0, study: 1, mood: 2 })[l.kind] ?? 3;
    return data
      .map(l => ({
        ...l,
        items: (l.list_items || []).sort((a, b) => b.added_at.localeCompare(a.added_at)).map(i => i.cafe_id)
      }))
      .sort((a, b) => rank(a) - rank(b))
      .map((l, i) => ({ ...l, color: colorOf(l, i) }));
  }

  const noColorColumn = e => e?.code === '42703' || e?.code === 'PGRST204' || /color/.test(e?.message || '');

  async function create(name, color) {
    name = name.trim().slice(0, MAX_NAME);
    if (!color || !HEX.test(color)) color = BASE_COLORS[2 + Math.floor(Math.random() * 2)];
    if (!LIVE) {
      const a = demo.all();
      const l = { id: 'd-' + Date.now(), name, kind: null, color, share_id: null, items: [] };
      a.push(l); demo.save(a);
      return l;
    }
    const db = await Reviews.db();
    let { data, error } = await db.from('lists').insert({ name, color }).select('id,name,kind,color,share_id').single();
    if (error && noColorColumn(error)) {
      ({ data, error } = await db.from('lists').insert({ name }).select('id,name,kind,share_id').single());
    }
    if (error) throw error;
    return { ...data, items: [] };
  }

  async function rename(id, name) {
    name = name.trim().slice(0, MAX_NAME);
    if (!LIVE) return demo.edit(id, l => { l.name = name; });
    const db = await Reviews.db();
    const { error } = await db.from('lists').update({ name }).eq('id', id);
    if (error) throw error;
  }

  async function setColor(id, color) {
    color = String(color).toLowerCase();
    if (!HEX.test(color)) return;
    if (!LIVE) return demo.edit(id, l => { l.color = color; });
    const db = await Reviews.db();
    const { error } = await db.from('lists').update({ color }).eq('id', id);
    if (error && noColorColumn(error)) throw new Error('색을 저장하려면 Supabase에서 lists.sql을 한 번 더 실행해야 해요');
    if (error) throw error;
  }

  // 그룹 지우기: 비어 있으면 바로, 카페가 담겨 있으면 물어보고. 지웠으면 true
  async function removeAsk(l) {
    const n = l.items?.length || 0;
    if (n && !confirm(`"${l.name}" 그룹을 지울까요? 담긴 카페 ${n}곳 목록도 같이 없어져요.`)) return false;
    await remove(l.id);
    Reviews.toast(`"${l.name}" 그룹을 지웠어요`);
    return true;
  }

  async function remove(id) {
    if (!LIVE) { demo.save(demo.all().filter(l => l.id !== id)); return; }
    const db = await Reviews.db();
    const { error } = await db.from('lists').delete().eq('id', id);
    if (error) throw error;
  }

  async function add(listId, cafeId) {
    if (!LIVE) return demo.edit(listId, l => { if (!l.items.includes(cafeId)) l.items.unshift(cafeId); });
    const db = await Reviews.db();
    const { error } = await db.from('list_items').insert({ list_id: listId, cafe_id: cafeId });
    if (error && error.code !== '23505') throw error;
  }

  async function drop(listId, cafeId) {
    if (!LIVE) return demo.edit(listId, l => { l.items = l.items.filter(x => x !== cafeId); });
    const db = await Reviews.db();
    const { error } = await db.from('list_items').delete().eq('list_id', listId).eq('cafe_id', cafeId);
    if (error) throw error;
  }

  async function share(id) {
    if (!LIVE) {
      let sid;
      demo.edit(id, l => { l.share_id = l.share_id || Math.random().toString(36).slice(2, 12); sid = l.share_id; });
      return sid;
    }
    const db = await Reviews.db();
    const { data, error } = await db.rpc('share_list', { p_list: id });
    if (error) throw error;
    return data;
  }

  async function unshare(id) {
    if (!LIVE) return demo.edit(id, l => { l.share_id = null; });
    const db = await Reviews.db();
    const { error } = await db.rpc('unshare_list', { p_list: id });
    if (error) throw error;
  }

  // 링크로 받은 그룹. 데모에서는 같은 브라우저 안에서만 열림
  async function shared(sid) {
    if (!LIVE) {
      const l = demo.all().find(x => x.share_id === sid);
      if (!l) return null;
      const p = Reviews.me().profile;
      return { name: l.name, kind: l.kind, color: l.color, nickname: p?.nickname || '누군가', mark: p?.mark || 1, cafes: await Cafes.byIds(l.items) };
    }
    const db = await Reviews.db();
    const { data, error } = await db.rpc('get_shared_list', { p_share: sid });
    if (error) throw error;
    return data;
  }

  // 후기의 카공·느좋 선택을 기본 그룹에 반영 (하트는 후기와 상관없음)
  // 고른 건 담고, 고치면서 뺀 건 그룹에서도 뺌. DB 트리거도 같은 일을 하지만
  // 트리거는 실패해도 조용히 넘어가서, 여기서 직접 하고 결과를 확인함. 못 하면 에러를 던짐
  async function syncFromReview(cafeId, before, after) {
    const todo = ['study', 'mood']
      .map(k => ({ k, had: before.includes(k), has: after.includes(k) }))
      .filter(t => t.has || t.had);
    if (!todo.length) return;
    const lists = await mine();
    for (const t of todo) {
      const l = lists.find(x => x.kind === t.k);
      if (!l) throw new Error(`기본 그룹(${t.k})이 없어요`);
      if (t.has) await add(l.id, cafeId);
      else await drop(l.id, cafeId);
    }
  }

  // ---------- 링크 ----------
  const linkTo = params => {
    const u = new URL(location.origin + location.pathname);
    Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
    return u.toString();
  };

  // 휴대폰이면 공유 창, 아니면 링크 복사
  // 링크 미리보기는 사이트 공통 카드라서, 무슨 카페·그룹인지는 같이 보내는 글로 알려 줌
  async function sendLink(url, title, text) {
    if (navigator.share) {
      try { await navigator.share({ title, text: text || title, url }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      Reviews.toast('링크 복사했어요');
    } catch {
      prompt('이 링크를 복사해 주세요', url);
    }
  }

  // ---------- 담기 창 ----------
  let picking = null;     // { cafe, lists, onChange }

  // 담기 창: ♥ 그룹과 직접 만든 그룹. 카공·느좋은 후기에서 고르면 자동이라 여기엔 안 나옴
  function pickerHTML() {
    const { cafe, lists, added } = picking;
    const rows = lists.filter(l => l.kind === 'heart' || !l.kind).map(l => {
      const on = l.items.includes(cafe.id);
      return `<li><button type="button" class="pick${on ? ' on' : ''}${l.kind === 'heart' ? ' heart' : ''}" data-list-act="toggle" data-id="${esc(l.id)}" aria-pressed="${on}" style="--g:${esc(l.color || '#211a15')}">
        <i class="box"></i><b>${esc(label(l))}</b><small>${l.items.length}곳</small>
      </button></li>`;
    }).join('');
    return `
      <header class="w-head">
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>${added ? '♥︎에 담았어요 · 다른 그룹에도 담을 수 있어요' : '그룹에 담기'}</small>
        <h2>${esc(cafe.name)}</h2>
      </header>
      <div class="w-body">
        <ul class="picks">${rows}</ul>
        <div class="new-list">
          <input id="new-list" maxlength="${MAX_NAME}" placeholder="+ 새 그룹 이름 (예: 성수 투어)" autocomplete="off" enterkeyhint="done">
        </div>
        <p class="w-hint">카공·느좋 그룹은 후기에서 고르면 자동으로 담겨요.</p>
        <p class="w-err" hidden></p>
      </div>
      <footer class="w-foot">${footHTML()}</footer>`;
  }

  // 아래 버튼은 하나만: 새 그룹 이름을 쓰는 중이면 "만들고 담기", 아니면 "다 됐어요"(닫기)
  const footHTML = (typing = false) => typing
    ? '<button type="button" class="w-send" data-list-act="create">만들고 담기</button>'
    : '<button type="button" class="w-send" data-act="close">다 됐어요</button>';

  // heartFirst: ♥ 버튼으로 열었을 때, 아직 ♥·직접 만든 그룹 어디에도 없으면 ♥ 그룹에 먼저 담음
  async function openPicker(cafe, onChange, { heartFirst = false } = {}) {
    let lists;
    try {
      lists = await mine();
    } catch (err) {
      console.error(err);
      return Reviews.toast('그룹을 못 불러왔어요. 잠시 뒤 다시 해 주세요');
    }
    let added = false;
    const heart = lists.find(l => l.kind === 'heart');
    const saved = lists.some(l => (l.kind === 'heart' || !l.kind) && l.items.includes(cafe.id));
    if (heartFirst && heart && !saved) {
      try {
        await add(heart.id, cafe.id);
        heart.items.unshift(cafe.id);
        added = true;
        onChange?.();
      } catch (err) {
        console.error(err);
        Reviews.toast(explain(err));
      }
    }
    picking = { cafe, lists, onChange, added };
    Reviews.show(pickerHTML(), 'picker');
  }

  // ♥︎ 버튼: 하트 그룹에 넣었다 뺐다. 돌려주는 값은 담긴 상태(true/false)
  async function toggleHeart(cafeId) {
    const lists = await mine();
    const heart = lists.find(l => l.kind === 'heart');
    if (!heart) throw new Error('no heart list');
    const on = heart.items.includes(cafeId);
    if (on) await drop(heart.id, cafeId);
    else await add(heart.id, cafeId);
    return !on;
  }

  // 그룹 이름: 하트 그룹은 ♥︎ 기호로
  // \uFE0E: 이모지 말고 글자 하트로
  const label = l => l?.kind === 'heart' ? '♥\uFE0E' : (l?.name || '');

  function repaint() {
    const scroll = $('#panel .w-body')?.scrollTop || 0;
    $('#panel').innerHTML = pickerHTML();
    $('#panel .w-body').scrollTop = scroll;
  }

  function fail(msg) {
    const e = $('#panel .w-err');
    if (!e) return Reviews.toast(msg);
    e.textContent = msg;
    e.hidden = false;
  }

  function explain(err) {
    const m = String(err?.message || err);
    if (/too many lists/.test(m)) return '그룹은 30개까지 만들 수 있어요.';
    if (/list is full/.test(m)) return '그룹 하나에 500곳까지 담을 수 있어요.';
    if (/permission|row-level|violates check/.test(m) || err?.code === '42501') return 'DB 설정이 아직이에요. Supabase에서 lists.sql을 다시 실행해 주세요.';
    return '저장하지 못했어요. 잠시 뒤 다시 해 주세요.';
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-list-act]');
    if (!b || !picking || !$('#panel').contains(b)) return;
    const { cafe, lists } = picking;

    if (b.dataset.listAct === 'toggle') {
      const l = lists.find(x => x.id === b.dataset.id);
      const on = l.items.includes(cafe.id);
      b.disabled = true;
      try {
        if (on) { await drop(l.id, cafe.id); l.items = l.items.filter(x => x !== cafe.id); }
        else { await add(l.id, cafe.id); l.items.unshift(cafe.id); }
        repaint();
        picking.onChange?.();
      } catch (err) { console.error(err); fail(explain(err)); b.disabled = false; }
    }

    if (b.dataset.listAct === 'create') {
      const name = $('#new-list').value.trim();
      if (!name) return $('#new-list').focus();
      b.disabled = true;
      try {
        const l = await create(name, nextColor(lists));
        await add(l.id, cafe.id);
        l.items = [cafe.id];
        lists.push({ ...l, color: colorOf(l, lists.length) });
        repaint();
        picking.onChange?.();
      } catch (err) { console.error(err); fail(explain(err)); b.disabled = false; }
    }
  });

  document.addEventListener('input', e => {
    if (e.target.id !== 'new-list') return;
    const typing = !!e.target.value.trim();
    const foot = $('#panel .w-foot');
    if (foot && typing !== !!foot.querySelector('[data-list-act]')) foot.innerHTML = footHTML(typing);
  });

  // 엔터(한글 조합 중이 아닐 때)도 만들고 담기
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.target.id !== 'new-list' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    $('#panel [data-list-act="create"]')?.click();
  });

  return { live: LIVE, BASE_COLORS, palette, nextColor, addColor, colorOf, setColor, label, syncFromReview, mine, create, rename, remove, removeAsk, add, drop, share, unshare, shared, linkTo, sendLink, openPicker, toggleHeart };
})();
