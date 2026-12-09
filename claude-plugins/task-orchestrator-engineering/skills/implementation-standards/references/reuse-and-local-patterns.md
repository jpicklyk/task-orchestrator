# Reuse and Local Patterns

## Search before writing

- Search for what already does the job before you write it. Search by the nouns of what the code
  does (the data it reads, the thing it computes, the failure it handles), not by a name you guess
  the existing code might have: a guessed name misses code that was named differently.
- Look in two places: the shared modules the project keeps for common work, and the code's
  neighbours (the same file, the same package or directory, and the callers of the code you are
  changing).
- When something close exists, extend it rather than adding a near-duplicate next to it. Two
  functions that do almost the same thing drift apart, and the next fix lands in only one of them.
- Name in the change's report what you searched for and what you reused or extended.

## Changing shared code

- A change to code that other code calls keeps every caller working, or updates every caller in
  the same change. Find the callers by searching for every use, not by remembering them.
- When a caller cannot be updated in the same change, keep the old behaviour available for it and
  state why.

## Match the code around the change

- Match the local naming, file layout, error style, logging style, test style and dependency
  choices. A reader should not be able to tell from style alone which lines are new.
- Add no new dependency when one already in use does the job. When a new dependency is needed,
  state what it does that the existing ones do not.
- A local pattern is followed even when it is unfamiliar or not to your taste. Replacing it in one
  place leaves two styles side by side, which is worse than either.
- The exception is a pattern that is itself a defect: it is unsafe, it loses or hides an error, or
  it produces a wrong result. Do not copy it into new code: write the new code correctly, and
  report the existing occurrences instead of rewriting them in the same change.
