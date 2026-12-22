# Public POS downloads

The six business-guide Markdown files and the specialist `tax-accounting-th.md` are the single
source for downloadable Word and PDF handbooks. `common-setup-th.md`, `common-desktop-th.md`
and `common-close-th.md` are included in each business guide. The
public learning paths in `apps/web/lib/learning/catalog.ts` remain the online source for
the latest operational guidance and should be reviewed in the same change when workflows
change. Set the per-guide review date in `apps/web/lib/learning/downloads.ts` and
`scripts/build-public-pos-guides.py` to the actual review date together.

Generate from the repository root:

```powershell
& '<Codex bundled Python path>\python.exe' .\scripts\build-public-pos-guides.py
& .\scripts\export-public-pos-guides-pdf.ps1
```

To rebuild one handbook, pass its slug (for example `tax-accounting`) to the Python builder and
`-Guides tax-accounting` to the PowerShell exporter. Other guides retain their own review dates.

On macOS/Linux, run `bash scripts/export-public-pos-guides-pdf.sh` after the Python build.
The Python runtime needs `python-docx`. The builder embeds reviewed `images/*.jpg` and
`images/*.png` references with their adjacent Markdown captions. The shell exporter gives
LibreOffice the repository's Sarabun font; without it, Thai glyphs can disappear from the PDF.
Export PDF from each generated DOCX using Word on Windows or this script. Generated files are committed under
`apps/web/public/guides/pos/` and can be downloaded anonymously. Check each changed DOCX/PDF
pair after regeneration: page count, Thai glyphs, tables, links,
page breaks, footers, content, and the building-materials PILOT mark on every page.

These are public training documents. Use invented products, staff, prices and branches
only. A screenshot of a real UI must show no tenant data; the Admin device image shows a
synthetic test device without its token, and the macOS setup image shows no paired store.
Do not insert screenshots from real stores, tokens, credentials,
technical runbooks or pharmacist-only clinical evidence. Building materials remains a
pilot guide until production migration, UI and hardware readiness are separately proven.

The pet-supply guide review and its unverified device/database boundaries are recorded in
`verification-pet-supply-2026-11-23.md`.
