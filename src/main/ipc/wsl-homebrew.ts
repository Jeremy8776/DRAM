/**
 * DRAM IPC - Homebrew inside WSL: finds it, installs it, and uses it to install skill dependencies.
 */
import { detectWslAvailability, isWslInteractiveBootOutput, normalizeCaptureOutput, runWslBash } from './wsl-runtime.js';

function sanitizeBrewPackageName(value) {
    const normalized = String(value || '').trim();
    if (!normalized) return '';
    // Restrictive allowlist to avoid shell injection in `sh -lc` command payload.
    return /^[a-zA-Z0-9@._/+:-]+$/.test(normalized) ? normalized : '';
}

function resolveBrewPackageName(installOption, fallbackSkillId = '') {
    if (!installOption || typeof installOption !== 'object') return '';
    const candidate = String(
        installOption.formula
        || installOption.package
        || installOption.pkg
        || installOption.name
        || ''
    ).trim();
    const sanitized = sanitizeBrewPackageName(candidate);
    if (sanitized) return sanitized;
    return sanitizeBrewPackageName(fallbackSkillId);
}

function hasLinuxbrewPrefixPermissionError(output: unknown) {
    const text = normalizeCaptureOutput(output);
    return (
        text.includes('insufficient permissions to install homebrew to "/home/linuxbrew/.linuxbrew"') ||
        text.includes('insufficient permissions to install homebrew to /home/linuxbrew/.linuxbrew')
    );
}

async function installUserSpaceHomebrewInWsl() {
    const script = [
        'set -euo pipefail',
        'prefix="$HOME/.linuxbrew"',
        'brew_bin="$prefix/bin/brew"',
        'if [ -x "$brew_bin" ]; then echo "__DRAM_USER_BREW_READY__"; exit 0; fi',
        'if ! command -v git >/dev/null 2>&1; then echo "git not found" >&2; exit 127; fi',
        'mkdir -p "$prefix"',
        'if [ ! -d "$prefix/Homebrew/.git" ]; then git clone --depth=1 https://github.com/Homebrew/brew "$prefix/Homebrew"; fi',
        'mkdir -p "$prefix/bin"',
        'ln -snf ../Homebrew/bin/brew "$prefix/bin/brew"',
        '"$brew_bin" --version >/dev/null',
        'echo "__DRAM_USER_BREW_READY__"'
    ].join('; ');
    return runWslBash(script, 10 * 60 * 1000);
}

async function resolveWslBrewBinary() {
    const detectScript = 'if command -v brew >/dev/null 2>&1; then type -P brew || command -v brew; ' +
        'elif [ -x "$HOME/.linuxbrew/bin/brew" ]; then echo "$HOME/.linuxbrew/bin/brew"; ' +
        'elif [ -x "/home/linuxbrew/.linuxbrew/bin/brew" ]; then echo "/home/linuxbrew/.linuxbrew/bin/brew"; ' +
        'else exit 127; fi';
    const brewCheck = await runWslBash(detectScript, 20000);
    if (brewCheck.exitCode !== 0) {
        const output = `${brewCheck.stdout}\n${brewCheck.stderr}`;
        if (isWslInteractiveBootOutput(output)) {
            return {
                ok: false,
                reason: 'wsl_not_ready',
                error: 'WSL started but did not run Linux commands. Finish distro initialization and retry setup.',
                brewPath: ''
            };
        }
        return {
            ok: false,
            reason: 'wsl_brew_missing',
            error: 'WSL is available, but Homebrew is not installed in WSL',
            brewPath: ''
        };
    }
    const brewPath = String(brewCheck.stdout || '').trim().split(/\r?\n/).pop() || '';
    return {
        ok: Boolean(brewPath),
        reason: brewPath ? '' : 'wsl_brew_missing',
        error: brewPath ? '' : 'WSL is available, but Homebrew is not installed in WSL',
        brewPath
    };
}

