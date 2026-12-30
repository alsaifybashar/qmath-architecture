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
- `rule` (optional) says what "equal" means instead, and cannot be combined with `tolerance` or `units` ([below](#rules)).
- `typicalErrors` (optional): at most 5 wrong answers that the author expects ([below](#typical-errors)).
- Otherwise the grading is symbolic: both sides are evaluated at seeded random points in [-3, 3] (complex values allowed), falling back to `simplify(answer - key) == 0`. Outside [-1, 1] `arcsin` and `arccos` are complex, and equal formulas can differ there: when a point differs and one of the formulas has these functions, they are compared again at points where the key is real, drawn from ranges up to [-100, 100]. The key alone decides these points, and the answer must agree at all of them. An answer whose `arcsin` and `arccos` cancel each other keeps the first result. So does a formula that is very long, deeply nested or slow, and a key that is real at too few points.

Response `200`:

```json
{ "verdict": "CORRECT" | "INCORRECT" | "UNDETERMINED", "reason": null | "WRONG_UNIT" | "MISSING_CONSTANT" | "WRONG_SIZE" | "PARSE_ERROR" | "TOO_LARGE" | "NOT_COMPARABLE" }
```

A request with `typicalErrors` also gets `"matched"`: the index of the first one that the answer equals, or `null`.

`UNDETERMINED` means the input cannot be graded and goes to human review (ADR-0017). The same request always gives the same verdict, so the `exams_symbolic` consumer can retry freely.

Errors are problem+json: `401 UNAUTHENTICATED` (wrong or unset secret), `400 VALIDATION_FAILED` (bad JSON, wrong field types, unknown fields, body over 16 KB), and `503 DEPENDENCY_UNAVAILABLE` when grading hit the time or memory limit or failed unexpectedly. The caller treats a 503 like a timeout: `GRADING_DEFERRED` and the `exams_symbolic` queue (ADR-0032).

## Rules

ADR-0064. Without a rule nothing changes.

| `rule` | Right when | Else |
|---|---|---|
| `{"kind": "antiderivative", "variable": "x"}` | The answer has the same slope in the variable as the key, and a free constant with any letter: `x^2/2 + K`, `ln(3x) + C`, `ln(K*x)` | `MISSING_CONSTANT` when only the constant is missing |
| `{"kind": "matrix"}` | The same size, and each cell equals that of the key as a formula | `WRONG_SIZE` |
| `{"kind": "basis"}` | The columns are independent, as many as those of the key, and span the same space. One column is a vector of any length other than 0, such as an eigenvector | `WRONG_SIZE` when the number of rows differs |

- **Antiderivative:** slopes are compared at points where every part of the key is real, drawn from ranges up to [-100, 100]. An answer that is undefined at such a point is wrong. A letter that changes the slope of the key, such as `a` in `a*x + C`, belongs to the question and is no free constant. The key decides on both sides of 0: `arccos(1/x)` and `arctan(sqrt(x^2-1))` are both used for x > 1, but they are not equal, because their slopes differ for x < -1. For the same reason `x*ln(x) - x` is not equal to `x*ln(abs(x)) - x`: write the key without `abs` when the question is about x > 0. Other letters are drawn negative too, so `arctan(x/sqrt(a^2-x^2))` is not equal to `arcsin(x/a)`, which holds for a > 0 only.
- **Matrix and basis:** `;` separates cells and `|` separates rows, so `1;2,5|3;4` has a decimal comma. A vector is one column: `1|2|3`. At most 5 rows and 5 columns, else `TOO_LARGE`. Rows of different length and empty cells are a `PARSE_ERROR`. The cells of a basis are real numbers. A basis key whose columns depend on each other is `NOT_COMPARABLE`.

## Typical errors

After `INCORRECT` the answer is compared with each typical error by the same rule, or by tolerance and units. For an antiderivative the constant does not count here. `matched` is `null` for `MISSING_CONSTANT`, which is the better message. An error that cannot be read is skipped. With `units` it is a number without a unit, like the key.

The verdict is sent before this search. When the search takes the rest of the 2 s, the verdict stands with `matched: null`, and an error after a very slow one is not found. Only then can `matched` differ between two equal requests.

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
