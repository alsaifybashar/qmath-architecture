# Library: mockup

`prototype.html` is the clickable mockup for [ADR-0067](../../architecture/adr/ADR-0067-library-of-open-textbooks.md). Open it in a browser; the formula styles load from a CDN, everything else is in the file.

It shows section 4.1 of David Austin, [Understanding Linear Algebra](https://understandinglinearalgebra.org/), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed by us: the look, one interactive figure rebuilt, and Sage cells shown as text.

Reuse from it the layout, the wording, the way a mark is anchored (`units`, `place`, `toRange`) and the rules of the eigenvector figure. Do not copy its page structure or styles: the app has its own components and tokens.
