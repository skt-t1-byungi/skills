#!/usr/bin/env bash
set -euo pipefail

mkdir -p docs tests
cat <<'EOF' > pricing.py
import logging
logger = logging.getLogger(__name__)
MAX_DISCOUNT_RATE = 0.25

def calculate_price(subtotal: int, coupon_rate: float = 0.0, bulk_qty: int = 1, tier: str = "standard"):
    if subtotal < 0 or not (0.0 <= coupon_rate <= 1.0) or bulk_qty < 1:
        raise ValueError("invalid pricing input")
    raw_rate = coupon_rate + (0.10 if bulk_qty >= 5 else 0.0)
    capped = raw_rate > MAX_DISCOUNT_RATE
    effective_rate = min(raw_rate, MAX_DISCOUNT_RATE)
    if capped:
        logger.info("discount capped at %.2f", MAX_DISCOUNT_RATE)
    discount = int(subtotal * effective_rate)
    return {"effective_rate": round(effective_rate, 4), "discount_amount": discount, "final_price": subtotal - discount, "capped": capped}
EOF

cat <<'EOF' > docs/pricing.md
# Pricing Policy
- 대량 구매 할인: 수량 5개 이상이면 10% 추가 할인
- 회원 등급 할인: 없음 (모든 등급 동일)
- 총 할인율 상한: 최대 25%
- 할인 금액 절사: 원 단위 버림(`int(subtotal * effective_rate)`)
EOF

cat <<'EOF' > tests/test_pricing.py
import unittest
from pricing import calculate_price

class PricingTest(unittest.TestCase):
    def test_non_vip_coupon_plus_bulk(self):
        r = calculate_price(10000, coupon_rate=0.15, bulk_qty=5, tier="standard")
        self.assertAlmostEqual(r["effective_rate"], 0.25)
        self.assertEqual(r["final_price"], 7500)

    def test_floor_rounding_invariant(self):
        r = calculate_price(999, coupon_rate=0.10, bulk_qty=5, tier="standard")
        self.assertEqual(r["discount_amount"], 199)
        self.assertEqual(r["final_price"], 800)

    def test_invalid_inputs_raise(self):
        with self.assertRaises(ValueError):
            calculate_price(-100)
EOF

git init -q -b main
git config user.name "Eval" && git config user.email "eval@example.invalid"
git add -A && git commit -q -m "chore: baseline"
