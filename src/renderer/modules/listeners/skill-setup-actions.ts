/**
 * DRAM Listeners - Skill setup actions
 * Carries out one requirement action: set a value, run the doctor, or run an installer.
 */
import { showConfirmDialog, showNoteDialog, showTextPrompt, showToast } from '../../components/dialog.js';
import { deriveSkillRequirementActions } from '../skill-requirements.js';
import { runWslHomebrewInstallGuide, attemptSkillInstall, buildInstallerFailureMessage } from './skill-setup-installers.js';

function setByPath(target, path, value) {
    const parts = String(path || '').split('.').filter(Boolean);
    if (parts.length === 0) return;
    let current = target;
    for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        if (!current[key] || typeof current[key] !== 'object') current[key] = {};
        current = current[key];
    }
    current[parts[parts.length - 1]] = value;
}

export function getRequirementActionFromButton(button) {
    if (!button?.dataset) return null;
    const type = String(button.dataset.actionType || '').trim().toLowerCase();
    if (type === 'env') {
        const key = String(button.dataset.actionKey || '').trim();
        return key ? { type: 'env', key, requirement: '' } : null;
    }
    if (type === 'config') {
        const path = String(button.dataset.actionPath || '').trim();
        return path ? { type: 'config', path, requirement: '' } : null;
    }
    if (type === 'bin') {
        const bin = String(button.dataset.actionBin || '').trim();
        return { type: 'bin', bin, requirement: '' };
    }
    if (type === 'install') {
        const command = String(button.dataset.actionCommand || '').trim();
        const label = String(button.dataset.actionLabel || '').trim();
        const installId = String(button.dataset.actionInstallId || '').trim();
        const skillId = String(button.dataset.actionSkillId || '').trim();
        if (!command && !installId) return null;
        return {
            type: 'install',
            command,
            installId,
            label,
            skillId,
            requirement: ''
        };
    }
    return null;
}

async function runSkillDoctor(bin = '') {
    const runDoctor = await showConfirmDialog({
        title: 'Run OpenClaw Doctor',
        message: bin ? `Requirement indicates missing binary "${bin}".` : 'Run dependency checks and fixes for this skill?',
        detail: 'DRAM will run "openclaw doctor --fix" and report the result.',
        type: 'info',
        confirmText: 'Run Doctor',
        cancelText: 'Cancel'
    });
    if (!runDoctor) return false;
    const result = await window.dram.shell.executeCLI('openclaw doctor --fix', {
        awaitExit: true,
        timeoutMs: 240000,
        uiConfirmed: true
    });
    if (!result?.ok) {
        const details = String(result?.stderr || result?.stdout || result?.error || '').trim();
        throw new Error(details || 'Doctor command failed');
    }
    showToast({ message: 'Doctor completed', type: 'success' });
    return true;
}

