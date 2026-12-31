# Random numbers in questions

For the maths teachers who write the course. A numeric or symbolic question can draw its numbers anew: in an exercise the student asks for new ones, and in an exam every attempt has its own. You write the question once, and the solution and the answer key follow the numbers.

The [authoring guide](authoring-guide.md) holds the rules for all questions. This page adds the rules that apply **only to questions with random numbers**. They are stricter, because a formatting sign could hide a number or a minus sign.

It works in exercises and in exam questions, written in the form of the admin console or in a [course file](#in-a-course-file).

**In an exercise** the student keeps the same numbers after a wrong answer, so that they can find the mistake. After each answer they can press **New numbers** for the same question with other numbers. Only the first answer to the exercise counts in the student's progress.

## How to do it

1. Open **New exercise** or **New exam question** and choose the type `numeric` or `symbolic`.
2. In **Random numbers**, write one number on each line:

   | You write | It draws |
   |---|---|
   | `a = 2 to 9` | 2, 3, 4, 5, 6, 7, 8 or 9 |
   | `b = -5 to 5 step 0.5 not 0, 1` | -5, -4.5, -4 and so on up to 5, but never 0 or 1 |

   Put a space after each comma: `not 0,5` is refused, because it could mean 0.5. The words `to`, `step` and `not` are always in English. Without `step`, the numbers are 1 apart. A name is 1 to 20 letters. Capitals matter: `A` is not `a`. `e`, `pi` and the names of functions, such as `sin`, cannot be used.
3. In the question and the solution, write `{{a}}` where the number belongs. You can also calculate: `{{a*b}}`, `{{a+1}}`.
4. In **Answer key**, write an expression in the same names, such as `a*b`, without `{{ }}`.
5. Press **Show examples**. You see up to three draws in both languages, as students get them. Press again for others. Nothing is saved. If something is wrong, the page says in which field and why; the reason is in English.
6. Press **Save question**. The page of the question shows examples to the reviewer too.

The console tries **every** combination of the numbers, not only the three it shows. If one of them does not work, it names the numbers, for example "Undefined for a = 5".

## In a course file

Add the field `Random numbers` to an `=== Exercise ===` or `=== Exam question ===` section, before the solutions. It has the same lines as the form:

````text
=== Exam question ===
Type: numeric
Topics: Deriveringsregler / Differentiation rules
Question (sv): Låt $f(x) = x^3 + {{b}}x$. Beräkna $f'({{a}})$.
Question (en): Let $f(x) = x^3 + {{b}}x$. Calculate $f'({{a}})$.
Random numbers:
a = 2 to 5
b = -4 to 6 not 0
Answer key: 3*a^2 + b
Solution (sv): Derivatan är $f'(x) = 3x^2 + {{b}}$, så $f'({{a}}) = {{3*a^2 + b}}$.
Solution (en): The derivative is $f'(x) = 3x^2 + {{b}}$, so $f'({{a}}) = {{3*a^2 + b}}$.
````

- A file can have at most 10 questions with random numbers, exercises and exam questions together. Put more in another file.
- Before you import, the page shows the random numbers of each question in its list. A dash means that it has none.
- The import tries every combination, as the form does. If one question is refused, nothing in the file is imported, and the page names the line, the question and the field.
- To see examples after the import, open the question in the question bank and press **Show examples**.

## A numeric example

| Field | Text |
|---|---|
| Random numbers | `a = 2 to 5` and on the next line `b = -4 to 6 not 0` |
| Question (English) | `Let $f(x) = x^3 + {{b}}x$. Calculate $f'({{a}})$.` |
| Question (Swedish) | `Låt $f(x) = x^3 + {{b}}x$. Beräkna $f'({{a}})$.` |
| Answer key | `3*a^2 + b` |
| Solution (English) | `The derivative is $f'(x) = 3x^2 + {{b}}$, so $f'({{a}}) = {{3*a^2 + b}}$.` |
| Solution (Swedish) | `Derivatan är $f'(x) = 3x^2 + {{b}}$, så $f'({{a}}) = {{3*a^2 + b}}$.` |

One student gets a = 2 and b = -3: "Let f(x) = x³ + (-3)x. Calculate f'(2)." The answer is 9.

## A symbolic example

| Field | Text |
|---|---|
| Random numbers | `a = 2 to 9` and on the next line `n = 3 to 6` |
| Question (English) | `Differentiate $f(x) = {{a}}x^{{n}}$. Write your answer like this: $x^2*\cos(x)$.` |
| Question (Swedish) | `Derivera $f(x) = {{a}}x^{{n}}$. Skriv svaret så här: $x^2*\cos(x)$.` |
| Answer key | `a*n*x^(n-1)` |
| Solution (English) | `The power rule gives $f'(x) = {{a*n}}x^{{n-1}}$.` |
| Solution (Swedish) | `Potensregeln ger $f'(x) = {{a*n}}x^{{n-1}}$.` |

In a symbolic key, a letter that is not one of your random numbers, here `x`, is a letter that the student writes too. Leave **Tolerance** and **Units** empty, as in every symbolic question.

Of the [answer rules](authoring-guide.md#answer-rules), only `antiderivative` works with random numbers: the key `a*x^2 + C` with the rule `antiderivative x`. Its variable cannot be one of the random numbers. The rules `matrix` and `basis`, and [typical errors](authoring-guide.md#typical-errors), are refused so far.

## Rules for the texts

- **Only plain text and maths.** No bold, italics, lists, links, tables, headings, quotes or code marks. Write maths between dollar signs, also a single multiplication: `$2 \cdot 3$`, not `2 * 3`.
- **The tip how to type an answer** is written with code marks in other questions. Here that is refused. Write it as maths: `$x^2*\cos(x)$`.
- **No line starts with a number and a point**, also not `{{a}}. `, because that is a list. Write a word first: `Number {{a}}. `
- **Two numbers never stand side by side.** `{{a}}{{b}}` and `2{{a}}` are refused, because 2 and 3 would read as 23. Write a sign between them: `$2 \cdot {{a}}$`. A letter may follow: `${{a}}x$`.
- **Brackets and decimal commas come by themselves.** A negative number gets brackets where it needs them: `$x + {{b}}$` becomes x + (-3), and `$x = {{b}}$.` becomes x = -3. Between words it gets them too: "The answer is (-3)". In Swedish, 0.5 is shown as 0,5. Do not write such brackets yourself.
- **Each language shows every number that the answer depends on.** If the question in one language leaves out `{{b}}` and the answer depends on b, it is refused.
- **The question never rounds.** `{{a/3}}` is refused there. In a solution it is rounded to six decimals, if the tolerance of a numeric question covers the rounding.
- **Hints have no numbers.** A question with random numbers can have hints, but `{{ }}` is refused in them: a hint is the same for all numbers, and stays open when the student asks for new ones. Write "use the power rule", not "multiply by {{n}}".

## Rules for the answer key and for `{{ }}`

| Write | Not |
|---|---|
| `2*a` | `2a` |
| `a^2` | `a²` |
| `pi` | `π` |
| `0.5` | `0,5` |
| `a*x` | `ax` |

- **A numeric key that is not a short decimal number needs a tolerance.** `a*pi`, `a/3` and `sqrt(a)` are refused without one. Set **Tolerance**, for example to 0.01, and say in the question how many decimals you want.
- **A key that can be read in two ways is refused.** `a*x^1/2` means a·x/2, not a times the root of x. Write `a*x^(1/2)` or `(a*x)/2`. The same goes for a random number after the `/`: write `x^(m/n)` or `(x^m)/n`, not `x^m/n`. `p^2/4` is refused too: write `(p^2)/4`. `x^2/2` is fine.
- **Every draw must have an answer.** `1/(a-5)` is refused if a can be 5. Take the number out: `a = 2 to 9 not 5`.

## Limits

| What | At most |
|---|---|
| Random numbers in a question | 10 |
| Combinations of all numbers together | 10,000 |
| Numbers after `not`, for each random number | 1,000 |
| Size of a number | 1,000,000, with six decimals |
| Each text (question or solution, in each language) | 10,000 characters and 100 `{{ }}` |
| An expression | 200 characters |

Many combinations together with many long expressions can also be too much. The console then asks for fewer values.

## When you change or publish it

- **Editing** shows the lines in **Random numbers** again. If you empty the field, the question becomes an ordinary one: remove every `{{ }}` and write a fixed answer key. The console checks this: without random numbers, a numeric or symbolic question with a name in double braces, such as `{{a}}`, is not saved, and the page names it. This also stops LaTeX such as `\frac{{x}}{2}`: write `\frac{x}{2}`. An expression such as `{{a*b}}` is not found, so remove those yourself.
- **A student who has an exercise open** when you publish a new version gets the new question at the next answer, with a notice. The answer stays in the field and is not checked before the student sends it again. Another answer to numbers that the student has already answered is checked against the question as it was.
- **Right after you publish an exercise**, its question can be missing for some seconds. The page then offers **Try again**.
- **A student who has started an exam keeps the numbers** and the question as they were at the start, also when you publish a new version.
