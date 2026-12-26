import math

import pytest

from api.grade import grade

UNREADABLE = {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"}


def verdict(answer, key, **extra):
    return grade({"answer": answer, "answerKey": key, **extra})


@pytest.mark.parametrize("one,other", [
    ("arcsin(x)", "asin(x)"),
    ("arccos(x)", "acos(x)"),
    ("arctan(x)", "atan(x)"),
    ("cot(x)", "1/tan(x)"),
    ("cot(x)", "cos(x)/sin(x)"),
    ("lg(x)", "ln(x)/ln(10)"),
    ("lg(x)", "log(x, 10)"),
    ("arctan 2x", "atan(2x)"),
    ("cot x^2", "cos(x^2)/sin(x^2)"),
    ("lg 2x", "ln(2x)/ln(10)"),
    ("cosh(x) cot(x)", "cosh(x)/tan(x)"),
    ("lg(2,5)", "lg(2.5)"),
    ("lg(-10)", "ln(-10)/ln(10)"),
    ("lg(100)", "2"),
    ("cot(pi/2)", "0"),
])
def test_same_value_as_answer_and_as_key(one, other):
    assert verdict(one, other) == {"verdict": "CORRECT", "reason": None}
    assert verdict(other, one) == {"verdict": "CORRECT", "reason": None}


@pytest.mark.parametrize("answer,key", [
    ("lg(x)", "ln(x)"),
    ("lg(x)", "log(x)"),
    ("arctan(x)", "cot(x)"),
    ("arctan(x)", "1/tan(x)"),
    ("arcsin(x)", "arccos(x)"),
])
def test_different_functions(answer, key):
    assert verdict(answer, key) == {"verdict": "INCORRECT", "reason": None}


@pytest.mark.parametrize("text", [
    "lg(8, 2)", "lg(x, 10)", "lg(x,y)", "arctan(1, 2)", "arctanx", "cotx", "lgx", "lg2", "arccot(x)", "cot^2(x)", "lg", "lg(abs)", "1/lg(abs)", "lg(lg)", "cot(cot)",
    "1//2", "1/ /2", "x//2", "exp exp", "exp(exp)", "exp(sin)", "exp sin", "exp(lg)", "2 exp(exp) + x",
])
def test_unreadable_as_answer_and_as_key(text):
    assert verdict(text, "1") == UNREADABLE
    assert verdict("1", text) == UNREADABLE


@pytest.mark.parametrize("answer,key", [("exp(x)", "e^x"), ("exp exp x", "e^(e^x)"), ("exp sin x", "e^sin(x)"), ("exp**2 x", "e^(2x)"), ("1/2/x", "1/(2x)")])
def test_repairs_leave_their_neighbours(answer, key):
    assert verdict(answer, key)["verdict"] == "CORRECT"


@pytest.mark.parametrize("answer", ["arcsin(1.0001)", "arccos(-1.0001)", "lg(-0.1)", "lg(0)", "cot(0)", "cot(pi)"])
def test_outside_the_domain(answer):
    assert verdict(answer, "0", tolerance=0.01) == UNREADABLE
    assert verdict(answer, "0")["verdict"] != "CORRECT"


@pytest.mark.parametrize("answer,key", [
    ("arcsin(0.6*0.6/0.36)", math.pi / 2),
    ("arccos(1.1*3/3.3)", 0),
    ("arctan(1.1*3 - 3.3)", 0),
    ("cot(1.1*3 - 3.3 + pi/2)", 0),
    ("lg(1.1*3 - 2.3)", 0),
    ("lg(1000.0)", 3),
])
def test_values_that_cancel(answer, key):
    assert verdict(answer, key, tolerance=0)["verdict"] == "CORRECT"


def test_unit():
    assert verdict("lg(100) m", 2, units="m")["verdict"] == "CORRECT"
    assert verdict("lg(100 m)", 2, units="m") == UNREADABLE
