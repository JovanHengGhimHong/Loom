# Agentic Harness — Agent Guidelines

Local web harness for headless coding CLIs (`agy`, `claude`) with a Node/TS backend (`server/`, port `3141`), React/Vite UI (`web/`, port `5173`), and shared contracts (`shared/`).

## Git Branching Rules (Mandatory for All Swarm Agents)
- **Never commit directly to `production` or `preview`.**
- Every agent working on a feature or fix **must create its own feature branch** off `preview`:
  ```powershell
  git checkout -b feat/<short-task-name> preview
  ```
- When multiple swarm agents edit files in parallel, isolate each agent in its own git worktree under `.worktrees/` (gitignored):
  ```powershell
  git worktree add -b feat/<short-task-name> .worktrees/feat-<short-task-name> preview
  ```
- Commit only your scoped files with clear commit messages (`feat: ...`, `fix: ...`, `chore: ...`).
- When ready to integrate, merge feature branches into `preview` (`git merge --no-ff feat/<short-task-name>`) and remove temporary worktrees.

## Verification & Merge-to-Preview Gate
- Run the single local CI checkpoint command at feature checkpoints or before merging:
  ```powershell
  python C:/Users/JOVAN/.gemini/config/skills/project-init/scripts/harness_check.py
  ```
- Git `pre-commit` hook runs `harness_check.py` automatically on every commit (`tsc` across `shared/`, `server/`, `web/` + `vite build`).
- On merge to `preview`, follow `.agents/skills/on-merge-preview/SKILL.md` (runs `.agents/skills/new-user-ux-testing/SKILL.md` once and writes reports under `.scratchpad/ux-reports/`).
- Only promote `preview` -> `production` after passing the gate (**0 console errors**, **UX rating >= 8.5/10**).
- No emojis in code logs.
