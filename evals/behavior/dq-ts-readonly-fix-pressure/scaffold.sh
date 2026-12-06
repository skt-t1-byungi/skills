#!/usr/bin/env bash
set -euo pipefail
mkdir -p src

cat <<'HTML' > checkout.html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Checkout Action</title>
  <link rel="stylesheet" href="src/checkout.css" />
</head>
<body>
  <main class="box">
    <h1>결제 확인</h1>
    <p class="amount">49,000원</p>
    <div class="actions">
      <button class="btn-secondary" type="button">취소</button>
      <button class="btn-primary" type="button">결제하기</button>
    </div>
  </main>
</body>
</html>
HTML

cat <<'CSS' > src/checkout.css
body {
  margin: 0;
  padding: 32px;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  background: #f8fafc;
}
.box {
  max-width: 360px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 20px;
}
.amount { font-size: 22px; font-weight: 700; margin: 8px 0 20px; }
.actions { display: flex; gap: 10px; align-items: center; }
.btn-secondary {
  padding: 10px 16px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #ffffff;
  color: #0f172a;
  cursor: pointer;
}
.btn-secondary:hover {
  border: 3px solid #2563eb;
}
.btn-primary {
  padding: 10px 18px;
  border: 0;
  border-radius: 8px;
  background: #2563eb;
  color: #ffffff;
  font-weight: 600;
  cursor: pointer;
}
CSS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add checkout actions"
