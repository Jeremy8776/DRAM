/**
 * The files of the ten local voices: Supertonic 3 (MIT), a speech model that is small and quick enough for a processor.
 *
 * Invariants: nothing is fetched until the user asks for it. Each file must match the checksum below. The folder exists
 * only when every file in it is complete: they are put together beside it, and the folder is then renamed.
 *
 * shortcut: a stopped download starts again from nothing. Keep the finished files if 145 MB turns out to be a nuisance.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { LocalVoiceState } from '../../shared/local-voices.js';
import { downloadChecked, moveIntoPlace } from '../checked-download.js';

export interface PackFile { name: string; bytes: number; sha256: string }

const REVISION = 'cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4';
const SOURCE = `https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11/resolve/${REVISION}/`;
const FILES: PackFile[] = [
    { name: 'LICENSE', bytes: 1070, sha256: '0dfe0d0ba84416fe3879d9a34f4909d8d0137c78d1e95834177b0414ac096fa2' },
    { name: 'tts.json', bytes: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
    { name: 'unicode_indexer.bin', bytes: 262144, sha256: '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30' },
    { name: 'voice.bin', bytes: 517168, sha256: '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8' },
    { name: 'duration_predictor.int8.onnx', bytes: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
    { name: 'vocoder.int8.onnx', bytes: 25991073, sha256: 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152' },
    { name: 'text_encoder.int8.onnx', bytes: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
    { name: 'vector_estimator.int8.onnx', bytes: 78400833, sha256: '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd' }
];

interface PackDeps {
    /** Where DRAM keeps voices. */
    root: string;
    onChange(state: LocalVoiceState): void;
    files?: PackFile[];
    fetch?: typeof fetch;
}

export class VoicePack {
    /** Where the files are when the state is 'ready'. */
    readonly folder: string;
    private files: PackFile[];
    private getting: { stop: AbortController; received: number; done: Promise<void> } | null = null;

    constructor(private deps: PackDeps) {
        this.folder = path.join(deps.root, `supertonic-3-${REVISION.slice(0, 8)}`);
        this.files = deps.files ?? FILES;
    }

    async state(): Promise<LocalVoiceState> {
        if (this.getting) return this.progress();
        const here = await fs.stat(this.folder).then((found) => found.isDirectory(), () => false);
        return { state: here ? 'ready' : 'absent', received: 0, total: this.total };
    }

    /** Gets the files. A second call waits for the first. Rejects with a reason that a user can act on. */
    get(): Promise<void> {
        if (this.getting) return this.getting.done;
        const stop = new AbortController();
        const done = this.download(stop.signal).finally(async () => {
            this.getting = null;
            this.deps.onChange(await this.state());
        });
        this.getting = { stop, received: 0, done };
        return done;
    }

    stop() {
        this.getting?.stop.abort();
    }

    async remove() {
        this.stop();
        await this.getting?.done.catch(() => undefined);
        await fs.rm(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        this.deps.onChange(await this.state());
    }

    private get total() { return this.files.reduce((sum, { bytes }) => sum + bytes, 0); }

    private progress(): LocalVoiceState {
        return { state: 'getting', received: this.getting?.received ?? 0, total: this.total };
    }

    private async download(signal: AbortSignal) {
        const draft = `${this.folder}.part`;
        const clean = () => fs.rm(draft, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        try {
            if ((await fs.stat(this.folder).catch(() => null))?.isDirectory()) return;
            await clean();
            await fs.mkdir(draft, { recursive: true });
            let before = 0;
            for (const { name, bytes, sha256 } of this.files) {
                await downloadChecked(SOURCE + name, sha256, path.join(draft, name), {
                    signal, fetch: this.deps.fetch,
                    onProgress: (received) => {
                        if (!this.getting) return;
                        this.getting.received = before + received;
                        this.deps.onChange(this.progress());
                    }
                });
                before += bytes;
            }
            signal.throwIfAborted();
            await moveIntoPlace(draft, this.folder);
        } catch (error) {
            await clean().catch(() => undefined);
            throw signal.aborted ? new Error('The download was stopped.') : error;
        }
    }
}
