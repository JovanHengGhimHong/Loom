import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESS_HOME_DIR, ensureHarnessHomeDir } from '../config.js';

export interface LocalSttResult {
  text: string;
  device: string;
  model: string;
  durationMs: number;
}

export interface LocalSttStatus {
  state: 'idle' | 'starting' | 'ready' | 'error';
  model: string;
  device: string | null;
  error?: string;
}

interface PendingJob {
  resolve: (result: LocalSttResult) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'voice', 'stt_worker.py');

class LocalSttWorkerManager {
  private child: ChildProcessWithoutNullStreams | null = null;
  private activeModel = 'base.en';
  private device: string | null = null;
  private state: LocalSttStatus['state'] = 'idle';
  private lastError: string | undefined;
  private stdoutBuf = '';
  private stderrTail = '';
  private readyPromise: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((err: Error) => void) | null = null;
  private pending = new Map<string, PendingJob>();

  getStatus(): LocalSttStatus {
    return {
      state: this.state,
      model: this.activeModel,
      device: this.device,
      error: this.lastError,
    };
  }

  private stopWorker(reason = 'Local Whisper worker stopped.'): void {
    this.failAll(new Error(reason));
    if (this.child) {
      const oldChild = this.child;
      this.child = null;
      try {
        oldChild.kill();
      } catch {
        // ignore kill error
      }
    }
    this.readyPromise = null;
    this.resolveReady = null;
    this.rejectReady = null;
    this.stdoutBuf = '';
    this.state = 'idle';
  }

  private ensureWorker(modelName: string): Promise<void> {
    const targetModel = modelName.trim() || 'base.en';
    if (this.child && this.activeModel === targetModel && this.readyPromise) {
      return this.readyPromise;
    }

    if (this.child && this.activeModel !== targetModel) {
      this.stopWorker(`Switching Whisper model from ${this.activeModel} to ${targetModel}.`);
    }

    this.activeModel = targetModel;
    this.state = 'starting';
    this.lastError = undefined;
    this.stderrTail = '';

    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;

      const child = spawn('uv', ['run', '--quiet', WORKER_SCRIPT_PATH, '--model', targetModel], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;

      child.stdout.on('data', (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString('utf8');
        let idx = this.stdoutBuf.indexOf('\n');
        while (idx !== -1) {
          const line = this.stdoutBuf.slice(0, idx).trim();
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (line) {
            this.handleStdoutLine(line);
          }
          idx = this.stdoutBuf.indexOf('\n');
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        this.stderrTail = `${this.stderrTail}${text}`.slice(-2000);
        process.stderr.write(text);
      });

      child.on('error', (err) => {
        const error = new Error(`Failed to start local Whisper worker via uv: ${err.message}`);
        this.failAll(error);
      });

      child.on('close', (code) => {
        if (this.child === child) {
          this.child = null;
          this.readyPromise = null;
          const detail = this.stderrTail.trim();
          const error = new Error(
            detail
              ? `Local Whisper worker exited (code ${code}): ${detail.slice(-400)}`
              : `Local Whisper worker exited unexpectedly (code ${code}).`
          );
          this.failAll(error);
        }
      });
    });

    return this.readyPromise;
  }

  private failAll(error: Error): void {
    this.state = 'error';
    this.lastError = error.message;
    if (this.rejectReady) {
      this.rejectReady(error);
      this.resolveReady = null;
      this.rejectReady = null;
    }
    for (const [id, job] of this.pending.entries()) {
      clearTimeout(job.timer);
      job.reject(error);
      this.pending.delete(id);
    }
  }

  private handleStdoutLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.event === 'ready') {
      this.state = 'ready';
      this.device = typeof msg.device === 'string' ? msg.device : 'cpu';
      if (this.resolveReady) {
        this.resolveReady();
        this.resolveReady = null;
        this.rejectReady = null;
      }
      return;
    }

    const id = typeof msg.id === 'string' ? msg.id : '';
    if (!id) return;
    const job = this.pending.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    this.pending.delete(id);

    if (msg.ok === true) {
      job.resolve({
        text: typeof msg.text === 'string' ? msg.text : '',
        device: typeof msg.device === 'string' ? msg.device : this.device ?? 'cpu',
        model: typeof msg.model === 'string' ? msg.model : this.activeModel,
        durationMs: typeof msg.durationMs === 'number' ? msg.durationMs : 0,
      });
    } else {
      job.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Transcription failed'));
    }
  }

  async transcribe(
    audioBase64: string,
    mimeType: string,
    modelName = 'base.en',
    language = 'en-US'
  ): Promise<LocalSttResult> {
    const targetModel = modelName.trim() || 'base.en';
    await this.ensureWorker(targetModel);
    if (!this.child || !this.child.stdin.writable || this.activeModel !== targetModel) {
      throw new Error('Local Whisper worker restarted or switched models before transcription.');
    }

    const ext = mimeType.includes('ogg')
      ? '.ogg'
      : mimeType.includes('wav')
        ? '.wav'
        : mimeType.includes('mp4')
          ? '.m4a'
          : '.webm';

    ensureHarnessHomeDir();
    const privateTmpDir = path.join(HARNESS_HOME_DIR, 'tmp');
    if (!fs.existsSync(privateTmpDir)) {
      fs.mkdirSync(privateTmpDir, { recursive: true, mode: 0o700 });
    }
    const tmpPath = path.join(privateTmpDir, `harness-stt-${crypto.randomUUID()}${ext}`);
    const buffer = Buffer.from(audioBase64, 'base64');
    fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });

    const jobId = crypto.randomUUID();
    try {
      const result = await new Promise<LocalSttResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(jobId);
          reject(new Error('Local Whisper transcription timed out.'));
        }, 120_000);

        this.pending.set(jobId, { resolve, reject, timer });
        this.child!.stdin.write(`${JSON.stringify({ id: jobId, audioPath: tmpPath, language })}\n`);
      });
      return result;
    } finally {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // ignore temp file cleanup errors
      }
    }
  }
}

export const localSttManager = new LocalSttWorkerManager();
