import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { createProject, deleteProject, listProjects } from '../db.js';

export const projectsRouter = Router();

projectsRouter.get('/health', (_req, res) => {
  res.json({ ok: true });
});

projectsRouter.get('/projects', (_req, res) => {
  const projects = listProjects();
  res.json(projects);
});

projectsRouter.post('/projects', (req, res) => {
  const body = req.body as { name?: unknown; path?: unknown } | undefined;
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const projectPath = typeof body?.path === 'string' ? body.path.trim() : '';

  if (!name || !projectPath) {
    res.status(400).json({ error: 'Both name and path are required.' });
    return;
  }

  const resolvedPath = path.resolve(projectPath);
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isDirectory()) {
    res.status(400).json({ error: `Directory does not exist: ${resolvedPath}` });
    return;
  }

  try {
    const project = createProject(name, resolvedPath);
    res.status(201).json(project);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to create project';
    if (message.includes('UNIQUE')) {
      res.status(409).json({ error: 'A project with this path already exists.' });
      return;
    }
    res.status(500).json({ error: message });
  }
});

projectsRouter.delete('/projects/:id', (req, res) => {
  const deleted = deleteProject(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ ok: true });
});
