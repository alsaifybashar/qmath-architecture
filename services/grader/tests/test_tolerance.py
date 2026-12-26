import random

import pytest

from api.grade import grade, numeric_verdict

# Key, tolerance, answer, correct. The same table is in packages/modules/src/exams/domain/grading.test.ts. 1e-400 is 0 in a double.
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
    ("0", "0", "1e-300", False),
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
    ("1e-320", "0", "2e-320", False),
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
