// pi-live-voice stores clip references in text. Only the provider can expand them.
export function withoutAudio(text: string): string {
  return text.replace(/\[audio:[0-9a-f]{32}\]/g, " ").trim();
}
