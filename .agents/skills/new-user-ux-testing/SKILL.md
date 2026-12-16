---
name: new-user-ux-testing
description: >-
  Run a zero-context "new user" browser UX evaluation against the local Agentic
  Harness app (http://localhost:5173), write a structured report under
  .scratchpad/ux-reports/, and update lessons learned from previous runs.
  Trigger whenever asked to do new-user testing, UX evaluation, or browser QA.
---

# New-User UX Testing

## Goal
Validate Agentic Harness UX from a brand-new user's perspective, score it (1-10), verify fixes from prior runs, and persist reports + lessons under `.scratchpad/ux-reports/`.

## Procedure & Exact Commands
1. Ensure backend (`3141`) and frontend (`5173`) are running outside the sandbox:
   ```powershell
   npm run dev:server
   npm run dev:web
   ```
2. **Fresh-Eyes Browser Pass (Zero Codebase Context):** Invoke the `browser` subagent (`Model: "flash"`, `Role: "First-Time User UX Evaluator"`) with ONLY `http://localhost:5173` and no source-code context. Have it test:
   - First impression & composer discoverability (default provider, model selector)
   - Opening/removing a project folder (`FolderPickerModal`)
   - Hiding/showing Left (`Ctrl+B`) and Right (`Ctrl+Shift+B`) sidebars
   - Opening files (code + `.md` preview/Vim toggle + `.pdf`), right-panel tab overflow, and a `Terminal` tab (checking console for errors)
   - Bottom-left Settings modal tabs, Usage modal, CLI->API switch banner, and Workers popovers
3. **Memory & Regression Pass:** Read `.scratchpad/ux-reports/lessons.md` and the latest `report-NNN.md`. Compare new findings against previously reported issues (mark `Fixed`, `Regressed`, or `Still Open`).
4. **Write Report & Update Lessons:**
   - Save `.scratchpad/ux-reports/report-NNN.md` (incrementing `NNN`) with: Score (`/10`) & delta vs previous run, What Worked, Prior Issue Status, New Friction/Bugs (prioritized), and Top 3 Concrete Fixes.
   - Update `.scratchpad/ux-reports/lessons.md` with recurring UX checks to always verify in future runs.

## Expected Output / Pass Criteria
- Host-verified `BROWSER_HOST_FACTS` shows `visited_origins: http://localhost:5173`, `blocked_origins: none`.
- Zero uncaught browser console errors (especially `xterm.js` `dimensions` errors).
- `.scratchpad/ux-reports/report-NNN.md` and `.scratchpad/ux-reports/lessons.md` created/updated.
- Target bar: UX score >= 8.5/10 with zero P0/P1 bugs.

## Common Failure Modes
| Symptom | Cause | Fix |
|---|---|---|
| `ERR_CONNECTION_REFUSED` on `5173` | Dev servers not running outside sandbox | Start `dev:server` and `dev:web` with `BypassSandbox: true`, `IsDaemon: true` |
| `xterm.js` `reading 'dimensions'` | `fitAddon.fit()` fired before container layout | Guard `fit()` in `requestAnimationFrame` with `clientWidth > 0 && clientHeight > 0` |
| Misleading "quota exhausted" banner | Manual CLI->API toggle reuses exhausted copy | Separate `manual` vs `exhausted` fallback banner copy |
| Right-panel tabs vanish offscreen | Fixed-width tab bar without overflow controls | Horizontal scroll + `<`/`>` overflow controls + wider right panel |
