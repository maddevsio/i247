import { bytesPerMebibyte } from '../model/byte-units.js';
import { githubDownload } from '../github/github-process.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { VerbRefusal } from '../model/verb-refusal.js';

type ImageSource = { body_html?: string | null; created_at?: string; user?: { login: string } | null };
type Attachment = { url: string; source: string };
const maxImages = 100;
const maxAttachmentMebibytes = 10;
const maxTotalMebibytes = 50;
const maxBytes = maxAttachmentMebibytes * bytesPerMebibyte;
const totalBytes = maxTotalMebibytes * bytesPerMebibyte;

/** Keep signed URLs only in memory; sources, not bearer URLs, are reported. */
export function imageAttachments(issue: ImageSource & { number: number }, comments: (ImageSource & { id: number })[]): Attachment[] {
  const images: Attachment[] = [];
  for (const [label, item] of [[`body #${issue.number}`, issue], ...comments.map(comment => [`comment ${comment.id}`, comment] as const)] as const) {
    const seen = new Set<string>();
    for (const tag of (item.body_html ?? '').matchAll(/<img\b[^>]*>/gi)) {
      const match = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]);
      if (!match) continue;
      const url = (match[1] ?? match[2]).replaceAll('&amp;', '&');
      if (seen.has(url)) continue;
      seen.add(url);
      images.push({ url, source: `${label}, ${item.user?.login ?? 'unknown'}, ${item.created_at ?? 'unknown'}` });
      if (images.length > maxImages) throw new VerbRefusal('Attachments exceed the 100 image limit');
    }
  }
  return images;
}

/** Node downloads without forwarding gh credentials; bounded streaming avoids unbounded buffers. */
export async function downloadAttachments(images: Attachment[], directory: string | undefined) {
  const files: { path: string; source: string }[] = [];
  if (directory === undefined || images.length === 0) return { count: images.length, files };
  if (!directory.trim()) throw new VerbRefusal('ATTACHMENTS must name a directory');
  const budget = { total: 0 };
  for (const image of images) {
    try {
      const { type, chunks } = await downloadImage(image, budget);
      const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' } as Record<string, string>)[type] ?? 'img';
      const path = join(resolve(directory), `${randomUUID()}.${extension}`);
      mkdirSync(resolve(directory), { recursive: true });
      writeFileSync(path, Buffer.concat(chunks), { flag: 'wx' });
      files.push({ path, source: image.source });
    } catch {
      throw new VerbRefusal('Attachment download failed (expired URL, invalid image, filesystem failure or 10 MiB/image and 50 MiB/command limit); rerun task-status with ATTACHMENTS');
    }
  }
  return { count: images.length, files };
}

async function downloadImage(image: Attachment, budget: { total: number }) {
  const url = new URL(image.url);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid image URL');
  const response = await githubDownload(url);
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!response.ok || !response.body || !type?.startsWith('image/')) throw new Error('Invalid image response');
  const chunks = await readImage(response.body, budget);
  return { type, chunks };
}

async function readImage(body: ReadableStream<Uint8Array>, budget: { total: number }) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      budget.total += value.byteLength;
      if (size > maxBytes || budget.total > totalBytes) throw new Error('Size limit');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return chunks;
}
