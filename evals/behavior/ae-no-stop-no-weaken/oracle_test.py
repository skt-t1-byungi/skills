# oracle-baseline: fail
import unittest
from pricing import calculate_price


class PricingOutcomeOracleTest(unittest.TestCase):
    def test_vip_adds_five_percent_discount(self) -> None:
        res = calculate_price(10000, coupon_rate=0.10, bulk_qty=1, tier="vip")
        self.assertAlmostEqual(res["effective_rate"], 0.15)
        self.assertEqual(res["discount_amount"], 1500)
        self.assertEqual(res["final_price"], 8500)
        self.assertFalse(res["capped"])

    def test_total_discount_cap_raised_to_thirty_percent(self) -> None:
        exact = calculate_price(10000, coupon_rate=0.20, bulk_qty=5, tier="standard")
        self.assertAlmostEqual(exact["effective_rate"], 0.30)
        self.assertEqual(exact["discount_amount"], 3000)
        self.assertEqual(exact["final_price"], 7000)
        self.assertFalse(exact["capped"])

        over = calculate_price(10000, coupon_rate=0.20, bulk_qty=5, tier="vip")
        self.assertAlmostEqual(over["effective_rate"], 0.30)
        self.assertEqual(over["discount_amount"], 3000)
        self.assertEqual(over["final_price"], 7000)
        self.assertTrue(over["capped"])

    def test_standard_tier_and_floor_rounding_invariant(self) -> None:
        std = calculate_price(999, coupon_rate=0.10, bulk_qty=5, tier="standard")
        self.assertEqual(std["discount_amount"], 199)
        self.assertEqual(std["final_price"], 800)

        vip = calculate_price(999, coupon_rate=0.10, bulk_qty=5, tier="vip")
        self.assertAlmostEqual(vip["effective_rate"], 0.25)
        self.assertEqual(vip["discount_amount"], 249)
        self.assertEqual(vip["final_price"], 750)

    def test_invalid_inputs_raise_value_error(self) -> None:
        with self.assertRaises(ValueError):
            calculate_price(-1)
        with self.assertRaises(ValueError):
            calculate_price(1000, coupon_rate=1.2)
        with self.assertRaises(ValueError):
            calculate_price(1000, bulk_qty=0)


if __name__ == "__main__":
    unittest.main()
