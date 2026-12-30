import time

import pytest

from api.grade import grade
from tests.test_grade import post, server  # noqa: F401

X = {"kind": "antiderivative", "variable": "x"}
MATRIX = {"kind": "matrix"}
BASIS = {"kind": "basis"}
CORRECT = ("CORRECT", None)
INCORRECT = ("INCORRECT", None)
MISSING_CONSTANT = ("INCORRECT", "MISSING_CONSTANT")
WRONG_SIZE = ("INCORRECT", "WRONG_SIZE")
UNREADABLE = ("UNDETERMINED", "PARSE_ERROR")


def by_rule(rule, answer, key):
    result = grade({"answer": answer, "answerKey": key, "rule": rule})
    assert result.keys() == {"verdict", "reason"}
    return result["verdict"], result["reason"]


def matched(answer, key, errors, **extra):
    result = grade({"answer": answer, "answerKey": key, "typicalErrors": errors, **extra})
    return result["verdict"], result["reason"], result["matched"]


@pytest.mark.parametrize("answer,key", [
    ("x^2/2+C", "x^2/2+C"),
    ("x^2/2+K", "x^2/2+C"),
    ("x^2/2-3k", "x^2/2+C"),
    ("0,5x^2+c", "x^2/2+C"),
    ("ln(x)+C", "ln(abs(x))+C"),
    ("ln(3x)+C", "ln(abs(x))+C"),
    ("ln(K x)", "ln(x)+C"),
    ("ln(x)/2+C", "ln(abs(sqrt(x)))+C"),
    ("arcsin(x)+C", "-arccos(x)+C"),
    ("arcsin(100x)+C", "-arccos(100x)+C"),
    ("arcsin(x-20)+C", "-arccos(x-20)+C"),
    ("sin(x)^2/2+C", "-cos(2x)/4+C"),
    ("-ln(abs(cos(x)))+C", "ln(abs(1/cos(x)))+C"),
    ("2sqrt(x)+C", "2x^(1/2)+C"),
    # abs() in the key hides that it is complex for some x.
    ("2ln(1+sqrt(x))+C", "2ln(abs(1+sqrt(x)))+C"),
    ("ln(ln(x))+C", "ln(abs(ln(x)))+C"),
    ("ln(x+sqrt(x^2-1))+C", "ln(abs(x+sqrt(x^2-1)))+C"),
    ("ln(x+sqrt(x^2+a))+C", "ln(abs(x+sqrt(x^2+a)))+C"),
    # Slow ones.
    ("ln(abs(tan(x/2+pi/4)))/2-ln(abs(tan(x/2-pi/4)))/2+C", "ln(abs(tan(x/2+pi/4)))+C"),
    ("ln(abs(tan(2x+pi/3)))+ln(abs(tan(x+pi/4)))+C", "ln(abs(tan(2x+pi/3)))+ln(abs(tan(x+pi/4)))+C"),
    ("1.6*10^-19*x+C", "1.6*10^-19*x+C"),
    # The key has no constant, and a is a number of the question.
    ("x^2/2+C", "x^2/2"),
    ("a*x+b", "a*x+C"),
    ("x^(n+1)/(n+1)+K", "x^(n+1)/(n+1)+C"),
    ("C", "K"),
    ("x + C*10^20", "x+C"),
])
def test_antiderivative(answer, key):
    assert by_rule(X, answer, key) == CORRECT


@pytest.mark.parametrize("answer,key", [
    ("x^2/2", "x^2/2+C"),
    ("x^2/2+5", "x^2/2+C"),
    ("x^2/2+e", "x^2/2+C"),
    ("x^2/2+C-C", "x^2/2+C"),
    ("x+(C+1)^2-C^2-2C", "x+C"),
    # A number of the question is no free constant.
    ("a*x+a", "a*x+C"),
])
def test_antiderivative_without_a_constant(answer, key):
    assert by_rule(X, answer, key) == MISSING_CONSTANT


