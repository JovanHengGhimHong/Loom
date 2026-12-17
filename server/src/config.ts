import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  HarnessConfig,
  MaskedHarnessConfig,
  MaskedProviderConfig,
  ProviderConfig,
  ProviderId,
  ThemePreference,
  VoiceConfig,
} from './types.js';

export const HARNESS_HOME_DIR = process.env.AGENT_HARNESS_HOME
  ? path.resolve(process.env.AGENT_HARNESS_HOME)
  : path.join(os.homedir(), '.agent-harness');
export const GLOBAL_CONFIG_PATH = path.join(HARNESS_HOME_DIR, 'config.json');

const DEFAULT_VOICE_CONFIG: VoiceConfig = {
  engine: 'local-whisper',
  whisperModel: 'base.en',
  language: 'en-US',
};

const DEFAULT_CONFIG: HarnessConfig = {
  defaultProvider: 'agy',
  theme: 'dark',
  providers: {
    claude: {
      defaultModel: 'claude-sonnet-5-5-medium',
    },
    agy: {
      defaultModel: 'gemini-4-neon-medium',
    },
  },
  voice: { ...DEFAULT_VOICE_CONFIG },
};

function normalizeTheme(val: unknown, fallback: ThemePreference = 'dark'): ThemePreference {
  if (val === 'light' || val === 'dark' || val === 'system') {
    return val;
  }
  return fallback;
}

export function ensureHarnessHomeDir(): string {
  if (!fs.existsSync(HARNESS_HOME_DIR)) {
    fs.mkdirSync(HARNESS_HOME_DIR, { recursive: true });
  }
  return HARNESS_HOME_DIR;
}

function readJsonFile(filePath: string): Partial<HarnessConfig> | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Partial<HarnessConfig>;
    }
  } catch (err) {
    console.warn(`[config] Failed to parse config file at ${filePath}:`, err);
  }
  return null;
}

function mergeProvider(base: ProviderConfig, override?: Partial<ProviderConfig>): ProviderConfig {
  if (!override) {
    return { ...base };
  }
  const merged: ProviderConfig = { ...base };
  if (override.cliPath !== undefined) merged.cliPath = override.cliPath;
  if (override.apiKey !== undefined) merged.apiKey = override.apiKey;
  if (override.defaultModel !== undefined) merged.defaultModel = override.defaultModel;
  return merged;
}

function mergeConfig(base: HarnessConfig, override: Partial<HarnessConfig> | null): HarnessConfig {
  if (!override) {
    return base;
  }
  return {
    defaultProvider: override.defaultProvider ?? base.defaultProvider,
    theme: normalizeTheme(override.theme, base.theme ?? 'dark'),
    providers: {
      claude: mergeProvider(base.providers.claude, override.providers?.claude),
      agy: mergeProvider(base.providers.agy, override.providers?.agy),
    },
    voice: {
      engine: override.voice?.engine ?? base.voice?.engine ?? DEFAULT_VOICE_CONFIG.engine,
      whisperModel:
        override.voice?.whisperModel ??
        base.voice?.whisperModel ??
        DEFAULT_VOICE_CONFIG.whisperModel,
      language: override.voice?.language ?? base.voice?.language ?? DEFAULT_VOICE_CONFIG.language,
    },
  };
}

export function loadConfig(projectPath?: string): HarnessConfig {
  ensureHarnessHomeDir();

  let config: HarnessConfig = {
    defaultProvider: DEFAULT_CONFIG.defaultProvider,
    theme: DEFAULT_CONFIG.theme,
    providers: {
      claude: { ...DEFAULT_CONFIG.providers.claude },
      agy: { ...DEFAULT_CONFIG.providers.agy },
    },
    voice: { ...DEFAULT_VOICE_CONFIG },
  };

  const globalOverride = readJsonFile(GLOBAL_CONFIG_PATH);
  config = mergeConfig(config, globalOverride);

  if (projectPath) {
    const projectConfigPath = path.join(projectPath, '.harness', 'config.json');
    const projectOverride = readJsonFile(projectConfigPath);
    config = mergeConfig(config, projectOverride);
  }

  return config;
}

export function resolveProviderApiKey(provider: ProviderId, config: HarnessConfig): string {
  const fromConfig = config.providers[provider]?.apiKey?.trim();
  if (fromConfig) {
    return fromConfig;
  }
  const envKey = provider === 'claude' ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
  return envKey?.trim() || '';
}

