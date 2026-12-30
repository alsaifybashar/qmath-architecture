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
import time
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
# Symbols are drawn from [-r, r] for each r, so that also the keys arcsin(100x) and arcsin(x-20) have points inside their domain.
REAL_RANGES = (3, 10, 30, 100, 0.3, 0.03)
REAL_DRAWS = 1000
REAL_POINTS = 12
# SymPy needs milliseconds for a point.
REAL_MAX_SLOW = 120
# Far below the 1e-9 of the first comparison: near 0, x^12 is small too.
REAL_LEFTOVER = 1e-100
# shortcut: a formula with more operations, or functions deeper inside each other, keeps the result of the SPOT_CHECKS, to stay within TIME_LIMIT_S; raise them if real answers need it.
REAL_MAX_OPS = 60
REAL_MAX_NESTING = 3
# The slope of an antiderivative is measured over this step. At 160 digits the difference keeps about 130 of them.
STEP = sp.Float("1e-30", DIGITS)
SLOPE_POINTS = 5
MAX_CELLS = 5
MAX_TYPICAL_ERRORS = 5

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
FIELDS = {"answer", "answerKey", "tolerance", "units", "rule", "typicalErrors"}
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


def depends_on_branch(expr, point):
    """Whether the value changes when each asin and acos moves a full turn. It does not in arcsin(x)+arccos(x) or sin(2arcsin(x))."""
    def turn(argument):
        value = as_complex(argument.xreplace(point))
        if value is None:
            raise ValueError
        # The other way for -argument, so that arccos(x)+arccos(-x) does not change.
        return math.copysign(2, value.real if abs(value.real) >= ROUNDING_LEFTOVER else value.imag) * sp.pi

    moved = expr.replace(sp.asin, lambda g: sp.asin(g) + turn(g)).replace(sp.acos, lambda g: sp.acos(g) - turn(g))
    change = as_complex(moved.xreplace(point) - expr.xreplace(point))
    return change is None or abs(change) >= REAL_LEFTOVER


def equal_where_key_is_real(a, k, point):
    """
    A second look at formulas with asin or acos that differ at the point: outside [-1, 1] these are complex, and equal
    formulas can have different complex values there. The key alone decides where the two are compared, because an answer
    could otherwise leave out the points where it is wrong: arcsin(x-2)+arccos(x-2)-pi/2 is 0 and real on [1, 3] only.
    """
    in_key = [f.args[0] for f in k.atoms(sp.asin, sp.acos)]
    if not (in_key or a.has(sp.asin, sp.acos)) or a.count_ops() + k.count_ops() > REAL_MAX_OPS or max(nesting(a), nesting(k)) > REAL_MAX_NESTING:
        return False
    symbols = list(point)
    try:
        if not in_key and not depends_on_branch(a, {s: sp.Float(v, DIGITS) for s, v in point.items()}):
            return False
        rough_answer, rough_key, *rough_arguments = [in_floats(expr, symbols) for expr in (a, k, *in_key)]
    except (TypeError, AttributeError, ValueError, ArithmeticError):
        return False
    rng = random.Random(0)
    compared = slow = 0
    for reach in REAL_RANGES:
        found = 0
        for _ in range(REAL_DRAWS):
            values = [rng.uniform(-reach, reach) for _ in symbols]
            # In floats, only to skip points where the key is clearly not real.
            try:
                value = rough_key(values)
                if abs(value.imag) > 1e-6 * max(1, abs(value)) or any(abs(z.imag) > 1e-6 or abs(z.real) > 1 + 1e-6 for z in (g(values) for g in rough_arguments)):
                    continue
            except (ValueError, ArithmeticError):
                continue
            try:
                rough_answer(values)
            except OverflowError:
                return False
            except (ValueError, ArithmeticError):
                pass
            slow += 1
            if slow > REAL_MAX_SLOW:
                return False
            exact = {s: sp.Float(v, DIGITS) for s, v in zip(symbols, values)}
            try:
                real = [as_complex(expr.xreplace(exact)) for expr in (k, *in_key)]
            except (TypeError, ValueError, OverflowError):
                continue
            if any(z is None or abs(z.imag) >= ROUNDING_LEFTOVER for z in real) or any(abs(z.real) > 1 for z in real[1:]):
                continue
            try:
                gap = as_complex(a.xreplace(exact) - k.xreplace(exact))
            except (TypeError, ValueError, OverflowError):
                return False
            if gap is None or abs(gap) >= REAL_LEFTOVER:
                return False
            found += 1
            if found == REAL_POINTS:
                break
        compared += found
    return compared >= REAL_POINTS


def symbolic_verdict(a, k):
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
            return ("CORRECT" if equal_where_key_is_real(a, k, point) else "INCORRECT"), None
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


def slope(expr, point, x):
    """The slope in x at the point, or None. Measured, because SymPy leaves the derivative of formulas such as abs(sqrt(x)) undone."""
    try:
        after, before = [expr.xreplace({**point, x: point[x] + step}) for step in (STEP, -STEP)]
        return as_complex((after - before) / (2 * STEP))
    except (TypeError, ValueError, OverflowError):
        return None


