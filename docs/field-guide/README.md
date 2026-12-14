# Field guide

A short guide for people who use MCP Task Orchestrator. Start at [index.html](index.html).

| Page | Covers |
|------|--------|
| [index.html](index.html) | What it keeps across sessions and what stays your process |
| [ideas.html](ideas.html) | The five moments you steer |
| [your-method.html](your-method.html) | Using your own skills and rules |
| [journeys.html](journeys.html) | Software delivery, light tracking and a knowledge base |
| [start-here.html](start-here.html) | Install and set up |

## Editing

The pages in this folder are build output. Edit the sources under [src/](src/) and rebuild:

```bash
node docs/field-guide/src/build.mjs
```

- `src/plates/NN-name.html`: one page each, holding a `<title>`, page CSS and the body.
- `src/shared.css`: design tokens and diagram classes, inlined into every page.
- `src/defs.html`: the SVG arrowhead marker that diagrams reference.

The build needs only Node. To preview at `http://localhost:4173/`:

```bash
node docs/field-guide/src/serve.mjs
```

`node docs/field-guide/src/build.mjs artifact` writes the pages as fragments into `src/dist-artifact/`
(git-ignored) for publishing as Claude artifacts. Pages are linked there by the URLs in
`src/artifact-urls.json`, keyed by the `artifact` names in `build.mjs`.

## Hosting

GitHub Pages serves the folder from branch `main`, `/docs`. The guide is at
`https://<owner>.github.io/<repo>/field-guide/`.

Write for users, link to `current/docs/` for reference, and claim only what is built. A change in what a page
describes needs the same change here by hand.
