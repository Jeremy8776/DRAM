/** What the fake agent does with plans that have an id. */
export const DOOR_PLAN = '# Mend the door\n\n1. Look at the **hinge**\n2. Oil it\n\n```sh\nnpm run oil\n\nnpm test\n```\n';

const steps = (...states) => ({ type: 'items', planId: 'p', entries: states.map((status, i) => ({ content: `Step ${i + 1}`, priority: 'high', status })) });
const written = (content, more = {}) => ({ type: 'markdown', planId: 'p', content, ...more });

export const planBehaviours = ({ update, say, rest, getClient }) => {
    const plan = (sessionId, value) => {
        // An agent must not send these to a client that did not ask for them.
        if (!getClient().plan) throw new Error('DRAM did not ask for plans');
        update(sessionId, { sessionUpdate: 'plan_update', plan: value });
    };
    const remove = (sessionId, planId = 'p') => update(sessionId, { sessionUpdate: 'plan_removed', planId });
    const done = { stopReason: 'end_turn' };
    return {
        async 'plan-steps'(sessionId) {
            plan(sessionId, steps('in_progress', 'pending'));
            say(sessionId, 'Stepping.');
            plan(sessionId, steps('completed', 'completed'));
            return done;
        },
        // The words after it are the text of the plan.
        async 'plan-write'(sessionId, prompt) {
            say(sessionId, 'This is my plan.');
            plan(sessionId, written('# Mend'));
            plan(sessionId, written(prompt[0].text.includes(' ') ? rest(prompt) : DOOR_PLAN, { path: process.platform === 'win32' ? 'C:\\w\\plan.md' : '/w/plan.md' }));
            return done;
        },
        // Sends the same plan again, and does not show it twice.
        async 'plan-same'(sessionId) {
            plan(sessionId, written(DOOR_PLAN, { path: process.platform === 'win32' ? 'C:\\w\\plan.md' : '/w/plan.md' }));
            say(sessionId, 'Still that.');
            return done;
        },
        async 'plan-turn'(sessionId) {
            plan(sessionId, written('# Written'));
            plan(sessionId, steps('pending'));
            say(sessionId, 'Steps now.');
            return done;
        },
        async 'plan-remove'(sessionId) {
            remove(sessionId, 'unknown');
            remove(sessionId);
            say(sessionId, 'Never mind.');
            return done;
        },
        // Writes it only when the turn is over.
        async 'plan-late'(sessionId) {
            say(sessionId, 'Thinking on.');
            setTimeout(() => plan(sessionId, written('# A late plan')), 100);
            return done;
        },
        async 'plan-broken'(sessionId) {
            for (const broken of [null, {}, written(7), { ...written('x'), planId: '' }, { type: '_later', planId: 'p' }, { type: 'items', planId: 'p' }]) plan(sessionId, broken);
            plan(sessionId, written('Fine', { path: '../relative.md' }));
            return done;
        }
    };
};
