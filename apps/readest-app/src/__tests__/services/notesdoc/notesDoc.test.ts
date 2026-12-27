import { describe, expect, it, vi } from 'vitest';
import { buildNotesHtml, notesSignature, writeNotesDoc } from '@/services/notesdoc/notesDoc';
import type { TOCItem } from '@/libs/document';
import type { BookNote } from '@/types/book';

const note = (extra: Partial<BookNote>): BookNote => ({
  id: 'n',
  type: 'annotation',
  cfi: 'epubcfi(/6/4!/4/2)',
  text: 'quote',
  note: '',
  color: 'yellow',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});
const toc = [
  { label: 'One', href: '1', cfi: 'epubcfi(/6/4!/4)' },
  { label: 'Two', href: '2', cfi: 'epubcfi(/6/8!/4)' },
] as TOCItem[];
const book = { title: 'War & <Peace>', author: 'Someone' };

describe('buildNotesHtml', () => {
  it('warns first, then bookmarks, then notes by chapter in book order', () => {
    const html = buildNotesHtml(
      book,
      [
        note({ cfi: 'epubcfi(/6/8!/4/6)', text: 'second' }),
        note({ text: 'first', note: 'line 1\nline 2' }),
        note({ type: 'bookmark', text: 'marked' }),
        note({ text: 'gone', deletedAt: 9 }),
      ],
      toc,
    );
    const at = [
      'overwritten',
      'War &amp; &lt;Peace&gt;',
      'Bookmarks',
      'marked',
      'One',
      'first',
      'Two',
      'second',
    ].map((part) => html.indexOf(part));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('line 1<br>line 2');
    expect(html).not.toContain('gone');
  });

  it('escapes what a book holds', () => {
    expect(buildNotesHtml(book, [note({ text: '<script>x</script>' })], undefined)).not.toContain(
      '<script>',
    );
  });
});

describe('notesSignature', () => {
  it('changes with a note, a deletion, and once chapters are known', () => {
    const before = notesSignature([note({})], true);
    expect(notesSignature([note({ updatedAt: 2 })], true)).not.toBe(before);
    expect(notesSignature([note({ deletedAt: 2 })], true)).not.toBe(before);
    expect(notesSignature([note({})], false)).not.toBe(before);
    expect(notesSignature([note({})], true)).toBe(before);
  });
});

describe('writeNotesDoc', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const setup = (...replies: Response[]) => {
    const fetchFn = vi.fn();
    for (const reply of replies) fetchFn.mockResolvedValueOnce(reply);
    const calls = () =>
      fetchFn.mock.calls.map(([url, init]) => ({
        url: decodeURIComponent(url as string),
        method: (init as RequestInit).method ?? 'GET',
        body: String((init as RequestInit).body ?? ''),
        headers: (init as { headers: Record<string, string> }).headers,
      }));
    return { drive: { getAccessToken: async () => 'TOKEN', fetchFn }, calls };
  };

  it('makes the folder and a Google Doc the first time', async () => {
    const { drive, calls } = setup(
      json({ files: [] }),
      json({ id: 'folder' }),
      json({ id: 'doc' }),
    );
    const made = await writeNotesDoc(drive, {}, 'Book', '<p>hi</p>');
    expect(made).toEqual({ folderId: 'folder', docId: 'doc' });
    const last = calls().at(-1)!;
    expect(last.method).toBe('POST');
    expect(last.headers['Authorization']).toBe('Bearer TOKEN');
    expect(last.body).toContain('application/vnd.google-apps.document');
    expect(last.body).toContain('"parents":["folder"]');
    expect(last.body).toContain('<p>hi</p>');
  });

  it('rewrites the doc it made before', async () => {
    const { drive, calls } = setup(json({ id: 'f' }), json({ id: 'd' }), json({ id: 'd' }));
    await writeNotesDoc(drive, { folderId: 'f', docId: 'd' }, 'Book', '<p>new</p>');
    expect(calls().at(-1)).toMatchObject({ method: 'PATCH', body: '<p>new</p>' });
    expect(calls()).toHaveLength(3);
  });

  it('makes the doc again when it was deleted or put in the trash', async () => {
    for (const gone of [json({}, 404), json({ id: 'd', trashed: true })]) {
      const { drive } = setup(json({ id: 'f' }), gone, json({ id: 'd2' }));
      expect(await writeNotesDoc(drive, { folderId: 'f', docId: 'd' }, 'B', 'x')).toEqual({
        folderId: 'f',
        docId: 'd2',
      });
    }
  });

  it('fails when Google refuses', async () => {
    const { drive } = setup(json({}, 403));
    await expect(writeNotesDoc(drive, {}, 'B', 'x')).rejects.toThrow('Google Drive: 403');
  });
});
