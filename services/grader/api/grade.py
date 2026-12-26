import cmath
import hmac
import json
import math
import multiprocessing
import os
import random
import re
import resource
import sys
import tokenize
import uuid
from http.server import BaseHTTPRequestHandler

import sympy as sp
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)
from sympy.physics import units as u
from sympy.physics.units import convert_to

MAX_INPUT_BYTES = 2048
MAX_BODY_BYTES = 16 * 1024
TIME_LIMIT_S = 2.0
MEMORY_LIMIT_BYTES = 1 << 30
SPOT_CHECKS = 6
# "1000.1 - 1000" in 15 digits is not close enough to 0.1.
DIGITS = 160
# Anything smaller counts as 0: "1.1*3 - 3.3" gives about 1e-161, its square root 1e-80 (or an imaginary number) and its cube root 1e-54.
ROUNDING_LEFTOVER = 1e-50
# Symbols are drawn from [-r, r] for each r, so that also arcsin(100x) and arcsin(x-20) have points inside their domain.
DOMAIN_RANGES = (3, 10, 30, 100, 0.3, 0.03)
DOMAIN_DRAWS = 1000
DOMAIN_POINTS = 12
# Far below the 1e-9 of the other points: near 0, x^3 is small too.
DOMAIN_LEFTOVER = 1e-30
# shortcut: a formula with more operations, or functions deeper inside each other, is compared at the SPOT_CHECKS only, to stay within TIME_LIMIT_S; raise them if real answers need it.
DOMAIN_MAX_OPS = 60
DOMAIN_MAX_NESTING = 3

FUNCTIONS = {name: getattr(sp, name) for name in (
    "sin", "cos", "tan", "cot", "asin", "acos", "atan", "sinh", "cosh", "tanh", "log", "sqrt")}
FUNCTIONS |= {"arcsin": sp.asin, "arccos": sp.acos, "arctan": sp.atan}
# The + refuses the name of a function: SymPy's exp(exp) is 1 and its log(abs) is infinite.
FUNCTIONS |= {"exp": lambda x: sp.exp(+x), "lg": lambda x: sp.log(+x, 10), "ln": sp.log, "abs": sp.Abs, "pi": sp.pi, "e": sp.E}
UNITS = {
    "m": u.meter, "cm": u.centimeter, "mm": u.millimeter, "km": u.kilometer,
    "s": u.second, "ms": u.millisecond, "min": u.minute, "h": u.hour,
    "g": u.gram, "kg": u.kilogram, "N": u.newton, "J": u.joule, "kJ": 1000 * u.joule,
    "W": u.watt, "kW": 1000 * u.watt, "Pa": u.pascal, "kPa": 1000 * u.pascal, "L": u.liter,
    "V": u.volt, "A": u.ampere, "K": u.kelvin, "Hz": u.hertz,
}
# A digit right after a name is refused: "x2" can mean 2x, x^2 or x_2.
# "2,5" is a decimal, but "1,234.5" and "1,2,3" are not one number.
TOKEN = re.compile(r"\s*(?:([0-9]+(?:\.[0-9]*|,[0-9]+(?![.,]?[0-9]))?(?:[eE][-+]?[0-9]+)?|\.[0-9]+)|([A-Za-z]+(?![0-9]))|(\*\*|[-+*/^(),]))")
# The spaces keep a replacement from merging with its neighbours: "πr" is pi*r, and "x²3" is not x^23.
TYPED = str.maketrans({"π": " pi ", "·": " * ", "×": " * ", "−": "-"})
# "x²³" is x^23. The whitelist refuses "x²^3": ^ binds to the right, so it would silently become x^8.
SUPERSCRIPT = re.compile(r"[²³]+(?!\s*(?:\^|\*\*))")
TRANSFORMS = standard_transformations + (implicit_multiplication_application, convert_xor)
SAFE_GLOBALS = {"__builtins__": {}, "Integer": sp.Integer, "Float": lambda text: sp.Float(text, DIGITS), "Rational": sp.Rational}
FIELDS = {"answer", "answerKey", "tolerance", "units"}
DEFERRABLE = {"TIMEOUT", "TOO_COMPLEX", "ERROR"}


class Undetermined(Exception):
    pass


