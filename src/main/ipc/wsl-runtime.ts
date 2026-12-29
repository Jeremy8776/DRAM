/**
 * DRAM IPC - Runs shell commands inside WSL and reports whether WSL is usable.
 *
 * Invariant: what was learned about this device (preferred distro and user, policy block,
 * elevation and bootstrap attempts) lives here once per app run, so the user is asked at most once.
 */
import { runCommandCapture, runCommandCaptureElevatedWindows, type CommandCaptureResult } from './command-capture.js';

export function normalizeCaptureOutput(output: unknown) {
    return String(output || '').toLowerCase();
}

let preferredWslDistro = '';
let preferredWslUser = '';
let wslAutomationBootstrapAttempted = false;
let wslAutomationBootstrapSucceeded = false;
let wslAdminBlocked = false;
let wslAdminBlockedMessage = '';
let wslElevationAttempted = false;
let wslElevationSucceeded = false;

function parseWslDistros(output: unknown) {
    return String(output || '')
        .split(/\r?\n/)
        .map((line) => String(line || '').replace(/\u0000/g, '').trim())
        .filter(Boolean)
        .filter((line) => !/^windows subsystem for linux/i.test(line));
}

function selectPreferredWslDistro(distros: string[] = []) {
    if (!Array.isArray(distros) || distros.length === 0) return '';
    const ubuntu = distros.find((name) => /ubuntu/i.test(name));
    if (ubuntu) return ubuntu;
    const nonDocker = distros.find((name) => !/^docker-desktop/i.test(name));
    return nonDocker || distros[0] || '';
}

function rememberPreferredWslDistro(output: unknown) {
    const distros = parseWslDistros(output);
    const selected = selectPreferredWslDistro(distros);
    if (selected) preferredWslDistro = selected;
    return distros;
}

function normalizeWhitespace(value: unknown) {
    return String(value || '').replace(/\s+/g, ' ').trim();
}

export function isWslAdminBlockedOutput(output: unknown) {
    const text = normalizeCaptureOutput(output);
    if (!text) return false;
    return (
        text.includes('access is denied') ||
        text.includes('requested operation requires elevation') ||
        text.includes('this app has been blocked by your system administrator') ||
        text.includes('0x80070005')
    );
}

function markWslAdminBlocked(output: unknown) {
    if (!isWslAdminBlockedOutput(output)) return false;
    wslAdminBlocked = true;
    const condensed = normalizeWhitespace(output);
    wslAdminBlockedMessage = condensed
        ? `Windows policy blocked WSL setup (${condensed.slice(0, 220)}${condensed.length > 220 ? '...' : ''})`
        : 'Windows policy blocked WSL setup on this device.';
    return true;
}

function getWslAdminBlockedError() {
    return wslAdminBlockedMessage || 'Windows policy blocked WSL setup on this device.';
}

async function tryElevatedWslUnblock() {
    if (process.platform !== 'win32') return false;
    if (wslElevationSucceeded) return true;
    if (wslElevationAttempted) return false;
    wslElevationAttempted = true;

    const elevated = await runCommandCaptureElevatedWindows('wsl.exe', ['--status'], 180000);
    if (elevated.ok) {
        wslElevationSucceeded = true;
        wslAdminBlocked = false;
        wslAdminBlockedMessage = '';
        return true;
    }
    const detail = normalizeWhitespace(`${elevated.stderr}\n${elevated.stdout}`);
    if (detail) {
        wslAdminBlockedMessage = `Windows policy blocked elevated WSL launch (${detail.slice(0, 220)}${detail.length > 220 ? '...' : ''})`;
    }
    return false;
}

export function isWslInteractiveBootOutput(output: unknown) {
    const text = normalizeCaptureOutput(output);
    if (!text) return false;
    return (
        text.includes('welcome to ubuntu') ||
        text.includes('queued start job for default target') ||
        text.includes('failed to connect to bus: no such file or directory') ||
        /(?:^|\n)\s*.+\s+login:\s*$/m.test(text)
    );
}

function isUnsupportedWslExecFlag(output: unknown) {
    const text = normalizeCaptureOutput(output);
    return (
        text.includes('unknown option') && text.includes('-e')
    ) || text.includes('invalid option -- e');
}

