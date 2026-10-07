import { describe, expect, it } from 'vitest';
import { readSongInfo, songInfoOperations } from '../src/editor/songInfo';

describe('song info edits', () => {
  it('preserves arrangement metadata and fields not being edited', () => {
    const data = { title: 'Old title', artist: 'Another editor', description: 'Keep me', beats: 256, custom: { cue: 4 } };
    expect(songInfoOperations(data, { title: ' New title ' }, { title: 'Old title' })).toEqual([
      { op: 'document.data', data: { ...data, title: 'New title' } },
    ]);
    expect(data.title).toBe('Old title');
  });

  it('detects stale edits without blocking concurrent changes to unrelated fields', () => {
    expect(() => songInfoOperations({ title: 'Renamed elsewhere' }, { title: 'Draft' }, { title: 'Old title' })).toThrow('changed elsewhere');
    expect(songInfoOperations({ title: 'Renamed elsewhere', description: 'Old' }, { description: 'New' }, { title: 'Old title', description: 'Old' })).toEqual([
      { op: 'document.data', data: { title: 'Renamed elsewhere', description: 'New' } },
    ]);
    expect(() => songInfoOperations({ title: 'Renamed elsewhere' }, { title: 'Old title' }, { title: 'Old title' })).toThrow('changed elsewhere');
  });

  it('clears optional fields, preserves line breaks and skips no-op writes', () => {
    expect(songInfoOperations({ title: 'Song', artist: 'Artist', beats: 16 }, { artist: '  ', description: ' One\nTwo ' })).toEqual([
      { op: 'document.data', data: { title: 'Song', description: 'One\nTwo', beats: 16 } },
    ]);
    expect(songInfoOperations({}, { title: '' }, { title: '' })).toEqual([]);
    expect(songInfoOperations({ title: 'Song' }, { title: 'Song' })).toEqual([]);
  });

  it('accepts older documents and rejects invalid or oversized edits', () => {
    expect(readSongInfo({ title: 10, artist: null, unknown: 'keep' })).toEqual({ title: '', artist: '', description: '' });
    expect(() => songInfoOperations({}, { title: 'x'.repeat(201) })).toThrow('200 characters');
    expect(() => songInfoOperations({}, { description: 'x'.repeat(4001) })).toThrow('4000 characters');
    expect(() => songInfoOperations({}, { artist: 7 } as never)).toThrow('must be text');
  });
});
