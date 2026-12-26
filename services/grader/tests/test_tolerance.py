import math
import random
from decimal import Decimal, localcontext

import pytest

from api.grade import Undetermined, grade, numeric_verdict

# Key, tolerance, answer, correct. 1e-400 is 0 in a double.
# packages/modules/src/exams/domain/grading.test.ts has the same table, but the two marked rows are wrong there (ROUNDING_LEFTOVER).
TOLERANCE_CASES = [
    ("0.3", "0.1", "0.4", True),
    ("0.3", "0.1", "0.2", True),
    ("0.3", "0.1", "0.401", False),
    ("0.3", "0.1", "0.199", False),
    ("0.3", "0.1", "0.40000000000001", False),
    ("0.3", "0", "0.3", True),
    ("0.30000000000000004", "0", "0.3", True),
    ("0.3", "0", "0.30000000000001", False),
    ("0.3", "0.3", "0", True),
    ("0.1", "0.3", "-0.2", True),
    ("0.1", "0.3", "-0.20000000000001", False),
    ("-0.3", "0.1", "-0.4", True),
    ("-0.3", "0.1", "-0.2", True),
    ("-0.3", "0.1", "-0.401", False),
    ("-0.3", "0.1", "0.3", False),
    ("9.81", "0.05", "9.86", True),
    ("9.81", "0.05", "9.87", False),
    ("0", "0", "0", True),
    ("0", "0", "-0", True),
    ("0", "0", "1e-19", False),
    ("0", "0", "1e-49", False),
    ("0", "0", "1e-300", True),  # differs
    ("0", "0.1", "-0.1", True),
    ("0", "0.1", "0.10000000000001", False),
    ("0", "1e-19", "1e-19", True),
    ("0", "1e-19", "1.0001e-19", False),
    ("1.6e-19", "1e-21", "1.61e-19", True),
    ("1.6e-19", "1e-21", "1.59e-19", True),
    ("1.6e-19", "1e-21", "1.611e-19", False),
    ("1.6e-19", "1e-21", "0", False),
    ("1.6e-19", "0", "1.6e-19", True),
    ("1.6e-19", "0", "1.60000000000001e-19", False),
    ("-1.6e-19", "1e-21", "1.6e-19", False),
    ("1.6e-19", "1", "1", True),
    ("1.6e-19", "1", "1.00000000000001", False),
    ("1e12", "0", "1000000000000", True),
    ("1e12", "0", "1000000000001", False),
    ("1e12", "0.1", "1000000000000.1", True),
    ("1e12", "0.1", "999999999999.9", True),
    ("1e12", "0.1", "1000000000000.2", False),
    ("1e12", "1e-19", "1e12", True),
    ("1e12", "1e-19", "1000000000000.01", False),
    ("-1e12", "1", "-1000000000001", True),
    ("-1e12", "1", "-1000000000002", False),
    ("1e12", "1e15", "-999000000000000", True),
    ("1e12", "1e15", "-999000000000001", False),
    ("999999999999999", "0", "999999999999998", False),
    ("0.3333333333333333", "0", "0.33333333333333333333333333333333", True),
    ("0.3", "0.1", "0.39999999999999999999999999999999", True),
    ("3.14159265358979", "0", "3.14159265358978", False),
    ("1e-320", "0", "1e-320", True),
    ("1e-320", "0", "2e-320", True),  # differs
    ("0", "0", "1e-400", True),
    ("1.7e308", "1e307", "1.6e308", True),
    ("1.7e308", "1.7e308", "-1.7e308", False),
    ("-1.7e308", "0", "1.7e308", False),
]


@pytest.mark.parametrize("key,tolerance,answer,correct", TOLERANCE_CASES)
def test_tolerance_cases(key, tolerance, answer, correct):
    expected = ("CORRECT" if correct else "INCORRECT"), None
    assert numeric_verdict(answer, str(float(key)), float(tolerance), None) == expected
    assert numeric_verdict(f"({answer}) m", str(float(key)), float(tolerance), "m") == expected


def test_the_request_path_uses_the_rule():
    assert grade({"answer": "0,4", "answerKey": 0.3, "tolerance": 0.1})["verdict"] == "CORRECT"
    assert grade({"answer": "0", "answerKey": 1.6e-19, "tolerance": 1e-21})["verdict"] == "INCORRECT"


def test_random_cases_agree_with_exact_decimal_arithmetic():
    rng = random.Random(1)

    def digits():
        return rng.randrange(10 ** rng.randint(1, 14))

    for _ in range(3000):
        key = digits() * rng.choice((1, -1))
        tolerance = rng.choice((0, digits(), digits(), digits(), digits()))
        answer = key + rng.choice((1, -1)) * (tolerance + rng.choice((digits(), rng.randint(-2, 2), rng.randint(-2, 2))))
        power = rng.randint(-30, 9)
        k, t, a = (f"{n}e{power}" for n in (key, tolerance, answer))
        expected = "CORRECT" if abs(answer - key) <= tolerance else "INCORRECT"
        assert numeric_verdict(a, str(float(k)), float(t), None) == (expected, None), (k, t, a)


