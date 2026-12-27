import { describe, expect, it } from 'vitest'
import {
  CLIPPED_END_DBFS,
  encodeWav,
  fadeWavEnd,
  NARRATION_SAMPLE_RATE,
  pcmDurationMs,
  wavEndLevelDbfs,
  waveformPeaks,
} from './audio'

/** A second of a full-scale square-ish wave, for peaks that are easy to reason about. */
function pcm(samples: number[]): Buffer {
  const buffer = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, index) => buffer.writeInt16LE(sample, index * 2))
  return buffer
}

describe('pcmDurationMs', () => {
  it('reads a duration from the byte count', () => {
    // One second at 24 kHz, 16-bit mono = 48,000 bytes.
    expect(pcmDurationMs(48_000, NARRATION_SAMPLE_RATE)).toBe(1000)
  })

  it('accounts for channels', () => {
    expect(pcmDurationMs(96_000, NARRATION_SAMPLE_RATE, 2)).toBe(1000)
  })

  it('is zero for no audio, rather than NaN', () => {
    expect(pcmDurationMs(0, NARRATION_SAMPLE_RATE)).toBe(0)
  })
})

describe('encodeWav', () => {
  const audio = pcm([0, 1000, -1000, 0])
  const wav = encodeWav(audio, { sampleRate: NARRATION_SAMPLE_RATE })

  it('writes a 44-byte canonical header and keeps the samples intact', () => {
    expect(wav.length).toBe(44 + audio.length)
    expect(wav.subarray(44)).toEqual(audio)
  })

  it('declares RIFF/WAVE with a PCM fmt chunk', () => {
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE')
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ')
    expect(wav.readUInt32LE(16)).toBe(16)
    expect(wav.readUInt16LE(20)).toBe(1) // uncompressed
  })

  /**
   * The two length fields are what a player trusts. Getting either wrong
   * produces audio that plays and then cuts off, which is the kind of bug that
   * survives a listen-through of the first paragraph.
   */
  it('sets both length fields consistently', () => {
    expect(wav.readUInt32LE(4)).toBe(36 + audio.length)
    expect(wav.toString('ascii', 36, 40)).toBe('data')
    expect(wav.readUInt32LE(40)).toBe(audio.length)
  })

  it('derives byte rate and block align from the format', () => {
    expect(wav.readUInt16LE(22)).toBe(1) // channels
    expect(wav.readUInt32LE(24)).toBe(NARRATION_SAMPLE_RATE)
    expect(wav.readUInt32LE(28)).toBe(NARRATION_SAMPLE_RATE * 2)
    expect(wav.readUInt16LE(32)).toBe(2)
    expect(wav.readUInt16LE(34)).toBe(16)
  })

  it('handles stereo, even though narration is mono', () => {
    const stereo = encodeWav(audio, { sampleRate: 48_000, channels: 2 })
    expect(stereo.readUInt16LE(22)).toBe(2)
    expect(stereo.readUInt32LE(28)).toBe(48_000 * 2 * 2)
    expect(stereo.readUInt16LE(32)).toBe(4)
  })

  it('produces a valid empty file rather than throwing on silence', () => {
    const empty = encodeWav(Buffer.alloc(0), { sampleRate: NARRATION_SAMPLE_RATE })
    expect(empty.length).toBe(44)
    expect(empty.readUInt32LE(40)).toBe(0)
  })
})

describe('waveformPeaks', () => {
  it('scales against full scale, not against the take itself', () => {
    // A quiet take must look quiet — that is the whole point of the strip
    // before M6's loudness pass exists.
    const quiet = waveformPeaks(pcm(Array.from({ length: 100 }, () => 3_276)), 4)
    expect(quiet.every((peak) => peak === 10)).toBe(true)

    const loud = waveformPeaks(pcm(Array.from({ length: 100 }, () => 32_767)), 4)
    expect(loud.every((peak) => peak === 100)).toBe(true)
  })

  it('takes the peak of each bucket, not its average', () => {
    // One loud sample in an otherwise silent bucket is a transient, and hiding
    // it would hide exactly the pops a review is meant to catch.
    expect(waveformPeaks(pcm([0, 0, 0, 32_767]), 1)).toEqual([100])
  })

  it('uses the absolute value, so a negative trough is not read as silence', () => {
    expect(waveformPeaks(pcm([-32_768, 0]), 1)).toEqual([100])
  })

  it('never returns more buckets than asked for', () => {
    const peaks = waveformPeaks(pcm(Array.from({ length: 1_000 }, () => 100)), 16)
    expect(peaks.length).toBeLessThanOrEqual(16)
  })

  it('returns nothing for empty audio', () => {
    expect(waveformPeaks(Buffer.alloc(0))).toEqual([])
    expect(waveformPeaks(pcm([1, 2, 3]), 0)).toEqual([])
  })

  it('draws silence as a flat zero line rather than as nothing', () => {
    expect(waveformPeaks(pcm(Array.from({ length: 64 }, () => 0)), 4)).toEqual([0, 0, 0, 0])
  })
})

