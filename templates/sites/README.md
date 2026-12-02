# Site template packs

Reusable, script-free single-page template packs consumed by the Generation
module's renderer. The layout, manifest rules, slot grammar, and content
restrictions are frozen in
[docs/contracts/SITE-TEMPLATES-AND-RENDERER.md](../../docs/contracts/SITE-TEMPLATES-AND-RENDERER.md)
— do not invent slots, scripts, or assets here outside that contract.

| Pack | Industry |
|---|---|
| [`landscaping/`](landscaping/) | Lawn care and landscape services |
| [`cleaning/`](cleaning/) | Home and office cleaning services |
| [`auto-detailing/`](auto-detailing/) | Vehicle detailing services |

Each pack is a directory of `template.json` (manifest + slot declarations +
deterministic default copy), `index.html`, and `styles.css`. Packs are input
artifacts for the renderer, not live sites; frozen brief fixtures live under
[`tests/fixtures/templates/`](../../tests/fixtures/templates/), and
`node tests/render-check.mjs` freezes the pack and brief rules and renders
the fixtures through the renderer in [`src/render/`](../../src/render/)
offline.
