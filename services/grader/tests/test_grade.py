import http.client
import json
import threading
import time
from http.server import HTTPServer

import pytest

from api.grade import grade, handler

SECRET = "test-secret"


def verdict(answer, key, **extra):
    return grade({"answer": answer, "answerKey": key, **extra})


@pytest.mark.parametrize("answer,key", [
    ("x^2 - 1", "(x-1)(x+1)"),
    ("2x + 3x", "5*x"),
    ("sin(x)^2 + cos(x)^2", "1"),
    ("ln(e^x)", "x"),
    ("sqrt(4)", "2"),
    ("1/2", "0.5"),
    ("x*y", "y x"),
    # A key with drawn numbers, as packages/modules/src/content/domain/expression.ts fills it in (LRN-04a).
    ("0.5x - 3x^2", "(-3)*x^2 + (0.5)*x"),
    ("-9", "-(-3)^(2)"),
])
def test_equivalent(answer, key):
    assert verdict(answer, key) == {"verdict": "CORRECT", "reason": None}


@pytest.mark.parametrize("answer,key", [
    ("π", "pi"),
    ("2π", "2*pi"),
    ("πr", "pi*r"),
    ("rπ", "pi*r"),
    ("πr²", "pi*r^2"),
    ("π²", "pi^2"),
    ("π(r+1)", "pi*(r+1)"),
    ("sin(2π)", "0"),
    ("2·x", "2*x"),
    ("2×x", "2*x"),
    ("x−1", "x-1"),
    ("x^−2", "1/x^2"),
    ("1.5·10^−3", "0.0015"),
    ("x²", "x^2"),
    ("x³", "x^3"),
    ("−x²", "-(x^2)"),
    ("(−x)²", "x^2"),
    ("x²y", "x^2*y"),
    ("x²(y+1)", "x^2*(y+1)"),
    ("x²3", "3*x^2"),
    ("2²3", "12"),
    ("x²³", "x^23"),
    ("x³²", "x^32"),
    ("sin(x)² + cos(x)²", "1"),
    ("e²x", "exp(2)*x"),
    ("pi*r^2", "π·r²"),
    ("-x^3", "−x³"),
])
def test_typed_symbols(answer, key):
    assert verdict(answer, key) == {"verdict": "CORRECT", "reason": None}


@pytest.mark.parametrize("answer,key", [
    ("−x²", "x^2"),
    ("x²³", "x^6"),
    ("x²", "x^3"),
    ("π", "3.14"),
])
def test_typed_symbols_keep_their_meaning(answer, key):
    assert verdict(answer, key) == {"verdict": "INCORRECT", "reason": None}


