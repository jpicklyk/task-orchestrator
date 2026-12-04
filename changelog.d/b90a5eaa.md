### Plugin

- **The Code Mode step loop refuses a batch with an unsupported action before carrying out any of it.** A batch holding a director-profile call or an unknown action kind is saved in its slim form and returns `unsupported_action` with nothing started, and a rerun returns the same failure without calling `step` or resending the previous batch's results. The loop also states that it starts every dispatch in the background, whatever its `background` flag.
