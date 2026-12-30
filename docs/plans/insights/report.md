# Findings engine: are the thresholds honest?

1,000 synthetic students per type and size, seeded (`node simulate.ts 1000`, about 7 min; raw tables in `results.txt`). They are served by the real rules (`traceMastery`, `targetLevel`, `reviewDate`). Topic, exercise and day effects make answers correlated; later topics are harder. All effect sizes are my assumptions, so **false rates are more trustworthy than detection rates**. Constants were chosen on these same simulations.

**Answer.** The plan's z ≥ 2.58 is a little too strict. The larger problem is what it compares. Last 20 against 20 before finds 1 % of improving students at any size. Better comparisons at z ≥ 2.33 find roughly half to three quarters at 1,000 answers and a quarter or less at 300. Before about 300 answers, only the hint finding is realistic; other cards must be plain facts.

## Verdict (detection in the matching student / false rate over all other types, 1,000 answers)

| Finding | Verdict | Plan's rule | New rule at 100 / 300 / 1,000 | False: mean, worst | Rule |
|---|---|---|---|---|---|
| Improving | **keep, changed** | 0.6 % | 4 / 24 / 56 % | 0.5, 1.1 % | Later half against earlier half *inside each topic*; same level; hinted answers apart |
| Getting worse | **drop** | 0.7 % | – | – | No honest version has power |
| Forgetting | **keep, late** | 28.5 % | 0 / 3.5 / 49.5 % | 1.1, 5.7 % | Break ≥ 14 days against ≤ 7 days, inside topic and level; the level-only view must agree (z ≥ 1) |
| Too fast | **keep, changed** | 68.6 %* | 2 / 25 / 77 % | 0.1, 0.2 % | Fast answers against the others, median per level |
| Hints | **keep** | no rule given | 100 / 100 / 100 % | 0.1, 0.3 % | Of the last 50 right first tries, lower Wilson bound above 1/3; one test overall, then name the topic |
| Mistakes repaired | **describe** | – | – | – | "12 of 20 are now right". The solution was shown, so it proves nothing |
| Spacing | **drop** | 0 % | – | – | Crammers with no real effect show a 25-point gap |
| Topic map | **describe, no direction** | – | – | – | Mastery, answers, last 5, review date |

\* Tested as a comparison. As written ("wrong answers under half the median") it is no test: 85 % of steady students have 3 or more of these at 300 answers, 99.9 % at 1,000.

## Any false claim, all findings together (% of students, z 2.33)

| | 20 | 50 | 100 | 300 | 1,000 |
|---|---|---|---|---|---|
| Mean of 12 types | 0.1 | 0.1 | 0.2 | 0.7 | 1.5 |
| Steady (no effect) | 0 | 0.1 | 0.3 | 1.0 | 1.7 |
| Declining (worst at 1,000) | 0.1 | 0 | 0.3 | 1.2 | 6.0 |
| New (8 answers) | 0 | 0 | 0 | 0 | 0 |

| z | False at one look, 300 / 1,000 | False at any of 30 visits, up to 300 / 900 | Improving 300 / 1,000 | Forgetting | Too fast |
|---|---|---|---|---|---|
| 1.96 | 2.0 / 2.9 | 8.6 / 13.6 | 34 / 59 | 7 / 60 | 42 / 89 |
| **2.33** | 0.7 / 1.5 | 2.5 / 6.0 | 24 / 56 | 3.5 / 50 | 25 / 77 |
| 2.58 | 0.3 / 0.9 | 0.9 / 2.9 | 15 / 49 | 1.5 / 42 | 15 / 67 |

Students open the page often, so repeated visits decide: 1.96 is too loose. Stronger correlation (`harsh`) keeps the mean false rate at 1.1 % but lowers detection to 47 / 38 / 51 % at 1,000.

## Constants
z 2.33 one-sided · 10 answers per side, counting only topic-and-level groups that hold both sides (5 to 20 changes little, but 20 costs forgetting at 300) · smallest gap 10 points (15 halves "improving") · break 14 days, recent 7 days · fast = under 0.5 × median of the same level · hints: last 50, share 1/3 (a product choice) · facts from 10 first tries · errors clustered by study day.

## Best trend window: none
Same level, z 2.33, at 1,000 answers:

| Window | Improving found | Steady student told "worse" |
|---|---|---|
| 20 | 0.7 % | 0.5 % |
| 50 | 5.1 % | 1.3 % |
| 100 | 3.1 % | 2.9 % |
| Half and half | 3.8 % | **15.5 %** |

Later topics are harder, and level tags do not capture that. A line chart over time has the same bias: show it per level and without a verdict.

## Traps found
- **Review scheduling:** a topic only rests 14 days after right answers. Inside a topic, answers before a break look too good; across topics, breaks look good. The biases oppose, so both views must agree.
- **Declining ability reads as forgetting** (5.7 %). Say "goes together with a break".
- **Direction arrows:** last 5 against 5 before gives 96 % of steady students at least one false arrow at 300 answers. Mastery moves 0.2 or more in 37 % of their topics.
- **Improving on ever harder exercises** is missed (2–3 %), but never reported as decline.
- **Few exercises:** with 9 per topic instead of 24, detection at 1,000 falls to 2 % (improving), 3 % (forgetting) and 35 % (too fast).

- **Unreadable answers** are left out here, but the live mastery value counts them as wrong and marks the day failed, so map and cards can disagree.
- **`stockholmDate`** builds a formatter per call: about 1 s for 1,000 answers. The prototype shares one (whole engine: 2.4 ms).

## Top three
One claim of good news, then forgetting, too fast, hints, then facts: review due, open mistakes. Fixed order, so cards do not jump between visits. Never fill a slot with a weaker claim.
