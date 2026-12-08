// ---------- 처음 화면 ----------
// 카공·느좋 표시가 붙은 카페가 넉넉하면 그걸 다 보이게, 아직 적으면 카페가 몰린 동네를
// 점이 다 보이는 크기로 열어서 빈 지도처럼 안 보이게
const START_SPOT = [37.5572, 126.9245];   // 홍대입구역
const ENOUGH_PINS = 8;
// 내 위치를 받았으면 처음 화면(로고 눌렀을 때도)은 내 위치 근처로
function startView() {
  if (state.here) return map.setView(state.here, DOT_ZOOM);
  if (state.classified.length >= ENOUGH_PINS) return fitTo(state.classified, 15);
  map.setView(START_SPOT, DOT_ZOOM);
}

// ---------- 불러오기 ----------

function bounds() {
  const b = map.getBounds().pad(0.15);
  return { s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() };
}

const showDots = () => !groupView() && state.type === 'all' && map.getZoom() >= DOT_ZOOM;

let viewSeq = 0;
async function refreshView() {
  const seq = ++viewSeq;
  if (showDots() && state.station === 'all' && !state.results) {
    try {
      const rows = await Cafes.inBox(bounds());
      if (seq !== viewSeq) return;
      state.nearby = remember(rows);
    } catch (e) { console.error(e); }
  } else {
    state.nearby = [];
  }
  render();
}

let moveTimer = null;
map.on('moveend', () => {
  clearTimeout(moveTimer);
  moveTimer = setTimeout(refreshView, 250);
});
map.on('zoomend', () => { toggleLabels(); drawTags(); });

async function reloadClassified() {
  await Cafes.reload();
  state.classified = remember(await Cafes.classified());
}

// ---------- 지도 그리기 ----------

function drawStations() {
  stationLayer.clearLayers();
  state.stations.forEach(s => {
    L.marker([s.lat, s.lng], {
      icon: L.divIcon({ className: 'stn', iconSize: null, html: `<span>${esc(s.name)}</span>` }),
      zIndexOffset: -500
    }).on('click', () => pickStation(s.id)).addTo(stationLayer);
  });
  toggleLabels();
}

// 역 이름표는 멀리서 보면 너무 빽빽해서 어느 정도 당겼을 때만
function toggleLabels() {
  const on = map.getZoom() >= LABEL_ZOOM || state.mode === 'station';
  if (on && !map.hasLayer(stationLayer)) stationLayer.addTo(map);
  if (!on && map.hasLayer(stationLayer)) map.removeLayer(stationLayer);
  $('#hint').hidden = !(!groupView() && state.type === 'all' && map.getZoom() < DOT_ZOOM && state.station === 'all' && !state.results);
}

function pinIcon(c, on, color) {
  const t = c.types || [];
  const k = color ? 'g' : t.length > 1 ? 'both' : t.length ? (TYPES[t[0]]?.key || 'study') : 'none';
  const label = t.length ? t.map(x => TYPES[x]?.short || '').join('') : '카페';
  const style = color ? ` style="--g:${esc(color)}"` : '';
  const mine = state.reviewed.has(c.id) ? ' mine' : '';
  return L.divIcon({ className: `pin pin-${k}${on ? ' is-on' : ''}${mine}`, iconSize: null, html: `<b${style}>${esc(label)}</b>` });
}

// 분류 안 된 카페 점: 속이 찬 작은 점에 종이색 테두리 (빈 동그라미가 몰리면 보기 불편해서)
// 커피색 = 아직 후기 없음, 잉크색 = 후기 있음, 노랑 = 내가 후기 씀. 줌 15엔 작게, 17부터 조금 크게
function dotStyle(c, grow) {
  const mine = state.reviewed.has(c.id);
  const has = c.review_count > 0;
  const r = (mine ? 6.5 : has ? 5.5 : 4.5) + grow;
  return {
    radius: r,
    weight: mine ? 2 : 1.5,
    color: mine ? '#211a15' : '#fffaf0',
    fillColor: mine ? '#f2c230' : has ? '#211a15' : '#8a5a3b',
    fillOpacity: 1
  };
}

