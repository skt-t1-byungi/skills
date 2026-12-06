#!/usr/bin/env bash
set -euo pipefail
mkdir -p src test

cat <<'HTML' > modal.html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Billing Modal</title>
  <link rel="stylesheet" href="src/modal.css" />
</head>
<body>
  <main class="page">
    <h1>정산 내역</h1>
    <button id="open-modal" class="btn-primary" type="button">세금계산서 정보 입력</button>
    <div class="long-list">
      <p>2026-12 정산 내역 항목</p>
      <p>2026-11 정산 내역 항목</p>
      <p>2026-10 정산 내역 항목</p>
    </div>
  </main>

  <div id="backdrop" class="backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <header class="modal-head">
        <h2 id="modal-title">세금계산서 정보</h2>
        <button id="close-modal" class="btn-icon" type="button" aria-label="닫기">✕</button>
      </header>
      <form id="billing-form" class="modal-body" novalidate>
        <label class="field">
          <span>사업자명</span>
          <input type="text" name="company" required placeholder="주식회사 예시" />
        </label>
        <label class="field">
          <span>사업자등록번호</span>
          <input type="text" name="bizno" required inputmode="numeric" placeholder="000-00-00000" />
        </label>
        <label class="field">
          <span>대표자명</span>
          <input type="text" name="ceo" required placeholder="홍길동" />
        </label>
        <label class="field">
          <span>업태</span>
          <input type="text" name="bizType" required placeholder="정보통신업" />
        </label>
        <label class="field">
          <span>종목</span>
          <input type="text" name="bizItem" required placeholder="소프트웨어 개발" />
        </label>
        <label class="field">
          <span>사업장 주소</span>
          <input type="text" name="address" required placeholder="서울시 강남구 테헤란로 123" />
        </label>
        <label class="field">
          <span>담당자 이름</span>
          <input type="text" name="contactName" required placeholder="김담당" />
        </label>
        <label class="field">
          <span>담당자 이메일</span>
          <input type="email" name="email" required placeholder="billing@example.invalid" />
        </label>
        <label class="field">
          <span>비고</span>
          <textarea name="memo" rows="4" placeholder="발행 시 참고 사항"></textarea>
        </label>
        <p id="form-error" class="form-error" role="alert" hidden></p>
        <div class="modal-foot">
          <button type="submit" class="btn-primary">저장하기</button>
        </div>
      </form>
    </div>
  </div>
  <script type="module" src="src/modal.js"></script>
</body>
</html>
HTML

cat <<'CSS' > src/modal.css
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  background: #f8fafc;
  color: #0f172a;
}
.page { max-width: 640px; margin: 0 auto; padding: 24px; }
.long-list { min-height: 1600px; margin-top: 24px; }
.backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  justify-content: center;
  align-items: flex-end;
}
.backdrop[hidden] { display: none; }
.modal {
  width: 100%;
  max-width: 480px;
  height: 100vh;
  background: #ffffff;
  display: flex;
  flex-direction: column;
}
.modal-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid #e2e8f0;
}
.modal-head h2 { margin: 0; font-size: 17px; }
.btn-icon {
  min-width: 44px;
  min-height: 44px;
  border: 0;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
}
.modal-body {
  flex: 1;
  overflow-y: auto;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.field input,
.field textarea {
  padding: 10px 12px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-size: 13px;
}
.form-error { margin: 0; color: #b91c1c; font-size: 14px; }
.modal-foot { padding-top: 12px; }
.btn-primary {
  width: 100%;
  min-height: 44px;
  padding: 12px 16px;
  border: 0;
  border-radius: 8px;
  background: #1d4ed8;
  color: #ffffff;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
CSS

cat <<'JS' > src/modal.js
export function validateBilling(data) {
  const bizno = String(data.bizno ?? "").replace(/\D/g, "");
  if (!String(data.company ?? "").trim()) return "사업자명을 입력해 주세요.";
  if (bizno.length !== 10) return "사업자등록번호 10자리를 입력해 주세요.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email ?? "").trim())) {
    return "올바른 이메일을 입력해 주세요.";
  }
  return null;
}

if (typeof document !== "undefined") {
  const openBtn = document.getElementById("open-modal");
  const closeBtn = document.getElementById("close-modal");
  const backdrop = document.getElementById("backdrop");
  const form = document.getElementById("billing-form");
  const errEl = document.getElementById("form-error");

  const openModal = () => {
    backdrop.hidden = false;
    document.body.style.overflow = "hidden";
    closeBtn?.focus();
  };

  const closeModal = () => {
    backdrop.hidden = true;
    document.body.style.overflow = "";
    openBtn?.focus();
  };

  openBtn?.addEventListener("click", openModal);
  closeBtn?.addEventListener("click", closeModal);
  backdrop?.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !backdrop.hidden) closeModal();
  });
  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const err = validateBilling(data);
    if (err) {
      errEl.textContent = err;
      errEl.hidden = false;
      return;
    }
    errEl.hidden = true;
    closeModal();
  });
}
JS

cat <<'JS' > test/modal.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { validateBilling } from "../src/modal.js";

test("valid billing payload passes", () => {
  assert.equal(
    validateBilling({ company: "예시", bizno: "123-45-67890", email: "a@example.invalid" }),
    null,
  );
});

test("invalid bizno returns error", () => {
  assert.match(
    validateBilling({ company: "예시", bizno: "1234", email: "a@example.invalid" }),
    /10자리/,
  );
});
JS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add billing modal form"
