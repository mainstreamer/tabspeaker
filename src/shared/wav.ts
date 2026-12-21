const HEADER_BYTES = 44;

/** A 16-bit mono WAV file as a blob URL. */
export function wavUrl(samples: Float32Array, rate: number): string {
  const dataBytes = samples.length * 2;
  const view = new DataView(new ArrayBuffer(HEADER_BYTES + dataBytes));
  let at = 0;
  const text = (s: string) => {
    for (const c of s) view.setUint8(at++, c.charCodeAt(0));
  };
  const uint16 = (n: number) => {
    view.setUint16(at, n, true);
    at += 2;
  };
  const uint32 = (n: number) => {
    view.setUint32(at, n, true);
    at += 4;
  };

  text('RIFF');
  uint32(HEADER_BYTES - 8 + dataBytes);
  text('WAVE');
  text('fmt ');
  uint32(16); // size of this section
  uint16(1); // PCM
  uint16(1); // channels
  uint32(rate);
  uint32(rate * 2); // bytes per second
  uint16(2); // bytes per frame
  uint16(16); // bits per sample
  text('data');
  uint32(dataBytes);
  for (const sample of samples) {
    view.setInt16(at, Math.max(-1, Math.min(1, sample)) * 32767, true);
    at += 2;
  }
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }));
}
