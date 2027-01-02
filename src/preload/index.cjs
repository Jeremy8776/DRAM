/**
 * DRAM Desktop - Preload Script (CommonJS version for maximum compatibility)
 * Note: In sandboxed preload, only 'electron' module is available via require.
 * Path utilities are implemented in pure JS.
 */
/** @typedef {import('../shared/types/preload.js').DramBridgeApi} DramBridgeApi */
const { contextBridge, ipcRenderer } = require('electron');

// Pure JS path utilities (Node's path module isn't available in sandbox)
const isWindows = process.platform === 'win32';
const pathUtils = {
    join: (...parts) => {
        if (isWindows) {
            // Windows: Use backslashes
            return parts.filter(Boolean).join('\\').replace(/[\\/]+/g, '\\').replace(/\\$/, '') || '\\';
        }
        // POSIX: Use forward slashes
        return parts.filter(Boolean).join('/').replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    },
    basename: (p, ext) => {
        const sep = isWindows ? '\\' : '/';
        const name = p.replace(/[\\/]/g, sep).split(sep).pop() || '';
        if (ext && name.endsWith(ext)) return name.slice(0, -ext.length);
        return name;
    },
    dirname: (p) => {
        const sep = isWindows ? '\\' : '/';
        const normalized = p.replace(/[\\/]/g, sep);
        const parts = normalized.split(sep);
        parts.pop();
        return parts.join(sep) || (isWindows ? '\\' : '/');
    },
    extname: (p) => {
        const base = pathUtils.basename(p);
        const idx = base.lastIndexOf('.');
        return idx > 0 ? base.slice(idx) : '';
    },
    normalize: (p) => {
        return p.replace(/\\/g, '/').replace(/\/+/g, '/');
    },
    isAbsolute: (p) => {
        return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/');
    }
};

const CHANNEL_RE = /^[a-zA-Z0-9:._-]{1,96}$/;

/**
 * Helper to wrap IPC calls with error handling
 */
const safeInvoke = async (channel, ...args) => {
    if (typeof channel !== 'string' || !CHANNEL_RE.test(channel)) {
        throw new Error(`Invalid IPC channel: ${String(channel)}`);
    }
    try {
        return await ipcRenderer.invoke(channel, ...args);
    } catch (err) {
        console.error(`[Preload] IPC error on ${channel}:`, err);
        throw err;
    }
};

