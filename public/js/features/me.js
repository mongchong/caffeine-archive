// 내 프로필: 닉네임, 내 그룹 목록, 계정
window.Me = (() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  let lists = [];
  let reviewed = 0;     // 후기 쓴 카페 수
  let painting = null;   // 색 고르는 중인 그룹 id
  let newColor = null;   // 새로 만들 그룹 색

  // 색 점이나 "고치기"를 누르면 그 줄 아래에 고치는 칸: 이름(직접 만든 그룹만) + 색 팔레트
  function editHTML(l) {
    const name = l.kind ? '' : `<div class="gedit-name">
        <input id="me-rename" maxlength="20" value="${esc(l.name)}" aria-label="그룹 이름" autocomplete="off" enterkeyhint="done">
        <button type="button" data-me="rename" data-id="${esc(l.id)}">이름 바꾸기</button>
      </div>`;
    return `<div class="gedit">${name}${paletteHTML(l)}</div>`;
  }

  // 맨 끝 +는 직접 색 고르기
  function paletteHTML(l) {
    const swatches = Lists.palette(lists).map(c =>
      `<button type="button" class="sw${c === l.color ? ' on' : ''}" style="--c:${esc(c)}" data-me="pick" data-id="${esc(l.id)}" data-color="${esc(c)}" aria-label="색 ${esc(c)}"></button>`).join('');
    return `<div class="pal">${swatches}
      <label class="sw add" aria-label="색 추가">+<input type="color" data-me-input="add" data-id="${esc(l.id)}" value="${esc(l.color)}"></label>
    </div>`;
  }

  function groupRow(l) {
    const open = painting === l.id;
    return `<li${open ? ' class="painting"' : ''}><div class="grow" style="--g:${esc(l.color)}">
      <button type="button" class="gdot" data-me="color" data-id="${esc(l.id)}" aria-label="${esc(Lists.label(l))} ${l.kind ? '색' : '이름·색'} 바꾸기" aria-expanded="${open}"></button>
      <button type="button" class="gopen" data-me="group" data-id="${esc(l.id)}">
        <b class="gname${l.kind === 'heart' ? ' heart' : ''}">${esc(Lists.label(l))}</b>
        ${l.share_id ? '<em class="live">공유 중</em>' : ''}
        <span>${l.items.length}곳</span><i aria-hidden="true">›</i>
      </button>
      <button type="button" class="gfix" data-me="color" data-id="${esc(l.id)}" aria-expanded="${open}">${open ? '닫기' : '고치기'}</button>
      ${l.kind ? '' : `<button type="button" class="gdel" data-me="del" data-id="${esc(l.id)}" aria-label="${esc(l.name)} 그룹 지우기">×</button>`}
    </div>${open ? editHTML(l) : ''}</li>`;
  }

  function repaint() {
    const body = $('#panel .w-body');
    const y = body?.scrollTop || 0;
    $('#panel').innerHTML = homeHTML();
    $('#panel .w-body').scrollTop = y;
  }

  async function paint(id, color) {
    const l = lists.find(x => x.id === id);
    if (!l) return;
    const before = l.color;
    l.color = color;
    repaint();
    try {
      await Lists.setColor(id, color);
      App.refreshMyLists();
    } catch (err) {
      console.error(err);
      l.color = before;
      repaint();
      Reviews.toast('색을 못 바꿨어요');
    }
  }

  function homeHTML() {
    const p = Reviews.me().profile;
    return `
      <header class="w-head">
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>내 프로필</small>
        <div class="who">${Reviews.markHTML(p.mark)}<h2>${esc(p.nickname)}</h2>
          <button type="button" class="who-edit" data-me="edit">바꾸기</button></div>
      </header>
      <div class="w-body">
        <p class="w-group">내 후기</p>
        <ul class="groups">
          <li><div class="grow" style="--g:#f2c230">
            <span class="gdot gstar" aria-hidden="true">★</span>
            <button type="button" class="gopen" data-me="group" data-id="${App.REVIEWS_GROUP}">
              <b class="gname">후기 쓴 카페</b><span>${reviewed}곳</span><i aria-hidden="true">›</i>
            </button>
          </div></li>
        </ul>
        <p class="w-group">기본 그룹</p>
        <ul class="groups">${lists.filter(l => l.kind).map(groupRow).join('')}</ul>
        <p class="w-group">내가 만든 그룹</p>
        <ul class="groups">${lists.filter(l => !l.kind).map(groupRow).join('')}
          <li class="new-row">
            <input id="me-new" maxlength="20" placeholder="새 그룹 이름 (예: 성수 투어)" autocomplete="off" enterkeyhint="done">
            <button type="button" data-me="new">+ 만들기</button>
          </li>
          <li class="new-pal" role="radiogroup" aria-label="새 그룹 색">${Lists.palette(lists).map(c =>
            `<button type="button" role="radio" class="sw${c === newColor ? ' on' : ''}" style="--c:${esc(c)}" data-me="newc" data-color="${esc(c)}" aria-checked="${c === newColor}" aria-label="색 ${esc(c)}"></button>`).join('')}</li>
        </ul>
        <ul class="menu">
          <li><button type="button" data-me="settings">설정<i aria-hidden="true">›</i></button></li>
        </ul>
      </div>`;
  }

  // ---------- 설정 ----------
  const FS_KEY = 'caffeine-fs';
  const SIZES = [['s', '작게'], ['m', '보통'], ['l', '크게'], ['xl', '아주 크게']];
  const currentFs = () => document.documentElement.dataset.fs || 'm';

  function setFs(v) {
    if (v === 'm') delete document.documentElement.dataset.fs;
    else document.documentElement.dataset.fs = v;
    try {
      if (v === 'm') localStorage.removeItem(FS_KEY);
      else localStorage.setItem(FS_KEY, v);
    } catch {}
  }

  function settingsHTML() {
    const member = !!Reviews.me().profile;
    const fs = currentFs();
    const loc = App.locOn();
    return `
      <header class="w-head has-back">
        ${member ? '<button type="button" class="w-back" data-me="home" aria-label="내 프로필로">‹</button>' : ''}
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>${member ? '내 프로필' : '카페인 아카이브'}</small>
        <h2>설정</h2>
      </header>
      <div class="w-body">
        <p class="w-group">글씨 크기</p>
        <div class="seg" role="radiogroup" aria-label="글씨 크기">
          ${SIZES.map(([v, label]) => `<button type="button" role="radio" aria-checked="${fs === v}" class="seg-${v}${fs === v ? ' on' : ''}" data-me="fs" data-v="${v}">${label}</button>`).join('')}
        </div>
        <div class="fs-preview">
          <i class="tag tag-study">카공</i>
          <strong>벽돌커피</strong>
          <small>홍대입구역 도보 2분 · ★ 4.5 후기 2</small>
          <p>창가 바 자리가 제일 조용해요. 콘센트는 테이블마다 있어요.</p>
        </div>
        <p class="w-hint">이 기기에서만 바뀌어요.</p>
        <p class="w-group">내 위치</p>
        <div class="seg" role="radiogroup" aria-label="내 위치 쓰기">
          ${[[true, '켜기'], [false, '끄기']].map(([v, label]) => `<button type="button" role="radio" aria-checked="${loc === v}" class="seg-m${loc === v ? ' on' : ''}" data-me="loc" data-v="${v ? 'on' : 'off'}">${label}</button>`).join('')}
        </div>
        <p class="w-hint">${loc
          ? '들어올 때 내 위치 근처로 열고, 지도에 "나"를 찍어요. 위치는 어디에도 저장하지 않아요.'
          : '위치를 묻지도 쓰지도 않아요. 처음 화면은 홍대입구 근처예요.'}</p>
        <p class="w-hint loc-denied" hidden>지금은 브라우저에서 위치를 막아 두셔서 못 써요. <button type="button" class="linkish" data-me="lochelp">다시 허용하는 방법</button></p>
        ${member ? `
        <p class="w-group">계정</p>
        <ul class="menu">
          <li><button type="button" data-me="logout">로그아웃</button></li>
          <li><button type="button" class="danger" data-me="delete">탈퇴하기 (내 후기·그룹 전부 삭제)</button></li>
        </ul>` : ''}
        <p class="w-group">안내</p>
        <ul class="menu">
          <li><button type="button" data-me="about" data-from="settings">카페인 아카이브는요<i aria-hidden="true">›</i></button></li>
          <li><button type="button" data-me="feedback" data-from="settings">의견·오류 보내기<i aria-hidden="true">›</i></button></li>
          <li><a class="menu-link" href="privacy.html" target="_blank" rel="noopener">개인정보처리방침<i aria-hidden="true">›</i></a></li>
        </ul>
      </div>`;
  }

  function settings() {
    Reviews.show(settingsHTML(), 'settings');
    markDenied();
  }
  // 켜 뒀는데 브라우저가 막고 있으면 알려 줌(권한 조회가 비동기라 그린 뒤에)
  async function markDenied() {
    if (!App.locOn() || !(await App.locDenied())) return;
    const n = $('#panel .loc-denied');
    if (n) n.hidden = false;
  }

  // ---------- 의견·오류 보내기 ----------
  // 운영자 메일로. 사이트엔 저장하지 않음 (메일 앱이 없는 기기를 위해 주소 복사도)
  const MAIL = 'slvrcods22@gmail.com';
  function mailHref() {
    const subject = '[카페인 아카이브] 의견·오류';
    const body = '어떤 화면에서:\n무엇을 했더니 어떻게 됐는지:\n기기·브라우저(예: 아이폰 사파리):\n\n';
    return `mailto:${MAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  function feedbackHTML(from) {
    return `
      <header class="w-head has-back">
        <button type="button" class="w-back" data-me="${from === 'about' ? 'about' : 'settings'}" aria-label="${from === 'about' ? '소개로' : '설정으로'}">‹</button>
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>${from === 'about' ? '소개' : '설정'}</small>
        <h2>의견·오류 보내기</h2>
      </header>
      <div class="w-body about">
        <p>이런 게 있으면 좋겠다, 여기가 이상하다 싶은 건 운영자 메일로 보내 주세요. 하나하나 읽어요.</p>
        <p class="w-group">이렇게 적어 주면 빨리 고쳐요</p>
        <ul class="fb-tips">
          <li>어떤 화면에서 (예: 카페 화면, 후기 쓰기)</li>
          <li>무엇을 했더니 어떻게 됐는지</li>
          <li>휴대폰·브라우저 (예: 아이폰 사파리)</li>
        </ul>
        <a class="req-btn fb-mail" href="${mailHref()}">메일 쓰기</a>
        <p class="fb-addr">메일 앱이 안 열리면 이 주소로 보내 주세요<br>
          <b>${MAIL}</b> <button type="button" class="linkish" data-me="copymail">주소 복사</button></p>
        <p class="w-hint">메일은 운영자 메일함에만 남고 사이트엔 저장되지 않아요.
          지도에 없는 카페나 문 닫은 카페는 추가 요청·이슈 신고로 보내 주면 더 빨리 반영돼요.</p>
      </div>`;
  }

  // ---------- 앱 소개 ----------
  // 왜 만들었는지. README 소개글을 짧게 줄인 것 (README를 고치면 같이 보기)
  function aboutHTML(from) {
    return `
      <header class="w-head${from === 'settings' ? ' has-back' : ''}">
        ${from === 'settings' ? '<button type="button" class="w-back" data-me="settings" aria-label="설정으로">‹</button>' : ''}
        <button type="button" class="w-x" data-act="close" aria-label="닫기">×</button>
        <small>${from === 'settings' ? '설정' : '소개'}</small>
        <h2>카페인 아카이브는요</h2>
      </header>
      <div class="w-body about">
        <p class="about-lead">작업하기 좋은 카페, 분위기 좋은 카페 하나 찾으려다 지도 앱 리뷰랑 블로그를 한참 뒤진 적 있죠?
          그럴 때 바로 꺼내 보려고 만든 지도예요.</p>

        <div class="about-pair">
          <p><i class="tag tag-study">카공</i>공부하거나 작업하기 좋은 곳</p>
          <p><i class="tag tag-mood">느좋</i>느낌 좋은 곳, 분위기 좋은 곳</p>
        </div>

        <p class="w-group">후기로 쌓이는 지도</p>
        <p>서울 카페 약 2만 2천 곳을 다 올려 뒀어요. 카공·느좋 표시는 누가 정해 주는 게 아니라
          다녀온 사람들이 후기에서 고른 게 모여서 붙어요. 후기가 쌓일수록 지도가 똑똑해져요.</p>

        <p class="w-group">길찾기 앱은 아니에요</p>
        <p>길 찾기는 카카오맵·네이버 지도가 더 잘해요. 여기선 콘센트가 넉넉한지, 몇 시까지 하는지,
          오래 있어도 눈치 안 보이는지처럼 <b>가 본 사람만 아는 것</b>을 모아요.</p>

        <p class="w-group">같이 채워 주세요</p>
        <p>대부분 카페는 아직 후기가 비어 있어요. 다녀온 곳에 별점 하나만 남겨 줘도 큰 도움이 돼요.
          공공데이터로 만들어서 새로 연 곳은 빠져 있거나, 문 닫은 곳이 남아 있을 수 있어요.
          없는 카페는 추가 요청을, 문 닫은 곳은 카페 화면의 이슈 신고를 보내 주세요.</p>
        <button type="button" class="req-btn" data-req-add>지도에 없는 카페 추가 요청하기</button>
        <p>이런 게 있으면 좋겠다, 여기가 이상하다 싶은 건 <button type="button" class="linkish" data-me="feedback" data-from="about">운영자에게 메일로</button> 알려 주세요.</p>

        <p class="w-group">익명이에요</p>
        <p>카카오로 로그인하지만 카카오 이름·사진·이메일은 저장하지 않아요.
          후기엔 여기서만 쓰는 닉네임과 동물 그림만 붙어요.
          <a href="privacy.html" target="_blank" rel="noopener">개인정보처리방침</a></p>

        <p class="about-src">카페: 공공데이터포털 소상공인시장진흥공단 상가(상권)정보 서울 (2026년 9월) ·
          역: 서울 열린데이터광장 역사마스터 정보 · 지도: OpenStreetMap, CARTO</p>
      </div>`;
  }

  async function open() {
    if (!Reviews.me().profile) return Reviews.openAccount();
    painting = null;
    newColor = null;
    const [l, r] = await Promise.allSettled([Lists.mine(), Reviews.reviewedIds()]);
    lists = l.status === 'fulfilled' ? l.value : (console.error(l.reason), []);
    reviewed = r.status === 'fulfilled' ? r.value.length : 0;
    newColor = newColor || Lists.nextColor(lists);
    Reviews.show(homeHTML(), 'me');
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-me]');
    if (!b || !$('#panel').contains(b)) return;
    const act = b.dataset.me;

    if (act === 'group') {
      Reviews.close();
      return App.openGroup(b.dataset.id);
    }
    if (act === 'edit') return Reviews.editProfile(open);
    if (act === 'settings') return settings();
    if (act === 'about') return Reviews.show(aboutHTML(b.dataset.from), 'about');
    if (act === 'home') return open();
    if (act === 'feedback') return Reviews.show(feedbackHTML(b.dataset.from), 'feedback');
    if (act === 'copymail') {
      try { await navigator.clipboard.writeText(MAIL); Reviews.toast('메일 주소 복사했어요'); }
      catch { prompt('이 주소를 복사해 주세요', MAIL); }
      return;
    }
    if (act === 'loc') {
      App.setLocation(b.dataset.v === 'on');
      $('#panel').innerHTML = settingsHTML();
      markDenied();
      return;
    }
    if (act === 'lochelp') return App.locateHelp();
    if (act === 'fs') {
      setFs(b.dataset.v);
      $('#panel').innerHTML = settingsHTML();
      return;
    }
    if (act === 'color') {
      painting = painting === b.dataset.id ? null : b.dataset.id;
      return repaint();
    }
    if (act === 'pick') return paint(b.dataset.id, b.dataset.color);
    if (act === 'rename') {
      const l = lists.find(x => x.id === b.dataset.id);
      const name = $('#me-rename')?.value.trim();
      if (!l || l.kind) return;
      if (!name) return $('#me-rename').focus();
      if (name === l.name) { painting = null; return repaint(); }
      b.disabled = true;
      try {
        await Lists.rename(l.id, name);
        l.name = name;
        painting = null;
        repaint();
        App.refreshMyLists();
        return Reviews.toast(`"${name}"(으)로 바꿨어요`);
      } catch (err) {
        console.error(err);
        b.disabled = false;
        return Reviews.toast('이름을 못 바꿨어요. 잠시 뒤 다시 해 주세요');
      }
    }
    if (act === 'newc') {   // 새 그룹 색: 다시 그리면 쓰던 이름이 지워지니 표시만 바꿈
      newColor = b.dataset.color;
      b.parentElement.querySelectorAll('.sw').forEach(x => {
        const on = x === b;
        x.classList.toggle('on', on);
        x.setAttribute('aria-checked', on);
      });
      return;
    }
    if (act === 'del') {
      const l = lists.find(x => x.id === b.dataset.id);
      if (!l || l.kind) return;
      b.disabled = true;
      try {
        if (!await Lists.removeAsk(l)) { b.disabled = false; return; }
        if (App.groupId() === l.id) App.closeGroup();
        await App.refreshMyLists();
        return open();
      } catch (err) {
        console.error(err);
        b.disabled = false;
        return Reviews.toast('못 지웠어요. 잠시 뒤 다시 해 주세요');
      }
    }
    if (act === 'new') {
      const inp = $('#me-new');
      const name = inp.value.trim();
      if (!name) return inp.focus();
      b.disabled = true;
      try {
        await Lists.create(name, newColor);
        newColor = null;
        await App.refreshMyLists();
        await open();
        return Reviews.toast(`"${name}" 그룹을 만들었어요`);
      } catch (err) {
        console.error(err);
        b.disabled = false;
        const m = String(err?.message || '');
        return Reviews.toast(/too many lists/.test(m) ? '그룹은 30개까지 만들 수 있어요' : /permission|42501/.test(m + err?.code) ? 'DB 설정이 아직이에요. lists.sql을 다시 실행해 주세요' : '못 만들었어요. 잠시 뒤 다시 해 주세요');
      }
    }
    if (act === 'logout') {
      await Reviews.logout();
      Reviews.close();
      return Reviews.toast('로그아웃했어요');
    }
    if (act === 'delete') {
      if (!confirm('탈퇴하면 계정과 지금까지 쓴 후기, 그룹이 전부 지워지고 되돌릴 수 없어요. 탈퇴할까요?')) return;
      try {
        await Reviews.deleteAccount();
        Reviews.close();
        Reviews.toast('탈퇴했어요');
      } catch (err) {
        console.error(err);
        alert('탈퇴하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
    }
  });

  // 입력칸에서 엔터(한글 조합 중이 아닐 때)도 만들기
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    const act = { 'me-new': 'new', 'me-rename': 'rename' }[e.target.id];
    if (!act) return;
    e.preventDefault();
    $(`#panel [data-me="${act}"]`)?.click();
  });

  document.addEventListener('change', e => {
    const inp = e.target.closest('[data-me-input="add"]');
    if (!inp || !$('#panel').contains(inp)) return;
    Lists.addColor(inp.value);
    paint(inp.dataset.id, inp.value.toLowerCase());
  });

  // 상단 로고 옆 ? 버튼
  const about = () => Reviews.show(aboutHTML('top'), 'about');

  return { open, settings, about };
})();
