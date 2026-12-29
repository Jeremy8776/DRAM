/**
 * DRAM IPC - Runs a program and captures its output, with a timeout and an elevated Windows variant.
 * Never rejects: a failed start is reported in the result.
 */
import { spawn } from 'child_process';

export type CommandCaptureResult = {
    ok: boolean;
    exitCode: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    errorCode: string;
};

export function runCommandCapture(command, args = [], timeoutMs = 120000): Promise<CommandCaptureResult> {
    return new Promise<CommandCaptureResult>((resolve) => {
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        let settled = false;
        let errorCode = '';
        const safeTimeout = Math.max(1000, Math.min(Number(timeoutMs) || 120000, 15 * 60 * 1000));

        const finalize = (payload: CommandCaptureResult) => {
            if (settled) return;
            settled = true;
            resolve(payload);
        };

        let child;
        try {
            child = spawn(command, args, { windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (err) {
            finalize({
                ok: false,
                exitCode: -1,
                stdout: '',
                stderr: String(err?.message || ''),
                timedOut: false,
                errorCode: String(err?.code || '')
            });
            return;
        }

        if (child.stdout) {
            child.stdout.on('data', (chunk) => {
                stdout += String(chunk || '');
                if (stdout.length > 100000) stdout = stdout.slice(-100000);
            });
        }
        if (child.stderr) {
            child.stderr.on('data', (chunk) => {
                stderr += String(chunk || '');
                if (stderr.length > 100000) stderr = stderr.slice(-100000);
            });
        }

        const timer = setTimeout(() => {
            timedOut = true;
            try { child.kill(); } catch { }
        }, safeTimeout);

        child.once('error', (err) => {
            errorCode = String(err?.code || '');
            clearTimeout(timer);
            finalize({
                ok: false,
                exitCode: -1,
                stdout: String(stdout || '').trim(),
                stderr: String(err?.message || stderr || '').trim(),
                timedOut: false,
                errorCode
            });
        });

        child.once('close', (code) => {
            clearTimeout(timer);
            const exitCode = typeof code === 'number' ? code : 1;
            finalize({
                ok: !timedOut && exitCode === 0,
                exitCode,
                stdout: String(stdout || '').trim(),
                stderr: String(stderr || '').trim(),
                timedOut,
                errorCode
            });
        });
    });
}

function toPSSingleQuoted(value: unknown) {
    return `'${String(value || '').replace(/'/g, "''")}'`;
}

export async function runCommandCaptureElevatedWindows(command, args = [], timeoutMs = 120000): Promise<CommandCaptureResult> {
    if (process.platform !== 'win32') {
        return {
            ok: false,
            exitCode: -1,
            stdout: '',
            stderr: 'Elevated execution is only supported on Windows',
            timedOut: false,
            errorCode: 'UNSUPPORTED_PLATFORM'
        };
    }

    const argListLiteral = Array.isArray(args) && args.length > 0
        ? args.map((entry) => toPSSingleQuoted(entry)).join(', ')
        : '';
    const psScript = [
        '$ErrorActionPreference = "Stop"',
        `$argList = @(${argListLiteral})`,
        `$proc = Start-Process -FilePath ${toPSSingleQuoted(command)} -ArgumentList $argList -Verb RunAs -Wait -PassThru`,
        'Write-Output ("__DRAM_ELEVATED_EXIT_CODE__=" + [string]$proc.ExitCode)'
    ].join('; ');

    const psResult = await runCommandCapture(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        timeoutMs
    );

    const combined = `${psResult.stdout}\n${psResult.stderr}`;
    const marker = combined.match(/__DRAM_ELEVATED_EXIT_CODE__=(\d+)/i);
    const elevatedExitCode = marker ? Number(marker[1]) : psResult.exitCode;
    const ok = !psResult.timedOut && psResult.exitCode === 0 && elevatedExitCode === 0;
    return {
        ok,
        exitCode: Number.isFinite(elevatedExitCode) ? elevatedExitCode : psResult.exitCode,
        stdout: psResult.stdout,
        stderr: psResult.stderr,
        timedOut: psResult.timedOut,
        errorCode: psResult.errorCode
    };
}