/** @type {DramBridgeApi} */
const dramApi = {
    storage: {
        get: (key) => safeInvoke('storage:get', key),
        set: (key, value) => safeInvoke('storage:set', key, value),
        delete: (key) => safeInvoke('storage:delete', key),
        getAll: () => safeInvoke('storage:getAll'),
        isEncrypted: () => safeInvoke('storage:isEncrypted'),
        wipe: () => safeInvoke('storage:wipe')
    },
    gateway: {
        saveConnection: (config) => safeInvoke('gateway:saveConnection', config),
        getConnection: () => safeInvoke('gateway:getConnection'),
        getToken: () => safeInvoke('gateway:getToken'),
        getPassword: () => safeInvoke('gateway:getPassword'),
        launchGateway: () => safeInvoke('app:launchGateway'),
        writeConfig: (config) => safeInvoke('dram:writeConfig', config),
        patchConfig: (patch) => safeInvoke('gateway:patchConfig', patch),
        saveFallbackChain: (chain) => safeInvoke('gateway:saveFallbackChain', chain),
        getFallbackChain: () => safeInvoke('gateway:getFallbackChain'),
        getEngines: () => safeInvoke('gateway:getEngines'),
        getCurrentEngine: () => safeInvoke('gateway:getCurrentEngine'),
        switchEngine: (engineId) => safeInvoke('gateway:switchEngine', engineId),
        onEngineChanged: (callback) => {
            const handler = (event, data) => callback(data);
            ipcRenderer.on('gateway:engineChanged', handler);
            return () => ipcRenderer.removeListener('gateway:engineChanged', handler);
        }
    },
    chats: {
        list: () => safeInvoke('chats:list'),
        create: (id, title) => safeInvoke('chats:create', id, title),
        rename: (id, title) => safeInvoke('chats:rename', id, title),
        place: (id, place) => safeInvoke('chats:place', id, place),
        whyNoWorktree: (id) => safeInvoke('chats:whyNoWorktree', id),
        makeWorktree: (id) => safeInvoke('chats:makeWorktree', id),
        setTabs: (open, active) => safeInvoke('chats:setTabs', open, active),
        remove: (id) => safeInvoke('chats:remove', id),
        getMessages: (id) => safeInvoke('chats:getMessages', id),
        saveMessages: (id, messages) => safeInvoke('chats:saveMessages', id, messages),
        keepImage: (id, dataUrl) => safeInvoke('chats:keepImage', id, dataUrl),
        readImage: (id, name) => safeInvoke('chats:readImage', id, name),
        imageRoom: () => safeInvoke('chats:imageRoom'),
        deleteImages: () => safeInvoke('chats:deleteImages'),
        search: (question) => safeInvoke('chats:search', question),
        onChanged: (callback) => {
            const handler = (event, chat) => callback(chat);
            ipcRenderer.on('chats:changed', handler);
            return () => ipcRenderer.removeListener('chats:changed', handler);
        },
        listFromAgent: (id) => safeInvoke('chats:listFromAgent', id),
        openFromAgent: (ownId) => safeInvoke('chats:openFromAgent', ownId),
        setUnseen: (id, isUnseen) => safeInvoke('chats:setUnseen', id, isUnseen),
        notify: (id, news) => safeInvoke('chats:notify', id, news),
        clearNotice: (id) => safeInvoke('chats:clearNotice', id),
        onOpen: (callback) => {
            const handler = (event, id) => callback(id);
            ipcRenderer.on('chats:open', handler);
            return () => ipcRenderer.removeListener('chats:open', handler);
        }
    },
    changes: {
        list: (chatId) => safeInvoke('changes:list', chatId),
        show: (chatId, turnId) => safeInvoke('changes:show', chatId, turnId),
        lines: (chatId, turnId, path) => safeInvoke('changes:lines', chatId, turnId, path),
        undo: (chatId, turnId, paths, overwrite) => safeInvoke('changes:undo', chatId, turnId, paths, overwrite),
        redo: (chatId, turnId) => safeInvoke('changes:redo', chatId, turnId),
        movePart: (chatId, turnId, path, part, isBack, seen) => safeInvoke('changes:movePart', chatId, turnId, path, part, isBack, seen),
        keep: (chatId, turnId, paths, isKept) => safeInvoke('changes:keep', chatId, turnId, paths, isKept),
        takeCut: () => safeInvoke('changes:takeCut'),
        size: () => safeInvoke('changes:size'),
        deleteAll: () => safeInvoke('changes:deleteAll'),
        onTurn: (callback) => {
            const handler = (event, news) => callback(news);
            ipcRenderer.on('changes:turn', handler);
            return () => ipcRenderer.removeListener('changes:turn', handler);
        },
        onCopying: (callback) => {
            const handler = (event, news) => callback(news);
            ipcRenderer.on('changes:copying', handler);
            return () => ipcRenderer.removeListener('changes:copying', handler);
        }
    },
    checks: {
        list: () => safeInvoke('checks:list'),
        set: (chatId, check) => safeInvoke('checks:set', chatId, check),
        run: (chatId) => safeInvoke('checks:run', chatId),
        send: (chatId) => safeInvoke('checks:send', chatId),
        stop: (chatId) => safeInvoke('checks:stop', chatId),
        onChanged: (callback) => {
            const handler = (event, news) => callback(news);
            ipcRenderer.on('checks:changed', handler);
            return () => ipcRenderer.removeListener('checks:changed', handler);
        },
        onMessage: (callback) => {
            const handler = (event, message) => callback(message);
            ipcRenderer.on('checks:message', handler);
            return () => ipcRenderer.removeListener('checks:message', handler);
        }
    },
    handover: {
        build: (chatId, kind, at) => safeInvoke('handover:build', chatId, kind, at),
        start: (chatId, kind, engineId, options) => safeInvoke('handover:start', chatId, kind, engineId, options),
        tree: (chatId) => safeInvoke('handover:tree', chatId)
    },

    compare: {
        start: (chatId, left, right) => safeInvoke('compare:start', chatId, left, right)
    },

    worktrees: {
        list: () => safeInvoke('worktrees:list'),
        look: (id) => safeInvoke('worktrees:look', id),
        lines: (id, path) => safeInvoke('worktrees:lines', id, path),
        bringBack: (id, seen) => safeInvoke('worktrees:bringBack', id, seen),
        remove: (id, seen) => safeInvoke('worktrees:remove', id, seen),
        open: (id) => safeInvoke('worktrees:open', id)
    },
    brain: {
        rules: () => safeInvoke('brain:rules'),
        openRules: () => safeInvoke('brain:openRules'),
        skills: () => safeInvoke('brain:skills'),
        makeSkill: () => safeInvoke('brain:makeSkill'),
        openSkills: () => safeInvoke('brain:openSkills'),
        openSkill: (id) => safeInvoke('brain:openSkill', id),
        turnSkill: (id, isOn) => safeInvoke('brain:turnSkill', id, isOn),
        compareSkills: (texts) => safeInvoke('brain:compareSkills', texts),
        addSkill: (text) => safeInvoke('brain:addSkill', text),
        letSuggestSkills: (isOn) => safeInvoke('brain:letSuggestSkills', isOn),
        memory: () => safeInvoke('brain:memory'),
        openMemory: () => safeInvoke('brain:openMemory'),
        remember: (line) => safeInvoke('brain:remember', line),
        remembers: (lines) => safeInvoke('brain:remembers', lines),
        letSuggest: (isOn) => safeInvoke('brain:letSuggest', isOn)
    },
    tools: {
        list: () => safeInvoke('tools:list'),
        openFile: () => safeInvoke('tools:openFile'),
        askAgain: (name) => safeInvoke('tools:askAgain', name),
        form: (name) => safeInvoke('tools:form', name),
        save: (form) => safeInvoke('tools:save', form),
        turn: (name, isOn) => safeInvoke('tools:turn', name, isOn),
        remove: (name) => safeInvoke('tools:remove', name),
        test: (name) => safeInvoke('tools:test', name),
        stopTest: (name) => safeInvoke('tools:stopTest', name),
        replaceSecret: (name) => safeInvoke('tools:replaceSecret', name),
        forgetSecret: (name) => safeInvoke('tools:forgetSecret', name)
    },
    themes: {
        list: () => safeInvoke('themes:list'),
        try: (id) => safeInvoke('themes:try', id),
        choose: (id) => safeInvoke('themes:choose', id),
        reset: () => safeInvoke('themes:reset'),
        copy: (id) => safeInvoke('themes:copy', id),
        openFile: (id) => safeInvoke('themes:openFile', id),
        openFolder: () => safeInvoke('themes:openFolder'),
        onChanged: (callback) => {
            const handler = (event, overview) => callback(overview);
            ipcRenderer.on('themes:changed', handler);
            return () => ipcRenderer.removeListener('themes:changed', handler);
        }
    },
    yours: {
        get: () => safeInvoke('yours:get'),
        save: (name, part, drop) => safeInvoke('yours:save', name, part, drop),
        reset: (name) => safeInvoke('yours:reset', name),
        openFile: (name) => safeInvoke('yours:openFile', name),
        restart: (isSafe) => safeInvoke('yours:restart', isSafe),
        onChanged: (callback) => {
            const handler = (event, name, state) => callback(name, state);
            ipcRenderer.on('yours:changed', handler);
            return () => ipcRenderer.removeListener('yours:changed', handler);
        }
    },
    ownCommands: {
        list: () => safeInvoke('ownCommands:list'),
        make: () => safeInvoke('ownCommands:make'),
        remove: (id) => safeInvoke('ownCommands:remove', id),
        openFile: (id) => safeInvoke('ownCommands:openFile', id),
        openFolder: () => safeInvoke('ownCommands:openFolder'),
        onChanged: (callback) => {
            const handler = (event, overview) => callback(overview);
            ipcRenderer.on('ownCommands:changed', handler);
            return () => ipcRenderer.removeListener('ownCommands:changed', handler);
        }
    },
    panels: {
        list: () => safeInvoke('panels:list'),
        open: (id, version, isBare) => safeInvoke('panels:open', id, version, isBare),
        close: (run) => safeInvoke('panels:close', run),
        allow: (id, version) => safeInvoke('panels:allow', id, version),
        takeBack: (id) => safeInvoke('panels:takeBack', id),
        make: () => safeInvoke('panels:make'),
        remove: (id) => safeInvoke('panels:remove', id),
        openFolder: (id) => safeInvoke('panels:openFolder', id),
        answer: (id, answer) => ipcRenderer.send('panels:answer', id, answer),
        tellChatChanged: () => ipcRenderer.send('panels:chatChanged'),
        onChanged: (callback) => {
            const handler = (event, overview) => callback(overview);
            ipcRenderer.on('panels:changed', handler);
            return () => ipcRenderer.removeListener('panels:changed', handler);
        },
        onAsk: (callback) => {
            const handler = (event, id, ask) => callback(id, ask);
            ipcRenderer.on('panels:ask', handler);
            return () => ipcRenderer.removeListener('panels:ask', handler);
        },
        onKey: (callback) => {
            const handler = (event, pressed) => callback(pressed);
            ipcRenderer.on('panels:key', handler);
            return () => ipcRenderer.removeListener('panels:key', handler);
        },
        onLeave: (callback) => {
            const handler = () => callback();
            ipcRenderer.on('panels:leave', handler);
            return () => ipcRenderer.removeListener('panels:leave', handler);
        }
    },
    modelServers: {
        list: () => safeInvoke('modelServers:list'),
        look: (form) => safeInvoke('modelServers:look', form),
        save: (model) => safeInvoke('modelServers:save', model),
        remove: (id) => safeInvoke('modelServers:remove', id)
    },
    agents: {
        list: () => safeInvoke('agents:list'),
        resolve: (target) => safeInvoke('agents:resolve', target),
        test: (target) => safeInvoke('agents:test', target),
        signIn: (engineId, wayId) => safeInvoke('agents:signIn', engineId, wayId),
        add: () => safeInvoke('agents:add'),
        downloadSize: (offerId) => safeInvoke('agents:downloadSize', offerId),
        install: (offerId) => safeInvoke('agents:install', offerId),
        stop: () => safeInvoke('agents:stop'),
        remove: (engineId) => safeInvoke('agents:remove', engineId),
        onProgress: (callback) => {
            const handler = (event, progress) => callback(progress);
            ipcRenderer.on('agents:progress', handler);
            return () => ipcRenderer.removeListener('agents:progress', handler);
        }
    },
    window: {
        minimize: () => safeInvoke('window:minimize'),
        toggleFullscreen: () => safeInvoke('window:toggleFullscreen')
    },
    shell: {
        openExternal: (url) => safeInvoke('shell:openExternal', url),
        executeCLI: (command, options) => safeInvoke('shell:executeCLI', command, options),
        openTerminal: (dirPath) => safeInvoke('shell:openTerminal', dirPath)
    },
    dialog: {
        showMessage: (options) => safeInvoke('dialog:showMessage', options),
        showOpenDialog: (options) => safeInvoke('dialog:showOpenDialog', options)
    },
    app: {
        getInfo: () => safeInvoke('app:getInfo'),
        getPath: (name) => safeInvoke('app:getPath', name),
        newWindow: (options) => safeInvoke('app:newWindow', options),
        detectLegacyConfig: () => safeInvoke('app:detectLegacyConfig'),
        migrateLegacyConfig: (config) => safeInvoke('app:migrateLegacyConfig', config),
        // OpenClaw Discovery & Management
        discoverOpenClaw: () => safeInvoke('openclaw:discover'),
        installOpenClaw: (version) => safeInvoke('openclaw:install', version),
        initializeEngine: () => safeInvoke('openclaw:initializeEngine'),
        getOpenClawVersions: () => safeInvoke('openclaw:getVersions'),
        readOpenClawConfig: () => safeInvoke('openclaw:readConfig'),
        writeOpenClawConfig: (config) => safeInvoke('openclaw:writeConfig', config),
        createOpenClawBackup: () => safeInvoke('openclaw:createBackup'),
        listOpenClawBackups: () => safeInvoke('openclaw:listBackups'),
        restoreOpenClawBackup: (backupPath) => safeInvoke('openclaw:restoreBackup', backupPath),
        onOpenClawConfigChange: (callback) => {
            const handler = (event, data) => callback(data);
            ipcRenderer.on('openclaw:configChanged', handler);
            return () => ipcRenderer.removeListener('openclaw:configChanged', handler);
        }
    },
    fs: {
        read: (filePath) => safeInvoke('fs:read', filePath),
        write: (filePath, content) => safeInvoke('fs:write', filePath, content),
        list: (dirPath) => safeInvoke('fs:list', dirPath),
        openWorkspace: () => safeInvoke('fs:openWorkspace'),
        initWorkspace: (workspacePath) => safeInvoke('fs:initWorkspace', workspacePath)
    },
    canvas: {
        getStatus: () => safeInvoke('canvas:getStatus'),
        sendA2UIAction: (action) => safeInvoke('canvas:sendA2UIAction', action),
        pushA2UI: (options) => safeInvoke('canvas:pushA2UI', options),
        reset: () => safeInvoke('canvas:reset'),
        snapshot: () => safeInvoke('canvas:snapshot')
    },
    util: {
        // Existing
        getModels: (options) => safeInvoke('util:getModels', options),
        getPlugins: () => safeInvoke('util:getPlugins'),
        getPluginVetting: () => safeInvoke('util:getPluginVetting'),
        setPluginTrust: (pluginId, trustStatus) => safeInvoke('util:setPluginTrust', pluginId, trustStatus),
        // New data fetchers
        getChannels: () => safeInvoke('util:getChannels'),
        getSkills: (force = false) => safeInvoke('util:getSkills', !!force),
        getSkillVetting: () => safeInvoke('util:getSkillVetting'),
        setSkillTrust: (skillId, trustStatus) => safeInvoke('util:setSkillTrust', skillId, trustStatus),
        getDevices: () => safeInvoke('util:getDevices'),
        getCronJobs: () => safeInvoke('util:getCronJobs'),
        getMemoryStatus: () => safeInvoke('util:getMemoryStatus'),
        searchMemory: (query) => safeInvoke('util:searchMemory', query),
        runDoctor: () => safeInvoke('util:runDoctor'),
        // Plugin management
        enablePlugin: (pluginId) => safeInvoke('util:enablePlugin', pluginId),
        disablePlugin: (pluginId) => safeInvoke('util:disablePlugin', pluginId),
        repairPlugin: (pluginId) => safeInvoke('util:repairPlugin', pluginId),
        // Skill management
        installSkill: (skillId) => safeInvoke('util:installSkill', skillId),
        installWslHomebrew: () => safeInvoke('util:installWslHomebrew'),
        updateSkill: (skillId) => safeInvoke('util:updateSkill', skillId),
        toggleSkill: (skillId, enabled, options = {}) => safeInvoke('util:toggleSkill', skillId, enabled, options),
        getSkillBins: () => safeInvoke('util:getSkillBins'),
        getSkillStatusRaw: () => safeInvoke('util:getSkillStatusRaw'),
        // Device management
        approveDevice: (deviceId) => safeInvoke('util:approveDevice', deviceId),
        rejectDevice: (deviceId) => safeInvoke('util:rejectDevice', deviceId),
        unpairDevice: (deviceId) => safeInvoke('util:unpairDevice', deviceId),
        // Cron management
        toggleCronJob: (jobId, enabled) => safeInvoke('util:toggleCronJob', jobId, enabled),
        // Log streaming
        startLogStream: () => safeInvoke('util:startLogStream'),
        stopLogStream: () => safeInvoke('util:stopLogStream'),
        onLogData: (callback) => {
            const handler = (event, data) => callback(data);
            ipcRenderer.on('log:data', handler);
            return () => ipcRenderer.removeListener('log:data', handler);
        },
        onLogClosed: (callback) => {
            const handler = (event, code) => callback(code);
            ipcRenderer.on('log:closed', handler);
            return () => ipcRenderer.removeListener('log:closed', handler);
        },
        // OAuth
        startOAuth: (pluginId, provider) => ipcRenderer.invoke('util:startOAuth', pluginId, provider),
        respondPrompt: (payload) => safeInvoke('ui:promptResponse', payload),
        // API Key validation
        validateApiKey: (provider, apiKey) => safeInvoke('util:validateApiKey', provider, apiKey),
        // TTS
        generateTTS: (text, options) => safeInvoke('util:generateTTS', text, options),
        setTtsProvider: (provider) => safeInvoke('util:setTtsProvider', provider),
        warmSpeech: (options) => safeInvoke('util:warmSpeech', options),
        transcribeAudio: (audioBase64, options) => safeInvoke('util:transcribeAudio', audioBase64, options),
        // WhatsApp Login
        whatsappStartLogin: (opts) => safeInvoke('util:whatsappStartLogin', opts),
        whatsappPollLogin: (opts) => safeInvoke('util:whatsappPollLogin', opts),
        // Generic QR Login
        webLoginStart: (opts) => safeInvoke('util:webLoginStart', opts),
        webLoginWait: (opts) => safeInvoke('util:webLoginWait', opts),
        // Health check
        getHealth: () => safeInvoke('util:getHealth'),
        // Local Voice Setup
        setupLocalVoice: () => safeInvoke('util:setupLocalVoice'),
        // Test Ollama Connection
        testOllamaConnection: (url) => safeInvoke('util:testOllamaConnection', url)
    },
    localVoice: {
        state: () => safeInvoke('localVoice:state'),
        get: () => safeInvoke('localVoice:get'),
        stop: () => safeInvoke('localVoice:stop'),
        remove: () => safeInvoke('localVoice:remove'),
        warm: () => safeInvoke('localVoice:warm'),
        onState: (callback) => {
            const handler = (event, state) => callback(state);
            ipcRenderer.on('localVoice:state', handler);
            return () => ipcRenderer.removeListener('localVoice:state', handler);
        }
    },
    updater: {
        getStatus: () => safeInvoke('updater:getStatus'),
        checkNow: () => safeInvoke('updater:checkNow'),
        installNow: () => safeInvoke('updater:installNow'),
        getEnabled: () => safeInvoke('updater:getEnabled'),
        setEnabled: (enabled) => safeInvoke('updater:setEnabled', enabled === true),
        onStatus: (callback) => {
            const handler = (event, data) => callback(data);
            ipcRenderer.on('updater:status', handler);
            return () => ipcRenderer.removeListener('updater:status', handler);
        }
    },
    socket: {
        connect: (url, token, sessionKey) => ipcRenderer.send('socket:connect', { url, token, sessionKey }),
        send: (payload) => ipcRenderer.send('socket:send', payload),
        onStatus: (callback) => {
            const handler = (event, status, engineId) => callback(status, engineId);
            ipcRenderer.on('socket:status', handler);
            return () => ipcRenderer.removeListener('socket:status', handler);
        },
        onData: (callback) => {
            const handler = (event, data) => callback(data);
            ipcRenderer.on('socket:data', handler);
            return () => ipcRenderer.removeListener('socket:data', handler);
        }
    },
    on: (channel, callback) => {
        const validChannels = ['state:changed', 'chat:new', 'hot-update-css', 'engine:event', 'ui:open-settings', 'ui:prompt'];
        if (validChannels.includes(channel)) {
            const handler = (event, ...args) => callback(...args);
            ipcRenderer.on(channel, handler);
            return () => ipcRenderer.removeListener(channel, handler);
        }
        return () => { };
    },
    platform: typeof process !== 'undefined' ? process.platform : 'unknown',
    path: pathUtils
};

contextBridge.exposeInMainWorld('dram', dramApi);
