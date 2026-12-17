import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import type { SkillInfo } from '../types.js';

export const skillsRouter = Router();

interface SkillRoot {
  dir: string;
  scope: 'project' | 'global';
  source: string;
}

function getAllowedSkillRoots(projectPath?: string): SkillRoot[] {
  const home = os.homedir();
  const roots: SkillRoot[] = [
    {
      dir: path.resolve(home, '.gemini', 'config', 'skills'),
      scope: 'global',
      source: '~/.gemini/config/skills',
    },
    {
      dir: path.resolve(home, '.agents', 'skills'),
      scope: 'global',
      source: '~/.agents/skills',
    },
    {
      dir: path.resolve(home, '.agent-harness', 'skills'),
      scope: 'global',
      source: '~/.agent-harness/skills',
    },
  ];

  const trimmedProject = projectPath?.trim();
  if (trimmedProject) {
    const resolvedProject = path.resolve(trimmedProject);
    roots.push(
      {
        dir: path.resolve(resolvedProject, '.agents', 'skills'),
        scope: 'project',
        source: '.agents/skills',
      },
      {
        dir: path.resolve(resolvedProject, '.scratchpad', 'skills'),
        scope: 'project',
        source: '.scratchpad/skills',
      },
      {
        dir: path.resolve(resolvedProject, '.scratchpad'),
        scope: 'project',
        source: '.scratchpad',
      }
    );
  }

  return roots;
}

function stripYamlQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseSkillFrontmatter(
  content: string,
  fallbackName: string
): { name: string; description: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { name: fallbackName, description: '' };
  }

  const lines = match[1].split(/\r?\n/);
  let name = '';
  let description = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;

    const key = kv[1].toLowerCase();
    const rawVal = kv[2].trim();

    if (key === 'name') {
      name = stripYamlQuotes(rawVal);
      continue;
    }

    if (key === 'description') {
      if (rawVal === '>-' || rawVal === '>' || rawVal === '|-' || rawVal === '|') {
        const blockLines: string[] = [];
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j];
          if (/^\s+/.test(nextLine)) {
            blockLines.push(nextLine.trim());
            i = j;
          } else if (nextLine.trim() === '') {
            blockLines.push('');
            i = j;
          } else {
            break;
          }
        }
        description = blockLines.join(' ').replace(/\s+/g, ' ').trim();
      } else {
        description = stripYamlQuotes(rawVal);
      }
    }
  }

  return {
    name: name || fallbackName,
    description,
  };
}

function scanSkillRoot(root: SkillRoot): SkillInfo[] {
  const found: SkillInfo[] = [];
  if (!fs.existsSync(root.dir)) {
    return found;
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root.dir, { withFileTypes: true });
  } catch {
    return found;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillMdPath = path.join(root.dir, entry.name, 'SKILL.md');
    try {
      if (!fs.existsSync(skillMdPath) || !fs.statSync(skillMdPath).isFile()) {
        continue;
      }
      const raw = fs.readFileSync(skillMdPath, 'utf8');
      const { name, description } = parseSkillFrontmatter(raw, entry.name);
      found.push({
        name,
        description,
        scope: root.scope,
        path: skillMdPath,
        source: root.source,
      });
    } catch {
      // Ignore unreadable skill files
    }
  }

  return found;
}

function isPathInsideRoot(targetPath: string, rootDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedRoot = path.resolve(rootDir);
  const isWin = process.platform === 'win32';
  const targetCmp = isWin ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rootCmp = isWin ? resolvedRoot.toLowerCase() : resolvedRoot;
  const prefix = rootCmp.endsWith(path.sep) ? rootCmp : `${rootCmp}${path.sep}`;
  return targetCmp.startsWith(prefix);
}

export function discoverSkills(projectPath?: string): SkillInfo[] {
  const roots = getAllowedSkillRoots(projectPath);
  const byName = new Map<string, SkillInfo>();

  // Scan global roots first, then project roots so project skills override global skills
  const globalRoots = roots.filter((r) => r.scope === 'global');
  const projectRoots = roots.filter((r) => r.scope === 'project');

  for (const root of globalRoots) {
    for (const skill of scanSkillRoot(root)) {
      const key = skill.name.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, skill);
      }
    }
  }

  for (const root of projectRoots) {
    for (const skill of scanSkillRoot(root)) {
      byName.set(skill.name.toLowerCase(), skill);
    }
  }

  const allSkills = Array.from(byName.values());
  allSkills.sort((a, b) => {
    if (a.scope !== b.scope) {
      return a.scope === 'project' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return allSkills;
}

export function isAllowedSkillFile(targetPath: string, projectPath?: string): boolean {
  if (!targetPath?.trim()) return false;
  const resolvedTarget = path.resolve(targetPath.trim());
  if (path.basename(resolvedTarget).toLowerCase() !== 'skill.md') {
    return false;
  }
  const roots = getAllowedSkillRoots(projectPath);
  return roots.some((r) => isPathInsideRoot(resolvedTarget, r.dir));
}

export function expandSkillPrompt(rawPrompt: string, projectPath?: string): string {
  const trimmed = rawPrompt.trim();
  if (!trimmed.startsWith('/')) {
    return rawPrompt;
  }

  const match = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!match) {
    return rawPrompt;
  }

  const skillName = match[1].toLowerCase();
  const userRest = (match[2] ?? '').trim();
  const skills = discoverSkills(projectPath);
  const matched = skills.find((s) => s.name.toLowerCase() === skillName);
  if (!matched) {
    return rawPrompt;
  }

  try {
    const skillContent = fs.readFileSync(matched.path, 'utf8').trim();
    const tail = userRest || `Follow the "${matched.name}" skill instructions above.`;
    return `<skill name="${matched.name}" path="${matched.path}">\n${skillContent}\n</skill>\n\n${tail}`;
  } catch {
    return rawPrompt;
  }
}

skillsRouter.get('/skills', (req, res) => {
  const projectPath =
    typeof req.query.projectPath === 'string' ? req.query.projectPath.trim() : undefined;
  res.json(discoverSkills(projectPath));
});

skillsRouter.get('/skills/content', (req, res) => {
  const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  const projectPath =
    typeof req.query.projectPath === 'string' ? req.query.projectPath.trim() : undefined;

  if (!rawPath) {
    res.status(400).json({ error: 'path query parameter is required.' });
    return;
  }

  const resolvedTarget = path.resolve(rawPath);
  if (path.basename(resolvedTarget).toLowerCase() !== 'skill.md') {
    res.status(403).json({ error: 'Only SKILL.md files can be read via this endpoint.' });
    return;
  }

  const roots = getAllowedSkillRoots(projectPath);
  const allowed = roots.some((r) => isPathInsideRoot(resolvedTarget, r.dir));
  if (!allowed) {
    res.status(403).json({ error: 'Skill path is outside allowed skill roots.' });
    return;
  }

  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
    res.status(404).json({ error: 'Skill file not found.' });
    return;
  }

  try {
    const content = fs.readFileSync(resolvedTarget, 'utf8');
    const folderName = path.basename(path.dirname(resolvedTarget));
    const { name } = parseSkillFrontmatter(content, folderName);
    res.json({
      name,
      path: resolvedTarget,
      content,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read skill file';
    res.status(500).json({ error: message });
  }
});