@pytest.mark.parametrize("answer", [
    "x²^3",
    "x²³ ^2",
    "x² **3",
    "²",
    "x·",
    "2··3",
    "2·×3",
    "2*·3",
    "2·*3",
    "2 * * 3",
    "pir",
    "√2",
    "x⁴",
    "Π",
    "x²__class__",
    "__import__('os')·2",
])
def test_typed_symbols_do_not_widen_the_whitelist(answer):
    assert verdict(answer, "x") == {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"}


@pytest.mark.parametrize("answer,expected", [
    ("2π", "CORRECT"),
    ("−6.28", "INCORRECT"),
    ("6.28·10^−1", "INCORRECT"),
])
def test_typed_symbols_in_numeric_answers(answer, expected):
    assert verdict(answer, "6.28", tolerance=0.01)["verdict"] == expected


@pytest.mark.parametrize("answer,key", [
    ("2,0*x", "2*x"),
    ("0,5", "1/2"),
    ("x^0,5", "sqrt(x)"),
    ("(1,5+x)*2", "3+2x"),
    ("sin(1,5*x)", "sin(3x/2)"),
    ("sqrt(2,25)", "1.5"),
    ("1,5e3x", "1500x"),
    ("log((2,5))", "ln(5/2)"),
    ("log(sin(1,5))", "ln(sin(1.5))"),
    ("log(x)*2,5", "2.5ln(x)"),
])
def test_decimal_comma(answer, key):
    assert verdict(answer, key) == {"verdict": "CORRECT", "reason": None}


@pytest.mark.parametrize("answer", ["log(8,2)", "log(8, 2)", "ln (8,2)", "log(2^3,2)", "log(log(256,2),2)"])
def test_comma_in_a_logarithm_still_separates_the_base(answer):
    assert verdict(answer, "3") == {"verdict": "CORRECT", "reason": None}


@pytest.mark.parametrize("answer", [
    "1,5,2", "1,234.5", "1.234,5", "1,000,000", "1e-2,5", "1, 5", "1 ,5", "1,", ",5", "x,2", "sqrt(4, 2)", "sqrt(1,5,2)", "sin(1,5,2)", "log(1,5,2)",
])
def test_unclear_comma_is_undetermined(answer):
    assert verdict(answer, "x") == {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"}


def test_decimal_comma_in_a_numeric_answer_with_a_unit():
    assert verdict("9,81 m/s^2", "9.81", tolerance=0.001, units="m/s^2")["verdict"] == "CORRECT"


@pytest.mark.parametrize("answer", [
    "x2", "2x2", "x2y", "pi2", "π2x3", "e5", "sin2", "log2(8)", "1e5e5",
    "2x)", ")", "sin(())", "sin((1, 2))", "sqrt((x,y))", "0x1", "٣", "x٣",
])
def test_unreadable_answer_is_never_an_error(answer):
    unreadable = {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"}
    assert verdict(answer, "x") == unreadable
    assert verdict(answer, "2", tolerance=0.1) == unreadable


@pytest.mark.parametrize("answer", ["1/0", "0/0", "log(0)", "1/(x-x)", "1e999", "exp(1000)", "sin(pi^1e400)", "9" * 2000])
def test_value_that_cannot_be_compared_is_undetermined(answer):
    assert verdict(answer, "x") == {"verdict": "UNDETERMINED", "reason": "NOT_COMPARABLE"}
    assert verdict(answer, "2", tolerance=0.1) == {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"}


def test_function_of_a_unit_is_undetermined():
    assert verdict("log(m)", "2", tolerance=0.1, units="m")["reason"] == "PARSE_ERROR"


@pytest.mark.parametrize("answer,key", [("x 2", "2x"), ("x²3", "3x^2"), ("sin(x)2", "2sin(x)"), ("(x)2", "2x"), ("2j", "2*j"), ("1e2x", "100x"), ("x^(2)y", "x^2*y")])
def test_digits_after_a_name_do_not_break_valid_input(answer, key):
    assert verdict(answer, key) == {"verdict": "CORRECT", "reason": None}


def test_number_directly_before_a_unit():
    assert verdict("5J", "5", tolerance=0, units="J")["verdict"] == "CORRECT"


def test_http_grades_unreadable_answer(server):
    status, _, _, body = post(server, {"answer": "x2", "answerKey": "2x"})
    assert (status, body) == (200, {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"})


def test_typed_symbols_in_units():
    assert verdict("9.81 m/s²", "9.81", tolerance=0.01, units="m/s^2")["verdict"] == "CORRECT"
    assert verdict("9.81 m·s^−2", "9.81", tolerance=0.01, units="m/s²")["verdict"] == "CORRECT"


def test_byte_limit_is_checked_on_the_original_input():
    assert verdict("x + 0" + "·0" * 681, "x") == {"verdict": "CORRECT", "reason": None}
    assert verdict("x + 0" + "·0" * 682, "x") == {"verdict": "UNDETERMINED", "reason": "TOO_LARGE"}


@pytest.mark.parametrize("answer,key", [
    ("x^2 + 1", "(x-1)(x+1)"),
    ("sqrt(x^2)", "x"),
    ("abs(x)", "x"),
    ("2x", "2y"),
    ("3", "2"),
])
def test_not_equivalent(answer, key):
    assert verdict(answer, key) == {"verdict": "INCORRECT", "reason": None}


@pytest.mark.parametrize("answer", [
    "__import__('os')",
    "x.__class__",
    "foo(x)",
    "x =",
    "(x",
    "x; 1",
    "lambda: 1",
    "[1, 2]",
    "",
])
def test_malformed_input_is_undetermined(answer):
    assert verdict(answer, "x") == {"verdict": "UNDETERMINED", "reason": "PARSE_ERROR"}


@pytest.mark.parametrize("answer,expected", [
    ("9.81", "CORRECT"),
    ("9.86", "CORRECT"),
    ("9.76", "CORRECT"),
    ("9.87", "INCORRECT"),
    ("9.75", "INCORRECT"),
    ("981e-2", "CORRECT"),
])
def test_tolerance_edges(answer, expected):
    assert verdict(answer, 9.81, tolerance=0.05)["verdict"] == expected


def test_zero_tolerance_is_exact():
    assert verdict("0.1 + 0.2", "0.3", tolerance=0)["verdict"] == "CORRECT"
    assert verdict("0.3001", "0.3", tolerance=0)["verdict"] == "INCORRECT"


@pytest.mark.parametrize("answer,expected", [
    ("9.81 m/s^2", ("CORRECT", None)),
    ("981 cm/s^2", ("CORRECT", None)),
    ("0.00981 km/s^2", ("CORRECT", None)),
    ("9.81 m/s", ("INCORRECT", "WRONG_UNIT")),
    ("9.81", ("INCORRECT", "WRONG_UNIT")),
    ("12 m/s^2", ("INCORRECT", None)),
    ("9.81 x", ("UNDETERMINED", "PARSE_ERROR")),
])
def test_units(answer, expected):
    result = verdict(answer, "9.81", tolerance=0.01, units="m/s^2")
    assert (result["verdict"], result["reason"]) == expected


def test_numeric_answer_with_symbols_is_undetermined():
    assert verdict("x", "2", tolerance=0.1)["reason"] == "PARSE_ERROR"


def test_oversized_input():
    assert verdict("x+" * 1100 + "x", "x") == {"verdict": "UNDETERMINED", "reason": "TOO_LARGE"}


def test_slow_input_is_killed_within_budget():
    start = time.monotonic()
    result = verdict("9^9^9^9", "1")
    assert result["verdict"] == "UNDETERMINED"
    assert result["reason"] in {"TIMEOUT", "TOO_COMPLEX"}
    assert time.monotonic() - start < 3


def test_same_request_gives_same_verdict():
    assert verdict("x^3 - x", "x(x-1)(x+1)") == verdict("x^3 - x", "x(x-1)(x+1)")


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setenv("GRADER_SECRET", SECRET)
    srv = HTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    yield srv.server_address[1]
    srv.shutdown()


def post(port, body, token=SECRET, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    conn.request("POST", "/api/grade", data, {"authorization": f"Bearer {token}", "x-correlation-id": "cid-1", **(headers or {})})
    resp = conn.getresponse()
    return resp.status, resp.getheader("content-type"), resp.getheader("x-correlation-id"), json.loads(resp.read())


def test_http_grades(server):
    status, ctype, cid, body = post(server, {"answer": "2x", "answerKey": "x+x"})
    assert (status, ctype, cid, body) == (200, "application/json", "cid-1", {"verdict": "CORRECT", "reason": None})


def test_http_rejects_bad_secret(server):
    status, ctype, _, body = post(server, {"answer": "x", "answerKey": "x"}, token="wrong")
    assert (status, ctype, body["code"], body["correlationId"]) == (401, "application/problem+json", "UNAUTHENTICATED", "cid-1")


def test_http_fails_closed_without_secret(server, monkeypatch):
    monkeypatch.delenv("GRADER_SECRET")
    assert post(server, {"answer": "x", "answerKey": "x"}, token="")[0] == 401


@pytest.mark.parametrize("body", [
    b"not json",
    [],
    {"answerKey": "x"},
    {"answer": "x", "answerKey": True},
    {"answer": "x", "answerKey": "x", "tolerance": -1},
    {"answer": "x", "answerKey": "x", "units": 5},
    {"answer": "x", "answerKey": "x", "extra": 1},
])
def test_http_rejects_malformed_request(server, body):
    status, ctype, _, problem = post(server, body)
    assert (status, ctype, problem["code"]) == (400, "application/problem+json", "VALIDATION_FAILED")


def test_http_rejects_oversized_body(server):
    status, _, _, problem = post(server, {"answer": "x" * 20000, "answerKey": "x"})
    assert (status, problem["code"]) == (400, "VALIDATION_FAILED")


def test_http_rejects_bad_content_length(server):
    status, _, _, problem = post(server, {"answer": "x", "answerKey": "x"}, headers={"content-length": "-1"})
    assert (status, problem["code"]) == (400, "VALIDATION_FAILED")


def test_http_defers_slow_input(server):
    status, ctype, _, problem = post(server, {"answer": "9^9^9^9", "answerKey": "1"})
    assert (status, ctype, problem["code"]) == (503, "application/problem+json", "DEPENDENCY_UNAVAILABLE")
