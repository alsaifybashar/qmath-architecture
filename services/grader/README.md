# SymPy grader

The only Python in Qmath (README §5.3, ADR-0017, ADR-0032): a Vercel Python function in `fra1` that grades symbolic and numeric answers. It is stateless and touches no database; the exams module stores the result.

## Contract

`POST /api/grade` with `Authorization: Bearer $GRADER_SECRET` and an optional `x-correlation-id` (echoed back).

```json
{ "answer": "2x + 3x", "answerKey": "5*x", "tolerance": null, "units": null }
```

- `answer`: the student's expression, at most 2 KB.
- `answerKey`: the question's symbolic form or numeric key (string or number).
- `tolerance` (absolute, inclusive) or `units` switch to numeric grading: the answer must evaluate to a number, optionally with a unit such as `981 cm/s^2`, which is converted to `units` before the comparison.
- Otherwise the grading is symbolic: both sides are evaluated at seeded random points in [-3, 3] (complex values allowed), falling back to `simplify(answer - key) == 0`. Outside [-1, 1] `arcsin` and `arccos` are complex, and equal formulas can differ there: when a point differs and one of the formulas has these functions, they are compared again at points where the key is real, drawn from ranges up to [-100, 100]. The key alone decides these points, and the answer must agree at all of them. An answer whose `arcsin` and `arccos` cancel each other keeps the first result. So does a formula that is very long, deeply nested or slow, and a key that is real at too few points.

Response `200`:

```json
{ "verdict": "CORRECT" | "INCORRECT" | "UNDETERMINED", "reason": null | "WRONG_UNIT" | "PARSE_ERROR" | "TOO_LARGE" | "NOT_COMPARABLE" }
```

`UNDETERMINED` means the input cannot be graded and goes to human review (ADR-0017). The same request always gives the same verdict, so the `exams_symbolic` consumer can retry freely.

Errors are problem+json: `401 UNAUTHENTICATED` (wrong or unset secret), `400 VALIDATION_FAILED` (bad JSON, wrong field types, unknown fields, body over 16 KB), and `503 DEPENDENCY_UNAVAILABLE` when grading hit the time or memory limit or failed unexpectedly. The caller treats a 503 like a timeout: `GRADING_DEFERRED` and the `exams_symbolic` queue (ADR-0032).

## Limits

- `π`, `·`, `×`, `−`, `²` and `³` are first rewritten to `pi`, `*`, `-` and `^2`, `^3`. The 2 KB limit counts the original input.
- A comma between two digits is a decimal comma (`2,5*x` is `2.5*x`), except directly inside `log(...)` and `ln(...)`, where it separates the base: `log(8,2)` is 3. `lg` has base 10 and takes one argument, so `lg(2,5)` is `lg(2.5)`. Any other comma is refused, so `1,234.5` and `1, 2` are unreadable. The student app stops a comma that is unclear before the answer is sent (`toAnswer` in `apps/web/features/exams/answers.ts`), and the console refuses it in a key (`unclearComma` in `apps/admin/features/cms/import-file.ts`), also in `10,000` and `lg(8,2)`.
- Input is then tokenized against a whitelist (numbers, single-letter symbols, `sin cos tan cot arcsin arccos arctan asin acos atan sinh cosh tanh exp log ln lg sqrt abs pi e`, the units in `UNITS`, and `+ - * / ^ ** ( ) ,`) before `parse_expr` sees it; nothing else is ever evaluated. `log` and `ln` are the natural logarithm. A digit directly after a name (`x2`) is refused, because it can mean `2x` or `x^2`. So are `1//2`, which Python rounds down to 0, and `exp` of a function name (`exp(exp)`), which SymPy reads as 1.
- Each grading runs in a forked child with a 2 s limit and a 1 GB address-space limit, so a hostile input cannot hang the function. A hostile input that always times out ends in the `exams_symbolic` dead-letter queue, which alarms. The function's `maxDuration` is 4 s: grader 4 s < client 5 s < route 10 s (ADR-0032).

## Develop

```sh
uv venv -p 3.13 .venv && uv pip install -p .venv/bin/python -r requirements-dev.txt
.venv/bin/python -m pytest -q
```