function buildWslBashArgs(script: string, {
    modern = true,
    distro = '',
    user = ''
}: { modern?: boolean; distro?: string; user?: string } = {}) {
    const args = [];
    const normalizedDistro = String(distro || '').trim();
    const normalizedUser = String(user || '').trim();
    if (normalizedDistro) args.push('-d', normalizedDistro);
    if (normalizedUser) args.push('-u', normalizedUser);
    if (modern) {
        args.push('-e', 'bash', '-lc', script);
    } else {
        args.push('bash', '-lc', script);
    }
    return args;
}

function buildWslRunPlans(script: string, modern = true) {
    const plans = [];
    const addPlan = (distro = '', user = '') => {
        const args = buildWslBashArgs(script, { modern, distro, user });
        const key = args.join('\u0000');
        if (!plans.some((entry) => entry.key === key)) {
            plans.push({ key, args });
        }
    };

    if (preferredWslDistro && preferredWslUser) addPlan(preferredWslDistro, preferredWslUser);
    if (preferredWslDistro) addPlan(preferredWslDistro, '');
    if (preferredWslUser) addPlan('', preferredWslUser);
    addPlan('', '');
    return plans;
}

async function bootstrapWslAutomationUser() {
    if (wslAutomationBootstrapSucceeded) return true;
    if (wslAutomationBootstrapAttempted) return false;
    wslAutomationBootstrapAttempted = true;

    const automationUser = 'dram';
    const provisionScript = [
        'set -euo pipefail',
        `usr="${automationUser}"`,
        'if ! id -u "$usr" >/dev/null 2>&1; then useradd -m -s /bin/bash "$usr"; fi',
        'mkdir -p "/home/$usr/.cache" "/home/$usr/.linuxbrew"',
        'chown -R "$usr":"$usr" "/home/$usr"',
        'echo "__DRAM_WSL_AUTOMATION_USER_READY__"'
    ].join('; ');

    const plans = [];
    const addRootPlan = (modern = true, distro = '') => {
        const args = buildWslBashArgs(provisionScript, { modern, distro, user: 'root' });
        const key = args.join('\u0000');
        if (!plans.some((entry) => entry.key === key)) {
            plans.push({ key, args });
        }
    };
    if (preferredWslDistro) {
        addRootPlan(true, preferredWslDistro);
        addRootPlan(false, preferredWslDistro);
    }
    addRootPlan(true, '');
    addRootPlan(false, '');

    for (const plan of plans) {
        const result = await runCommandCapture('wsl.exe', plan.args, 90000);
        const combined = `${result.stdout}\n${result.stderr}`;
        if (!result.timedOut && (result.ok || combined.includes('__DRAM_WSL_AUTOMATION_USER_READY__'))) {
            preferredWslUser = automationUser;
            wslAutomationBootstrapSucceeded = true;
            return true;
        }
    }
    return false;
}

export async function runWslBash(script: string, timeoutMs = 120000, allowBootstrap = true, allowElevation = true) {
    let lastResult: CommandCaptureResult = {
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: '',
        timedOut: false,
        errorCode: ''
    };

    let modernSupported = true;
    for (const plan of buildWslRunPlans(script, true)) {
        const result = await runCommandCapture('wsl.exe', plan.args, timeoutMs);
        lastResult = result;
        if (result.ok) return result;
        const output = `${result.stdout}\n${result.stderr}`;
        if (markWslAdminBlocked(output)) {
            if (allowElevation) {
                const elevated = await tryElevatedWslUnblock();
                if (elevated) {
                    return runWslBash(script, timeoutMs, allowBootstrap, false);
                }
            }
            return result;
        }
        if (isUnsupportedWslExecFlag(output)) {
            modernSupported = false;
            break;
        }
    }

    if (!modernSupported || !lastResult.ok) {
        for (const plan of buildWslRunPlans(script, false)) {
            const result = await runCommandCapture('wsl.exe', plan.args, timeoutMs);
            lastResult = result;
            if (result.ok) return result;
            const output = `${result.stdout}\n${result.stderr}`;
            if (markWslAdminBlocked(output)) {
                if (allowElevation) {
                    const elevated = await tryElevatedWslUnblock();
                    if (elevated) {
                        return runWslBash(script, timeoutMs, allowBootstrap, false);
                    }
                }
                return result;
            }
        }
    }

    const combined = `${lastResult.stdout}\n${lastResult.stderr}`;
    if (markWslAdminBlocked(combined)) {
        if (allowElevation) {
            const elevated = await tryElevatedWslUnblock();
            if (elevated) {
                return runWslBash(script, timeoutMs, allowBootstrap, false);
            }
        }
        return lastResult;
    }
    if (allowBootstrap && isWslInteractiveBootOutput(combined)) {
        const bootstrapped = await bootstrapWslAutomationUser();
        if (bootstrapped) {
            return runWslBash(script, timeoutMs, false, allowElevation);
        }
    }

    return lastResult;
}