def normalise(text):
    text = SUPERSCRIPT.sub(lambda m: f"^{m[0].replace('²', '2').replace('³', '3')} ", text).translate(TYPED).strip()
    # SymPy drops the space, so "2··3" would silently become 2**3, and "1//2" is a division that rounds down.
    if re.search(r"\*\s+\*|/\s*/", text):
        raise Undetermined("PARSE_ERROR")
    return text


def parse(text, names, allow_symbols):
    local = {}
    tokens = []
    # Per open bracket: whether a comma separates arguments there. Only log and ln take two: log(8,2) has base 2.
    separates = [False]
    pos = 0
    text = normalise(text)
    while pos < len(text):
        match = TOKEN.match(text, pos)
        if not match or match.end() == pos:
            raise Undetermined("PARSE_ERROR")
        name = match.group(2)
        if name:
            if name in names:
                local[name] = names[name]
            elif allow_symbols and len(name) == 1:
                local[name] = sp.Symbol(name)
            else:
                raise Undetermined("PARSE_ERROR")
        token = match.group().strip()
        pos = match.end()
        if token == "(":
            separates.append(tokens[-1:] in (["log"], ["ln"]))
        elif token == ")" and len(separates) > 1:
            separates.pop()
        elif token == "," and not separates[-1]:
            raise Undetermined("PARSE_ERROR")
        elif match.group(1) and "," in token:
            if separates[-1]:
                token = token[:token.index(",")]
                pos = match.start(1) + len(token)
            else:
                token = token.replace(",", ".")
        tokens.append(token)
    # The tokenizer above admits only numbers, whitelisted names and operators, so parse_expr never sees attribute access or builtins.
    try:
        # Joined with spaces, so Python reads the same tokens: "5J" is 5 joule, not an imaginary number.
        expr = parse_expr(" ".join(tokens), local_dict=local, global_dict=SAFE_GLOBALS, transformations=TRANSFORMS)
    # SymPy raises IndexError for a stray ")", AttributeError for sin(()) and OverflowError for sin(e^1e400).
    except (SyntaxError, TypeError, ValueError, IndexError, AttributeError, OverflowError, tokenize.TokenError, sp.SympifyError):
        raise Undetermined("PARSE_ERROR") from None
    if not isinstance(expr, sp.Expr):
        raise Undetermined("PARSE_ERROR")
    return expr


def as_complex(expr):
    value = complex(expr.evalf(maxn=DIGITS))
    return value if cmath.isfinite(value) else None


def nesting(expr):
    is_function = isinstance(expr, sp.Function) or (isinstance(expr, sp.Pow) and not expr.exp.is_number)
    return is_function + max(map(nesting, expr.args), default=0)


def in_floats(expr, symbols):
    """The expression as a Python function of floats, about a hundred times faster than SymPy. Floats overflow instead of growing."""
    if expr in symbols:
        index = symbols.index(expr)
        return lambda values: values[index]
    if not expr.args:
        number = complex(expr)
        return lambda values: number
    parts = [in_floats(part, symbols) for part in expr.args]
    if expr.is_Add:
        return lambda values: sum(part(values) for part in parts)
    if expr.is_Mul:
        return lambda values: math.prod(part(values) for part in parts)
    if expr.is_Pow:
        return lambda values: parts[0](values) ** parts[1](values)
    # Every other function of FUNCTIONS has the same name in cmath. SymPy turns abs(e^x) into e^re(x).
    function = {"Abs": abs, "re": lambda z: z.real, "cot": lambda z: 1 / cmath.tan(z)}.get(expr.func.__name__) or getattr(cmath, expr.func.__name__)
    return lambda values: function(parts[0](values))


def domain_gap(a, k, arguments, point):
    """How far a and k are apart at the point, or None when an argument of asin or acos is outside [-1, 1] there."""
    point = {symbol: sp.Float(value, DIGITS) for symbol, value in point.items()}
    try:
        for argument in arguments:
            value = as_complex(argument.xreplace(point))
            if value is None or abs(value.imag) >= ROUNDING_LEFTOVER or abs(value.real) > 1:
                return None
        gap = as_complex(a.xreplace(point) - k.xreplace(point))
    except (TypeError, ValueError, OverflowError):
        return None
    return None if gap is None else abs(gap)