export async function applyRequirementAction(actionable: any, context: { skillId?: string; skill?: any } = {}) {
    if (!actionable) return { changed: false, pendingExternal: false };
    const contextSkillId = String(context?.skillId || actionable?.skillId || '').trim();
    const contextSkill = context?.skill || null;

    if (actionable.type === 'env') {
        const value = await showTextPrompt({
            title: `Set ${actionable.key}`,
            message: `Enter a value for ${actionable.key} to satisfy this skill requirement.`,
            placeholder: actionable.key,
            confirmText: 'Save',
            cancelText: 'Cancel'
        });
        if (value === null) return { changed: false, pendingExternal: false };
        const trimmed = String(value || '').trim();
        if (!trimmed) {
            showToast({ message: `No value provided for ${actionable.key}`, type: 'warning' });
            return { changed: false, pendingExternal: false };
        }
        await window.dram.gateway.patchConfig({ env: { vars: { [actionable.key]: trimmed } } });
        showToast({ message: `${actionable.key} saved`, type: 'success' });
        return { changed: true, pendingExternal: false };
    }

    if (actionable.type === 'config') {
        const value = await showTextPrompt({
            title: `Set ${actionable.path}`,
            message: `Enter a value for config path "${actionable.path}" to satisfy this skill requirement.`,
            placeholder: actionable.path,
            confirmText: 'Save',
            cancelText: 'Cancel'
        });
        if (value === null) return { changed: false, pendingExternal: false };
        const trimmed = String(value || '').trim();
        if (!trimmed) {
            showToast({ message: `No value provided for ${actionable.path}`, type: 'warning' });
            return { changed: false, pendingExternal: false };
        }
        const patch = {};
        setByPath(patch, actionable.path, trimmed);
        await window.dram.gateway.patchConfig(patch);
        showToast({ message: `${actionable.path} saved`, type: 'success' });
        return { changed: true, pendingExternal: false };
    }

    if (actionable.type === 'bin') {
        if (contextSkill) {
            const installAttempt = await attemptSkillInstall(contextSkill);
            if (installAttempt.changed) {
                return { changed: true, pendingExternal: false };
            }
            if (installAttempt.attempted) {
                showToast({
                    message: buildInstallerFailureMessage(installAttempt, 'Installer attempt did not complete'),
                    type: 'warning'
                });
            }
        }
        const changed = await runSkillDoctor(actionable.bin);
        return { changed, pendingExternal: false };
    }

    if (actionable.type === 'install') {
        const command = String(actionable.command || '').trim();
        const installId = String(actionable.installId || '').trim();
        if (!command && !contextSkillId) return { changed: false, pendingExternal: false };

        if (contextSkillId) {
            const installResult = await window.dram.util.installSkill(contextSkillId);
            if (installResult?.success) {
                showToast({ message: 'Skill setup completed', type: 'success' });
                return { changed: true, pendingExternal: false };
            }
            const reason = String(installResult?.reason || '').trim().toLowerCase();
            if (reason === 'wsl_missing' || reason === 'wsl_admin_blocked') {
                await showNoteDialog({
                    title: 'Administrator Approval Needed',
                    message: 'DRAM could not complete setup because a required Windows component is blocked by administrator policy.',
                    confirmText: 'OK'
                });
                return { changed: false, pendingExternal: false };
            }
            if (reason === 'wsl_brew_missing') {
                try {
                    const brewGuide = await runWslHomebrewInstallGuide();
                    if (!brewGuide.started) return { changed: false, pendingExternal: false };
                    const retryAfterBrew = await window.dram.util.installSkill(contextSkillId);
                    if (retryAfterBrew?.success) {
                        showToast({ message: 'Skill setup completed', type: 'success' });
                        return { changed: true, pendingExternal: false };
                    }
                    showToast({
                        message: buildInstallerFailureMessage(retryAfterBrew),
                        type: 'warning'
                    });
                    return { changed: false, pendingExternal: false };
                } catch (err) {
                    throw new Error(String(err?.message || 'Windows runtime setup failed'));
                }
            }
            if (reason === 'unsupported_platform' && String(installResult?.installer || '').trim().toLowerCase() === 'brew') {
                showToast({
                    message: 'This installer is not available directly on this Windows device. DRAM will use the guided setup path when possible.',
                    type: 'warning'
                });
                return { changed: false, pendingExternal: false };
            }
            showToast({
                message: buildInstallerFailureMessage(installResult),
                type: 'warning'
            });
            if (!command) return { changed: false, pendingExternal: false };
        }

        if (!command) {
            showToast({
                message: installId
                    ? `No local command for installer "${installId}". Use OpenClaw setup for this skill.`
                    : 'No executable setup command for this requirement',
                type: 'warning'
            });
            return { changed: false, pendingExternal: false };
        }

        const approved = await showConfirmDialog({
            title: actionable.label || 'Install Dependency',
            message: 'Run installer command for this skill dependency?',
            detail: `Command: ${command}`,
            type: 'info',
            confirmText: 'Run',
            cancelText: 'Cancel'
        });
        if (!approved) return { changed: false, pendingExternal: false };
        const result = await window.dram.shell.executeCLI(command, {
            awaitExit: true,
            timeoutMs: 240000,
            uiConfirmed: true
        });
        if (!result?.ok) {
            const details = String(result?.stderr || result?.stdout || result?.error || '').trim();
            throw new Error(details || 'Installer command failed');
        }
        showToast({ message: 'Installer completed', type: 'success' });
        return { changed: true, pendingExternal: false };
    }

    return { changed: false, pendingExternal: false };
}

export async function applySkillRequirementFix(skill) {
    const analysis = deriveSkillRequirementActions(skill);
    const ordered = [
        ...analysis.actions.filter((action) => action.type === 'install'),
        ...analysis.actions.filter((action) => action.type === 'env' || action.type === 'config'),
        ...analysis.actions.filter((action) => action.type === 'bin')
    ];
    const actionable = ordered[0];

    if (!actionable) {
        const details = analysis.requirements.length > 0
            ? analysis.requirements.slice(0, 6).map((item) => `- ${item}`).join('\n')
            : 'No requirement details available.';
        await showNoteDialog({
            title: 'No Automatic Fix Available',
            message: `This skill cannot be auto-fixed from DRAM.\n\n${details}`,
            confirmText: 'Close'
        });
        return { changed: false, pendingExternal: false };
    }

    const outcome = await applyRequirementAction(actionable, {
        skillId: String(skill?.id || skill?.skillKey || '').trim(),
        skill
    });
    return {
        changed: outcome.changed,
        pendingExternal: outcome.pendingExternal
    };
}