export async function detectWslAvailability() {
    if (wslAdminBlocked) {
        return {
            ok: false,
            reason: 'wsl_admin_blocked',
            error: getWslAdminBlockedError(),
            suggestedCommand: ''
        };
    }

    const wslList = await runCommandCapture('wsl.exe', ['-l', '-q'], 20000);
    const rawListOutput = `${wslList.stdout}\n${wslList.stderr}`;
    if (markWslAdminBlocked(rawListOutput)) {
        const elevated = await tryElevatedWslUnblock();
        if (elevated) {
            const retryList = await runCommandCapture('wsl.exe', ['-l', '-q'], 20000);
            const retryOutput = `${retryList.stdout}\n${retryList.stderr}`;
            if (!markWslAdminBlocked(retryOutput)) {
                rememberPreferredWslDistro(retryOutput);
                const retryLower = retryOutput.toLowerCase();
                if (retryList.exitCode === 0 && !/no installed distributions/.test(retryLower)) {
                    return { ok: true, reason: '', error: '', suggestedCommand: '' };
                }
            }
        }
        return {
            ok: false,
            reason: 'wsl_admin_blocked',
            error: getWslAdminBlockedError(),
            suggestedCommand: ''
        };
    }
    rememberPreferredWslDistro(rawListOutput);
    const listOutput = rawListOutput.toLowerCase();
    if (wslList.errorCode === 'ENOENT' || /not recognized as an internal or external command/.test(listOutput)) {
        return {
            ok: false,
            reason: 'wsl_missing',
            error: 'Windows Subsystem for Linux is not installed',
            suggestedCommand: 'wsl --install'
        };
    }
    if (/no installed distributions/.test(listOutput)) {
        return {
            ok: false,
            reason: 'wsl_missing',
            error: 'WSL is installed, but no Linux distribution is configured',
            suggestedCommand: 'wsl --install'
        };
    }
    if (wslList.exitCode !== 0) {
        return {
            ok: false,
            reason: 'wsl_missing',
            error: wslList.stderr || 'Unable to access WSL runtime',
            suggestedCommand: 'wsl --install'
        };
    }

    // Verify WSL can execute non-interactive shell commands.
    const probe = await runWslBash('printf "__DRAM_WSL_READY__\\n"', 30000);
    const probeOutput = `${probe.stdout}\n${probe.stderr}`;
    if (markWslAdminBlocked(probeOutput)) {
        return {
            ok: false,
            reason: 'wsl_admin_blocked',
            error: getWslAdminBlockedError(),
            suggestedCommand: ''
        };
    }
    if (probe.timedOut || !probeOutput.includes('__DRAM_WSL_READY__')) {
        if (isWslInteractiveBootOutput(probeOutput)) {
            return {
                ok: false,
                reason: 'wsl_not_ready',
                error: 'WSL started but opened an interactive login session. Finish initial distro setup, then retry skill setup.',
                suggestedCommand: 'wsl -d Ubuntu'
            };
        }
        return {
            ok: false,
            reason: 'wsl_not_ready',
            error: probe.stderr || probe.stdout || 'WSL is installed but did not execute Linux commands.',
            suggestedCommand: 'wsl -d Ubuntu'
        };
    }

    return { ok: true, reason: '', error: '', suggestedCommand: '' };
}
