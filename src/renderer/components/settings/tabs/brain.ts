/** What the user sets up once for every agent: rules, skills, memory and tools. An engine's own memory is `memory.ts`. */
import { renderMemory } from '../brain-memory.js';
import { renderRules } from '../rules.js';
import { renderSkills } from '../skills.js';
import { renderToolServers } from '../tool-servers.js';

export const renderBrainTab = () => `
    <div id="tab-brain" class="settings-tab-content hidden">
        ${renderRules()}
        ${renderSkills()}
        ${renderMemory()}
        ${renderToolServers()}
    </div>
`;