export async function installHomebrewInWsl() {
    if (process.platform !== 'win32') {
        return { success: false, reason: 'unsupported_platform', installer: 'brew', error: 'WSL Homebrew setup is only available on Windows' };
    }
    const hasElectronRuntime = Boolean(process?.versions?.electron);
    if (!hasElectronRuntime) {
        return { success: false, reason: 'unsupported_platform', installer: 'brew', error: 'WSL Homebrew setup is only available in desktop runtime' };
    }

    const wslState = await detectWslAvailability();
    if (!wslState.ok) {
        return {
            success: false,
            reason: wslState.reason || 'wsl_missing',
            installer: 'brew',
            error: wslState.error || 'WSL is not available',
            suggestedCommand: wslState.suggestedCommand || 'wsl --install'
        };
    }

    const existingBrew = await resolveWslBrewBinary();
    if (existingBrew.ok) {
        return { success: true, data: { installed: true, via: 'wsl', installer: 'brew', alreadyInstalled: true } };
    }

    const installScript = [
        'set -euo pipefail',
        'tmp="$(mktemp /tmp/homebrew-install.XXXXXX.sh)"',
        'url="https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh"',
        'cleanup(){ rm -f "$tmp"; }',
        'trap cleanup EXIT',
        'if command -v curl >/dev/null 2>&1; then curl -fsSL "$url" > "$tmp"; elif command -v wget >/dev/null 2>&1; then wget -qO "$tmp" "$url"; else echo "curl/wget not found" >&2; exit 127; fi',
        '[ -s "$tmp" ] || { echo "installer download failed" >&2; exit 1; }',
        'sed -i \'s/\\r$//\' "$tmp"',
        'export NONINTERACTIVE=1 CI=1',
        '/bin/bash "$tmp"'
    ].join('; ');
    const installResult = await runWslBash(installScript, 20 * 60 * 1000);
    if (installResult.timedOut) {
        return {
            success: false,
            reason: 'wsl_install_failed',
            installer: 'brew',
            error: 'Timed out while installing Homebrew in WSL'
        };
    }
    if (installResult.exitCode !== 0) {
        const combinedOutput = `${installResult.stderr}\n${installResult.stdout}`.toLowerCase();
        if (hasLinuxbrewPrefixPermissionError(combinedOutput)) {
            const fallbackResult = await installUserSpaceHomebrewInWsl();
            const fallbackOutput = `${fallbackResult.stderr}\n${fallbackResult.stdout}`.toLowerCase();
            if (!fallbackResult.timedOut && (fallbackResult.ok || fallbackOutput.includes('__dram_user_brew_ready__'))) {
                const verifyFallbackBrew = await resolveWslBrewBinary();
                if (verifyFallbackBrew.ok) {
                    return {
                        success: true,
                        data: {
                            installed: true,
                            via: 'wsl',
                            installer: 'brew',
                            brewPath: verifyFallbackBrew.brewPath || '',
                            installMode: 'user-space',
                            unsupportedMode: true
                        }
                    };
                }
            }
            if (isWslInteractiveBootOutput(fallbackOutput)) {
                return {
                    success: false,
                    reason: 'wsl_not_ready',
                    installer: 'brew',
                    error: 'WSL started but dropped into a Linux login prompt. Finish WSL distro initialization, then retry setup.'
                };
            }
            if (fallbackResult.timedOut) {
                return {
                    success: false,
                    reason: 'wsl_install_failed',
                    installer: 'brew',
                    error: 'Timed out while preparing user-space Homebrew in WSL'
                };
            }
            if (fallbackOutput.includes('git not found')) {
                return {
                    success: false,
                    reason: 'wsl_install_failed',
                    installer: 'brew',
                    error: 'WSL runtime setup needs git before Homebrew can be prepared. Install git in WSL and retry.'
                };
            }
            return {
                success: false,
                reason: 'wsl_install_failed',
                installer: 'brew',
                error: fallbackResult.stderr || fallbackResult.stdout || 'Unable to prepare user-space Homebrew in WSL'
            };
        }
        if (isWslInteractiveBootOutput(combinedOutput)) {
            return {
                success: false,
                reason: 'wsl_not_ready',
                installer: 'brew',
                error: 'WSL started but dropped into a Linux login prompt. Finish WSL distro initialization, then retry setup.'
            };
        }
        if (combinedOutput.includes('need sudo access on macos') || combinedOutput.includes('syntax error near unexpected token')) {
            return {
                success: false,
                reason: 'wsl_install_failed',
                installer: 'brew',
                error: 'Dependency bootstrap failed in WSL shell. Please ensure WSL is using a Linux distro (e.g. Ubuntu), then retry setup.'
            };
        }
        if (combinedOutput.includes('line 1: : no such file or directory') || combinedOutput.includes('curl/wget not found') || combinedOutput.includes('installer download failed')) {
            return {
                success: false,
                reason: 'wsl_install_failed',
                installer: 'brew',
                error: 'WSL dependency bootstrap failed. Verify WSL is initialized with a Linux distro and has network access, then retry setup.'
            };
        }
        return {
            success: false,
            reason: 'wsl_install_failed',
            installer: 'brew',
            error: installResult.stderr || installResult.stdout || 'Homebrew install failed in WSL'
        };
    }

    const verifyBrew = await resolveWslBrewBinary();
    if (!verifyBrew.ok) {
        return {
            success: false,
            reason: 'wsl_install_failed',
            installer: 'brew',
            error: 'Homebrew install finished, but brew is still not resolvable in WSL shell'
        };
    }

    return {
        success: true,
        data: {
            installed: true,
            via: 'wsl',
            installer: 'brew',
            brewPath: verifyBrew.brewPath || '',
            stdout: installResult.stdout,
            stderr: installResult.stderr
        }
    };
}