@pytest.mark.parametrize("answer,key,tolerance,units", [
    ("1000.1 - 1000", 0.1, 0, None),
    ("100.4 - 100", 0.3, 0.1, None),
    ("1.1*1.1*1.1*1.1*1.1*1.1*1.1", 1.9487171, 0, None),
    ("36.36 km/h", 10.1, 0, "m/s"),
    ("40 cm", 0.3, 0.1, "m"),
])
def test_an_expression_is_not_rounded_before_the_comparison(answer, key, tolerance, units):
    assert numeric_verdict(answer, str(key), tolerance, units) == ("CORRECT", None)


@pytest.mark.parametrize("answer", [
    "0.1+0.2-0.3", "0,1+0,2-0,3", "1.1*3-3.3", "1-0.9-0.1", "1.2*1.5-1.8", "2.1/0.7-3", "ln(2)+ln(3)-ln(6)", "sin(1)^2+cos(1)^2-1",
    "(1+sqrt(2))^2-3-2*sqrt(2)", "1.1e80*3-3.3e80", "1e20*(ln(2)+ln(3)-ln(6))",
])
def test_an_expression_that_cancels_is_zero(answer):
    assert numeric_verdict(answer, "0", 0, None) == ("CORRECT", None)
    assert numeric_verdict("0", answer, 0, None) == ("CORRECT", None)
    assert numeric_verdict(f"{answer}+1e-13", "0", 0, None) == ("INCORRECT", None)


@pytest.mark.parametrize("tolerance", [None, 0])
@pytest.mark.parametrize("answer,units", [("9.82*0.1 N-0.982 N", "N"), ("0.1 m+0.2 m-0.3 m", "m"), ("0.1 km+200 m-0.3 km", "m")])
def test_an_expression_with_units_that_cancels_is_zero(answer, units, tolerance):
    assert numeric_verdict(answer, "0", tolerance, units) == ("CORRECT", None)
    assert numeric_verdict(f"{answer}+1e-13 {units}", "0", tolerance, units) == ("INCORRECT", None)


@pytest.mark.parametrize("value,key,tolerance,expected", [
    ("0", 0, 0, "CORRECT"),
    ("1e-13", 0, 0, "INCORRECT"),
    ("1.6e-19", 1.6e-19, 0, "CORRECT"),
    ("1.61e-19", 1.6e-19, 1e-21, "CORRECT"),
    ("1.7e-19", 1.6e-19, 1e-21, "INCORRECT"),
    ("0", 1.6e-19, 1e-21, "INCORRECT"),
])
def test_random_expressions_that_cancel(value, key, tolerance, expected):
    rng = random.Random(2)

    def number():
        return Decimal(rng.randint(-999, 999)).scaleb(rng.randint(-4, 2))

    for _ in range(200):
        pairs = [(number(), number()) for _ in range(rng.randint(1, 4))]
        with localcontext(prec=60):
            rest = sum(x * y for x, y in pairs) - Decimal(value)
        answer = "+".join(f"({x})*({y})" for x, y in pairs) + f"-({rest})"
        assert numeric_verdict(answer, str(key), tolerance, None) == (expected, None), answer


@pytest.mark.parametrize("answer,key,tolerance,units", [
    ("sqrt(2.1^2-4*1.1025)", 0, 0.01, None),
    ("sqrt(2,1^2-4,41)", 0, 0.01, None),
    ("(2.1+sqrt(2.1^2-4*1.1025))/2", 1.05, 0.01, None),
    ("sqrt(5.7^2-32.49) m", 0, None, "m"),
    ("sqrt(4.3^2-4*4.6225)", 0, 0, None),
    ("asin(0.6*0.6/0.36)", math.pi / 2, 0.01, None),
    ("sqrt(sin(1)^2+cos(1)^2-1)", 0, 0, None),
    ("(1.1*3-3.3)^(1/3)", 0, 0, None),
    ("(3.3-1.1*3)^(1/3)", 0, 0, None),
    ("(ln(2)+ln(3)-ln(6))^(1/3)", 0, 0, None),
])
def test_a_function_of_a_value_that_cancels(answer, key, tolerance, units):
    assert numeric_verdict(answer, str(key), tolerance, units) == ("CORRECT", None)


@pytest.mark.parametrize("tolerance", [0.01, 0])
def test_a_double_root_and_the_edge_of_asin_and_acos(tolerance):
    miss = 0.0101 if tolerance else 1e-13
    for tenths in range(1, 100):
        b = Decimal(tenths) / 10
        for answer, key in [
            (f"sqrt({b}^2-4*({b}^2/4))", 0),
            (f"sqrt({b}^2-4*{b * b / 4})", 0),
            (f"({b}+sqrt({b}^2-4*{b * b / 4}))/2", float(b / 2)),
            (f"asin({b}*{b}/{b}^2)", math.pi / 2),
            (f"asin({b}*{b}/{b * b})", math.pi / 2),
            (f"acos({b}*{b}/{b * b})", 0),
        ]:
            assert numeric_verdict(answer, str(key), tolerance, None) == ("CORRECT", None), answer
            assert numeric_verdict(f"{answer}+{miss}", str(key), tolerance, None) == ("INCORRECT", None), answer


@pytest.mark.parametrize("answer", ["sqrt(-0.01)", "sqrt(-1e-30)", "asin(1.0001)", "acos(-1.0001)", "ln(-0.1)", "sqrt(2.1^2-4*1.1026)"])
def test_an_imaginary_value_stays_refused(answer):
    with pytest.raises(Undetermined, match="PARSE_ERROR"):
        numeric_verdict(answer, "0", 0.2, None)
