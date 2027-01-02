/**
 * Reads what an ACP agent says about itself when it starts. Pure. Every word comes from a program that DRAM did
 * not check, so all of it is cut to one clean line.
 * https://agentclientprotocol.com/protocol/v1/initialization
 */
import type { AgentReport, SignInWay } from '../../../shared/types/agents.js';
import { shownText } from './acp-registry-format.js';

const MAX_WAYS = 10;
const MAX_ID = 200;

const line = (value: unknown, max: number) => shownText(value, max).replace(/\s+/g, ' ');

export function readSignInWays(authMethods: unknown): SignInWay[] {
  return (Array.isArray(authMethods) ? authMethods : []).slice(0, MAX_WAYS).flatMap((way) => {
    const name = line(way?.name, 80) || line(way?.id, 80);
    if (!name) return [];
    // Without a type, the agent does all of it after `authenticate`. The other types need the user's key or a terminal.
    const isByAgent = typeof way.id === 'string' && way.id.length <= MAX_ID && (way.type === undefined || way.type === 'agent');
    return [{ name, description: line(way.description, 300), ...(isByAgent ? { id: way.id } : {}) }];
  });
}

/** Empty when the agent offers no way to sign in. */
export function signInText(ways: SignInWay[]): string {
  if (ways.length === 0) return '';
  return `It offers: ${ways.map(({ name, description }) => (description ? `${name} (${description})` : name)).join('; ')}. Sign in there, then try again.`;
}

/** What to do when the agent refuses because nobody is signed in. */
export const askToSignIn = (name: string, ways: string | undefined, reason: string): string =>
  `${name} needs you to sign in. For an agent that you added, press Agent above the chat, and then its name. ${ways || 'Set it up in its own app or terminal, then try again.'} (${reason})`;

/** `authState` is the answer to `auth/status`, or null when the agent cannot be asked. */
export function readReport(hello: any, authState: unknown, now: Date): AgentReport {
  const { agentInfo, agentCapabilities, authMethods } = hello ?? {};
  return {
    testedAt: now.toISOString(),
    name: line(agentInfo?.title, 80) || line(agentInfo?.name, 80),
    version: line(agentInfo?.version, 40),
    images: Boolean(agentCapabilities?.promptCapabilities?.image),
    reopens: agentCapabilities?.loadSession ? 'whole' : agentCapabilities?.sessionCapabilities?.resume ? 'silent' : 'no',
    webTools: Boolean(agentCapabilities?.mcpCapabilities?.http),
    needsSignIn: { unauthenticated: true, authenticated: false, not_required: false }[String(authState)] ?? null,
    signIn: readSignInWays(authMethods)
  };
}
