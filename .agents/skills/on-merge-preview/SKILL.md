---
name: on-merge-preview
description: Post-merge verification and automated new-user UX testing gate when merging feature branches into preview before promoting to production.
---

# Merge-to-Preview Workflow

Run this workflow whenever merging a `feat/*` branch into `preview`:

1. **Typecheck & Build**:
   - `tsc -p shared/tsconfig.json --noEmit`
   - `tsc -p server/tsconfig.json --noEmit`
   - `tsc -p web/tsconfig.json --noEmit`
   - `npm --prefix web run build` (must exit 0).

2. **Merge into `preview`**:
   - Ensure `preview` is checked out and clean.
   - `git merge --no-ff feat/<branch> -m "Merge feat/<branch> into preview"`

3. **Ensure Dev Servers Are Running**:
   - Confirm backend (`dev:server`, port `3141`) and frontend (`dev:web`, port `5173`) are running and healthy (`GET http://localhost:3141/api/health` and `http://localhost:5173`).

4. **Run Automated New-User UX Testing**:
   - Automatically invoke the `new-user-ux-testing` skill once against `http://localhost:5173`.
   - Produce `.scratchpad/ux-reports/report-NNN.md` and update `.scratchpad/ux-reports/lessons.md`.

5. **Promotion Gate (`preview` -> `production`)**:
   - Pass bar: **0 console errors** and **UX rating >= 8.5/10**.
   - If the bar fails, fix issues on a feature branch and re-run this workflow before promoting `preview` to `production`.
