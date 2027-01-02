/** What the user sets up once for every agent: rules, skills, memory, tools and keys. An engine's own memory is `memory.ts`. */
import { renderMemory } from '../brain-memory.js';
import { renderKeys } from '../keys.js';
import { renderRules } from '../rules.js';
import { renderSkills } from '../skills.js';
import { renderToolServers } from '../tool-servers.js';

export const renderBrainTab = () => `
    <div id="tab-brain" class="settings-tab-content hidden">
        ${renderRules()}
        ${renderSkills()}
        ${renderMemory()}
        ${renderToolServers()}
        ${renderKeys()}
    </div>
`;