/** `ms` of a 200 Hz tone at about -12 dBFS, ending wherever the wave happens to be. */
function tone(ms: number): number[] {
  const count = Math.round((NARRATION_SAMPLE_RATE * ms) / 1000)
  return Array.from({ length: count }, (_, i) =>
    Math.round(8000 * Math.sin((2 * Math.PI * 200 * i) / NARRATION_SAMPLE_RATE)),
  )
}

const toneWav = () => encodeWav(pcm(tone(200)), { sampleRate: NARRATION_SAMPLE_RATE })
const toneThenSilenceWav = (silenceMs: number) =>
  encodeWav(pcm([...tone(200), ...new Array((NARRATION_SAMPLE_RATE * silenceMs) / 1000).fill(0)]), {
    sampleRate: NARRATION_SAMPLE_RATE,
  })

/** A canonical file with a chunk of another kind between `fmt ` and `data`. */
function withExtraChunk(wav: Buffer): Buffer {
  const extra = Buffer.alloc(12)
  extra.write('LIST', 0, 'ascii')
  extra.writeUInt32LE(3, 4) // odd, so the chunk carries a pad byte
  return Buffer.concat([wav.subarray(0, 36), extra, wav.subarray(36)])
}

describe('wavEndLevelDbfs', () => {
  it('hears a tone that runs to the last sample', () => {
    expect(wavEndLevelDbfs(toneWav())).toBeGreaterThan(CLIPPED_END_DBFS)
    expect(wavEndLevelDbfs(toneWav())).toBeCloseTo(-15.3, 0)
  })

  it('reads silence as minus infinity', () => {
    expect(wavEndLevelDbfs(toneThenSilenceWav(20))).toBe(-Infinity)
    expect(wavEndLevelDbfs(encodeWav(Buffer.alloc(0)))).toBe(-Infinity)
  })

  it('reads the whole of a file shorter than its window', () => {
    const short = encodeWav(pcm([16_384, -16_384]), { sampleRate: NARRATION_SAMPLE_RATE })
    expect(wavEndLevelDbfs(short)).toBeCloseTo(-6.02, 1)
  })

  it('walks past other chunks and reads the declared channels', () => {
    // Stereo, one channel silent: half the power, 3 dB down on the loud one.
    const stereo = encodeWav(pcm(Array.from({ length: 960 }, (_, i) => (i % 2 ? 0 : 16_384))), {
      sampleRate: NARRATION_SAMPLE_RATE,
      channels: 2,
    })
    expect(wavEndLevelDbfs(withExtraChunk(stereo))).toBeCloseTo(-9.03, 1)
  })

  it('reads 32-bit float samples by the format the file declares', () => {
    const data = Buffer.alloc(8)
    data.writeFloatLE(0.5, 0)
    data.writeFloatLE(-0.5, 4)
    const wav = encodeWav(data, { sampleRate: NARRATION_SAMPLE_RATE })
    wav.writeUInt16LE(3, 20) // IEEE float
    wav.writeUInt16LE(4, 32)
    wav.writeUInt16LE(32, 34)
    expect(wavEndLevelDbfs(wav)).toBeCloseTo(-6.02, 1)
  })

  it('refuses a format it cannot read, rather than measuring noise', () => {
    const wav = toneWav()
    wav.writeUInt16LE(6, 20) // A-law
    expect(() => wavEndLevelDbfs(wav)).toThrow(/sample format/)
  })
})

describe('fadeWavEnd', () => {
  it('brings the end to zero and keeps the length', () => {
    const faded = fadeWavEnd(toneWav())
    expect(faded.length).toBe(toneWav().length)
    expect(wavEndLevelDbfs(faded, 1)).toBeLessThan(CLIPPED_END_DBFS)
    expect(faded.readInt16LE(faded.length - 2)).toBe(0)
  })

  it('leaves everything before the last 40 ms as it was, and the input too', () => {
    const wav = toneWav()
    const faded = fadeWavEnd(wav)
    const fadeBytes = (NARRATION_SAMPLE_RATE * 2 * 40) / 1000
    expect(faded.subarray(0, -fadeBytes)).toEqual(wav.subarray(0, -fadeBytes))
    expect(wav).toEqual(toneWav())
  })

  it('fades a file shorter than 40 ms, on every channel, past other chunks', () => {
    const stereo = withExtraChunk(
      encodeWav(pcm([9000, 9000, 9000, 9000, 9000, 9000]), {
        sampleRate: NARRATION_SAMPLE_RATE,
        channels: 2,
      }),
    )
    const faded = fadeWavEnd(stereo)
    expect(faded.subarray(0, -12)).toEqual(stereo.subarray(0, -12))
    expect([0, 1, 2, 3, 4, 5].map((i) => faded.readInt16LE(faded.length - 12 + i * 2))).toEqual([
      9000, 9000, 4500, 4500, 0, 0,
    ])
  })
})
