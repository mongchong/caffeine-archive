// 여러 파일이 같이 쓰는 도우미. 맨 먼저 불러옴 (index.html)
const $ = s => document.querySelector(s);

// 사용자 입력·DB 값은 HTML에 넣기 전에 꼭 이걸로
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
