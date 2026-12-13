'use strict';
// SongRecognitionSampleBuffer and SongRecognitionAudioRecorder use an
// eight-kHz mono signal, retaining at most the last nine seconds.
class RecognitionBuffer extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.limit = processorOptions.seconds * sampleRate;
    this.ring = new Float32Array(this.limit || 9 * sampleRate);
    this.total = 0;
  }
  process(inputs) {
    // Connected inputs may still cause process calls after returning false.
    if (this.limit && this.total >= this.limit) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const v of channel) {
      this.ring[this.total % this.ring.length] = v;
      this.total++;
      if (this.total % sampleRate) continue;
      const elapsed = this.total / sampleRate;
      if (elapsed % 3) {
        this.port.postMessage({ elapsed });
        continue;
      }
      const start = Math.max(0, this.total - this.ring.length) % this.ring.length;
      const samples = new Float32Array(Math.min(this.total, this.ring.length));
      samples.set(this.ring.subarray(start, start + samples.length));
      if (start) samples.set(this.ring.subarray(0, start), samples.length - start);
      this.port.postMessage({ elapsed, samples }, [samples.buffer]);
      if (this.total === this.limit) return false;
    }
    // No output samples, including when recording system audio.
    return true;
  }
}
registerProcessor('song-recognition', RecognitionBuffer);
