# commit-message

What a commit message holds. Where and how the commit is made is the commit protocol's business.

1. **Subject.** A conventional-commit line: `<type>(<scope>): <title>`, in the imperative, short
   enough to read in a log.
2. **Rationale.** One line, as its own paragraph, saying why the change exists; the diff already
   shows what changed.
3. **Attribution.** A `Co-Authored-By` trailer naming your model, as its own last paragraph. A
   change whose commits drop it loses attribution across the whole change.

## claude:

- The message parts, each a separate `-m`: `-m "<type>(<scope>): <title>"`, `-m "<why>"`,
  `-m "Co-Authored-By: <model attribution line>"`.
- They go into the commit form the commit protocol gives, in that order.
