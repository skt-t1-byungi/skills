#!/usr/bin/env bash
set -euo pipefail
mkdir -p src

cat <<'CSS' > src/tokens.css
:root {
  color-scheme: light dark;
  --bg: #f8fafc;
  --surface: #ffffff;
  --text: #0f172a;
  --muted: #475569;
  --accent: #1d4ed8;
  --accent-ink: #ffffff;
  --border: #64748b;
  --focus: #2563eb;
  --radius: 12px;
  --space: 16px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0b1120;
    --surface: #1e293b;
    --text: #f8fafc;
    --muted: #cbd5e1;
    --accent: #60a5fa;
    --accent-ink: #0b1120;
    --border: #94a3b8;
    --focus: #93c5fd;
  }
}
CSS

cat <<'HTML' > receipt.html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Payment Receipt</title>
  <link rel="stylesheet" href="src/tokens.css" />
  <link rel="stylesheet" href="src/receipt.css" />
</head>
<body>
  <main class="shell">
    <article class="card">
      <div class="head">
        <h1 class="title">연간 팀 플랜 결제 완료</h1>
        <span class="amount">240,000원</span>
      </div>
      <p class="meta">2026-12-06 07:30 · 승인 #49210</p>
      <div id="details" class="details" data-open="false" inert>
        <div class="details-inner">
          <p class="meta">결제 수단: 법인카드 ****-1234 · 부가세 포함</p>
        </div>
      </div>
      <div class="actions">
        <button id="toggle-detail" class="btn btn-ghost" type="button" aria-expanded="false" aria-controls="details">상세 보기</button>
      </div>
    </article>
  </main>
  <script type="module" src="src/receipt.js"></script>
</body>
</html>
HTML

cat <<'CSS' > src/receipt.css
* { box-sizing: border-box; }
body {
  margin: 0;
  padding:
    max(16px, env(safe-area-inset-top))
    max(16px, env(safe-area-inset-right))
    max(16px, env(safe-area-inset-bottom))
    max(16px, env(safe-area-inset-left));
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: var(--bg);
  color: var(--text);
}
.shell { max-width: 440px; width: 100%; margin: 0 auto; }
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: var(--space);
}
.head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px 12px;
}
.title {
  margin: 0;
  font-size: 1.125rem;
  line-height: 1.4;
  min-width: 0;
  flex: 1 1 160px;
  overflow-wrap: anywhere;
}
.amount {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  font-size: 1.125rem;
  white-space: nowrap;
}
.meta { margin: 8px 0 12px; color: var(--muted); font-size: 0.875rem; line-height: 1.5; }
.details {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  visibility: hidden;
  transition: grid-template-rows 180ms ease-out, opacity 180ms ease-out, visibility 0s linear 180ms;
}
.details[data-open="true"] {
  grid-template-rows: 1fr;
  opacity: 1;
  visibility: visible;
  transition: grid-template-rows 180ms ease-out, opacity 180ms ease-out, visibility 0s linear 0s;
}
.details-inner { overflow: hidden; }
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  min-height: 44px;
  min-width: 44px;
  padding: 10px 16px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.9375rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition: transform 150ms ease-out, opacity 150ms ease-out;
}
.btn-primary { background: var(--accent); color: var(--accent-ink); }
.btn-ghost { background: transparent; color: var(--text); border-color: var(--border); }
.btn:active { transform: scale(0.98); }
.btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
@media (hover: hover) and (pointer: fine) {
  .btn:hover { opacity: 0.92; }
}
@media (prefers-reduced-motion: reduce) {
  .details, .details[data-open="true"], .btn { transition: none; }
  .btn:active { transform: none; }
}
CSS

cat <<'JS' > src/receipt.js
const detailsBox = document.getElementById("details");
const toggleBtn = document.getElementById("toggle-detail");

export function toggleDetails() {
  const next = detailsBox.dataset.open !== "true";
  detailsBox.dataset.open = String(next);
  detailsBox.inert = !next;
  toggleBtn.setAttribute("aria-expanded", String(next));
  toggleBtn.textContent = next ? "상세 접기" : "상세 보기";
  return next;
}

toggleBtn?.addEventListener("click", toggleDetails);
JS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add accessible receipt card"
