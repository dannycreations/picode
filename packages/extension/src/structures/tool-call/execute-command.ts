import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { formatThrownValue } from '@earendil-works/pi-ai';
import {
  defineTool,
  formatSize,
  getShellConfig,
  resolvePath,
  SHELL_COMMAND_ENV_VAR,
  stripAnsi,
  trackDetachedChildPid,
  truncateTail,
  untrackDetachedChildPid,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

import { readAppSettings, readOutputLimits } from '@pi-code/extension/core/settings';
import { createToolAbort } from '@pi-code/extension/structures/agent-runtime/brokers/tool-call';
import { renderTruncatedText, spillToTempLog, tempLogPath } from '@pi-code/extension/utilities/truncate';
import { logger } from '@pi-code/shared/core/logger';
import { standardizePath } from '@pi-code/shared/utilities/common';

import type { AgentToolResult, ShellConfig } from '@earendil-works/pi-coding-agent';
import type { SpawnOptions } from 'node:child_process';
import type { WriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import type { ToolName } from '@pi-code/shared/core/types';

function stripAnsiAndNormalize(raw: string): string {
  const stripped = stripAnsi(raw);
  return stripped.includes('\r\n') ? stripped.replace(/\r\n/g, '\n') : stripped;
}

const STREAM_FLUSH_MS = 80;
const EXIT_STDIO_GRACE_MS = 100;
const DEFAULT_TIMEOUT_MS = 120_000;

const COMPACT_THRESHOLD = 32;

function compactChunks(chunks: string[], start: number): number {
  if (start > COMPACT_THRESHOLD && start * 2 > chunks.length) {
    chunks.splice(0, start);
    return 0;
  }
  return start;
}

function resolveBashShell(): ShellConfig | null {
  try {
    return getShellConfig();
  } catch {
    return null;
  }
}

export function cleanCommandOutput(raw: string): string {
  if (!raw) return '';

  // Strip ANSI escape sequences and normalize Windows CRLF (\r\n) to LF (\n)
  const stripped = stripAnsiAndNormalize(raw);

  // Resolve carriage-return overwrites (\r) and trim trailing whitespace per line.
  const lines = stripped.split('\n');
  const len = lines.length;

  for (let i = 0; i < len; i++) {
    let line = lines[i];
    if (line.includes('\r')) {
      line = collapseCarriageReturns(line);
    }
    lines[i] = line.replace(/[ \t]+$/, '');
  }

  // Rejoin lines and collapse 3+ consecutive newlines to maximum 2 (\n\n)
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collapseCarriageReturns(line: string): string {
  let end = line.length;
  while (end > 0 && line.charCodeAt(end - 1) === 0x0d) end--;
  const last = line.lastIndexOf('\r', end - 1);
  if (last === -1) return line.slice(0, end);
  return line.slice(last + 1, end);
}

type ExecuteCommandReturn = AgentToolResult<{
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly output: string;
  readonly timedOut: boolean;
  readonly cancelled?: boolean;
  readonly tempFilePath?: string | null;
}>;

function killProcessTree(pid: number): Promise<void> {
  return new Promise<void>((resolve) => {
    if (process.platform === 'win32') {
      const taskkill = join('C:\\Windows', 'System32', 'taskkill.exe');
      let child;
      try {
        child = spawn(taskkill, ['/F', '/T', '/PID', String(pid)], {
          stdio: 'ignore',
          detached: true,
          windowsHide: true,
        });
      } catch (err) {
        logger.warn('Failed to spawn taskkill:', err);
        resolve();
        return;
      }
      let resolved = false;
      const settleKill = () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(fallback);
        resolve();
      };
      const fallback = setTimeout(settleKill, 5000);
      child.once('error', (err) => {
        logger.warn('taskkill failed:', err);
        settleKill();
      });
      child.once('exit', settleKill);
      child.once('close', settleKill);
      return;
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Process already dead.
      }
    }
    resolve();
  });
}

export const executeCommandTool = defineTool({
  name: 'execute_command' as ToolName,
  label: 'Execute Command',
  description: 'Run a CLI command on the host. Prefer explicit `cwd` over using change directory `cd` command.',
  parameters: Type.Object({
    command: Type.String({ description: 'The command to execute.' }),
    cwd: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: 'Optional working directory; defaults to the workspace.' })),
    timeout: Type.Optional(Type.Integer({ minimum: 1, description: 'Optional timeout in milliseconds; defaults to 120000 ms (2 minutes).' })),
  }),
  async execute(toolCallId, params, signal, onUpdate, ctx) {
    const abort = createToolAbort(toolCallId, signal);
    const limits = readOutputLimits();
    const retainedBytes = limits.maxBytes * 2;
    const effectiveTimeout = Math.min(params.timeout ?? DEFAULT_TIMEOUT_MS, readAppSettings().maxCommandTimeoutMs);

    // The handlers below settle the run from process events, so completion
    // travels through this deferred instead of a callback threaded through
    // one large closure. A failure anywhere before `settle` resolves it
    // becomes the same error result the executor wrapper used to produce.
    let resolveDone: (result: ExecuteCommandReturn) => void = () => {};
    const done = new Promise<ExecuteCommandReturn>((resolve) => {
      resolveDone = resolve;
    });
    const failureResult = (err: unknown): ExecuteCommandReturn => ({
      content: [{ type: 'text', text: `Command failed before execution: ${formatThrownValue(err)}` }],
      details: { exitCode: null, signalCode: null, output: '', timedOut: false },
      isError: true,
    });

    try {
      // A cwd that does not exist fails at spawn instead of silently running
      // the command in the workspace root.
      const resolvedCwd = typeof params.cwd === 'string' && params.cwd.trim() !== '' ? resolvePath(params.cwd, ctx.cwd) : ctx.cwd;

      const output: string[] = [];
      let outputStart = 0;
      let retainedLength = 0;
      let totalLength = 0;

      let tempFilePath: string | null = null;
      let tempFileStream: WriteStream | null = null;
      let tempFileError = false;

      const stdoutDecoder = new StringDecoder('utf8');
      const stderrDecoder = new StringDecoder('utf8');

      // Output that has not reached the UI yet, held back for the next flush.
      // One string is enough: the flush drains it every STREAM_FLUSH_MS, and
      // `streamUpdate` drains it at once once it outgrows the retained window,
      // so the waiting part stays within a couple of delta budgets either way.
      let pendingText = '';
      let streamDirty = false;
      let streamTimer: ReturnType<typeof setTimeout> | null = null;

      // Everything that is still waiting goes out in delta-sized pieces, so no
      // part of the output is left behind or sent over the per-delta budget.
      const drainStream = (): void => {
        if (!onUpdate) return;
        while (pendingText.length > 0) {
          const delta = pendingText.slice(0, limits.maxBytes);
          if (delta.length === 0) break;
          pendingText = pendingText.slice(delta.length);
          onUpdate({
            content: [{ type: 'text', text: delta }],
            details: { exitCode: null, signalCode: null, output: delta, timedOut: false },
          });
        }
      };

      const flushStream = (): void => {
        if (streamTimer !== null) {
          clearTimeout(streamTimer);
          streamTimer = null;
        }
        if (!streamDirty) return;
        streamDirty = false;
        drainStream();
      };

      const streamUpdate = (text: string): void => {
        // Without a listener there is nothing to stream, so the output is not
        // buffered at all.
        if (!text || !onUpdate) return;

        pendingText += stripAnsiAndNormalize(text);

        if (pendingText.length > retainedBytes) {
          // A command that outruns the flush would grow this buffer without
          // bound, so what is pending goes out right away. Dropping it
          // instead would leave a hole in the preview: the output that
          // already went out is older than what is dropped, so the preview
          // would skip a part of the command's output.
          streamDirty = false;
          drainStream();
          return;
        }

        streamDirty = true;
        if (streamTimer === null) {
          streamTimer = setTimeout(flushStream, STREAM_FLUSH_MS);
        }
      };

      const appendOutput = (text: string) => {
        if (!text) return;

        totalLength += text.length;
        output.push(text);
        retainedLength += text.length;

        // Spill to an OS temp file as soon as output exceeds the truncation byte
        // budget. This has to run before the rolling trim below: the spill
        // writes everything captured so far, and the spill threshold is reached
        // before the tail window fills, so `output` is still complete here.
        if (tempFileStream) {
          if (!tempFileError) {
            tempFileStream.write(text);
          }
        } else if (totalLength > limits.maxBytes && !tempFileError) {
          try {
            tempFilePath = tempLogPath('command');
            const stream = createWriteStream(tempFilePath, { flags: 'a', encoding: 'utf8' });
            stream.on('error', (err) => {
              logger.warn('Failed writing to command output temp file:', err);
              tempFileError = true;
            });
            tempFileStream = stream;
            for (const chunk of output) {
              stream.write(chunk);
            }
          } catch (err) {
            logger.warn('Failed to initialize command output temp file stream:', err);
            tempFileError = true;
            tempFilePath = null;
            tempFileStream = null;
          }
        }

        // Rolling window for the model/UI: drop oldest chunks to keep tail.
        while (retainedLength > retainedBytes && outputStart < output.length - 1) {
          retainedLength -= output[outputStart].length;
          outputStart++;
        }
        // The chunks that fell out of the window are dropped once they are the
        // larger half of the list.
        outputStart = compactChunks(output, outputStart);
      };

      const spawnOptions: SpawnOptions = {
        cwd: resolvedCwd,
        env: { ...process.env, FORCE_COLOR: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      };

      const bash = resolveBashShell();
      const transport = bash?.commandTransport ?? 'argv';
      const cp = bash
        ? spawn(bash.shell, transport === 'argv' ? [...bash.args, params.command] : bash.args, {
            ...spawnOptions,
            ...(transport === 'env' ? { env: { ...spawnOptions.env, [SHELL_COMMAND_ENV_VAR]: params.command } } : {}),
            ...(transport === 'stdin' ? { stdio: ['pipe', 'pipe', 'pipe'] as SpawnOptions['stdio'] } : {}),
          })
        : spawn(params.command, [], { ...spawnOptions, shell: true });
      if (transport === 'stdin') {
        cp.stdin?.on('error', () => {});
        cp.stdin?.end(params.command);
      }

      if (cp.pid) trackDetachedChildPid(cp.pid);

      let finished = false;
      let timedOut = false;
      let exited = false;
      let exitCode: number | null = null;
      let exitSignal: string | null = null;
      let onAbort: (() => void) | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let exitGraceTimer: ReturnType<typeof setTimeout> | null = null;
      let killing = false;

      const clearTimers = () => {
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
        if (streamTimer) {
          clearTimeout(streamTimer);
          streamTimer = null;
        }
        if (exitGraceTimer) {
          clearTimeout(exitGraceTimer);
          exitGraceTimer = null;
        }
      };

      const finish = async (exitCode: number | null, signalCode: string | null): Promise<void> => {
        if (finished) return;
        finished = true;
        if (onAbort) {
          abort.signal.removeEventListener('abort', onAbort);
          onAbort = null;
        }
        clearTimers();
        if (cp.pid) untrackDetachedChildPid(cp.pid);

        // Flush remaining bytes from stream decoders
        const stdoutTail = stdoutDecoder.end();
        const stderrTail = stderrDecoder.end();
        appendOutput(stdoutTail);
        appendOutput(stderrTail);
        streamUpdate(stdoutTail);
        streamUpdate(stderrTail);
        drainStream();

        // Release pipes a descendant may still hold after the grace settle.
        cp.stdout?.destroy();
        cp.stderr?.destroy();

        // Close temp file stream if one was active
        if (tempFileStream) {
          await new Promise<void>((resolve) => {
            if (tempFileStream!.closed) {
              resolve();
              return;
            }
            tempFileStream!.end(() => resolve());
          });
        }

        if (tempFileError) {
          tempFilePath = null;
        }

        const exitInfo = exitCode !== null ? `Exit code: ${exitCode}` : `Killed by signal: ${signalCode ?? 'UNKNOWN'}`;
        // Only the tail of the output is kept once the command outgrows the
        // window, so the raw output starts where the window starts.
        const rawTailOutput = output.slice(outputStart).join('');
        const cleanOutput = cleanCommandOutput(rawTailOutput);

        // Truncate once. Whether the tail is truncated decides if the raw output
        // is worth dumping, and that decision decides the hint wording, so the
        // text is rendered from this result rather than truncating again.
        const truncation = truncateTail(cleanOutput, limits);

        // If not already dumped to a file via streaming, dump the full raw output
        // to a temp file now whenever the model only sees part of it. No spill
        // happened and none can still happen, so `output` was never trimmed and
        // `rawTailOutput` is the complete output.
        if (!tempFilePath && !tempFileError && truncation.truncated) {
          tempFilePath = (await spillToTempLog('command', rawTailOutput)) ?? null;
        }

        // Instruct the agent to inspect the temp file instead of re-running the command.
        const resolution = tempFilePath
          ? `Full raw output saved to: "${standardizePath(tempFilePath)}".\nRead this file with a search or pager (findstr, grep, head, tail) to inspect the rest.`
          : `Re-run with a search or pager (findstr, grep, head, tail) to inspect the rest.`;

        let modelText = renderTruncatedText(truncation, 'tail', resolution);
        if (totalLength > retainedLength && !truncation.truncated) {
          modelText = `${modelText}\n\nTruncated to the last ${formatSize(limits.maxBytes)} of output. The command produced ${formatSize(totalLength)} in total.\n${resolution}`;
        }

        if (timedOut) {
          modelText = `${modelText}\n\nCommand timed out after ${effectiveTimeout} ms. If it is not waiting for input, rerun with a larger \`timeout\`.`;
        }

        if (abort.cancelled) {
          modelText = `${modelText}\n\nCommand cancelled by the user.`;
        }

        const finalText = modelText || `Command completed with no output. ${exitInfo}`;
        resolveDone({
          content: [{ type: 'text', text: finalText.trim() }],
          details: {
            exitCode,
            signalCode,
            output: cleanOutput,
            timedOut,
            cancelled: abort.cancelled || undefined,
            ...(tempFilePath ? { tempFilePath } : {}),
          },
          isError: exitCode !== 0,
        });
      };

      // Every path that ends the run goes through settle, so a failure while
      // finishing still resolves `done` instead of leaving the caller hanging.
      const settle = (exitCode: number | null, signalCode: string | null): void => {
        void finish(exitCode, signalCode).catch((err) => resolveDone(failureResult(err)));
      };

      const killCommand = async (): Promise<void> => {
        if (killing) return;
        if (!cp.pid) {
          await new Promise<void>((resolve) => {
            cp.once('spawn', () => {
              if (cp.pid) {
                void killProcessTree(cp.pid).then(resolve);
              } else {
                resolve();
              }
            });
          });
          return;
        }
        killing = true;
        await killProcessTree(cp.pid);
      };

      const armExitGrace = () => {
        if (exitGraceTimer) clearTimeout(exitGraceTimer);
        exitGraceTimer = setTimeout(() => settle(exitCode, exitSignal), EXIT_STDIO_GRACE_MS);
      };

      const attachOutput = (stream: Readable | null, decoder: StringDecoder, label: string): void => {
        stream?.on('data', (chunk: Buffer) => {
          try {
            const text = decoder.write(chunk);
            appendOutput(text);
            streamUpdate(text);
            if (exited && !finished) armExitGrace();
          } catch (err) {
            logger.warn(`Failed to process command ${label} chunk:`, err);
          }
        });
      };

      attachOutput(cp.stdout, stdoutDecoder, 'stdout');
      attachOutput(cp.stderr, stderrDecoder, 'stderr');

      cp.on('error', (err) => {
        appendOutput(`\nError spawning process: ${err.message}\n`);
        settle(1, null);
      });

      cp.once('exit', (code, sig) => {
        exited = true;
        exitCode = code;
        exitSignal = sig;
        armExitGrace();
      });

      cp.on('close', (code, sig) => {
        settle(code, sig);
      });

      timeoutTimer = setTimeout(async () => {
        timedOut = true;
        await killCommand();
      }, effectiveTimeout);

      if (abort.signal.aborted) {
        await killCommand();
        settle(null, 'SIGABRT');
      } else {
        onAbort = () => {
          void killCommand();
        };
        abort.signal.addEventListener('abort', onAbort, { once: true });
      }

      return await done;
    } catch (err) {
      return failureResult(err);
    } finally {
      abort.dispose();
    }
  },
});