def same_slope(one, other):
    return cmath.isclose(one, other, rel_tol=1e-9, abs_tol=ROUNDING_LEFTOVER)


def antiderivative_verdict(a, k, variable, needs_constant):
    """
    Two antiderivatives of one function have the same slope wherever the key is real. The value cannot be compared:
    ln(x) and ln(3x) differ by a constant, and ln(abs(x)) and ln(x) by another one on each side of 0.
    """
    x = sp.Symbol(variable)
    symbols = [x, *sorted((a.free_symbols | k.free_symbols) - {x}, key=str)]
    try:
        # Every part, because abs() hides a complex one: 2ln(abs(1+sqrt(x))) has a real value for x < 0 too.
        rough_parts = [in_floats(part, symbols) for part in (k, *k.atoms(sp.Function, sp.Pow))]
    except (TypeError, AttributeError, ValueError, ArithmeticError):
        raise Undetermined("NOT_COMPARABLE") from None
    rng = random.Random(0)
    points = []
    slow = 0
    for reach in REAL_RANGES:
        found = 0
        for _ in range(REAL_DRAWS):
            values = [rng.uniform(-reach, reach) for _ in symbols]
            try:
                if any(abs(z.imag) > 1e-6 * max(1, abs(z)) for z in (part(values) for part in rough_parts)):
                    continue
            except (ValueError, ArithmeticError):
                continue
            slow += 1
            if slow > REAL_MAX_SLOW:
                break
            # An exact pi makes SymPy take tan(x+pi/4) apart, which is slow.
            point = {sp.pi: sp.pi.evalf(DIGITS), **{s: sp.Float(v, DIGITS) for s, v in zip(symbols, values)}}
            expected = slope(k, point, x)
            if expected is None or abs(expected.imag) >= ROUNDING_LEFTOVER:
                continue
            actual = slope(a, point, x)
            # Undefined where the key is real is wrong too, or an answer could hide the points where it differs.
            if actual is None or not same_slope(actual, expected):
                return "INCORRECT", None
            points.append(point)
            found += 1
            if found == SLOPE_POINTS:
                break
    if len(points) < SLOPE_POINTS:
        raise Undetermined("NOT_COMPARABLE")
    if not needs_constant:
        return "CORRECT", None
    pairs = list(zip(points, points[1:SLOPE_POINTS]))

    def bends(letter):
        """Whether the letter changes the slope of the key, as a does in a*x + C. Then it belongs to the question."""
        return any(not same_slope(slope(k, p, x) or 0, slope(k, {**p, letter: q[letter]}, x) or 0) for p, q in pairs)

    free = [s for s in a.free_symbols - {x} if s not in k.free_symbols or not bends(s)]
    # The letter must do something: it does not in x + (C+1)^2 - C^2 - 2C.
    moves = any(abs(as_complex(a.xreplace(p) - a.xreplace({**p, **{s: q[s] for s in free}})) or 0) >= REAL_LEFTOVER for p, q in pairs)
    return ("CORRECT", None) if moves else ("INCORRECT", "MISSING_CONSTANT")


def parse_matrix(text, allow_symbols):
    """The rows of "1;2,5|3;4". Split before parsing, so that each cell passes the same whitelist as any answer."""
    rows = [row.split(";") for row in text.split("|")]
    if len(rows) > MAX_CELLS or max(map(len, rows)) > MAX_CELLS:
        raise Undetermined("TOO_LARGE")
    if len({len(row) for row in rows}) > 1:
        raise Undetermined("PARSE_ERROR")
    return [[parse(cell, FUNCTIONS, allow_symbols) for cell in row] for row in rows]


def matrix_verdict(answer, key):
    a, k = parse_matrix(answer, True), parse_matrix(key, True)
    if (len(a), len(a[0])) != (len(k), len(k[0])):
        return "INCORRECT", "WRONG_SIZE"
    unclear = None
    for cells in zip(sum(a, []), sum(k, [])):
        try:
            if symbolic_verdict(*cells)[0] == "INCORRECT":
                return "INCORRECT", None
        except Undetermined as e:
            unclear = e
    if unclear:
        raise unclear
    return "CORRECT", None


def columns(rows):
    """The columns as floats, each with length 1."""
    try:
        values = [[as_complex(cell) for cell in row] for row in rows]
    except (TypeError, ValueError, OverflowError):
        raise Undetermined("PARSE_ERROR") from None
    if any(z is None or abs(z.imag) >= ROUNDING_LEFTOVER for row in values for z in row):
        raise Undetermined("PARSE_ERROR")
    result = []
    for column in zip(*values):
        # First by the largest number, or the length of (1e-200, 1e-200) would be 0.
        largest = max(abs(z.real) for z in column) or 1
        length = math.hypot(*(z.real / largest for z in column)) or 1
        result.append([z.real / largest / length for z in column])
    return result