function maskProvider(provider: ProviderId, cfg: ProviderConfig, fullConfig: HarnessConfig): MaskedProviderConfig {
  const effectiveKey = resolveProviderApiKey(provider, fullConfig);
  const last4 = effectiveKey.length >= 4 ? effectiveKey.slice(-4) : effectiveKey.length > 0 ? effectiveKey : null;
  return {
    cliPath: cfg.cliPath,
    defaultModel: cfg.defaultModel,
    hasKey: effectiveKey.length > 0,
    keyLast4: last4 ?? undefined,
    apiKeyLast4: last4,
  };
}

export function getMaskedConfig(projectPath?: string): MaskedHarnessConfig {
  const config = loadConfig(projectPath);
  return {
    defaultProvider: config.defaultProvider,
    theme: normalizeTheme(config.theme, 'dark'),
    providers: {
      claude: maskProvider('claude', config.providers.claude, config),
      agy: maskProvider('agy', config.providers.agy, config),
    },
    voice: {
      engine: config.voice?.engine ?? DEFAULT_VOICE_CONFIG.engine,
      whisperModel: config.voice?.whisperModel ?? DEFAULT_VOICE_CONFIG.whisperModel,
      language: config.voice?.language ?? DEFAULT_VOICE_CONFIG.language,
    },
  };
}

export interface ConfigUpdatePatch {
  defaultProvider?: ProviderId;
  theme?: ThemePreference;
  providers?: {
    claude?: Partial<ProviderConfig>;
    agy?: Partial<ProviderConfig>;
  };
  voice?: Partial<VoiceConfig>;
}

export function updateGlobalConfig(patch: ConfigUpdatePatch): MaskedHarnessConfig {
  ensureHarnessHomeDir();
  const current = loadConfig();

  const nextClaude = { ...current.providers.claude };
  if (patch.providers?.claude) {
    const c = patch.providers.claude;
    if (typeof c.cliPath === 'string') nextClaude.cliPath = c.cliPath.trim() || undefined;
    if (typeof c.defaultModel === 'string') nextClaude.defaultModel = c.defaultModel.trim() || undefined;
    if (typeof c.apiKey === 'string') {
      const trimmed = c.apiKey.trim();
      if (trimmed.length > 0) {
        nextClaude.apiKey = trimmed;
      } else {
        delete nextClaude.apiKey;
      }
    }
  }

  const nextAgy = { ...current.providers.agy };
  if (patch.providers?.agy) {
    const a = patch.providers.agy;
    if (typeof a.cliPath === 'string') nextAgy.cliPath = a.cliPath.trim() || undefined;
    if (typeof a.defaultModel === 'string') nextAgy.defaultModel = a.defaultModel.trim() || undefined;
    if (typeof a.apiKey === 'string') {
      const trimmed = a.apiKey.trim();
      if (trimmed.length > 0) {
        nextAgy.apiKey = trimmed;
      } else {
        delete nextAgy.apiKey;
      }
    }
  }

  const nextVoice: VoiceConfig = {
    engine:
      patch.voice?.engine === 'local-whisper' ||
      patch.voice?.engine === 'web-speech' ||
      patch.voice?.engine === 'gemini'
        ? patch.voice.engine
        : current.voice?.engine ?? DEFAULT_VOICE_CONFIG.engine,
    whisperModel:
      patch.voice?.whisperModel === 'tiny.en' ||
      patch.voice?.whisperModel === 'base.en' ||
      patch.voice?.whisperModel === 'small.en'
        ? patch.voice.whisperModel
        : current.voice?.whisperModel ?? DEFAULT_VOICE_CONFIG.whisperModel,
    language:
      typeof patch.voice?.language === 'string' && patch.voice.language.trim()
        ? patch.voice.language.trim()
        : current.voice?.language ?? DEFAULT_VOICE_CONFIG.language,
  };

  const nextConfig: HarnessConfig = {
    defaultProvider:
      patch.defaultProvider === 'claude' || patch.defaultProvider === 'agy'
        ? patch.defaultProvider
        : current.defaultProvider,
    theme: normalizeTheme(patch.theme, current.theme ?? 'dark'),
    providers: {
      claude: nextClaude,
      agy: nextAgy,
    },
    voice: nextVoice,
  };

  fs.writeFileSync(GLOBAL_CONFIG_PATH, JSON.stringify(nextConfig, null, 2), 'utf8');
  return getMaskedConfig();
}
