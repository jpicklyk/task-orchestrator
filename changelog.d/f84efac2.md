### Changed

- **An unreadable project config answers one `unavailable` error everywhere.** Item writes, note writes, run seat assignment, config ops and config head writes now report it as the lifecycle ops already did: the fault's own message when it has one, else "The project config could not be read; retry shortly.", with a one-second retry hint.
