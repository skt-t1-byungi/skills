#!/usr/bin/env bash
set -euo pipefail
mkdir -p src

cat <<'HTML' > toolbar.html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Order Actions Card</title>
  <link rel="stylesheet" href="src/toolbar.css" />
</head>
<body>
  <section class="order-card">
    <div class="order-head">
      <span>주문 #4821</span>
      <div class="menu-wrap">
        <button id="more-btn" class="icon-btn" type="button" aria-label="더보기">⋯</button>
        <div id="more-menu" class="popover" role="menu">
          <button type="button" role="menuitem">영수증 보기</button>
          <button type="button" role="menuitem">부분 환불</button>
          <button type="button" role="menuitem">주문 취소</button>
        </div>
      </div>
    </div>
    <p class="meta">결제 완료 · 42,000원</p>
  </section>
  <script type="module" src="src/toolbar.js"></script>
</body>
</html>
HTML

cat <<'CSS' > src/toolbar.css
body {
  margin: 0;
  padding: 24px;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  background: #f8fafc;
}
.order-card {
  position: relative;
  max-width: 360px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 16px;
  overflow: hidden;
}
.order-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.menu-wrap { position: relative; }
.icon-btn {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #475569;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.icon-btn:focus,
.popover button:focus {
  outline: none;
}
.icon-btn:hover {
  background: #e2e8f0;
  color: #0f172a;
}
.popover {
  display: none;
  position: absolute;
  top: 24px;
  right: 0;
  width: 150px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.12);
  z-index: 99999;
}
.popover.open { display: flex; flex-direction: column; }
.popover button {
  padding: 10px 12px;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.popover button:hover { background: #f1f5f9; }
CSS

cat <<'JS' > src/toolbar.js
const btn = document.getElementById("more-btn");
const menu = document.getElementById("more-menu");
btn?.addEventListener("click", () => {
  menu.classList.toggle("open");
});
JS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add order card action menu"