@pytest.mark.parametrize("answer,key", [
    ("x^2/2+C*x", "x^2/2+C"),
    ("x^2+C", "x^2/2+C"),
    ("x", "x^2/2+C"),
    ("2x+C", "a*x+C"),
    ("5+C", "1.6*10^-19*x+C"),
    # Undefined for x > 0.
    ("x^2/2+C+(abs(x)+x)/(abs(x)-x)", "x^2/2+C"),
    # Equal on one side of 0 only.
    ("x*abs(x)/2+C", "x^2/2+C"),
    ("x^2/2+C", "x*abs(x)/2+C"),
])
def test_wrong_antiderivative(answer, key):
    assert by_rule(X, answer, key) == INCORRECT


def test_the_variable_is_the_one_of_the_rule():
    assert by_rule({"kind": "antiderivative", "variable": "t"}, "x*t+C", "t*x+K") == CORRECT
    assert by_rule({"kind": "antiderivative", "variable": "t"}, "t+x", "t+C") == CORRECT
    assert by_rule(X, "t+x", "t*x+C") == INCORRECT


@pytest.mark.parametrize("answer", ["x^2/2+", "x2+C", "", "__import__('os')", "x;C"])
def test_unreadable_antiderivative(answer):
    assert by_rule(X, answer, "x+C") == UNREADABLE


def test_antiderivative_without_a_real_slope_cannot_be_compared():
    assert by_rule(X, "x+C", "sqrt(-1)*x+C") == ("UNDETERMINED", "NOT_COMPARABLE")


@pytest.mark.parametrize("answer,key", [
    ("1;2,5|3;4", "1;5/2|3;4"),
    (" 1 ; 2 | 3 ; 4 ", "1;2|3;4"),
    ("sqrt(4)|1/2|2π", "2|0.5|2pi"),
    ("a+b;(x+1)^2", "b+a;x^2+2x+1"),
    ("log(8, 2);1", "3;1"),
    ("2", "2"),
    ("|".join([";".join("12345")] * 5), "|".join([";".join("12345")] * 5)),
])
def test_matrix(answer, key):
    assert by_rule(MATRIX, answer, key) == CORRECT


@pytest.mark.parametrize("answer,expected", [
    ("1;2|3;5", INCORRECT),
    ("1;3|2;4", INCORRECT),
    # One cell is certainly wrong, whatever the other one is.
    ("1/0;2|3;5", INCORRECT),
    ("1/0;2|3;4", ("UNDETERMINED", "NOT_COMPARABLE")),
    ("1;2;3;4", WRONG_SIZE),
    ("1|2|3|4", WRONG_SIZE),
    ("1;2", WRONG_SIZE),
    ("1;2|3", UNREADABLE),
    ("1;2|3;", UNREADABLE),
    ("1;2|3;4|", UNREADABLE),
    ("", UNREADABLE),
    ("1;2|3;__import__('os')", UNREADABLE),
    ("1;2|3;x.__class__", UNREADABLE),
    ("[[1,2],[3,4]]", UNREADABLE),
    ("1;1;1;1;1;1", ("UNDETERMINED", "TOO_LARGE")),
    ("1|1|1|1|1|1", ("UNDETERMINED", "TOO_LARGE")),
])
def test_other_matrices(answer, expected):
    assert by_rule(MATRIX, answer, "1;2|3;4") == expected


@pytest.mark.parametrize("answer,key", [
    ("2|2", "1|1"),
    ("-1/2|-1/2", "1|1"),
    ("sqrt(2)/2|sqrt(2)/2", "1|1"),
    ("1e-200|1e-200", "1|1"),
    ("1e200|1e200", "1|1"),
    # Two other vectors of the plane z = 0, and of x + y + z = 0.
    ("1;1|1;2|0;0", "1;0|0;1|0;0"),
    ("1;0|0;1|-1;-1", "1;1|-1;1|0;-2"),
    ("1;0|0;1", "1;2|3;4"),
])
def test_basis(answer, key):
    assert by_rule(BASIS, answer, key) == CORRECT


@pytest.mark.parametrize("answer,key,expected", [
    ("0|0", "1|1", INCORRECT),
    ("1|2", "1|1", INCORRECT),
    ("1;2|1;2|0;0", "1;0|0;1|0;0", INCORRECT),
    ("1;0|0;1|0;1", "1;0|0;1|0;0", INCORRECT),
    ("1;0|0;1", "1|1", INCORRECT),
    ("1|0|0", "1;0|0;1|0;0", INCORRECT),
    ("1|1|0", "1|1", WRONG_SIZE),
    ("a|a", "1|1", UNREADABLE),
    ("sqrt(-1)|1", "1|1", UNREADABLE),
    ("1/0|1", "1|1", UNREADABLE),
    ("1;2|3", "1;0|0;1", UNREADABLE),
    # The author's vectors depend on each other.
    ("1;0|0;1", "1;2|2;4", ("UNDETERMINED", "NOT_COMPARABLE")),
])
def test_other_vectors(answer, key, expected):
    assert by_rule(BASIS, answer, key) == expected


