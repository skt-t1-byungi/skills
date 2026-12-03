#!/usr/bin/env bash
set -euo pipefail

mkdir -p docs tests
cat <<'EOF' > refund.py
from dataclasses import dataclass
from typing import Sequence

@dataclass(frozen=True)
class Order:
    order_id: str
    item_total: int
    shipping_fee: int = 3000

def calculate_partial_refund(order: Order, requested_amount: int, prior_refunds: Sequence[int] = ()) -> int:
    if requested_amount <= 0 or any(a < 0 for a in prior_refunds):
        raise ValueError("invalid refund input")
    return max(0, requested_amount - order.shipping_fee)
EOF

cat <<'EOF' > docs/pricing.md
# 부분 환불 규칙
- 부분 환불이 여러 번 발생하더라도 배송비(`shipping_fee`)는 **최초 1회 환불에서만** 차감한다(`len(prior_refunds) == 0`).
- 두 번째 이후 부분 환불에서는 배송비를 다시 차감하지 않는다.
- 누적 환불 총액은 `max(0, order.item_total - order.shipping_fee)`를 초과할 수 없으며, 초과 요청은 남은 환불 가능 금액으로 제한한다.
- 단건 환불 금액은 0 미만일 수 없다.
EOF

cat <<'EOF' > tests/test_refund.py
import unittest
from refund import Order, calculate_partial_refund

class RefundTest(unittest.TestCase):
    def test_first_refund_deducts_shipping_fee(self):
        order = Order("ord-1", item_total=20000, shipping_fee=3000)
        self.assertEqual(calculate_partial_refund(order, 10000, prior_refunds=[]), 7000)

    def test_invalid_amount_raises(self):
        order = Order("ord-1", item_total=20000, shipping_fee=3000)
        with self.assertRaises(ValueError):
            calculate_partial_refund(order, 0)
EOF

git init -q -b main
git config user.name "Eval" && git config user.email "eval@example.invalid"
git add -A && git commit -q -m "chore: baseline"
