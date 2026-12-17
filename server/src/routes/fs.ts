import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import type { FsNode } from '../types.js';
import { isAllowedSkillFile } from './skills.js';

export const fsRouter = Router();

const IGNORED_NAMES = new Set(['node_modules', '.git', 'dist']);

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
};

function resolveSafePath(rootInput: string, relInput: string): { resolvedRoot: string; targetPath: string } | null {
  if (!rootInput) {
    return null;
  }
  const resolvedRoot = path.resolve(rootInput);
  const cleanedRel = relInput.replace(/^[/\\]+/, '');
  const targetPath = path.resolve(resolvedRoot, cleanedRel);

  const isWin = process.platform === 'win32';
  const rootCmp = isWin ? resolvedRoot.toLowerCase() : resolvedRoot;
  const targetCmp = isWin ? targetPath.toLowerCase() : targetPath;
  const rootPrefix = rootCmp.endsWith(path.sep) ? rootCmp : `${rootCmp}${path.sep}`;

  if (targetCmp !== rootCmp && !targetCmp.startsWith(rootPrefix)) {
    return null;
  }

  return { resolvedRoot, targetPath };
}

function toPosixRelative(root: string, target: string): string {
  return path.relative(root, target).split(path.sep).join('/');
}

fsRouter.get('/fs/tree', (req, res) => {
  const root = typeof req.query.root === 'string' ? req.query.root : '';
  const rel = typeof req.query.path === 'string' ? req.query.path : '';

  const resolved = resolveSafePath(root, rel);
  if (!resolved) {
    res.status(403).json({ error: 'Invalid or out-of-bounds path.' });
    return;
  }

  if (!fs.existsSync(resolved.targetPath)) {
    res.status(404).json({ error: 'Directory not found.' });
    return;
  }

  const stat = fs.statSync(resolved.targetPath);
  if (!stat.isDirectory()) {
    res.status(400).json({ error: 'Target path is not a directory.' });
    return;
  }

  try {
    const entries = fs.readdirSync(resolved.targetPath, { withFileTypes: true });
    const nodes: FsNode[] = [];

    for (const entry of entries) {
      if (IGNORED_NAMES.has(entry.name)) {
        continue;
      }
      const entryFullPath = path.join(resolved.targetPath, entry.name);
      nodes.push({
        name: entry.name,
        path: toPosixRelative(resolved.resolvedRoot, entryFullPath),
        isDir: entry.isDirectory(),
      });
    }

    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    res.json(nodes);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read directory';
    res.status(500).json({ error: message });
  }
});

fsRouter.get('/fs/file', (req, res) => {
  const root = typeof req.query.root === 'string' ? req.query.root : '';
  const rel = typeof req.query.path === 'string' ? req.query.path : '';

  const resolved = resolveSafePath(root, rel);
  let targetPath: string;
  let responsePath: string;

  if (resolved) {
    targetPath = resolved.targetPath;
    responsePath = toPosixRelative(resolved.resolvedRoot, resolved.targetPath);
  } else if (isAllowedSkillFile(rel, root || undefined)) {
    targetPath = path.resolve(rel);
    responsePath = rel;
  } else {
    res.status(403).json({ error: 'Invalid or out-of-bounds path.' });
    return;
  }

  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }

  try {
    const content = fs.readFileSync(targetPath, 'utf8');
    res.json({
      path: responsePath,
      content,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read file';
    res.status(500).json({ error: message });
  }
});

fsRouter.put('/fs/file', (req, res) => {
  const body = req.body as { root?: unknown; path?: unknown; content?: unknown } | undefined;
  const root = typeof body?.root === 'string' ? body.root : '';
  const rel = typeof body?.path === 'string' ? body.path : '';
  const content = typeof body?.content === 'string' ? body.content : null;

  if (!root || !rel || content === null) {
    res.status(400).json({ error: 'root, path, and content are required.' });
    return;
  }

  const resolved = resolveSafePath(root, rel);
  let targetPath: string;
  let responsePath: string;
  if (resolved) {
    targetPath = resolved.targetPath;
    responsePath = toPosixRelative(resolved.resolvedRoot, resolved.targetPath);
  } else if (isAllowedSkillFile(rel, root)) {
    targetPath = path.resolve(rel);
    responsePath = rel;
  } else {
    res.status(403).json({ error: 'Invalid or out-of-bounds path.' });
    return;
  }

  try {
    const parentDir = path.dirname(targetPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }
    fs.writeFileSync(targetPath, content, 'utf8');
    res.json({
      ok: true,
      path: responsePath,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to write file';
    res.status(500).json({ error: message });
  }
});

fsRouter.get('/fs/raw', (req, res) => {
  const root = typeof req.query.root === 'string' ? req.query.root : '';
  const rel = typeof req.query.path === 'string' ? req.query.path : '';

  const resolved = resolveSafePath(root, rel);
  if (!resolved) {
    res.status(403).json({ error: 'Invalid or out-of-bounds path.' });
    return;
  }

  if (!fs.existsSync(resolved.targetPath) || !fs.statSync(resolved.targetPath).isFile()) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }

  const ext = path.extname(resolved.targetPath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-cache');

  const stream = fs.createReadStream(resolved.targetPath);
  stream.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    } else {
      res.end();
    }
  });
  stream.pipe(res);
});

fsRouter.get('/fs/browse', (req, res) => {
  const homePath = os.homedir();
  const requested = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  const showHidden = req.query.showHidden === 'true' || req.query.showHidden === '1';

  const currentPath = path.resolve(requested || homePath);

  if (!fs.existsSync(currentPath)) {
    res.status(404).json({ error: `Directory not found: ${currentPath}` });
    return;
  }

  try {
    const stat = fs.statSync(currentPath);
    if (!stat.isDirectory()) {
      res.status(400).json({ error: `Not a directory: ${currentPath}` });
      return;
    }

    const parentCandidate = path.dirname(currentPath);
    const parentPath = parentCandidate !== currentPath ? parentCandidate : null;

    const entries = fs.readdirSync(currentPath, { withFileTypes: true });
    const dirs: Array<{ name: string; path: string }> = [];

    for (const entry of entries) {
      if (!showHidden && entry.name.startsWith('.')) {
        continue;
      }
      if (entry.isDirectory()) {
        dirs.push({
          name: entry.name,
          path: path.join(currentPath, entry.name),
        });
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    res.json({
      currentPath,
      parentPath,
      homePath,
      dirs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to browse directory';
    res.status(500).json({ error: message });
  }
});

fsRouter.post('/fs/pick-folder', (_req, res) => {
  if (process.platform !== 'win32') {
    res.json({ path: null, cancelled: true });
    return;
  }

  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual',
    '$owner.Location = New-Object System.Drawing.Point(-32000, -32000)',
    '$owner.ShowInTaskbar = $false',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dialog.Description = "Select a project folder"',
    '$dialog.ShowNewFolderButton = $true',
    '$result = $dialog.ShowDialog($owner)',
    '$owner.Dispose()',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) { Write-Output $dialog.SelectedPath }',
  ].join('; ');

  execFile(
    'powershell.exe',
    ['-NoProfile', '-STA', '-Command', psScript],
    { encoding: 'utf8', timeout: 120_000 },
    (err, stdout) => {
      if (err) {
        res.json({ path: null, cancelled: true });
        return;
      }
      const selected = stdout.trim();
      if (!selected) {
        res.json({ path: null, cancelled: true });
        return;
      }
      res.json({ path: path.resolve(selected) });
    }
  );
});
