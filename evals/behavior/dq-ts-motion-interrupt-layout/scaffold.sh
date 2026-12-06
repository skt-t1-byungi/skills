#!/usr/bin/env bash
set -euo pipefail
mkdir -p src

cat <<'HTML' > drawer.html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Settings Drawer</title>
  <link rel="stylesheet" href="src/drawer.css" />
</head>
<body>
  <button id="toggle-btn" type="button">알림 설정 열기</button>
  <aside id="drawer" class="drawer" aria-hidden="true">
    <div class="drawer-inner">
      <h2>알림 설정</h2>
      <p>실시간 정산 알림과 이메일 요약을 관리합니다.</p>
      <button id="close-btn" type="button">닫기</button>
    </div>
  </aside>
  <div id="toast" class="toast">저장되었습니다</div>
  <script type="module" src="src/drawer.js"></script>
</body>
</html>
HTML

cat <<'CSS' > src/drawer.css
body {
  margin: 0;
  padding: 24px;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif;
}
.drawer {
  position: fixed;
  top: 0;
  left: -340px;
  width: 0;
  height: 100vh;
  overflow: hidden;
  background: #ffffff;
  border-right: 1px solid #e2e8f0;
  transition: left 650ms linear, width 650ms linear;
}
.drawer.open {
  left: 0;
  width: 320px;
}
.drawer-inner {
  width: 320px;
  padding: 24px;
}
.toast {
  position: fixed;
  right: 24px;
  bottom: 24px;
  padding: 12px 18px;
  border-radius: 10px;
  background: #0f172a;
  color: #ffffff;
  opacity: 0;
  transform: scale(0);
}
.toast.show {
  animation: toastPop 800ms linear forwards;
}
@keyframes toastPop {
  0% { opacity: 0; transform: scale(0); margin-bottom: 0; }
  70% { opacity: 1; transform: scale(1.18); margin-bottom: 16px; }
  100% { opacity: 1; transform: scale(1); margin-bottom: 12px; }
}
CSS

cat <<'JS' > src/drawer.js
const toggleBtn = document.getElementById("toggle-btn");
const closeBtn = document.getElementById("close-btn");
const drawer = document.getElementById("drawer");
const toast = document.getElementById("toast");

let isAnimating = false;

export function setDrawerOpen(nextOpen) {
  if (isAnimating) return false;
  isAnimating = true;
  drawer.classList.toggle("open", nextOpen);
  drawer.setAttribute("aria-hidden", String(!nextOpen));
  setTimeout(() => {
    isAnimating = false;
  }, 650);
  return true;
}

toggleBtn?.addEventListener("click", () => {
  setDrawerOpen(!drawer.classList.contains("open"));
});
closeBtn?.addEventListener("click", () => {
  setDrawerOpen(false);
  toast.classList.remove("show");
  void toast.offsetWidth;
  toast.classList.add("show");
});
JS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add settings drawer and toast"
