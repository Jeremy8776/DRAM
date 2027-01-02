/**
 * Shows a panel in a page of its own, with its own session, and cuts off every way out of it.
 *
 * Why not a frame in DRAM's page: a frame shares the session of that page. Its content rules stop requests, but not
 * WebRTC and not the look-up of names, and both can carry data out (seen with Electron 45).
 *
 * Invariants:
 * - A page that DRAM did not open as a panel never loads.
 * - Nothing in a panel reaches the network, another panel, DRAM's page or its bridge. The only way out is `panel:use`,
 *   which checks the powers for each use.
 * - A panel cannot go to another address, also not to one of its own files.
 */
import type { App, Session, WebContents, WebPreferences } from 'electron';
import type { PanelKey, OpenedPanel } from '../../shared/types/panels.js';
import { typeOf } from '../app-protocol.js';
import { DRAM_FOLDER, START_PAGE } from './panel-files.js';
import type { PanelRun, Panels } from './panels.js';
import type { PanelPowers } from './panel-powers.js';

const SCHEME = 'dram-panel';
/** Nobody listens here. WebRTC takes the way through a proxy, and so ends at it. */
const NOWHERE = '127.0.0.1:9';

/** Names are looked up before a request is, so no rule about requests stops that. Call before the app is ready. */
export function limitPanels(app: App): void {
  app.commandLine.appendSwitch('blink-settings', 'dnsPrefetchingEnabled=false');
}

export interface GuestDeps {
  panels: Panels;
  powers: Pick<PanelPowers, 'use'>;
  sessionFor(partition: string): Session;
  /** The full path of the panel's own preload script. */
  preload: string;
  /** The look that DRAM gives to panels. */
  css(): Promise<string>;
  debugLog(...args: unknown[]): void;
}

function rulesFor(base: string): string {
  return [
    "default-src 'none'",
    `script-src ${base} 'unsafe-inline'`,
    `style-src ${base} 'unsafe-inline'`,
    `img-src ${base} data: blob:`,
    `media-src ${base} data: blob:`,
    `font-src ${base} data:`,
    `connect-src ${base}`,
    "form-action 'none'",
    "base-uri 'none'",
    // Its own origin, which no other page has, so it has no storage either. Forms are for their `submit` event only.
    'sandbox allow-scripts allow-forms'
  ].join('; ');
}

export class PanelGuests {
  private prepared = new Map<string, Promise<unknown>>();
  private guests = new Map<WebContents, PanelRun>();
  /** The one whose page is being made right now. */
  private arriving: PanelRun | null = null;

  constructor(private deps: GuestDeps) { }

  async open(id: string, version: string, isBare: boolean): Promise<OpenedPanel> {
    const run = this.deps.panels.open(id, version, isBare);
    const partition = this.partitionOf(run);
    if (!this.prepared.has(id)) this.prepared.set(id, this.prepare(id, this.deps.sessionFor(partition)));
    await this.prepared.get(id);
    return { run: run.id, url: `${this.baseOf(run)}${START_PAGE}`, partition };
  }

