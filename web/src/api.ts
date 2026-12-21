import type {
  ApiUsageSummary,
  ExecutionMode,
  FolderBrowseResult,
  MaskedHarnessConfig,
  McpServerConfig,
  McpTestResult,
  MergedMcpResponse,
  Message,
  ModelCatalog,
  PermissionMode,
  Project,
  ProviderName,
  SkillInfo,
  Thread,
  UpdateHarnessConfigPayload,
  UsageProbeResult,
  WorkerRecord,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body && typeof body.error === 'string') {
        detail = body.error;
      } else if (body && typeof body.message === 'string') {
        detail = body.message;
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export const api = {
  health(): Promise<{ ok: boolean }> {
    return request('/api/health');
  },

  listProjects(): Promise<Project[]> {
    return request('/api/projects');
  },

  createProject(payload: { path: string; name?: string }): Promise<Project> {
    return request('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  browseFolders(dirPath?: string): Promise<FolderBrowseResult> {
    const query = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return request(`/api/fs/browse${query}`);
  },

  pickNativeFolder(): Promise<{ path: string | null; cancelled?: boolean }> {
    return request('/api/fs/pick-folder', {
      method: 'POST',
    });
  },

  deleteProject(projectId: string): Promise<void> {
    return request(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
  },

  listThreads(projectId: string): Promise<Thread[]> {
    return request(`/api/projects/${encodeURIComponent(projectId)}/threads`);
  },

  createThread(
    projectId: string,
    payload: {
      title?: string;
      provider?: ProviderName;
      model?: string;
      permissionMode?: PermissionMode;
    } = {},
  ): Promise<Thread> {
    return request(`/api/projects/${encodeURIComponent(projectId)}/threads`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  forkThread(
    threadId: string,
    payload: { fromMessageId: string; title?: string; useWorktree?: boolean },
  ): Promise<Thread> {
    return request(`/api/threads/${encodeURIComponent(threadId)}/fork`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateThread(
    threadId: string,
    payload: {
      title?: string;
      pinned?: boolean;
      archived?: boolean;
      permissionMode?: PermissionMode;
    },
  ): Promise<Thread> {
    return request(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteThread(
    threadId: string,
    opts?: { onlyIfEmpty?: boolean },
  ): Promise<{ ok: boolean; skipped?: boolean }> {
    const query = opts?.onlyIfEmpty ? '?onlyIfEmpty=true' : '';
    return request(`/api/threads/${encodeURIComponent(threadId)}${query}`, {
      method: 'DELETE',
    });
  },

  rewindThread(
    threadId: string,
    messageId: string,
  ): Promise<{ removedContent: string; messages: Message[] }> {
    return request(`/api/threads/${encodeURIComponent(threadId)}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ messageId }),
    });
  },

  deleteThreadWorktree(threadId: string): Promise<{ ok: boolean; thread: Thread | null }> {
    return request(`/api/threads/${encodeURIComponent(threadId)}/worktree`, {
      method: 'DELETE',
    });
  },

  listMessages(threadId: string): Promise<Message[]> {
    return request(`/api/threads/${encodeURIComponent(threadId)}/messages`);
  },

  sendMessage(
    threadId: string,
    payload: {
      content: string;
      provider?: ProviderName;
      model?: string;
      permissionMode?: PermissionMode;
      mode?: ExecutionMode;
      confirmApiFallback?: boolean;
    },
  ): Promise<{ userMessage: Message }> {
    return request(`/api/threads/${encodeURIComponent(threadId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelThread(threadId: string): Promise<{ ok: boolean }> {
    return request(`/api/threads/${encodeURIComponent(threadId)}/cancel`, {
      method: 'POST',
    });
  },

  probeUsage(provider: ProviderName): Promise<UsageProbeResult> {
    return request('/api/usage/probe', {
      method: 'POST',
      body: JSON.stringify({ provider }),
    });
  },

  getApiUsageSummary(): Promise<ApiUsageSummary> {
    return request('/api/usage/api-summary');
  },

  getConfig(): Promise<MaskedHarnessConfig> {
    return request('/api/config');
  },

  updateConfig(payload: UpdateHarnessConfigPayload): Promise<MaskedHarnessConfig> {
    return request('/api/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getModels(): Promise<ModelCatalog> {
    return request('/api/models');
  },

  listSkills(projectPath?: string | null): Promise<SkillInfo[]> {
    const query = projectPath ? `?projectPath=${encodeURIComponent(projectPath)}` : '';
    return request(`/api/skills${query}`);
  },

  transcribeVoice(payload: {
    audioBase64: string;
    mimeType: string;
    language?: string;
    model?: string;
  }): Promise<{ text: string; device?: string; model?: string; durationMs?: number }> {
    return request('/api/voice/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listWorkers(): Promise<WorkerRecord[]> {
    return request('/api/workers');
  },

  getWorker(workerId: string): Promise<WorkerRecord> {
    return request(`/api/workers/${encodeURIComponent(workerId)}`);
  },

  runBackgroundTask(payload: {
    label?: string;
    command: string;
    cwd: string;
    threadId?: string | null;
  }): Promise<WorkerRecord> {
    return request('/api/workers/task', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  spawnSubagent(payload: {
    role?: string;
    prompt: string;
    provider?: ProviderName;
    cwd: string;
    threadId?: string | null;
  }): Promise<WorkerRecord> {
    return request('/api/workers/subagent', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelWorker(workerId: string): Promise<{ ok: boolean; cancelled: boolean }> {
    return request(`/api/workers/${encodeURIComponent(workerId)}/cancel`, {
      method: 'POST',
    });
  },

  getMcpConfig(projectPath?: string): Promise<MergedMcpResponse> {
    const query = projectPath ? `?projectPath=${encodeURIComponent(projectPath)}` : '';
    return request(`/api/mcp${query}`);
  },

  saveMcpConfig(payload: {
    scope: 'global' | 'project';
    projectPath?: string;
    mcpServers: Record<string, McpServerConfig>;
  }): Promise<MergedMcpResponse> {
    return request('/api/mcp', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  testMcpServer(payload: {
    name: string;
    server: McpServerConfig;
  }): Promise<McpTestResult> {
    return request('/api/mcp/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
