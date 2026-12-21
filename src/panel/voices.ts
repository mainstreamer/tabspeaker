const VOICES: Record<string, string[]> = {
  'American · female': [
    'af_alloy',
    'af_aoede',
    'af_bella',
    'af_heart',
    'af_jessica',
    'af_kore',
    'af_nicole',
    'af_nova',
    'af_river',
    'af_sarah',
    'af_sky',
  ],
  'American · male': [
    'am_adam',
    'am_echo',
    'am_eric',
    'am_fenrir',
    'am_liam',
    'am_michael',
    'am_onyx',
    'am_puck',
    'am_santa',
  ],
  'British · female': ['bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily'],
  'British · male': ['bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis'],
};

export function fillVoiceList(list: HTMLSelectElement, chosen: string): void {
  const groups = Object.entries(VOICES).map(([label, voices]) => {
    const group = document.createElement('optgroup');
    group.label = label;
    group.append(...voices.map((voice) => new Option(voiceName(voice), voice)));
    return group;
  });
  list.replaceChildren(...groups);
  list.value = chosen;
}

/** "af_heart" -> "Heart" */
function voiceName(voice: string): string {
  const name = voice.slice(voice.indexOf('_') + 1);
  return name.charAt(0).toUpperCase() + name.slice(1);
}