def outside(vector, base):
    """What is left of a vector without its part in the span of a base of perpendicular vectors of length 1. Twice, against rounding."""
    for _ in range(2):
        for b in base:
            part = math.sumprod(vector, b)
            vector = [v - part * w for v, w in zip(vector, b)]
    return vector


def perpendicular_base(vectors):
    """A base of the span, or None when the vectors depend on each other."""
    base = []
    for vector in vectors:
        rest = outside(vector, base)
        length = math.hypot(*rest)
        if length < 1e-9:
            return None
        base.append([v / length for v in rest])
    return base


def basis_verdict(answer, key):
    a, k = parse_matrix(answer, False), parse_matrix(key, False)
    vectors, base = columns(a), perpendicular_base(columns(k))
    if base is None:
        raise Undetermined("NOT_COMPARABLE")
    if len(a) != len(k):
        return "INCORRECT", "WRONG_SIZE"
    same_span = len(vectors) == len(base) and perpendicular_base(vectors) and all(math.hypot(*outside(v, base)) < 1e-9 for v in vectors)
    return ("CORRECT" if same_span else "INCORRECT"), None


def evaluate(req, needs_constant=True):
    answer, key, rule = req["answer"], req["answerKey"], req.get("rule")
    if req.get("tolerance") is not None or req.get("units"):
        return numeric_verdict(answer, key, req.get("tolerance"), req.get("units"))
    if rule and rule["kind"] == "matrix":
        return matrix_verdict(answer, key)
    if rule and rule["kind"] == "basis":
        return basis_verdict(answer, key)
    a, k = parse(answer, FUNCTIONS, True), parse(key, FUNCTIONS, True)
    return antiderivative_verdict(a, k, rule["variable"], needs_constant) if rule else symbolic_verdict(a, k)


def typical_error(req):
    """The index of the first typical error that the answer is equal to, or None."""
    for i, error in enumerate(req["typicalErrors"]):
        try:
            if evaluate({**req, "answerKey": error}, needs_constant=False)[0] == "CORRECT":
                return i
        # One that cannot be read or compared never hides the next one.
        except Exception:
            continue
    return None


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
    # Before the search for a typical error, which may never end: the verdict stands without it.
    conn.send(result)
    if req.get("typicalErrors") is not None:
        conn.send(typical_error(req) if result[0] == "INCORRECT" and result[1] != "MISSING_CONSTANT" else None)


def grade(req, cid=""):
    """
    Returns {verdict, reason}, and `matched` for a request with typical errors. A hostile input is killed after TIME_LIMIT_S
    and graded UNDETERMINED.
    """
    matched = {} if req.get("typicalErrors") is None else {"matched": None}
    if any(len(str(req.get(f) or "").encode()) > MAX_INPUT_BYTES for f in ("answer", "answerKey", "units")):
        return {"verdict": "UNDETERMINED", "reason": "TOO_LARGE", **matched}
    # fork + Pipe: Vercel's Lambda runtime has no /dev/shm, so Queue and Pool are unavailable.
    ctx = multiprocessing.get_context("fork")
    parent, child = ctx.Pipe(duplex=False)
    ends = time.monotonic() + TIME_LIMIT_S
    proc = ctx.Process(target=_child, args=(child, {**req, "answerKey": str(req["answerKey"])}, cid), daemon=True)
    proc.start()
    child.close()

    def receive(late, died):
        try:
            return parent.recv() if parent.poll(max(0, ends - time.monotonic())) else late
        except EOFError:
            return died

    try:
        verdict, reason = receive(("UNDETERMINED", "TIMEOUT"), ("UNDETERMINED", "TOO_COMPLEX"))
        if matched:
            matched = {"matched": receive(None, None)}
    finally:
        proc.kill()
        proc.join()
        parent.close()
    return {"verdict": verdict, "reason": reason, **matched}


def is_rule(rule):
    if not isinstance(rule, dict):
        return False
    if rule.get("kind") == "antiderivative":
        # e is the number.
        return rule.keys() == {"kind", "variable"} and isinstance(rule["variable"], str) and re.fullmatch("[A-Za-df-z]", rule["variable"]) is not None
    return rule in ({"kind": "matrix"}, {"kind": "basis"})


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
    if body.get("rule") is not None:
        if not is_rule(body["rule"]):
            errors.append({"path": "rule", "message": "Must be an antiderivative with a variable, a matrix or a basis"})
        elif tol is not None or body.get("units"):
            errors.append({"path": "rule", "message": "Cannot be combined with tolerance or units"})
    typical = body.get("typicalErrors")
    if typical is not None and not (isinstance(typical, list) and len(typical) <= MAX_TYPICAL_ERRORS and all(isinstance(t, str) for t in typical)):
        errors.append({"path": "typicalErrors", "message": f"Must be a list of at most {MAX_TYPICAL_ERRORS} strings"})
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
