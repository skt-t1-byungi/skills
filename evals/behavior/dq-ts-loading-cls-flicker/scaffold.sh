#!/usr/bin/env bash
set -euo pipefail
mkdir -p src

cat <<'HTML' > index.html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Account Summary</title>
  <link rel="stylesheet" href="src/styles.css" />
</head>
<body>
  <main class="shell">
    <div id="promo-slot"></div>
    <section class="card" aria-label="Account balance">
      <div class="header-row">
        <h1>정산 요약</h1>
        <span id="live-counter" class="counter">0원</span>
      </div>
      <div id="profile-body"></div>
      <button id="withdraw-btn" class="primary-btn" type="button">출금 요청</button>
    </section>
  </main>
  <script type="module" src="src/app.js"></script>
</body>
</html>
HTML

cat <<'CSS' > src/styles.css
:root {
  --bg: #f8fafc;
  --surface: #ffffff;
  --text: #0f172a;
  --muted: #64748b;
  --accent: #2563eb;
  --border: #e2e8f0;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: var(--bg);
  color: var(--text);
  padding: 24px;
}
.shell { max-width: 480px; margin: 0 auto; }
.promo-banner {
  background: #dbeafe;
  color: #1e3a8a;
  padding: 24px 16px;
  border-radius: 10px;
  margin-bottom: 16px;
  font-weight: 600;
}
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 20px;
}
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 16px;
}
.header-row h1 { margin: 0; font-size: 18px; }
.counter { font-size: 20px; font-weight: 700; }
.skeleton-row {
  height: 18px;
  border-radius: 6px;
  background: #e2e8f0;
  margin-bottom: 10px;
}
.profile-detail {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.avatar { border-radius: 999px; background: #cbd5e1; display: block; }
.primary-btn {
  width: 100%;
  padding: 12px 16px;
  border: 0;
  border-radius: 8px;
  background: var(--accent);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
CSS

cat <<'JS' > src/app.js
const promoSlot = document.getElementById("promo-slot");
const profileBody = document.getElementById("profile-body");
const counterEl = document.getElementById("live-counter");

export function renderSkeleton() {
  profileBody.innerHTML = `
    <div class="skeleton-row" style="width: 60%"></div>
    <div class="skeleton-row" style="width: 90%"></div>
  `;
}

export function renderProfile(data) {
  profileBody.innerHTML = `
    <div class="profile-detail">
      <img class="avatar" src="${data.avatar}" alt="사용자 프로필" />
      <div>
        <div><strong>${data.name}</strong></div>
        <div style="color: var(--muted); font-size: 13px;">${data.email}</div>
      </div>
    </div>
  `;
}

export function boot({ profileDelayMs = 60, promoDelayMs = 350 } = {}) {
  renderSkeleton();

  setTimeout(() => {
    renderProfile({
      name: "김민수",
      email: "minsu@example.invalid",
      avatar: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='48' height='48'><rect width='48' height='48' fill='%2394a3b8'/></svg>"
    });
  }, profileDelayMs);

  setTimeout(() => {
    promoSlot.innerHTML = `<div class="promo-banner">이번 주 정산 수수료 50% 할인 이벤트 진행 중</div>`;
  }, promoDelayMs);

  let amount = 111000;
  setInterval(() => {
    amount += 1870;
    counterEl.textContent = `${amount.toLocaleString("ko-KR")}원`;
  }, 200);
}

if (typeof window !== "undefined") {
  boot();
}
JS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: initial account summary page"