  /** For each window of DRAM: only a panel that was just opened may become a page in it. */
  watch(contents: WebContents): void {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      const run = this.deps.panels.run(/^[\w-]+:\/\/[^/]+\/([^/]+)\//.exec(params.src ?? '')?.[1] ?? '');
      const isKnown = run !== null && params.src === `${this.baseOf(run)}${START_PAGE}` && params.partition === this.partitionOf(run) && ![...this.guests.values()].includes(run);
      if (!isKnown) {
        this.deps.debugLog('[Panels] Refused a page that is no open panel:', String(params.src).slice(0, 200));
        event.preventDefault();
        return;
      }
      const limits: WebPreferences = {
        preload: this.deps.preload,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        plugins: false,
        experimentalFeatures: false,
        spellcheck: false,
        navigateOnDragDrop: false,
        disableDialogs: true
      };
      Object.assign(webPreferences, limits);
      delete params.allowpopups;
      this.arriving = run;
    });
  }

  /** Each new page in a `<webview>`, before anything loads in it. */
  lock(contents: WebContents): void {
    const run = this.arriving;
    this.arriving = null;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stay = (event: { preventDefault(): void }) => event.preventDefault();
    contents.on('will-frame-navigate', stay);
    contents.on('will-navigate', stay);
    contents.on('will-redirect', stay);
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    if (!run || contents.session !== this.deps.sessionFor(this.partitionOf(run))) {
      this.deps.debugLog('[Panels] Closed a page that no panel belongs to.');
      contents.close();
      return;
    }
    this.guests.set(contents, run);
    contents.on('destroyed', () => {
      this.guests.delete(contents);
      this.deps.panels.close(run.id);
    });
    contents.on('before-input-event', (event, input) => this.passKey(contents, event, input));
    contents.ipc.handle('panel:use', async (event, what, value) => {
      // Told in words, because an error that is thrown here gets Electron's own words around it.
      if (event.senderFrame !== contents.mainFrame) return { problem: 'Only the page of the panel itself can ask.' };
      try {
        return { value: await this.deps.powers.use(run, what, value) };
      } catch (err) {
        return { problem: String(err?.message || err) };
      }
    });
  }

  /** The window that shows this panel. */
  hostOf(run: PanelRun): WebContents | null {
    return [...this.guests].find(([, each]) => each === run)?.[0].hostWebContents ?? null;
  }

  tellLook(): void {
    for (const contents of this.guests.keys()) contents.send('panel:look');
  }

  /** Says only that there is something new. A panel without the power to read the chat does not even get that. */
  tellChat(): void {
    for (const [contents, run] of this.guests) if (this.deps.panels.powersOf(run).includes('read-chat')) contents.send('panel:chat');
  }

  private partitionOf = ({ panelId }: PanelRun) => `panel-${panelId}`;
  private baseOf = ({ id, panelId }: PanelRun) => `${SCHEME}://${panelId}/${id}/`;

  /** DRAM's shortcuts work in a panel too, and F6 leads out of it. These are keys of the user. A panel cannot make them. */
  private passKey(contents: WebContents, event: { preventDefault(): void }, { type, key, code, control, alt, shift, meta, isAutoRepeat, isComposing }: Electron.Input): void {
    const host = contents.hostWebContents;
    if (type !== 'keyDown' || isComposing || !host) return;
    if (key === 'F6') {
      event.preventDefault();
      host.focus();
      host.send('panels:leave');
      return;
    }
    // AltGr looks like Ctrl and Alt here, and types a character.
    const isTyped = control && alt && key.length === 1 && !/[a-z0-9]/i.test(key);
    if (isTyped || !(control || alt || meta || /^F\d+$/.test(key))) return;
    const pressed: PanelKey = { key, code, ctrlKey: control, altKey: alt, shiftKey: shift, metaKey: meta, repeat: isAutoRepeat };
    host.send('panels:key', pressed);
  }

  private async prepare(panelId: string, session: Session): Promise<void> {
    const own = `${SCHEME}://${panelId}/`;
    session.webRequest.onBeforeRequest(({ url }, answer) => {
      const isOwn = url.startsWith(own) || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('devtools:');
      answer({ cancel: !isOwn });
    });
    session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    session.setPermissionCheckHandler(() => false);
    session.setDevicePermissionHandler(() => false);
    session.on('will-download', (event) => event.preventDefault());
    // It would get its word lists from the internet.
    session.setSpellCheckerEnabled(false);
    session.protocol.handle(SCHEME, ({ url }) => this.serve(panelId, url));
    await session.setProxy({ mode: 'fixed_servers', proxyRules: `http=${NOWHERE};https=${NOWHERE};socks=${NOWHERE}`, proxyBypassRules: '<-loopback>' });
  }

  private async serve(panelId: string, url: string): Promise<Response> {
    const [, runId, ...rest] = new URL(url).pathname.split('/');
    const run = this.deps.panels.run(runId);
    if (!run || run.panelId !== panelId) return new Response('', { status: 404 });
    let place: string;
    try {
      place = decodeURIComponent(rest.join('/'));
    } catch {
      return new Response('', { status: 404 });
    }
    const data = place === `${DRAM_FOLDER}/theme.css` ? await this.deps.css() : run.content.files.get(place);
    if (data === undefined) return new Response('', { status: 404 });
    const type = typeOf(place);
    return new Response(data as BodyInit, {
      headers: {
        'Content-Type': /^text|javascript|json/.test(type) ? `${type}; charset=utf-8` : type,
        'Content-Security-Policy': rulesFor(this.baseOf(run)),
        // Its origin is "null" because of the sandbox. Without this its own modules would not load.
        'Access-Control-Allow-Origin': 'null',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  }
}
