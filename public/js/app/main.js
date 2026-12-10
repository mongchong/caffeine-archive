// 로고: 검색·필터·역·그룹·열린 카페를 다 풀고 처음 지도로

function goHome() {
  if (Reviews.isOpen()) Reviews.close();
  closeCafe(false);
  state.type = 'all';
  state.station = 'all';
  state.results = null;
  state.shared = null;
  state.group = null;
  state.groupCafes = [];
  state.stationCafes = [];
  state.query = { type: '', station: '' };
  state.mode = 'type';
  document.querySelectorAll('.mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === 'type'));
  $('#q').value = '';
  $('#q').blur();
  setSheet('peek');
  if (location.search) history.replaceState(null, '', location.pathname);
  startView();
  refreshView();
}

// ---------- 이벤트 ----------

$('#home').addEventListener('click', e => {
  e.preventDefault();
  goHome();
});

document.querySelectorAll('.mode button').forEach(b =>
  b.addEventListener('click', () => setMode(b.dataset.mode)));

$('#q').addEventListener('input', e => onSearchInput(e.target.value));
// 한글은 조합 중에 Enter를 누르면 마지막 글자가 한 번 더 들어가서, 조합 중일 땐 Enter를 무시
$('#q').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') { e.target.blur(); clearSearch(); }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const v = e.target.value;
  if (state.mode === 'station') {
    state.query.station = v;
    const top = stationOptions()[0];
    if (top && v.trim()) pickStation(top.s.id);
  } else {
    clearTimeout(searchTimer);
    onSearchInput(v);
  }
  e.target.blur();
});

$('#chip-list').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.g) return onGroupAction(b.dataset.g);
  if (b.dataset.type) {
    state.type = b.dataset.type;
    state.shared = null;
    clearSearch();
    closeCafe(false);
    const list = state.classified.filter(matchesType);
    if (state.type !== 'all' && list.length) fitTo(list, 15);
    refreshView();
  } else if (b.dataset.station) {
    pickStation(b.dataset.station);
  }
});

$('#hint').addEventListener('click', () => map.flyTo(map.getCenter(), DOT_ZOOM, { duration: .5 }));

// 목록을 한 화면쯤 내리면 맨 위로 버튼
$('#list').addEventListener('scroll', () => {
  $('#to-top').hidden = $('#list').scrollTop < 400;
}, { passive: true });
$('#to-top').addEventListener('click', () => $('#list').scrollTo({ top: 0, behavior: 'smooth' }));

$('#list').addEventListener('click', e => {
  if (e.target.closest('[data-more]')) return showMoreList();
  const g = e.target.closest('[data-g]');
  if (g) return onGroupAction(g.dataset.g);
  const b = e.target.closest('.item');
  if (b) openCafe(b.dataset.id);
});

$('#detail').addEventListener('click', async e => {
  if (e.target.closest('.x')) closeCafe();
  if (e.target.closest('#write-btn') && state.open) startWrite(state.open);
  const ca = e.target.closest('[data-cafe-act]');
  if (ca && state.open) {
    const act = ca.dataset.cafeAct;
    if (act === 'report') return Requests.openReport(state.cache.get(state.open));
    return act === 'save' ? saveCafe(state.open) : shareCafe(state.open);
  }

  const tb = e.target.closest('[data-admin-type]');
  const hb = e.target.closest('[data-admin-hide]');
  if ((tb || hb) && state.open) {
    const id = state.open;
    const c = state.cache.get(id);
    try {
      if (tb) {
        const k = tb.dataset.adminType;
        const cur = c?.admin_types || [];
        await Cafes.setTypes(id, cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k]);
      } else {
        if (!confirm('지도에서 이 카페를 숨길까요? (폐업했거나 카페가 아닐 때)')) return;
        await Cafes.setHidden(id, true);
      }
      refreshCafe(id);
    } catch (err) {
      console.error(err);
      alert('바꾸지 못했어요. 운영자 계정인지 확인해 주세요.');
    }
  }
});

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.target.id === 'q') return;
  if (Reviews.isOpen()) Reviews.close();
  else closeCafe();
});
map.on('click', () => closeCafe());

