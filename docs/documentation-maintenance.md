# Maintaining the user guides

The current entry points are [README.md](../README.md), the
[English](README.md) and [Japanese](README.ja.md) guides, the
[current routing reference](routing-reference.md), and the
[capability/documentation map](capability-documentation-map.md).
`public/docs/index.html` is the bilingual web **and offline Electron** guide.
Do not make an external source link the only way to read an essential workflow.

## Updating a capability or walkthrough

Update the capability map, both languages and bundled guide together. Keep
existing anchors stable. Add each new top-level bundled section to both tables
of contents. Localize headings, instructions, captions and image alternatives;
original resource names/IDs are not translated.

Prefer an existing model-qualified gallery experiment. State prerequisites,
owned endpoints, exact source table, winning prefix/source/next hop, original
appliance IDs, one isolated edit, independent return, unaffected control and
restoration. Link its existing behavioral test instead of copying its assertions
into another test. A fixture with passing paths is not Azure architecture
qualification. Unknown, unsupported and not-assessed results never pass.

The promoted examples use `gallery-foundations.test.ts` (peering override) and
`gallery-aznet-evidence.test.ts` (GatewaySubnet and indirect-spoke return).
Current provider contracts belong in the routing reference and capability map,
not the dated critiques in `ROUTING-LOGIC.md`.

## Reproducing screenshots

Use the locked dependencies and installed Playwright Chromium. In one terminal:

```powershell
npm run dev -- --host 127.0.0.1 --port 4191 --strictPort
```

In another terminal, at the same checkout:

```powershell
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:4191'
node scripts/capture-documentation.mjs
```

If that port is occupied, choose an unused port for your own server and update
`PLAYWRIGHT_BASE_URL` in the capture/check terminal. Do not reuse another
worktree's server.

The command uses fresh browser contexts, the compact UI, a 1440 x 1000 viewport,
light appearance and reduced motion. It opens only local gallery samples and
uses original controls to reproduce each scene in EN and JA. It never uses an
Azure account or user browser profile. `PLAYWRIGHT_BASE_URL` can target another
deliberately selected build; the default is the local server above.

Images are written identically into `docs/images` and `public/docs/images`.
`docs/images/captures.json` records capture time, source HEAD revision, sample,
language and SHA-256 for each image. That revision identifies the checked-out
source baseline, not a deployed release or a claim that the worktree was clean.
Commit the capture script and corresponding documentation changes together.
Review the images visually; hashes establish artifact identity, not visual
correctness or automatic freshness after future UI changes.

The site switches both screenshot source and alternative text with language.
Markdown Japanese uses the `.ja.png` variants. Local fonts/platform rendering
can differ, so CI verifies pairing and identity, not pixel-perfect OS equality.
Stop the temporary server when finished.

## Focused checks

```powershell
npx vitest run src/documentation.test.ts src/gallery-foundations.test.ts src/gallery-aznet-evidence.test.ts src/sample-catalog.test.ts
$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:4191'
npx playwright test e2e/localization.spec.ts --grep "Interactive documentation|offline documentation"
```

The unit checks run in the normal `npm test` CI job. They guard primary Markdown
links/anchors and source evidence, sample launches/provider selection, promoted
download parity and screenshot pairing/provenance. Browser checks cover every
bundled section's EN/JA headings and navigation, duplicate/missing anchors,
localized decoded images, actual sample launch, relative assets and operation
with external requests blocked. Existing native gallery tests establish the
documented before/edit/restore outcomes.

These are structural and scoped behavioral gates, not a semantic proof that
every prose statement stays current. Changes to exported capability contracts
still require reviewing the capability map; use installed MCP discovery rather
than maintaining a second hardcoded capability enumeration in the guide.