export async function tryInstallViaWslBrew(installOption, fallbackSkillId = '') {
    if (process.platform !== 'win32') {
        return { success: false, reason: 'unsupported_platform', installer: 'brew', error: 'WSL fallback is only available on Windows' };
    }

    const hasElectronRuntime = Boolean(process?.versions?.electron);
    if (!hasElectronRuntime) {
        return { success: false, reason: 'unsupported_platform', installer: 'brew', error: 'WSL fallback is only available in desktop runtime' };
    }

    const wslState = await detectWslAvailability();
    if (!wslState.ok) {
        return {
            success: false,
            reason: wslState.reason || 'wsl_missing',
            installer: 'brew',
            error: wslState.error || 'Unable to access WSL runtime',
            suggestedCommand: wslState.suggestedCommand || 'wsl --install'
        };
    }

    const brewBinary = await resolveWslBrewBinary();
    if (!brewBinary.ok) {
        return {
            success: false,
            reason: brewBinary.reason || 'wsl_brew_missing',
            installer: 'brew',
            error: brewBinary.error || 'WSL is available, but Homebrew is not installed in WSL'
        };
    }

    const packageName = resolveBrewPackageName(installOption, fallbackSkillId);
    if (!packageName) {
        return {
            success: false,
            reason: 'wsl_brew_missing',
            installer: 'brew',
            error: 'Homebrew formula is not defined for this skill'
        };
    }

    const brewPath = String(brewBinary.brewPath || '').trim();
    const safeBrewPath = brewPath.replace(/\\/g, '/');
    if (!safeBrewPath) {
        return {
            success: false,
            reason: 'wsl_brew_missing',
            installer: 'brew',
            error: 'WSL Homebrew path could not be resolved'
        };
    }
    const escapedBrewPath = safeBrewPath.replace(/"/g, '\\"');
    const installScript = [
        'set -euo pipefail',
        `brew_path="${escapedBrewPath}"`,
        '[ -n "$brew_path" ] || { echo "brew path empty" >&2; exit 127; }',
        'if [ ! -x "$brew_path" ] && ! command -v "$brew_path" >/dev/null 2>&1; then echo "brew binary not executable" >&2; exit 127; fi',
        '"$brew_path" install ' + packageName
    ].join('; ');
    const installResult = await runWslBash(installScript, 15 * 60 * 1000);
    const combined = `${installResult.stdout}\n${installResult.stderr}`.toLowerCase();
    if (installResult.exitCode === 0 || /already installed/.test(combined)) {
        return {
            success: true,
            data: {
                installed: true,
                via: 'wsl',
                installer: 'brew',
                package: packageName,
                brewPath: safeBrewPath,
                stdout: installResult.stdout,
                stderr: installResult.stderr
            }
        };
    }

    if (installResult.timedOut) {
        return {
            success: false,
            reason: 'wsl_install_failed',
            installer: 'brew',
            error: 'Timed out while installing Homebrew dependency in WSL'
        };
    }
    if (isWslInteractiveBootOutput(combined)) {
        return {
            success: false,
            reason: 'wsl_not_ready',
            installer: 'brew',
            error: 'WSL started but did not execute commands (interactive login detected). Finish distro setup, then retry.'
        };
    }
    if (combined.includes('line 1: : no such file or directory') || combined.includes('brew path empty') || combined.includes('brew binary not executable')) {
        return {
            success: false,
            reason: 'wsl_brew_missing',
            installer: 'brew',
            error: 'WSL Homebrew runtime is present but the brew executable path is invalid'
        };
    }

    return {
        success: false,
        reason: 'wsl_install_failed',
        installer: 'brew',
        error: installResult.stderr || installResult.stdout || 'WSL Homebrew install failed'
    };
}
