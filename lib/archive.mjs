/**
 * Thin wrapper around the system `tar` (bsdtar on Windows, GNU tar elsewhere).
 * It is the only tool that can read the `.tar.xz` reference-data archive here,
 * and it is present on Windows 10+ and on Linux by default.
 */
import { spawn } from 'node:child_process';

export function runTar(tarBinary, args, { timeoutMs = 900000, capture = true, allowFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(tarBinary, args, {
        windowsHide: true,
        // Unpacking needs neither stream: keeping stdio off the pipe avoids
        // holding 56 MB of chatter and works where pipes are restricted.
        stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'ignore'],
      });
    } catch (err) {
      reject(new Error(`cannot start "${tarBinary}": ${err.message}`));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      reject(new Error(`tar timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (data) => {
      stdout += data.toString('utf8');
    });
    child.stderr?.on('data', (data) => {
      stderr += data.toString('utf8');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`cannot run "${tarBinary}": ${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve({ code, stdout, stderr });
      else if (allowFailure) resolve({ code, stdout, stderr });
      else {
        const detail = stderr.trim().slice(0, 400);
        reject(new Error(`tar exited with ${code}${detail ? `: ${detail}` : ''}`));
      }
    });
  });
}

/** Member names inside the archive, in archive order. */
export async function listMembers(tarBinary, archivePath) {
  const { stdout } = await runTar(tarBinary, ['-tJf', archivePath], { timeoutMs: 300000 });
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Unpack every member into `destDir` (created by the caller). */
export async function extractArchive(tarBinary, archivePath, destDir) {
  await runTar(tarBinary, ['-xJf', archivePath, '-C', destDir], {
    timeoutMs: 1800000,
    capture: false,
  });
  return destDir;
}
