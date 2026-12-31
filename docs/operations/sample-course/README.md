# Sample course

Import files to copy when you write a real course, and the fixture of the full-chain browser test. The rules behind them are in the [authoring guide](../authoring-guide.md). A lesson can also hold [questions with an answer to open](../authoring-questions-in-lessons.md); these files have none. An exam question can have [random numbers](../authoring-random-numbers.md): the last one in `exam-questions.txt` has. **Never publish this course on prod.**

| | Swedish | English |
|---|---|---|
| Course title | Exempelkurs i derivata | Sample course in derivatives |

The files do not hold the course title: create the course in the console with the titles above, then import in this order.

| File | Holds |
|---|---|
| `lesson-1.txt` | Lesson 1.1 with a graph, a worked example, a formula for the formula sheet and four exercises |
| `lesson-2.txt` | Lesson 1.2 with a worked example, a formula for the formula sheet and four exercises, the first with typical errors and the second with an answer rule, and the topic of lesson 1.1 that its first topic builds on |
| `exam-questions.txt` | Five exam questions, the last with random numbers |
| `exam.txt` | The exam, which draws all five questions in random order |
