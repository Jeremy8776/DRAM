const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

// Paths to clean
const appData = process.env.APPDATA || (process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : path.join(os.homedir(), '.config'));
const dramData = path.join(appData, 'dram-desktop');
const storageDir = path.join(dramData, 'storage');
const localStorageDir = path.join(dramData, 'Local Storage');
const openClawConfig = path.join(os.homedir(), '.openclaw');

// Check if bundled engine is broken
const scriptDir = __dirname;
const projectRoot = path.resolve(scriptDir, '..');
const bundledEngineDir = path.join(projectRoot, 'resources', 'engine');
const bundledEntryPath = path.join(bundledEngineDir, 'dist', 'entry.mjs');
const bundledOpenclawPath = path.join(bundledEngineDir, 'openclaw.mjs');

function isBundledEngineBroken() {
    // Check if engine folder exists
    if (!fs.existsSync(bundledEngineDir)) {
        return false; // No bundled engine, not broken
    }

    // Check if main entry files exist
    const hasOpenclawMjs = fs.existsSync(bundledOpenclawPath);
    const hasEntryMjs = fs.existsSync(bundledEntryPath);

    if (!hasOpenclawMjs) {
        return false; // Not a bundled engine, just some other folder
    }

    // Has openclaw.mjs but missing entry.mjs = broken build
    if (!hasEntryMjs) {
        console.log('⚠️  Bundled engine found but missing dist/entry.mjs (incomplete build)');
        return true;
    }

    // Try to run it to verify it works
    try {
        execSync(`node "${bundledOpenclawPath}" --version`, {
            stdio: 'pipe',
            timeout: 5000
        });
        return false; // Works fine
    } catch (e) {
        console.log('⚠️  Bundled engine exists but cannot run:', e.message);
        return true; // Broken - can't execute
    }
}

function quarantineBundledEngine() {
    const quarantineDir = path.join(projectRoot, 'resources', 'engine.broken');
    let targetDir = quarantineDir;
    let counter = 1;

    // Find available quarantine directory name
    while (fs.existsSync(targetDir)) {
        targetDir = `${quarantineDir}.${counter}`;
        counter++;
    }

    try {
        fs.renameSync(bundledEngineDir, targetDir);
        console.log(`📦 Broken bundled engine moved to: ${targetDir}`);
        console.log('   (Install OpenClaw via npm or the setup wizard to continue)');
    } catch (e) {
        console.warn('⚠️  Failed to quarantine broken bundled engine:', e.message);
        console.log('   You may need to manually rename resources/engine to resources/engine.broken');
    }
}

// 0. Check and quarantine broken bundled engine first
if (fs.existsSync(bundledEngineDir)) {
    console.log('🔍 Checking bundled engine...');
    if (isBundledEngineBroken()) {
        console.log('🔧 Quarantining broken bundled engine...');
        quarantineBundledEngine();
    } else {
        console.log('✅ Bundled engine appears functional');
    }
}

// 2. Kill existing processes to prevent EBUSY/EPERM
try {
    console.log('🔫 Killing existing DRAM/OpenClaw processes...');
    if (process.platform === 'win32') {
        // Kill electron
        try { execSync('taskkill /F /IM electron.exe /T', { stdio: 'ignore' }); } catch (e) { }

        // Kill anything on the engine port (18789)
        try {
            const output = execSync('netstat -ano | findstr :18789', { encoding: 'utf-8' });
            const pids = output.split('\n')
                .map(line => line.trim().split(/\s+/).pop())
                .filter(pid => pid && pid !== '0' && /^\d+$/.test(pid));

            for (const pid of new Set(pids)) {
                console.log(`- Killing process on port 18789 (PID: ${pid})`);
                try { execSync(`taskkill /F /PID ${pid} /T`, { stdio: 'ignore' }); } catch (e) { }
            }
        } catch (e) {
            // No process on port
        }
    } else {
        execSync('pkill -f electron || true');
        execSync('pkill -f openclaw || true');
    }
} catch (e) {
    // Ignore if processes not found
}

console.log('🧹 Cleaning up DRAM Desktop state for fresh install simulation...');

// 3. Clean DRAM storage
try {
    if (fs.existsSync(storageDir)) {
        console.log(`- Removing ${storageDir}`);
        fs.rmSync(storageDir, { recursive: true, force: true });
    }
    if (fs.existsSync(localStorageDir)) {
        console.log(`- Removing ${localStorageDir}`);
        fs.rmSync(localStorageDir, { recursive: true, force: true });
    }
} catch (e) {
    console.warn('Warning: Failed to clean some DRAM directories:', e.message);
}

// 4. Clean OpenClaw config
try {
    if (fs.existsSync(openClawConfig)) {
        console.log(`- Removing ${openClawConfig}`);
        fs.rmSync(openClawConfig, { recursive: true, force: true });
    }
} catch (e) {
    console.warn('Warning: Failed to clean .openclaw:', e.message);
}

// 5. Uninstall global OpenClaw
try {
    console.log('- Uninstalling global OpenClaw...');
    execSync('npm uninstall -g openclaw', { stdio: 'inherit' });
} catch (e) {
    console.warn('Warning: Failed to uninstall openclaw (might not be installed):', e.message);
}

console.log('✨ Clean complete. Starting app...');

// 6. Start Electron
try {
    execSync('electron . --dev', { stdio: 'inherit' });
} catch (e) {
    // Electron process exit is handled by stdio inherit
}
