/**
 * DRAM IPC - Skills installer helpers
 */
import { isWslAdminBlockedOutput } from './wsl-runtime.js';

function pushUniqueValue(target, value) {
    const normalized = String(value || '').trim();
    if (!normalized) return;
    if (!target.includes(normalized)) target.push(normalized);
}

const GENERIC_INSTALLER_TOKENS = new Set([
    'node',
    'npm',
    'pnpm',
    'yarn',
    'bun',
    'python',
    'python3',
    'pip',
    'pip3',
    'pipx',
    'cargo',
    'go',
    'java',
    'dotnet'
]);

const INSTALLER_PRIORITY_BY_PLATFORM = {
    win32: ['winget', 'choco', 'chocolatey', 'scoop', 'npm', 'node', 'pnpm', 'yarn', 'bun', 'pipx', 'pip3', 'pip', 'python3', 'python', 'cargo', 'go', 'dotnet'],
    darwin: ['brew', 'npm', 'node', 'pnpm', 'yarn', 'bun', 'pipx', 'pip3', 'pip', 'python3', 'python', 'cargo', 'go', 'dotnet'],
    linux: ['apt', 'apt-get', 'dnf', 'yum', 'pacman', 'zypper', 'apk', 'snap', 'npm', 'node', 'pnpm', 'yarn', 'bun', 'pipx', 'pip3', 'pip', 'python3', 'python', 'cargo', 'go', 'dotnet']
};

const INSTALLERS_SUPPORTED_BY_PLATFORM = {
    win32: new Set(['node', 'go', 'uv', 'winget', 'choco', 'chocolatey', 'scoop']),
    darwin: new Set(['node', 'go', 'uv', 'brew']),
    linux: new Set(['node', 'go', 'uv', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'zypper', 'apk', 'snap', 'brew'])
};

function isInstallerSupportedOnCurrentPlatform(installerId) {
    const normalized = normalizeInstallerToken(installerId);
    if (!normalized) return false;
    if (normalized.startsWith('download')) return true;
    const supported = INSTALLERS_SUPPORTED_BY_PLATFORM[process.platform];
    if (!supported) return true;
    return supported.has(normalized);
}

export function isLikelyGenericInstallerToken(value) {
    const normalized = String(value || '').trim().toLowerCase();
    return !!normalized && GENERIC_INSTALLER_TOKENS.has(normalized);
}

function normalizeInstallerToken(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized) return '';
    return normalized === 'npm' ? 'node' : normalized;
}

