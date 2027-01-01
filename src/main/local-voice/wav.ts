/** Mono sound samples, from -1 to 1, as a 16 bit WAV file. */
export function wavOf(samples: Float32Array, rate: number): Buffer {
    const wav = Buffer.alloc(44 + samples.length * 2);
    wav.write('RIFF', 0, 'latin1');
    wav.writeUInt32LE(36 + samples.length * 2, 4);
    wav.write('WAVEfmt ', 8, 'latin1');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // Plain samples.
    wav.writeUInt16LE(1, 22); // One channel.
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'latin1');
    wav.writeUInt32LE(samples.length * 2, 40);
    for (let i = 0; i < samples.length; i++) wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
    return wav;
}