def equal_in_domain(a, k, unequal_at):
    """Whether a and k, which differ at one point, are equal wherever each asin and acos in them is real. Outside, equal formulas can have different complex values."""
    arguments = sorted({f.args[0] for f in a.atoms(sp.asin, sp.acos) | k.atoms(sp.asin, sp.acos)}, key=str)
    if not arguments or not unequal_at or a.count_ops() + k.count_ops() > DOMAIN_MAX_OPS or max(nesting(a), nesting(k)) > DOMAIN_MAX_NESTING:
        return False
    gap = domain_gap(a, k, arguments, unequal_at)
    if gap is not None and gap >= DOMAIN_LEFTOVER:
        return False
    symbols = list(unequal_at)
    # Only to skip points that are clearly outside the domain: domain_gap decides.
    try:
        rough = [in_floats(argument, symbols) for argument in arguments]
    except (TypeError, AttributeError):
        return False
    rng = random.Random(0)
    compared = 0
    for reach in DOMAIN_RANGES:
        found = 0
        for _ in range(DOMAIN_DRAWS):
            values = [rng.uniform(-reach, reach) for _ in symbols]
            try:
                if any(abs(z.imag) > 1e-6 or abs(z.real) > 1 + 1e-6 for z in (argument(values) for argument in rough)):
                    continue
            except (ValueError, ArithmeticError):
                continue
            gap = domain_gap(a, k, arguments, dict(zip(symbols, values)))
            if gap is None:
                continue
            if gap >= DOMAIN_LEFTOVER:
                return False
            found += 1
            if found == DOMAIN_POINTS:
                break
        compared += found
    return compared >= SPOT_CHECKS


def symbolic_verdict(answer, key):
    a = parse(answer, FUNCTIONS, True)
    k = parse(key, FUNCTIONS, True)
    symbols = sorted(a.free_symbols | k.free_symbols, key=str)
    rng = random.Random(0)
    compared = 0
    for _ in range(SPOT_CHECKS if symbols else 1):
        point = {s: sp.Float(rng.uniform(-3, 3)) for s in symbols}
        try:
            va, vk = as_complex(a.subs(point)), as_complex(k.subs(point))
        except (TypeError, ValueError, OverflowError):
            continue
        if va is None or vk is None:
            continue
        if not cmath.isclose(va, vk, rel_tol=1e-9, abs_tol=1e-9):
            return ("CORRECT" if equal_in_domain(a, k, point) else "INCORRECT"), None
        compared += 1
    if compared:
        return "CORRECT", None
    try:
        if sp.simplify(a - k) == 0:
            return "CORRECT", None
    except (TypeError, ValueError, OverflowError):
        pass
    raise Undetermined("NOT_COMPARABLE")


def numeric_verdict(answer, key, tolerance, units):
    names = FUNCTIONS | UNITS if units else FUNCTIONS
    a = parse(answer, names, False)
    k = parse(key, FUNCTIONS, False)
    try:
        if units:
            expected = parse(units, UNITS, False)
            a = convert_to(a, expected) / expected
            if a.has(u.Quantity):
                return "INCORRECT", "WRONG_UNIT"
        va, vk = as_complex(a), as_complex(k)
    except (TypeError, ValueError, OverflowError):
        raise Undetermined("PARSE_ERROR") from None
    if va is None or vk is None or max(abs(va.imag), abs(vk.imag)) >= ROUNDING_LEFTOVER:
        raise Undetermined("PARSE_ERROR")
    va, vk = va.real, vk.real
    # Decimals are rounded in binary (0.4 - 0.3 > 0.1): the same rule as isWithinTolerance in packages/modules/src/exams/domain/grading.ts,
    # which grades typed numbers only and so has no leftover of a calculation.
    gap = abs(va - vk)
    close = gap < ROUNDING_LEFTOVER or gap - (tolerance or 0) <= 4 * sys.float_info.epsilon * max(abs(va), abs(vk))
    return ("CORRECT" if close else "INCORRECT"), None


def evaluate(req):
    if req.get("tolerance") is not None or req.get("units"):
        return numeric_verdict(req["answer"], req["answerKey"], req.get("tolerance"), req.get("units"))
    return symbolic_verdict(req["answer"], req["answerKey"])


