/** Which provider a model belongs to, from its name. The engine wants `provider/model`, and older settings hold only the model. */
const FAMILIES: Array<[string, RegExp]> = [
  ['anthropic', /claude|anthropic|sonnet|opus|haiku/],
  ['openai', /gpt|openai|(^|[^a-z0-9])o[1-9]([^a-z0-9]|$)/],
  ['google', /gemini|google|antigravity/],
  ['groq', /groq/],
  ['ollama', /ollama|local|:/]
];

/** Null when the name does not say it. */
export function providerOf(modelId: unknown): string | null {
  const id = typeof modelId === 'string' ? modelId.trim().toLowerCase() : '';
  if (id.includes('/')) return id.split('/')[0] || null;
  return FAMILIES.find(([, words]) => words.test(id))?.[0] ?? null;
}

/** An empty text when there is no model. A name that says no provider stays as it is. */
export function withProvider(modelId: unknown): string {
  const id = typeof modelId === 'string' ? modelId.trim() : '';
  const provider = id.includes('/') ? null : providerOf(id);
  return provider ? `${provider}/${id}` : id;
}