// 목록 시트: 처음엔 손잡이만. 누르면 절반 ↔ 접기, 위로 밀면 화면 가득, 아래로 밀면 손잡이만
const handle = $('#handle');
let startY = null;
handle.addEventListener('pointerdown', e => {
  startY = e.clientY;
  handle.setPointerCapture?.(e.pointerId);
});
handle.addEventListener('pointerup', e => {
  if (startY === null) return;
  const dy = e.clientY - startY;
  startY = null;
  if (dy < -30) return setSheet('full');
  if (dy > 30) return setSheet('peek');
  const now = sheetState();
  setSheet(now === 'peek' ? 'half' : now === 'full' ? 'half' : 'peek');
});
handle.addEventListener('pointercancel', () => { startY = null; });
handle.addEventListener('click', e => { if (e.detail === 0) setSheet(sheetState() === 'peek' ? 'half' : 'peek'); });
handle.addEventListener('keydown', e => {
  if (e.key === 'ArrowUp') { e.preventDefault(); setSheet(sheetState() === 'peek' ? 'half' : 'full'); }
  if (e.key === 'ArrowDown') { e.preventDefault(); setSheet(sheetState() === 'full' ? 'half' : 'peek'); }
});

// 내 위치
$('#locate').addEventListener('click', () => map.locate({ enableHighAccuracy: true }));
map.on('locationfound', e => {
  // 로고를 눌렀을 때도 이 위치로
  if (state.stations.length && stationArea().contains(e.latlng)) state.here = e.latlng;
  showMe(e.latlng);
  panAbove(e.latlng, DOT_ZOOM + 1);
});

// 내 위치 표식: 잉크색 점 + 퍼지는 테두리 + "나". 노란 점(내 후기)·핀(선택한 카페)과 헷갈리지 않게
function showMe(latlng) {
  me?.remove();
  me = L.marker(latlng, {
    icon: L.divIcon({ className: 'me-loc', iconSize: null, html: '<i></i><b>나</b>' }),
    interactive: false, keyboard: false, zIndexOffset: 2000
  }).addTo(map);
}

// 처음 들어올 때 내 위치를 물어봄. 허용하면 내 위치 근처로 옮기고, 거부·실패·서비스 지역 밖이면 그대로
// 위치를 기다리는 동안엔 원래 처음 화면을 보여 주고, 그사이 사용자가 지도를 움직였거나
// 링크(?cafe 등)로 들어왔거나 다른 걸 열었으면 표식만 찍고 화면은 안 옮김
// 처음 받는 위치는 와이파이·IP로 짐작한 대강의 값일 때가 많아서(몇 km씩 틀림)
// 정확한 위치를 따로 달라고 하고, 잠깐 지켜보며 더 정확한 값이 오면 바꿈. 3km보다 부정확하면 안 씀
const LINKED = !!location.search;
const LOOSE_M = 3000, GOOD_M = 100, WATCH_MS = 20000;
let touched = false;
map.on('dragstart', () => { touched = true; });
map.getContainer().addEventListener('wheel', () => { touched = true; }, { passive: true });
function stationArea() {
  return L.latLngBounds(state.stations.map(s => [s.lat, s.lng])).pad(0.05);
}
function locateAtStart() {
  if (!navigator.geolocation || !state.stations.length) return;
  const area = stationArea();
  let best = Infinity;
  const id = navigator.geolocation.watchPosition(p => {
    const acc = p.coords.accuracy || 0;
    if (acc > LOOSE_M || acc >= best) return;
    const ll = L.latLng(p.coords.latitude, p.coords.longitude);
    if (!area.contains(ll)) return;
    best = acc;
    state.here = ll;
    showMe(ll);
    if (acc <= GOOD_M) stop();
    if (LINKED || touched || state.open || state.station !== 'all' || state.results || groupView()) return;
    startView();
  // 거부하면 그만, 잠깐 못 받은 건(바뀌는 중에 한 번씩 남) 무시하고 계속 지켜봄
  }, e => { if (e.code === 1) stop(); }, { enableHighAccuracy: true, maximumAge: 60000 });
  const timer = setTimeout(stop, WATCH_MS);
  function stop() { clearTimeout(timer); navigator.geolocation.clearWatch(id); }
}
map.on('locationerror', () => alert('위치를 가져오지 못했어요. 브라우저 위치 권한을 확인해 주세요.'));

// 시작: 역과 분류된 카페부터 불러옴
(async () => {
  try {
    const [stations, classified] = await Promise.all([Cafes.stations(), Cafes.classified()]);
    state.stations = stations;
    state.classified = remember(classified);
    drawStations();
    startView();
    locateAtStart();
    await refreshView();
    resumeWrite();
  } catch (err) {
    console.error(err);
    $('#count').textContent = '데이터 오류';
    $('#list').innerHTML = '<li class="empty">카페 정보를 못 불러왔어요. 잠시 뒤에 다시 열어 주세요.</li>';
  }
})();

