import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import recorded from '../fixtures/attachments-full.json' with { type: 'json' };
import { imageAttachments, downloadAttachments } from '../../src/task/attachments.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const url = 'https://images.example/a.png?one=1&two=2&three=3';
const images = () => imageAttachments({ number: 8, body_html: `<img src="${url.replaceAll('&', '&amp;')}">`, user: { login: 'author' }, created_at: '2026-11-12T00:00:00Z' }, []);

it('extracts recorded full+json images with body/comment provenance and no duplicate tags', () => {
  const result = imageAttachments(recorded.issue, recorded.comments);
  expect(result).toHaveLength(2);
  expect(result[1].source).toContain('comment 6828290802');
  const html = `<img src='${url}'><img src="${url}"><img alt="missing src">`;
  expect(imageAttachments({ number: 8, body_html: html }, [{ id: 9, body_html: null }])).toEqual([{ url, source: 'body #8, unknown, unknown' }]);
  expect(images()[0].url).toBe(url);
  expect(imageAttachments({ number: 8 }, [])).toEqual([]);
  expect(() => imageAttachments({ number: 8, body_html: Array.from({ length: 101 }, (_, i) => `<img src="https://example.com/${i}">`).join('') }, [])).toThrow('100 image limit');
});

it('counts without downloading, handles zero, and rejects empty output', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  expect(await downloadAttachments(images(), undefined)).toEqual({ count: 1, files: [] });
  expect(await downloadAttachments([], '/unused')).toEqual({ count: 0, files: [] });
  await expect(downloadAttachments(images(), ' ')).rejects.toThrow('directory');
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['image/png', 'image/jpeg', 'image/other'])('saves bounded %s bytes with source, unique filenames and no overwrite', async type => {
  const temp = temporaryDirectory('attachment-files-');
  try {
    const fetcher = vi.fn().mockImplementation(async () => new Response('image bytes', { headers: { 'content-type': `${type}; charset=binary` } }));
    vi.stubGlobal('fetch', fetcher);
    const first = await downloadAttachments(images(), temp.path);
    const second = await downloadAttachments(images(), temp.path);
    expect(first.files[0].source).toContain('body #8, author');
    expect(readFileSync(first.files[0].path, 'utf8')).toBe('image bytes');
    expect(first.files[0].path).not.toBe(second.files[0].path);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ signal: asymmetric.any(AbortSignal) });
    expect(readdirSync(temp.path)).toHaveLength(2);
  } finally { temp.remove(); }
});

it.each(['expired', 'type', 'missing-type', 'null-body', 'network', 'large', 'total', 'filesystem', 'http', 'credentials', 'invalid-url'])('sanitizes %s failures and writes no failed file', async mode => {
  const temp = temporaryDirectory('attachment-failure-');
  try {
    let input = images();
    if (mode === 'http') input = [{ ...input[0], url: 'http://example.com/image' }];
    if (mode === 'credentials') input = [{ ...input[0], url: 'https://secret@example.com/image' }];
    if (mode === 'invalid-url') input = [{ ...input[0], url: 'bad-url' }];
    if (mode === 'total') input = Array.from({ length: 6 }, () => images()[0]);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      if (mode === 'network') throw new Error('secret\nurl');
      if (mode === 'null-body') return new Response(null, { headers: { 'content-type': 'image/png' } });
      let bytes;
      if (mode === 'large') bytes = 10 * 1024 * 1024 + 1;
      else if (mode === 'total') bytes = 10 * 1024 * 1024;
      else bytes = 1;
      return new Response(new Uint8Array(bytes), { status: mode === 'expired' ? 403 : 200, headers: mode === 'missing-type' ? {} : { 'content-type': mode === 'type' ? 'text/html' : 'image/png' } });
    }));
    const directory = mode === 'filesystem' ? join(temp.path, 'file') : temp.path;
    if (mode === 'filesystem') writeFileSync(directory, 'existing');
    await expect(downloadAttachments(input, directory)).rejects.toThrow(/^Attachment download failed[^\n]+$/);
    if (mode !== 'total' && mode !== 'filesystem') expect(readdirSync(temp.path)).toEqual([]);
  } finally { temp.remove(); }
});

