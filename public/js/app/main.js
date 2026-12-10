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
// 설정에서 끌 수 있음(이 기기 localStorage). 끄면 묻지도 쓰지도 않고 처음 화면은 홍대입구
// 브라우저 권한은 사이트가 끄거나 켤 수 없어서, 이건 이 사이트가 위치를 쓸지 말지만 정함
const LOC_KEY = 'caffeine-loc';
function locOn() {
  try { return localStorage.getItem(LOC_KEY) !== 'off'; } catch { return true; }
}
async function locDenied() {
  try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state === 'denied'; }
  catch { return false; }   // 권한 조회가 안 되는 브라우저는 그냥 물어봄
}
function setLocation(on) {
  try { on ? localStorage.removeItem(LOC_KEY) : localStorage.setItem(LOC_KEY, 'off'); } catch {}
  if (!on) {
    stopWatch?.();
    map.stopLocate();
    state.here = null;
    me?.remove();
    me = null;
    return;
  }
  locateNow();
}
// 위치를 거부해 뒀으면 브라우저가 다시 묻지 않아서, 다시 허용하는 방법을 보여 줌
async function locateNow() {
  if (!navigator.geolocation) return Reviews.toast('이 브라우저는 위치를 못 알려 줘요');
  if (await locDenied()) return showLocateHelp();
  map.locate({ enableHighAccuracy: true, maximumAge: 60000 });
}
$('#locate').addEventListener('click', () => {
  if (!locOn()) return Reviews.toast('설정에서 내 위치를 꺼 두셨어요');
  locateNow();
});
Object.assign(window.App, { locOn, locDenied, setLocation, locateHelp: () => showLocateHelp() });
map.on('locationfound', e => {
  if (!locOn()) return;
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
let stopWatch = null;
function locateAtStart() {
  if (!navigator.geolocation || !state.stations.length || !locOn()) return;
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
  function stop() { clearTimeout(timer); navigator.geolocation.clearWatch(id); stopWatch = null; }
  stopWatch = stop;
}
map.on('locationerror', e => {
  if (e.code === 1) return showLocateHelp();
  Reviews.toast('위치를 못 받았어요. 잠시 뒤에 다시 눌러 주세요');
});

// 위치 다시 허용하기 안내. 기기마다 메뉴 이름이 달라서 지금 쓰는 기기 것만
function showLocateHelp() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const kakao = /KAKAOTALK/i.test(ua);
  const steps = ios ? [
    '주소창 왼쪽 <b>가가</b>(또는 aA)를 눌러요.',
    '<b>웹 사이트 설정 → 위치</b>를 <b>허용</b>으로 바꿔요.',
    '그래도 안 되면 아이폰 <b>설정 → 개인정보 보호 및 보안 → 위치 서비스</b>에서 쓰는 브라우저(Safari 등)를 <b>앱을 사용하는 동안</b>으로 바꿔요.'
  ] : android ? [
    '주소창 왼쪽 아이콘을 눌러요.',
    '<b>권한 → 위치</b>를 <b>허용</b>으로 바꿔요.',
    '그래도 안 되면 휴대폰 <b>설정 → 위치</b>가 켜져 있는지 봐 주세요.'
  ] : [
    '주소창 왼쪽 아이콘(자물쇠나 조절 모양)을 눌러요.',
    '<b>위치</b>를 <b>허용</b>으로 바꿔요.',
    '그래도 안 되면 컴퓨터 설정에서 브라우저의 위치 서비스가 켜져 있는지 봐 주세요.'
  ];
  if (kakao) steps.unshift('카카오톡 안에서 열었다면 오른쪽 아래 <b>⋯ → 다른 브라우저로 열기</b>를 먼저 해 주세요.');
  Reviews.show(`
    <header class="w-head">
      <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
      <small>내 위치</small>
      <h2>위치 보기를 막아 두셨어요</h2>
    </header>
    <div class="w-body">
      <p class="w-hint">전에 위치를 허용하지 않으셔서 브라우저가 다시 묻지 않아요. 이렇게 하면 다시 켤 수 있어요.</p>
      <ul class="promise">${steps.map(t => `<li>${t}</li>`).join('')}</ul>
      <p class="w-hint">위치는 지도를 내 근처로 옮기는 데만 쓰고, 어디에도 저장하지 않아요.</p>
    </div>
    <footer class="w-foot">
      <button type="button" class="w-send" id="locate-retry">허용했어요, 다시 찾아 주세요</button>
    </footer>`, 'locate-help');
  $('#locate-retry').addEventListener('click', () => location.reload());
}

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