def _child(conn, req, cid):
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT_BYTES, MEMORY_LIMIT_BYTES))
    try:
        result = evaluate(req)
    except Undetermined as e:
        result = ("UNDETERMINED", str(e))
    except MemoryError:
        result = ("UNDETERMINED", "TOO_COMPLEX")
    except Exception as e:
        print(json.dumps({"level": "error", "module": "grader", "correlationId": cid, "error": type(e).__name__}), file=sys.stderr)
        result = ("UNDETERMINED", "ERROR")
    conn.send(result)


def grade(req, cid=""):
    """Returns {verdict, reason}. A hostile input is killed after TIME_LIMIT_S and graded UNDETERMINED."""
    if any(len(str(req.get(f) or "").encode()) > MAX_INPUT_BYTES for f in ("answer", "answerKey", "units")):
        return {"verdict": "UNDETERMINED", "reason": "TOO_LARGE"}
    # fork + Pipe: Vercel's Lambda runtime has no /dev/shm, so Queue and Pool are unavailable.
    ctx = multiprocessing.get_context("fork")
    parent, child = ctx.Pipe(duplex=False)
    proc = ctx.Process(target=_child, args=(child, {**req, "answerKey": str(req["answerKey"])}, cid), daemon=True)
    proc.start()
    child.close()
    try:
        verdict, reason = parent.recv() if parent.poll(TIME_LIMIT_S) else ("UNDETERMINED", "TIMEOUT")
    except EOFError:
        verdict, reason = "UNDETERMINED", "TOO_COMPLEX"
    finally:
        proc.kill()
        proc.join()
        parent.close()
    return {"verdict": verdict, "reason": reason}


def validate(body):
    if not isinstance(body, dict):
        return [{"path": "", "message": "Body must be a JSON object"}]
    errors = [{"path": f, "message": "Unknown field"} for f in body.keys() - FIELDS]
    if not isinstance(body.get("answer"), str):
        errors.append({"path": "answer", "message": "Must be a string"})
    key = body.get("answerKey")
    if not isinstance(key, (str, int, float)) or isinstance(key, bool):
        errors.append({"path": "answerKey", "message": "Must be a string or number"})
    tol = body.get("tolerance")
    if tol is not None and (isinstance(tol, bool) or not isinstance(tol, (int, float)) or not 0 <= tol < math.inf):
        errors.append({"path": "tolerance", "message": "Must be a non-negative number"})
    if body.get("units") is not None and not isinstance(body["units"], str):
        errors.append({"path": "units", "message": "Must be a string"})
    return errors


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        cid = self.headers.get("x-correlation-id") or str(uuid.uuid4())
        secret = os.environ.get("GRADER_SECRET", "")
        if not secret or not hmac.compare_digest(self.headers.get("authorization", ""), f"Bearer {secret}"):
            return self._problem(cid, 401, "UNAUTHENTICATED", "Missing or invalid grader secret")
        length = self.headers.get("content-length") or "0"
        if not length.isdigit() or int(length) > MAX_BODY_BYTES:
            return self._problem(cid, 400, "VALIDATION_FAILED", "Body too large")
        try:
            body = json.loads(self.rfile.read(int(length)))
        except ValueError:
            body = None
        errors = validate(body) if body is not None else [{"path": "", "message": "Invalid JSON"}]
        if errors:
            return self._problem(cid, 400, "VALIDATION_FAILED", "Invalid grading request", {"errors": errors})
        result = grade(body, cid)
        if result["reason"] in DEFERRABLE:
            # ADR-0032: UNDETERMINED is only for unparseable input; the caller defers these instead.
            return self._problem(cid, 503, "DEPENDENCY_UNAVAILABLE", f"Grading not finished: {result['reason']}")
        self._send(cid, 200, "application/json", result)

    def _problem(self, cid, status, code, detail, extra=None):
        base = os.environ.get("QMATH_PROBLEM_BASE_URL", "https://qmath.invalid/problems").rstrip("/")
        body = {"type": f"{base}/{code.lower().replace('_', '-')}", "title": detail,
                "status": status, "code": code, "detail": detail, "correlationId": cid}
        self._send(cid, status, "application/problem+json", body | ({"extra": extra} if extra else {}))

    def _send(self, cid, status, content_type, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(data)))
        self.send_header("x-correlation-id", cid)
        self.end_headers()
        self.wfile.write(data)
