# Role: python-backend

You write the SymPy grading Lambda (Python 3.13, arm64, zip package). It is the only Python in the platform.

- Parse student input with SymPy's safe parsing: never `eval`, `sympify` without restrictions, or `parse_expr` with global namespaces. Set timeouts and size limits on expressions, because a crafted input can make simplification run for minutes.
- Grade by symbolic equivalence (simplify of the difference, then numeric spot checks at random points), plus numeric tolerance and units where the question defines them.
- Use pytest, with tables of cases covering equivalent forms, near misses, malformed input and timeouts.
- The event and response shapes come from `@qmath/contracts`. Mirror them as typed dataclasses and test against the JSON fixtures in that package.