function sortInstallerIdsForPlatform(installIds = []) {
    const unique = [];
    installIds.forEach((value) => pushUniqueValue(unique, normalizeInstallerToken(value)));
    const priority = INSTALLER_PRIORITY_BY_PLATFORM[process.platform] || [];
    const rank = new Map<string, number>(priority.map((value, index) => [value, index] as [string, number]));
    return unique.sort((left, right) => {
        const leftRank = rank.has(left) ? (rank.get(left) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
        const rightRank = rank.has(right) ? (rank.get(right) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
        if (leftRank !== rightRank) return leftRank - rightRank;
        return left.localeCompare(right);
    });
}

export function getPlatformDisplayName(platform = process.platform) {
    if (platform === 'win32') return 'Windows';
    if (platform === 'darwin') return 'macOS';
    if (platform === 'linux') return 'Linux';
    return String(platform || 'this platform');
}

export function expandIdentifierVariants(value) {
    const raw = String(value || '').trim();
    if (!raw) return [];
    const variants = [];
    pushUniqueValue(variants, raw);

    // Common OpenClaw skill-id forms
    const noScope = raw.replace(/^@dram\//i, '');
    pushUniqueValue(variants, noScope);
    pushUniqueValue(variants, noScope.replace(/^skills?\//i, ''));
    pushUniqueValue(variants, noScope.replace(/\//g, '-'));

    const parts = noScope.split('/').filter(Boolean);
    if (parts.length > 0) {
        pushUniqueValue(variants, parts[parts.length - 1]);
    }

    return variants;
}

export function buildSkillInstallCandidates(skill, requestedId) {
    const installIds = [];
    const optionInstallIds = [];
    const names = [];
    const legacyIds = [];
    const legacyKeys = [];
    const installOptionByInstaller = new Map();

    expandIdentifierVariants(requestedId).forEach((variant) => {
        pushUniqueValue(installIds, variant);
        pushUniqueValue(names, variant);
        pushUniqueValue(legacyIds, variant);
        pushUniqueValue(legacyKeys, variant);
    });

    const hasSkillContext = Boolean(skill && typeof skill === 'object');
    if (hasSkillContext) {
        [skill.name, skill.id, skill.skillKey].forEach((value) => {
            expandIdentifierVariants(value).forEach((variant) => {
                pushUniqueValue(names, variant);
                pushUniqueValue(installIds, variant);
            });
        });
        expandIdentifierVariants(skill.id).forEach((variant) => pushUniqueValue(legacyIds, variant));
        expandIdentifierVariants(skill.skillKey).forEach((variant) => pushUniqueValue(legacyKeys, variant));

        const installOptions = Array.isArray(skill.installOptions) ? skill.installOptions : [];
        for (const option of installOptions) {
            if (!option || typeof option !== 'object') continue;
            const installerToken = normalizeInstallerToken(
                option.installId || option.installerId || option.installer || option.manager || option.kind || option.id || ''
            );
            if (installerToken && !installOptionByInstaller.has(installerToken)) {
                installOptionByInstaller.set(installerToken, option);
            }
            [
                option.installId,
                option.installerId,
                option.installer,
                option.manager,
                option.kind,
                option.id
            ].forEach((value) => {
                expandIdentifierVariants(value).forEach((variant) => {
                    pushUniqueValue(optionInstallIds, variant);
                });
            });
            [option.name, option.id, option.slug, option.package].forEach((value) => {
                expandIdentifierVariants(value).forEach((variant) => pushUniqueValue(names, variant));
            });
            expandIdentifierVariants(option.id).forEach((variant) => pushUniqueValue(legacyIds, variant));
            expandIdentifierVariants(option.key).forEach((variant) => pushUniqueValue(legacyKeys, variant));
        }
    }

    const combinedParams = [];
    const installIdParams = [];
    const nameParams = [];
    const legacy = [];
    const sortedOptionInstallIds = sortInstallerIdsForPlatform(optionInstallIds);
    const supportedOptionInstallIds = sortedOptionInstallIds.filter((installId) => isInstallerSupportedOnCurrentPlatform(installId));
    const hasExplicitInstallers = supportedOptionInstallIds.length > 0;
    const unsupportedOptionInstallIds = sortedOptionInstallIds.filter((installId) => !isInstallerSupportedOnCurrentPlatform(installId));
    const installerMetadataUnsupportedOnPlatform = sortedOptionInstallIds.length > 0 && supportedOptionInstallIds.length === 0;

    const preferredSkillNames = [];
    [skill?.name, skill?.id, skill?.skillKey, requestedId].forEach((value) => {
        expandIdentifierVariants(value)
            .filter((variant) => !isLikelyGenericInstallerToken(variant))
            .forEach((variant) => pushUniqueValue(preferredSkillNames, variant));
    });
    if (preferredSkillNames.length === 0) {
        names
            .filter((name) => !isLikelyGenericInstallerToken(name))
            .forEach((name) => pushUniqueValue(preferredSkillNames, name));
    }

    // Prefer installer ids discovered from OpenClaw metadata (e.g. node/go/brew)
    // paired with actual skill names.
    supportedOptionInstallIds.forEach((installId) => {
        preferredSkillNames.forEach((name) => {
            combinedParams.push({ installId, name });
        });
    });

    if (!hasExplicitInstallers && !hasSkillContext) {
        // Only use blind fallback when we cannot resolve a concrete skill entry.
        installIds.forEach((installId) => {
            if (isLikelyGenericInstallerToken(installId)) return;
            combinedParams.push({ installId, name: installId });
        });
    }

    if (hasExplicitInstallers) {
        supportedOptionInstallIds.forEach((installId) => installIdParams.push({ installId }));
    } else {
        installIds
            .filter((installId) => !isLikelyGenericInstallerToken(installId))
            .forEach((installId) => installIdParams.push({ installId }));
    }
    names
        .filter((name) => !isLikelyGenericInstallerToken(name))
        .forEach((name) => nameParams.push({ name }));
    legacyKeys.forEach((skillKey) => legacy.push({ skillKey }));
    legacyIds.forEach((id) => legacy.push({ id }));

    const dedupe = (paramsList) => paramsList.filter((value, idx, arr) =>
        arr.findIndex((entry) => JSON.stringify(entry) === JSON.stringify(value)) === idx
    );

    return {
        combined: dedupe(combinedParams).slice(0, 8),
        installIds: dedupe(installIdParams),
        names: dedupe(nameParams),
        legacy: dedupe(legacy),
        hasExplicitInstallers,
        installerMetadataUnsupportedOnPlatform,
        unsupportedInstaller: String(unsupportedOptionInstallIds[0] || ''),
        unsupportedInstallOption: installOptionByInstaller.get(String(unsupportedOptionInstallIds[0] || '').trim()) || null
    };
}

export function classifyInstallFailureMessage(message, requestedPrimary = '') {
    const text = String(message || '').trim();
    if (!text) return { reason: '', installer: '' };
    const normalized = text.toLowerCase();

    if (isWslAdminBlockedOutput(normalized)) {
        return { reason: 'wsl_admin_blocked', installer: 'brew' };
    }

    if (
        normalized.includes('welcome to ubuntu') ||
        normalized.includes('queued start job for default target') ||
        normalized.includes('failed to connect to bus: no such file or directory') ||
        /(?:^|\n)\s*.+\s+login:\s*$/m.test(normalized)
    ) {
        return { reason: 'wsl_not_ready', installer: 'brew' };
    }

    if (/no installed distributions/i.test(text)) {
        return { reason: 'wsl_missing', installer: 'brew' };
    }

    if (/unknown method:\s*skills\.install/i.test(text)) {
        return { reason: 'unsupported', installer: '' };
    }

    const missingInstaller = text.match(/installer not found:\s*([^\s]+)/i);
    if (missingInstaller) {
        const installer = String(missingInstaller[1] || '').trim();
        if (!requestedPrimary || installer.toLowerCase() === requestedPrimary.toLowerCase()) {
            return { reason: 'installer_missing', installer };
        }
        return { reason: 'installer_missing', installer };
    }

    if (/skill not found:/i.test(text)) {
        return { reason: 'skill_missing', installer: '' };
    }

    const missingTool = text.match(/^([a-z0-9_.-]+)\s+not installed\b/i);
    if (missingTool) {
        return { reason: 'tool_missing', installer: String(missingTool[1] || '').trim() };
    }
    if (/\bnot installed\b/i.test(text)) {
        return { reason: 'tool_missing', installer: '' };
    }

    if (/invalid .*params|must have required property|unexpected property/i.test(normalized)) {
        return { reason: 'invalid_request', installer: '' };
    }

    return { reason: 'failed', installer: '' };
}
