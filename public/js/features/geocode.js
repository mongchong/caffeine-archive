// 도로명 주소 → 지도 자리. 카페 추가 요청(사용자)과 운영자 승인에서 같이 씀
//   1) 같은 도로명·건물번호의 카페(공공데이터)  2) OpenStreetMap 주소 검색(Nominatim)에서 건물까지 맞은 것
//   3) 같은 길 앞뒤 번호 카페 사이로 짐작  4) OSM에서 길까지만
//   sure: 1·2처럼 건물까지 맞았는지. 3·4는 사람이 핀을 맞춰야 함
// 카카오·네이버 주소 검색은 결과 저장 금지(약관)라 안 씀.
// Nominatim 이용 규칙: 초당 1번까지, 자동완성 금지 → 칸을 다 적고 나서만 찾고, 같은 주소는 기억해 둠
window.Geocode = (() => {
  const OSM = 'https://nominatim.openstreetmap.org/search';
  const memo = new Map();
  let lastOsm = 0;

  // "서울 마포구 동교로29길 50-1 2층" → { road: '동교로29길', main: 50, sub: 1, num: '50-1', gu: '마포구', text: '서울 마포구 동교로29길 50-1' }
  function parse(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const m = t.match(/(\S+(?:로|길))\s?(\d+)(?:-(\d+))?/);
    if (!m) return null;
    const gu = (t.match(/(\S+구)\s/) || [])[1] || '';
    return { road: m[1], main: +m[2], sub: m[3] ? +m[3] : null, num: m[3] ? `${m[2]}-${m[3]}` : m[2], gu,
      text: t.slice(0, m.index + m[0].length) };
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
    if (same) return { exact: { at: same.c, sure: true, how: `같은 건물에 있는 카페(${same.c.name}) 자리예요` } };
    // 도로명 건물번호는 길을 따라 대략 10m마다 하나, 홀짝이 길의 양쪽
    const side = on.filter(x => x.n.main % 2 === p.main % 2);
    const pool = side.length ? side : on;
    const lo = pool.filter(x => x.n.main < p.main).sort((a, b) => b.n.main - a.n.main)[0];
    const hi = pool.filter(x => x.n.main > p.main).sort((a, b) => a.n.main - b.n.main)[0];
    if (lo && hi && hi.n.main - lo.n.main <= 80) {
      const k = (p.main - lo.n.main) / (hi.n.main - lo.n.main);
      return { near: { at: { lat: lo.c.lat + (hi.c.lat - lo.c.lat) * k, lng: lo.c.lng + (hi.c.lng - lo.c.lng) * k },
        how: `같은 길 ${lo.n.main}번·${hi.n.main}번 사이로 짐작한 자리예요`, zoom: 18 } };
    }
    const one = [lo, hi].filter(x => x && Math.abs(x.n.main - p.main) <= 20).sort((a, b) => Math.abs(a.n.main - p.main) - Math.abs(b.n.main - p.main))[0];
    if (one) return { near: { at: one.c, how: `같은 길 ${one.n.main}번 근처예요. 몇 집 떨어져 있을 수 있어요`, zoom: 18 } };
    return {};
  }

  async function fromOsm(p) {
    const wait = lastOsm + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastOsm = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const q = new URLSearchParams({ q: p.text, format: 'jsonv2', countrycodes: 'kr', addressdetails: '1', limit: '5', 'accept-language': 'ko' });
      const rows = await fetch(`${OSM}?${q}`, { signal: ctl.signal }).then(r => r.ok ? r.json() : []);
      const ok = r => +r.lat && +r.lon && Math.abs(+r.lat - 37.55) < 0.6 && Math.abs(+r.lon - 126.99) < 0.7;   // 서울 근처만
      const at = r => ({ lat: +r.lat, lng: +r.lon });
      const house = rows.find(r => ok(r) && r.address?.road === p.road && String(r.address?.house_number || '').split(/[;,]/).includes(p.num));
      if (house) return { exact: { at: at(house), sure: true, how: '지도 검색(OpenStreetMap)으로 찾은 건물이에요' } };
      const road = rows.find(r => ok(r) && (r.address?.road === p.road || r.name === p.road));
      if (road) return { near: { at: at(road), how: '길까지만 찾았어요. 핀을 건물에 맞춰 주세요', zoom: 17 } };
      return {};
    } catch (e) { if (e.name !== 'AbortError') console.error(e); return {}; }
    finally { clearTimeout(timer); }
  }

  // 찾으면 { at: {lat,lng}, how, sure, zoom }, 도로명이 아니면 { bad: true }, 못 찾으면 null
  async function find(text) {
    const p = parse(text);
    if (!p) return { bad: true };
    const key = `${p.gu}|${p.road}|${p.num}`;
    if (memo.has(key)) return memo.get(key);
    // 공공데이터 카페에서 같은 건물을 찾으면 OSM에 안 물어봄
    const db = await fromCafes(p);
    let got = db.exact;
    if (!got) {
      const osm = await fromOsm(p);
      got = osm.exact || db.near || osm.near || null;
    }
    if (got) got = { ...got, at: { lat: +(+got.at.lat).toFixed(6), lng: +(+got.at.lng).toFixed(6) }, zoom: got.zoom || 18 };
    if (got) memo.set(key, got);   // 못 찾은 건 기억 안 함 (잠깐 연결이 안 됐을 수도)
    return got;
  }

  return { parse, find };
})();
