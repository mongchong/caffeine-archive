// 카페와 역 데이터. Supabase가 연결돼 있으면 cafes_public 뷰에서, 아니면 data/cafes.json(데모)에서 읽음
window.Cafes = (() => {
  const LIVE = Reviews.live;
  const COLS = 'id,name,lat,lng,address,station_id,walk,review_count,avg_rating,types,admin_types';

  // ---------- 데모 ----------
  let demo = null;
  let demoStats = {};

  async function demoData() {
    if (!demo) {
      const d = await fetch('data/cafes.json').then(r => r.json());
      demo = {
        stations: d.stations || [],
        cafes: (d.cafes || []).map(c => ({
          ...c,
          station_id: c.station,
          types: c.type || [],
          admin_types: c.type || []
        }))
      };
      await reload();
    }
    return demo;
  }

  const withStats = c => ({
    ...c,
    review_count: demoStats[c.id]?.n || 0,
    avg_rating: demoStats[c.id] ? Math.round(demoStats[c.id].avg * 10) / 10 : null
  });

  // 후기를 쓰고 나면 다시 계산 (Supabase는 뷰가 알아서 계산)
  async function reload() {
    if (!LIVE) demoStats = await Reviews.stats().catch(() => ({}));
  }

  // ---------- 공통 ----------
  // 쿼리 빌더는 await 하는 순간 실행되니까 db만 기다리고 빌더는 그대로 돌려줌
  const view = db => db.from('cafes_public').select(COLS);
  const dbc = () => Reviews.db();

  async function run(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function stations() {
    if (!LIVE) return (await demoData()).stations;
    const db = await Reviews.db();
    return run(db.from('stations').select('id,name,lines,lat,lng').limit(2000));
  }

  // 카공이나 느좋이 붙은 카페 전부 (지도에 늘 보이는 핀)
  async function classified() {
    if (!LIVE) return (await demoData()).cafes.filter(c => c.types.length).map(withStats);
    return run(view(await dbc()).neq('types', '{}').limit(3000));
  }

  // 지도 화면 안의 카페
  async function inBox(b, limit = 1200) {
    if (!LIVE) {
      return (await demoData()).cafes
        .filter(c => c.lat >= b.s && c.lat <= b.n && c.lng >= b.w && c.lng <= b.e)
        .map(withStats);
    }
    return run(view(await dbc())
      .gte('lat', b.s).lte('lat', b.n).gte('lng', b.w).lte('lng', b.e)
      .limit(limit));
  }

  async function atStation(id) {
    if (!LIVE) return (await demoData()).cafes.filter(c => c.station_id === id).map(withStats);
    return run(view(await dbc()).eq('station_id', id).order('walk', { ascending: true }).limit(500));
  }

  // 이름이나 주소에 글자가 들어간 카페. 이름으로 찾은 걸 앞에, 주소로만 찾은 걸 뒤에 (각각 최대 40곳)
  async function search(text) {
    const t = text.trim();
    if (t.length < 2) return [];
    if (!LIVE) {
      const all = (await demoData()).cafes;
      const lo = t.toLowerCase();
      const byName = all.filter(c => c.name.toLowerCase().includes(lo));
      const byAddr = all.filter(c => !byName.includes(c) && (c.address || '').toLowerCase().includes(lo));
      return [...byName, ...byAddr].map(withStats);
    }
    const pat = '%' + t.replace(/[%_\\]/g, ch => '\\' + ch) + '%';
    const db = await dbc();
    const [byName, byAddr] = await Promise.all([
      run(view(db).ilike('name', pat).order('review_count', { ascending: false }).limit(40)),
      run(view(db).ilike('address', pat).order('review_count', { ascending: false }).limit(40))
    ]);
    const seen = new Set(byName.map(c => c.id));
    return [...byName, ...byAddr.filter(c => !seen.has(c.id))];
  }

  // 주소에 글자가 들어간 카페 (geocode.js가 같은 길 카페로 자리를 찾을 때)
  async function byAddress(text, limit = 300) {
    if (!LIVE) return (await demoData()).cafes.filter(c => (c.address || '').includes(text)).map(withStats);
    const pat = '%' + text.replace(/[%_\\]/g, ch => '\\' + ch) + '%';
    return run(view(await dbc()).ilike('address', pat).limit(limit));
  }

  async function byId(id) {
    if (!LIVE) {
      const c = (await demoData()).cafes.find(x => x.id === id);
      return c ? withStats(c) : null;
    }
    const rows = await run(view(await dbc()).eq('id', id).limit(1));
    return rows[0] || null;
  }

  async function byIds(ids) {
    if (!ids.length) return [];
    if (!LIVE) {
      const all = (await demoData()).cafes;
      return ids.map(id => all.find(c => c.id === id)).filter(Boolean).map(withStats);
    }
    const out = [];
    for (let i = 0; i < ids.length; i += 150) {
      out.push(...await run(view(await dbc()).in('id', ids.slice(i, i + 150))));
    }
    const order = new Map(ids.map((id, i) => [id, i]));
    return out.sort((a, b) => order.get(a.id) - order.get(b.id));
  }

  // ---------- 운영자 ----------
  async function setTypes(id, types) {
    const db = await Reviews.db();
    const { error } = await db.rpc('set_cafe_types', { p_cafe: id, p_types: types });
    if (error) throw error;
  }

  async function setHidden(id, hidden) {
    const db = await Reviews.db();
    const { error } = await db.rpc('set_cafe_hidden', { p_cafe: id, p_hidden: hidden });
    if (error) throw error;
  }

  return { live: LIVE, reload, stations, classified, inBox, atStation, search, byAddress, byId, byIds, setTypes, setHidden };
})();