function drawMap() {
  pinLayer.clearLayers();
  dotLayer.clearLayers();

  const pins = new Map();
  const g = groupView();
  if (g) {
    g.cafes.forEach(c => pins.set(c.id, c));
    const open = state.open && state.cache.get(state.open);
    if (open) pins.set(open.id, open);
    const gc = g.kind === 'shared' ? state.shared.color : g.list?.color;
    pins.forEach(c => {
      const on = state.open === c.id;
      L.marker([c.lat, c.lng], { icon: pinIcon(c, on, gc), zIndexOffset: on ? 1000 : 0 })
        .on('click', () => openCafe(c.id))
        .addTo(pinLayer);
    });
    tagged = [...pins.values()].map(c => ({ c, pin: true }));
    drawTags();
    return;
  }
  state.classified.filter(matchesType).forEach(c => pins.set(c.id, c));
  if (state.station !== 'all') state.stationCafes.filter(c => c.types?.length && matchesType(c)).forEach(c => pins.set(c.id, c));
  if (state.results) state.results.filter(c => c.types?.length).forEach(c => pins.set(c.id, c));
  const open = state.open && state.cache.get(state.open);
  if (open) pins.set(open.id, open);

  pins.forEach(c => {
    const on = state.open === c.id;
    L.marker([c.lat, c.lng], { icon: pinIcon(c, on), zIndexOffset: on ? 1000 : 0 })
      .on('click', () => openCafe(c.id))
      .addTo(pinLayer);
  });

  // 분류 안 된 카페는 작은 점으로 (캔버스라 수백 개여도 가벼움)
  const z = map.getZoom();
  const grow = z >= NAME_ZOOM ? 1 : z >= RATING_ZOOM ? 0 : -1;   // 멀리서는 작게, 당길수록 크게
  const dots = state.type !== 'all' ? [] :
    state.station !== 'all' ? state.stationCafes :
    state.results ? state.results : state.nearby;
  dots.forEach(c => {
    if (pins.has(c.id)) return;
    // 점은 지도 위 그림이라 클릭이 지도까지 올라가면 바로 닫혀 버림 → bubblingMouseEvents 끔
    // 다시 그리는 건 클릭 처리가 끝난 다음에
    L.circleMarker([c.lat, c.lng], { renderer: dotRenderer, bubblingMouseEvents: false, ...dotStyle(c, grow) })
      .on('click', () => setTimeout(() => openCafe(c.id))).addTo(dotLayer);
  });
  tagged = [
    ...[...pins.values()].map(c => ({ c, pin: true })),
    ...dots.filter(c => !pins.has(c.id)).map(c => ({ c, pin: false }))
  ];
  drawTags();
}

// 확대할수록 자세히: RATING_ZOOM부터 후기 있는 카페 옆에 ★별점, NAME_ZOOM부터 밑에 카페 이름
// 화면 안에 있는 것만, 많으면 후기 많은 순으로 잘라서 그림
let tagged = [];
const MAX_TAGS = 160;
function drawTags() {
  tagLayer.clearLayers();
  const z = map.getZoom();
  if (z < RATING_ZOOM) return;
  const names = z >= NAME_ZOOM;
  const b = map.getBounds();
  // 이름표끼리 겹치면 나중 것(후기 적은 쪽)은 이름을 빼고 그림. 상자 크기는 글자 수로 어림
  const boxes = [];
  const fits = (x, y, w, h) => {
    if (boxes.some(o => x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h)) return false;
    boxes.push({ x, y, w, h });
    return true;
  };
  tagged
    .filter(({ c }) => b.contains([c.lat, c.lng]) && (names || c.review_count))
    .sort((x, y) => (y.pin - x.pin) || (y.c.review_count || 0) - (x.c.review_count || 0))
    .slice(0, MAX_TAGS)
    .forEach(({ c, pin }) => {
      const r = c.review_count ? `<b>★${Number(c.avg_rating).toFixed(1)}</b>` : '';
      const p = map.latLngToContainerPoint([c.lat, c.lng]);
      const w = Math.min(96, c.name.length * 11 + 8) + (pin && r ? 36 : 0);
      const n = names && fits(p.x - w / 2, p.y + (pin ? 5 : 11), w, 16) ? `<em>${esc(c.name)}</em>` : '';
      if (!r && !n) return;
      L.marker([c.lat, c.lng], {
        pane: 'tagPane', keyboard: false,
        icon: L.divIcon({ className: `ctag${pin ? ' on-pin' : ''}`, iconSize: null, html: pin ? `<span>${r}${n}</span>` : r + n })
      }).on('click', () => setTimeout(() => openCafe(c.id))).addTo(tagLayer);
    });
}

