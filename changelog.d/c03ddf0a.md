### Plugin

- **Fixed:** `ralph-loop.mjs` now works on Windows: a timed-out or interrupted iteration is stopped with `taskkill /T /F` so its whole process tree ends (a signal ended only the top process), and `--claude-bin` is resolved on PATH with the PATHEXT extensions (an npm `claude.cmd` shim runs through its `cli.js`). The ralph skill resolves the script path the way run-wave resolves its helper, so it works from an installed plugin and not only from a checkout.
