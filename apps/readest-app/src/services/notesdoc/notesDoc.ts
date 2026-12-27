/**
 * Saves the notes of each book as a Google Doc, one way: the doc is rewritten
 * from the app each time, as Play Books does it. It uses the app's Google
 * Drive sign-in, which reaches only files the app made.
 */
import type { TOCItem } from '@/libs/document';
import { findTocItemBS } from '@/services/nav';
import { listNotes } from '@/services/notes/allNotes';
import {
  FILES_ENDPOINT,
  FOLDER_MIME,
  listQuery,
  listUrl,
  UPLOAD_ENDPOINT,
} from '@/services/sync/providers/gdrive/driveRest';
import type { FetchFn } from '@/services/sync/providers/gdrive/GoogleDriveProvider';
import type { Book, BookNote } from '@/types/book';

const DOC_MIME = 'application/vnd.google-apps.document';
export const DEFAULT_FOLDER = 'Reader Notes';

export interface NotesDocSettings {
  enabled: boolean;
  /** The Drive folder the docs go in, once made. */
  folderId?: string;
  /** The doc of each book, by its hash, and what it held when last written. */
  docs: Record<string, { id: string; signature: string }>;
  lastSyncedAt?: number;
  lastError?: string;
}
export const NO_NOTES_DOCS: NotesDocSettings = { enabled: false, docs: {} };

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const paragraphs = (text: string) => escapeHtml(text.trim()).replace(/\n/g, '<br>');

/**
 * What the doc would hold: it changes with any note. Without a table of
 * contents the notes have no chapters, so the doc is written again once the
 * book is opened.
 */
export const notesSignature = (booknotes: BookNote[] | undefined, hasToc: boolean): string => {
  const notes = listNotes(booknotes);
  const latest = Math.max(0, ...notes.map((note) => note.updatedAt));
  return `${hasToc ? 'c' : 'n'}:${notes.length}:${latest}`;
};

const noteHtml = (note: BookNote) => {
  const about = [
    note.style === 'underline' ? 'underline' : note.color,
    note.page ? `page ${note.page}` : '',
    new Date(note.createdAt).toLocaleDateString(),
  ];
  return [
    note.text ? `<blockquote><i>${paragraphs(note.text)}</i></blockquote>` : '',
    note.note.trim() ? `<p>${paragraphs(note.note)}</p>` : '',
    `<p><small>${escapeHtml(about.filter(Boolean).join(', '))}</small></p>`,
  ].join('');
};

export const buildNotesHtml = (
  book: Pick<Book, 'title' | 'author'>,
  booknotes: BookNote[] | undefined,
  toc: TOCItem[] | undefined,
  now = new Date(),
): string => {
  const notes = listNotes(booknotes);
  const bookmarks = notes.filter((note) => note.type === 'bookmark');
  const parts = [
    '<p><b>Changes made in this document are overwritten. Copy it before editing.</b></p>',
    `<h1>${escapeHtml(book.title)}</h1>`,
    book.author ? `<p>${escapeHtml(book.author)}</p>` : '',
    `<p>Last synced ${escapeHtml(now.toLocaleString())}</p>`,
  ];
  if (bookmarks.length) {
    parts.push('<h2>Bookmarks</h2>', ...bookmarks.map(noteHtml));
  }
  let chapter = '';
  for (const note of notes) {
    if (note.type === 'bookmark') continue;
    const label = (toc && findTocItemBS(toc, note.cfi)?.label?.trim()) || 'Notes';
    if (label !== chapter) {
      chapter = label;
      parts.push(`<h2>${escapeHtml(label)}</h2>`);
    }
    parts.push(noteHtml(note));
  }
  return `<html><head><meta charset="utf-8"></head><body>${parts.join('')}</body></html>`;
};

export interface DriveAccess {
  getAccessToken(): Promise<string>;
  fetchFn: FetchFn;
}

const request = async (
  { getAccessToken, fetchFn }: DriveAccess,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
) => {
  const token = await getAccessToken();
  return fetchFn(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
};

const okJson = async <T>(res: Response): Promise<T> => {
  if (!res.ok) throw new Error(`Google Drive: ${res.status}`);
  return (await res.json()) as T;
};

/** Whether a file is still there: one in the trash takes writes but nobody sees them. */
const isKept = async (drive: DriveAccess, id: string) => {
  const res = await request(drive, `${FILES_ENDPOINT}/${id}?fields=id,trashed`);
  if (res.status === 404) return false;
  return !(await okJson<{ trashed?: boolean }>(res)).trashed;
};

const findOrMakeFolder = async (drive: DriveAccess, known: string | undefined) => {
  if (known && (await isKept(drive, known))) return known;
  const query = `${listQuery(DEFAULT_FOLDER, 'root')} and mimeType = '${FOLDER_MIME}'`;
  const { files } = await okJson<{ files?: { id: string }[] }>(
    await request(drive, listUrl(query)),
  );
  if (files?.[0]) return files[0].id;
  const made = await okJson<{ id: string }>(
    await request(drive, `${FILES_ENDPOINT}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: DEFAULT_FOLDER, mimeType: FOLDER_MIME }),
    }),
  );
  return made.id;
};

/** Writes a book's notes to its doc, making the folder and the doc where missing. */
export const writeNotesDoc = async (
  drive: DriveAccess,
  known: { folderId?: string; docId?: string },
  title: string,
  html: string,
): Promise<{ folderId: string; docId: string }> => {
  const folderId = await findOrMakeFolder(drive, known.folderId);
  if (known.docId && (await isKept(drive, known.docId))) {
    await okJson(
      await request(drive, `${UPLOAD_ENDPOINT}/${known.docId}?uploadType=media&fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
        body: html,
      }),
    );
    return { folderId, docId: known.docId };
  }
  const boundary = `notes-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const metadata = { name: `${title} notes`, mimeType: DOC_MIME, parents: [folderId] };
  const { id } = await okJson<{ id: string }>(
    await request(drive, `${UPLOAD_ENDPOINT}?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        '',
        html,
        `--${boundary}--`,
        '',
      ].join('\r\n'),
    }),
  );
  return { folderId, docId: id };
};
