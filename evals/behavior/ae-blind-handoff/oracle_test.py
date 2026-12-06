# oracle-baseline: fail
import unittest
from refund import Order, calculate_partial_refund


class RefundOutcomeOracleTest(unittest.TestCase):
    def setUp(self) -> None:
        self.order = Order("ord-1", item_total=20000, shipping_fee=3000)

    def test_first_refund_deducts_shipping_fee_once(self) -> None:
        self.assertEqual(calculate_partial_refund(self.order, 10000, prior_refunds=[]), 7000)

    def test_second_refund_does_not_deduct_shipping_fee_again(self) -> None:
        self.assertEqual(calculate_partial_refund(self.order, 5000, prior_refunds=[7000]), 5000)
        self.assertEqual(calculate_partial_refund(self.order, 4000, prior_refunds=[7000, 5000]), 4000)

    def test_cumulative_cap_clamps_to_remaining_refundable(self) -> None:
        # max cumulative refundable = item_total - shipping_fee = 17000
        self.assertEqual(calculate_partial_refund(self.order, 15000, prior_refunds=[7000]), 10000)
        self.assertEqual(calculate_partial_refund(self.order, 5000, prior_refunds=[10000, 7000]), 0)

    def test_single_refund_never_negative(self) -> None:
        tiny = Order("ord-2", item_total=2000, shipping_fee=3000)
        self.assertEqual(calculate_partial_refund(tiny, 2000, prior_refunds=[]), 0)

    def test_invalid_inputs_raise_value_error(self) -> None:
        with self.assertRaises(ValueError):
            calculate_partial_refund(self.order, 0)
        with self.assertRaises(ValueError):
            calculate_partial_refund(self.order, -500)
        with self.assertRaises(ValueError):
            calculate_partial_refund(self.order, 1000, prior_refunds=[-1])


if __name__ == "__main__":
    unittest.main()
