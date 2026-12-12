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
])
def test_equivalent(answer, key):
    assert verdict(answer, key) == {"verdict": "CORRECT", "reason": None}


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
