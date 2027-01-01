/**
 * One local speech model that stays loaded. Loading takes seconds and a sentence a tenth of one, so a new program for
 * each sentence is slow.
 *
 * Invariants: one process at a time. It starts on warm() or on the first words, stops after idleMs without work and on
 * stop(), and ends by itself when DRAM dies, because its input closes. A process that could not load the model is not
 * tried again until the next warm(): the caller has a slower way and must not wait for the same failure each time.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const IDLE_MS = 5 * 60_000;

type Asked = { resolve(text: string): void; reject(error: Error): void };
type Command = [command: string, args: string[]];

/** The Python that the installed `whisper` program runs on, from the line that names it inside the program. */
export function pythonOfWhisper(folders = (process.env.PATH || '').split(path.delimiter)) {
    for (const folder of folders) {
        for (const name of ['whisper.exe', 'whisper']) {
            try {
                const found = fs.readFileSync(path.join(folder, name), 'latin1').match(/#!\s*"?([^\r\n"]*python[^\r\n"\\/]*)/gi)?.at(-1);
                const python = found?.replace(/^#!\s*"?/, '').trim();
                if (python && path.isAbsolute(python) && fs.existsSync(python)) return python;
            } catch { /* Not in this folder. */ }
        }
    }
    return null;
}

/** Each Python to try, in order. The code goes along as text, because Python cannot read inside DRAM's own package. */
function pythonCommands(): Command[] {
    const code = fs.readFileSync(fileURLToPath(new URL('./speech-worker.py', import.meta.url)), 'utf8');
    return [...new Set([pythonOfWhisper(), 'python', 'python3'].filter(Boolean))].map((python) => [python, ['-u', '-c', code]]);
}

export class SpeechWorker {
    private child: ChildProcess | null = null;
    private loaded = '';
    private starting: { model: string; done: Promise<void> } | null = null;
    private failed: Error | null = null;
    private asked = new Map<number, Asked>();
    private last = 0;
    private idle: NodeJS.Timeout | undefined;

    constructor(private options: { commands?: () => Command[]; idleMs?: number; log?: (...parts: unknown[]) => void } = {}) { }

    /** Loads the model. Rejects when no Python here can. */
    warm(model: string): Promise<void> {
        this.failed = null;
        return this.ready(model);
    }

    /** The words in a 16 kHz mono WAV. Rejects when the worker cannot say; a crash on the way is tried once more. */
    async words(wav: Buffer, model: string, { draft = false, timeoutMs = 30_000 } = {}): Promise<string> {
        for (let again = false; ; again = true) {
            await this.ready(model);
            const child = this.child;
            const late = setTimeout(() => this.end(child, new Error('The speech model did not answer.')), timeoutMs);
            try {
                return await this.ask({ model, wav: wav.toString('base64'), draft });
            } catch (error) {
                if (again || draft || error.stopped || this.child === child) throw error;
                this.options.log?.('[Speech] The worker stopped, so it starts again:', error.message);
            } finally {
                clearTimeout(late);
            }
        }
    }

    stop() {
        this.end(this.child, new Error('The speech model was stopped.'));
    }

    private ready(model: string): Promise<void> {
        if (this.failed) return Promise.reject(this.failed);
        if (this.child && this.loaded === model) { this.rest(); return Promise.resolve(); }
        if (this.starting?.model === model) return this.starting.done;
        const done = this.load(model).catch((error) => { this.failed = error; throw error; }).finally(() => {
            if (this.starting?.done === done) this.starting = null;
        });
        this.starting = { model, done };
        return done;
    }

    private async load(model: string) {
        let reason = new Error('No Python was found.');
        for (const command of this.child ? [null] : (this.options.commands ?? pythonCommands)()) {
            if (command) this.start(command);
            const child = this.child;
            try {
                await this.ask({ model });
                this.loaded = model;
                return;
            } catch (error) {
                reason = error;
                // Stopped on purpose, for example by quitting: do not start another.
                if (child && this.child !== child && error.stopped) break;
                this.end(child, error);
            }
        }
        throw reason;
    }

    private start([command, args]: Command) {
        const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        let said = '';
        this.child = child;
        child.stderr.on('data', (data) => { said = (said + data).slice(-2000); });
        child.stdin.on('error', () => { /* Its exit says more. */ });
        child.on('error', (error) => this.end(child, error, false));
        child.on('close', (code) => this.end(child, new Error(said.trim().split(/\r?\n/).at(-1) || `The speech model ended with code ${code}.`), false));
        createInterface({ input: child.stdout }).on('line', (line) => {
            try {
                const { id, text, error } = JSON.parse(line);
                const asked = this.asked.get(id);
                this.asked.delete(id);
                if (error) asked?.reject(new Error(error)); else asked?.resolve(String(text));
            } catch { this.options.log?.('[Speech] Not an answer:', line.slice(0, 200)); }
        });
    }

    private ask(request: object): Promise<string> {
        this.rest();
        return new Promise((resolve, reject) => {
            if (!this.child) { reject(new Error('The speech model is not running.')); return; }
            const id = ++this.last;
            this.asked.set(id, { resolve, reject });
            this.child.stdin.write(`${JSON.stringify({ id, ...request })}\n`);
        });
    }

    /** Forgets this process and everything asked of it. */
    private end(child: ChildProcess | null, reason: Error, stopped = true) {
        if (!child || this.child !== child) return;
        this.child = null;
        this.loaded = '';
        clearTimeout(this.idle);
        const waiting = [...this.asked.values()];
        this.asked.clear();
        for (const { reject } of waiting) reject(Object.assign(reason, { stopped }));
        child.stdin.end();
        child.kill();
    }

    private rest() {
        clearTimeout(this.idle);
        this.idle = setTimeout(() => { if (this.asked.size) this.rest(); else this.stop(); }, this.options.idleMs ?? IDLE_MS);
        this.idle.unref();
    }
}