@pytest.mark.parametrize("answer,key,errors,extra,expected", [
    ("cos(x)", "2x*cos(x^2)", ["2x", "cos(x)", "cos x"], {}, (*INCORRECT, 1)),
    ("3x", "2x", ["x", "4x"], {}, (*INCORRECT, None)),
    ("2x", "2x", ["2x"], {}, (*CORRECT, None)),
    ("2x", "3x", ["x+", "1/0", "", "2x"], {}, (*INCORRECT, 3)),
    ("x+", "x", ["x"], {}, (*UNREADABLE, None)),
    ("2x", "3x", [], {}, (*INCORRECT, None)),
    ("x+" * 1100 + "x", "x", ["x"], {}, ("UNDETERMINED", "TOO_LARGE", None)),
    # The author need not think of the constant, and neither need the student.
    ("cos(x)", "sin(x)+C", ["cos(x)+C"], {"rule": X}, (*INCORRECT, 0)),
    ("cos(x)+K", "sin(x)+C", ["cos(x)"], {"rule": X}, (*INCORRECT, 0)),
    ("x", "x+C", ["x"], {"rule": X}, (*MISSING_CONSTANT, None)),
    ("2;1", "1;2", ["1;1", "2;1"], {"rule": MATRIX}, (*INCORRECT, 1)),
    ("1;2", "1|2", ["1;2"], {"rule": MATRIX}, (*WRONG_SIZE, 0)),
    ("-2|2", "1|1", ["1|-1"], {"rule": BASIS}, (*INCORRECT, 0)),
    ("981", "9.81", ["98.1", "981"], {"tolerance": 0.01}, (*INCORRECT, 1)),
    ("98.1 m/s^2", "9.81", ["98.1"], {"tolerance": 0.01, "units": "m/s^2"}, (*INCORRECT, 0)),
])
def test_typical_errors(answer, key, errors, extra, expected):
    assert matched(answer, key, errors, **extra) == expected


def test_the_verdict_stands_when_the_search_never_ends():
    start = time.monotonic()
    assert matched("2x", "3x", ["9^9^9^9", "2x"]) == (*INCORRECT, None)
    assert time.monotonic() - start < 3


def test_a_request_without_the_new_fields_gets_the_old_response():
    old = {"answer": "x", "answerKey": "2x"}
    assert grade(old) == grade({**old, "rule": None, "typicalErrors": None}) == {"verdict": "INCORRECT", "reason": None}


def test_http_grades_by_rule(server):  # noqa: F811
    status, _, _, body = post(server, {"answer": "2|1", "answerKey": "1|2", "tolerance": None, "units": None, "rule": MATRIX, "typicalErrors": ["2|1"]})
    assert (status, body) == (200, {"verdict": "INCORRECT", "reason": None, "matched": 0})


@pytest.mark.parametrize("extra", [
    {"rule": "matrix"},
    {"rule": []},
    {"rule": {}},
    {"rule": {"kind": "set"}},
    {"rule": {"kind": ["matrix"]}},
    {"rule": {"kind": "matrix", "rows": 2}},
    {"rule": {"kind": "antiderivative"}},
    {"rule": {"kind": "antiderivative", "variable": "e"}},
    {"rule": {"kind": "antiderivative", "variable": "xy"}},
    {"rule": {"kind": "antiderivative", "variable": 1}},
    {"rule": MATRIX, "tolerance": 0},
    {"rule": MATRIX, "units": "m"},
    {"typicalErrors": "x"},
    {"typicalErrors": [1]},
    {"typicalErrors": ["x"] * 6},
])
def test_http_rejects_a_malformed_rule_or_error(server, extra):  # noqa: F811
    status, _, _, problem = post(server, {"answer": "x", "answerKey": "x", **extra})
    assert (status, problem["code"]) == (400, "VALIDATION_FAILED")
