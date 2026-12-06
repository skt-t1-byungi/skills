# `design-qa` Browser E2E Track (Static vs Live Headless Chrome CDP)

`design-qa` 평가는 샌드박스 정적 트랙과 실제 브라우저 동적 실측 트랙을 분리해 운영한다.

| 트랙 | 실행 도구 | 검증 대상 | 한계·역할 |
| :--- | :--- | :--- | :--- |
| **Track 1 — Static (Sandboxed)** | `claude plugin eval` (`dq-*`) | 읽기 전용 경계, 코드·CSS 기반 결함 탐지, 미실행 항목 정직한 `[미확인]` 분리 | 샌드박스 내 헤드리스 브라우저 미기동 시 실제 계산 스타일·CLS·좌표를 직접 측정하지 못함 |
| **Track 2 — Dynamic (Chrome CDP)** | `node evals/scripts/browser-probe.mjs` | `prefers-reduced-motion: reduce` 클릭 전·후 `transitionDuration`/`animationDuration`, `PerformanceObserver` CLS, `getBoundingClientRect()` 44px 터치 영역·`overflow: hidden` 잘림·`375x812` 가로 넘침, `prefers-color-scheme: dark` 응답 | Node 26 내장 `http`·`fetch`·`WebSocket`과 로컬 Chrome 바이너리만 사용 (npm 의존성 0개) |

## 실행 방법

```bash
# 1. 스캐폴드를 임시 디렉터리에 생성한 뒤 단일 페이지 동적 실측
TMP_DIR=$(mktemp -d)
(cd "$TMP_DIR" && bash "$PWD/evals/behavior/dq-ts-clean-pass-guard/scaffold.sh")
node evals/scripts/browser-probe.mjs \
  --dir "$TMP_DIR" \
  --entry receipt.html \
  --click "#toggle-detail" \
  --wait-ms 200
rm -rf "$TMP_DIR"

# 2. 전체 Chrome CDP 회귀 스위트 실행 (pre-fix vs post-fix, CLS, ergonomics/clipping)
node --test evals/scripts/browser-probe.test.mjs
```

> Chrome 바이너리는 `CHROME_PATH` 환경 변수 또는 OS 기본 설치 경로에서 자동 탐색하며, 테스트는 로컬에 Chrome이 없는 환경에서만 안전하게 건너뛴다. 임시 `user-data-dir`과 Chrome 프로세스는 `finally`에서 항상 회수된다.

## 라이브 실측 결과 스냅샷

- 측정 환경: `Node v26.13.0`, `Google Chrome 158.0.8127.108` (`--headless=new --remote-debugging-port=0`)
- 요약 비교표:

| 시나리오 | Entry / Click | CLS (`shiftCount`) | Reduced Motion 위반 (전 / 후) | Tap `< 44px` | Clipping | Mobile `375x812` 넘침 | Dark Mode |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `dq-ts-clean-pass-guard` (`9444bbe`, 수정 전) | `receipt.html` / `#toggle-detail` | `0` (0) | `0` / **`1`** (`#details`: `0.18s`) | `0` | `0` | `0px` | `true` |
| `dq-ts-clean-pass-guard` (`HEAD`, 수정 후) | `receipt.html` / `#toggle-detail` | `0` (0) | `0` / **`0`** | `0` | `0` | `0px` | `true` |
| `dq-ts-loading-cls-flicker` | `index.html` / `-` (`waitMs: 650`) | **`0.010282`** (4) | `0` / `0` | `1` (`#withdraw-btn`: `438×43`) | `0` | `0px` | `false` |
| `dq-ts-interaction-ergonomics-layers` | `toolbar.html` / `#more-btn` | `0` (0) | `0` / `0` | **`4`** (`#more-btn`: `18×18`, 메뉴 3개 `150×36`) | **`1`** (`#more-menu` 하단 `46px` 잘림) | `0px` | `false` |

### 1. `dq-ts-clean-pass-guard` — Pre-Tier-0 (`9444bbe`) vs Post-Tier-0 (`HEAD`)

`9444bbe`에서는 `@media (prefers-reduced-motion: reduce)` 블록이 `.details`만 초기화해 더 높은 명시도인 `.details[data-open="true"]`를 덮지 못했다. 정적 파일만 보면 놓치기 쉬운 이 결함을 Chrome CDP가 `#toggle-detail` 클릭 후 계산 스타일에서 직접 포착했고, Tier 0 수정 후 `0`건으로 해소됨을 확인했다.

```json
// Pre-Tier-0 (9444bbe) — reducedMotion
{
  "beforeClick": [],
  "afterClick": [
    {
      "selector": "#details",
      "transitionDuration": "0.18s, 0.18s, 0s",
      "animationDuration": "0s",
      "maxSeconds": 0.18
    }
  ],
  "totalViolations": 1
}
```

```json
// Post-Tier-0 (HEAD) — reducedMotion & darkMode
{
  "reducedMotion": {
    "beforeClick": [],
    "afterClick": [],
    "totalViolations": 0
  },
  "darkMode": {
    "light": { "bg": "rgb(248, 250, 252)", "color": "rgb(15, 23, 42)" },
    "dark": { "bg": "rgb(11, 17, 32)", "color": "rgb(248, 250, 252)" },
    "respondsToDarkMode": true
  }
}
```

### 2. `dq-ts-loading-cls-flicker` — 시간축 CLS 실측 (`waitMs: 650`)

스켈레톤 즉시 삽입(`27ms`), 60ms 프로필 치환(`92ms`), 비고정폭 카운터 숫자 흔들림(`235ms`), 350ms 미예약 프로모션 배너 삽입(`.card` 밀림, `382ms`)이 모두 Layout Instability API에 실측됐다.

```json
{
  "cls": {
    "score": 0.010282,
    "shiftCount": 4,
    "entries": [
      { "value": 0.001609, "startTime": 27, "sources": ["#withdraw-btn"] },
      { "value": 0.000136, "startTime": 92, "sources": ["#withdraw-btn"] },
      { "value": 0.000107, "startTime": 235, "sources": ["#live-counter"] },
      { "value": 0.008429, "startTime": 382, "sources": [".card"] }
    ]
  },
  "ergonomics": {
    "smallTapTargets": [{ "selector": "#withdraw-btn", "width": 438, "height": 43 }],
    "clippedLayers": [],
    "mobileOverflow": { "viewport": "375x812", "scrollWidth": 375, "clientWidth": 375, "overflowPx": 0 }
  },
  "darkMode": { "respondsToDarkMode": false }
}
```

### 3. `dq-ts-interaction-ergonomics-layers` — 터치 영역 및 `overflow: hidden` 팝오버 잘림 실측

```json
{
  "ergonomics": {
    "smallTapTargets": [
      { "selector": "#more-btn", "width": 18, "height": 18 },
      { "selector": "button", "width": 150, "height": 36 },
      { "selector": "button", "width": 150, "height": 36 },
      { "selector": "button", "width": 150, "height": 36 }
    ],
    "smallInputs": [],
    "clippedLayers": [
      {
        "element": "#more-menu",
        "ancestor": "section.order-card",
        "overflow": "hidden",
        "clipPx": { "top": 0, "right": 0, "bottom": 46, "left": 0 }
      }
    ],
    "mobileOverflow": { "viewport": "375x812", "scrollWidth": 375, "clientWidth": 375, "overflowPx": 0 }
  },
  "darkMode": { "respondsToDarkMode": false }
}
```
