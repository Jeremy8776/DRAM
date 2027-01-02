/** Reads the images that the interface sends with a message. */
export interface ChatImage {
  mimeType: string;
  /** Base64, without the `data:` prefix. */
  data: string;
}

export function readImages(params: any): ChatImage[] {
  return (Array.isArray(params?.attachments) ? params.attachments : []).map((attachment: any) => {
    const match = /^data:([^;,]+)[^,]*;base64,(.+)$/s.exec(String(attachment?.content || ''));
    if (!match) throw new Error(`DRAM could not read the attachment ${attachment?.fileName || ''}`.trim());
    return { mimeType: match[1], data: match[2] };
  });
}
