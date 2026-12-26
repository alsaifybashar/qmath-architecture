import math

import pytest

from api.grade import evaluate, grade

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


@pytest.mark.parametrize("one,other", [
    ("arcsin(x)", "arctan(x/sqrt(1-x^2))"),
    ("arcsin(x/2)", "arctan(x/sqrt(4-x^2))"),
    ("arccos(x)", "2arctan(sqrt((1-x)/(1+x)))"),
    ("arcsin(x)+arccos(x)", "pi/2"),
    ("arccos(-x)", "pi-arccos(x)"),
    ("arcsin(sqrt(x))", "arctan(sqrt(x/(1-x)))"),
    ("x*arcsin(x)+C", "x*arctan(x/sqrt(1-x^2))+C"),
    ("arcsin(100x)", "arctan(100x/sqrt(1-10000x^2))"),
    ("arcsin(x-5)", "arctan((x-5)/sqrt(1-(x-5)^2))"),
    ("arcsin(x-20)", "arctan((x-20)/sqrt(1-(x-20)^2))"),
    ("arcsin(x*y)", "arctan(x*y/sqrt(1-x^2*y^2))"),
])
def test_equal_where_the_key_is_real(one, other):
    assert verdict(one, other) == {"verdict": "CORRECT", "reason": None}
    assert verdict(other, one) == {"verdict": "CORRECT", "reason": None}


@pytest.mark.parametrize("one,other", [
    ("arcsin(x)", "x"),
    ("arcsin(sin(x))", "x"),
    ("arccos(x)", "arcsin(x)"),
    ("arcsin(x)+arccos(x)", "pi"),
    ("arccos(-x)", "arccos(x)"),
    # Equal for x >= 0 only, and for -0.7 < x < 0.7 only.
    ("arcsin(sqrt(1-x^2))", "arccos(x)"),
    ("arcsin(2x*sqrt(1-x^2))", "2arcsin(x)"),
    ("arcsin(100x)", "100x"),
    ("arcsin(100x)", "arctan(100x/sqrt(1-10000x^2))+x^3"),
    ("arcsin(x-5)", "x-5"),
    ("arcsin(x*y)", "x*y"),
    # The domain is empty: the result of the ordinary points stays.
    ("arcsin(x^2+2)", "arctan((x^2+2)/sqrt(1-(x^2+2)^2))"),
    ("arcsin(2)", "arccos(2)"),
])
def test_different_where_the_key_is_real(one, other):
    assert verdict(one, other) == {"verdict": "INCORRECT", "reason": None}
    assert verdict(other, one) == {"verdict": "INCORRECT", "reason": None}


@pytest.mark.parametrize("answer", ["arcsin(9+abs(ln(x)))", "arcsin(sinh(cosh(sinh(x))))", "arcsin(ln(ln(ln(x))))", "arcsin(9+x^x^x)", "arcsin(abs(e^x))", "arcsin(x)" + "+ln(x)*sin(x)" * 60,
    "arcsin(sin(x)^2+cos(x)^2+0.0000001)", "arcsin(10^400*x)", "arcsin(10^5000*x)", "arcsin(x/10^5000)", "arcsin(x)+e^(1000/x^2)"])
def test_a_slow_domain_ends_in_time(answer):
    assert verdict(answer, "arctan(x)") == {"verdict": "INCORRECT", "reason": None}
    assert verdict("arctan(x)", answer) == {"verdict": "INCORRECT", "reason": None}


def zero(argument):
    return f"+arcsin({argument})+arccos({argument})-pi/2"


# The first six are equal on a part of the real numbers only, the rest nowhere.
WRONG = [
    ("abs(x)", "x", "x-2"),
    ("ln(x^2)", "2ln(x)", "x-2"),
    ("2ln(x)", "ln(x^2)", "x-2"),
    ("3ln(x)", "ln(x^3)", "x-2"),
    ("arctan(x)+arctan(1/x)", "pi/2", "x-2"),
    ("arccos(x)", "arcsin(sqrt(1-x^2))", "2x-1"),
    ("e^(-x^2)", "0", "9/x"),
    ("tanh(x)", "1", "(x-80)/20"),
    ("sin(x)", "x-x^3/6+x^5/120-x^7/5040", "1000x"),
    ("arcsin(1000x)", "arcsin(1000x)+x^12", "x"),
    ("arcsin(9/x)", "arcsin(9/x)+e^(-x^2)", "1/x"),
    ("arccos((x-80)/10)", "arccos((x-80)/10)+tanh(x)-1", "(x-80)/20"),
]


@pytest.mark.parametrize("key,answer,argument", WRONG)
def test_a_term_that_is_zero_does_not_make_a_wrong_answer_right(key, answer, argument):
    assert verdict(answer, key)["verdict"] == "INCORRECT"
    assert verdict(answer + zero(argument), key)["verdict"] == "INCORRECT"


@pytest.mark.parametrize("template", [
    "{a}+arcsin({g})+arccos({g})-pi/2",
    "{a}+arcsin({g})+arcsin(-({g}))",
    "{a}+arccos({g})+arccos(-({g}))-pi",
    "{a}+x*(1+arcsin({g}))-x*arcsin({g})-x",
    "{a}+cos(2arcsin({g}))-1+2*({g})^2",
])
def test_generated_zero_terms(template):
    for key, answer, _ in WRONG:
        for argument in ("x", "x-2", "x-20", "x/100", "1000x", "1/x", "9/x", "sqrt(x)", "e^(-x)"):
            text = template.replace("{g}", argument).replace("{a}", answer)
            assert evaluate({"answer": text, "answerKey": key}) == ("INCORRECT", None), (text, key)


@pytest.mark.parametrize("key,answer", [
    # The answer is complex where the key is real.
    ("pi/2", "arctan(x/sqrt(1-x^2))+arccos(x)"),
    ("arctan(x)", "arcsin(x)"),
    ("abs(x)", "x*(1+arcsin(x-2))-x*arcsin(x-2)"),
    # The answer grows without limit where the key is real.
    ("arcsin(x)", "arcsin(x)+e^(1000/x^2)"),
])
def test_an_answer_must_agree_wherever_the_key_is_real(key, answer):
    assert verdict(answer, key) == {"verdict": "INCORRECT", "reason": None}


def test_unit():
    assert verdict("lg(100) m", 2, units="m")["verdict"] == "CORRECT"
    assert verdict("lg(100 m)", 2, units="m") == UNREADABLE
