import { describe, expect, it } from 'vitest';
import {
  SETTINGS_BACKUP_PREFERENCE_KEYS,
  collectSettingsBackup,
  parseSettingsBackup,
  settingsBackupGroups,
  settingsToRestore,
} from './settings-backup';
import {
  createNotesExportFileName,
  parseReadingNotesBackup,
  serializeReadingNotesBackup,
} from '../reader/notes-backup';

describe('settings backup', () => {
  it('whitelists user settings and leaves out secrets, identity state, caches, and transient state', () => {
    for (const key of [
      'lastOpenBook',
      'staleCredentialRefs',
      'pendingCleanupJournal',
      'serverIdentityBinding',
      'pendingServerIdentityGate',
      'dismissedReleaseVersion',
      'readerWordCounts:a',
      'apiKey',
    ]) {
      expect(SETTINGS_BACKUP_PREFERENCE_KEYS).not.toContain(key);
    }
    const collected = collectSettingsBackup(
      new Map([
        ['uiTheme', 'fennec'],
        ['uiMode', 'dark'],
        ['uiLocale', 'de'],
        ['libraryView', 'list'],
        ['librarySort', 'nonsense'],
        ['lastOpenBook', '{"serverId":"s","bookId":"b"}'],
        ['dictionarySettings', '{"onlineLookup":true,"manifestUrl":"https://dict.example/m.json"}'],
      ]),
    );
    expect(collected).toEqual({
      uiTheme: 'fennec',
      uiMode: 'dark',
      uiLocale: 'de',
      libraryView: 'list',
      dictionarySettings: '{"onlineLookup":true,"manifestUrl":"https://dict.example/m.json"}',
    });
  });

  it('validates and normalizes imported values strictly', () => {
    const parsed = parseSettingsBackup({
      uiTheme: 'not-a-theme',
      uiMode: 'light',
      uiLocale: 'system',
      appearance: '{"fontSize":200,"mode":"sepia","orientation":"sideways"}',
      libraryShelf: 'reading-list:12',
      libraryAuthor: 'Ursula K. Le Guin',
      libraryTag: 'bad\u0007tag',
      syncFurthest: 'yes',
      readingSpeed: '{"samples":[250, 99999]}',
      dictionarySettings: '{"onlineLookup":true,"manifestUrl":"javascript:alert(1)"}',
      appearanceExtra: 'x',
      libraryView: 42,
    })!;
    expect(parsed.skipped.sort()).toEqual(
      [
        'appearanceExtra',
        'dictionarySettings',
        'libraryTag',
        'libraryView',
        'syncFurthest',
        'uiTheme',
      ].sort(),
    );
    expect(JSON.parse(parsed.settings.appearance!)).toMatchObject({
      mode: 'sepia',
      fontSize: 34,
      orientation: 'auto',
    });
    expect(JSON.parse(parsed.settings.readingSpeed!).samples).toEqual([250]);
    expect(parsed.settings.libraryShelf).toBe('reading-list:12');
    expect(() => parseSettingsBackup([1, 2])).toThrow();
    expect(parseSettingsBackup(undefined)).toBeNull();
  });

  it('groups settings for the preview and keeps catalog filters to the same server', () => {
    const settings = {
      uiMode: 'dark',
      libraryShelf: 'library:2',
      readingSpeed: '{"v":1,"samples":[]}',
    };
    expect(settingsBackupGroups(settings)).toEqual(['theme', 'libraryServer', 'readingSpeed']);
    expect([...settingsToRestore(settings, { sameServer: false }).keys()]).toEqual([
      'uiMode',
      'readingSpeed',
    ]);
    expect([...settingsToRestore(settings, { sameServer: true }).keys()]).toEqual([
      'uiMode',
      'libraryShelf',
      'readingSpeed',
    ]);
  });

  it('names the JSON backup turnleaf-backup-<date> and keeps Markdown a notes export', () => {
    const now = new Date('2026-12-12T08:00:00.000Z');
    expect(createNotesExportFileName('json', now)).toBe('turnleaf-backup-2026-12-12.json');
    expect(createNotesExportFileName('md', now)).toBe('turnleaf-reading-notes-2026-12-12.md');
  });

  it('round trips settings in v5 backups and still reads older files', () => {
    const fingerprint = 'a'.repeat(64);
    const v5 = serializeReadingNotesBackup([], fingerprint, '2026-12-12T00:00:00.000Z', {
      uiMode: 'light',
    });
    expect(parseReadingNotesBackup(v5)).toMatchObject({
      version: 5,
      settings: { uiMode: 'light' },
    });

    const v4 = JSON.stringify({
      format: 'turnleaf-reading-notes',
      version: 4,
      serverFingerprint: fingerprint,
      books: [],
      settings: { uiMode: 'light' },
    });
    expect(parseReadingNotesBackup(v4).settings).toBeUndefined();

    const badSettings = JSON.stringify({
      format: 'turnleaf-reading-notes',
      version: 5,
      serverFingerprint: fingerprint,
      books: [],
      settings: 'uiMode=light',
    });
    expect(() => parseReadingNotesBackup(badSettings)).toThrow(/settings/);
  });
});
