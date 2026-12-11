import { parseAppearance, serializeAppearance } from '../reader/appearance';
import { parseReadingSpeed, serializeReadingSpeed } from '../reader/reading-time';
import { isSkeletonTheme } from '../themes/themes';
import { isLocaleCode } from '../i18n/index.svelte';
import { READING_STATUS_FILTER_OPTIONS } from '../library/reading-status';

/**
 * User-chosen settings carried in the JSON backup next to reading notes.
 *
 * Only whitelisted preference keys are exported or restored, and every value
 * is validated and normalized on the way in. Credentials, server identity
 * state, device caches (word counts, covers), transient state (the book open
 * at shutdown), and downloaded dictionary data are never included.
 */
export type SettingsBackupGroup =
  | 'theme'
  | 'language'
  | 'appearance'
  | 'library'
  | 'libraryServer'
  | 'sync'
  | 'dictionary'
  | 'readingSpeed';

type Normalizer = (value: string) => string | null;

const MAX_SETTING_LENGTH = 16 * 1024;
const MAX_FILTER_LENGTH = 200;

function oneOf(values: readonly string[]): Normalizer {
  return (value) => (values.includes(value) ? value : null);
}

const booleanString = oneOf(['true', 'false']);

function filterText(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length > MAX_FILTER_LENGTH) return null;
  for (const char of trimmed) {
    if (char.charCodeAt(0) < 0x20) return null;
  }
  return trimmed;
}

function jsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function appearance(value: string): string | null {
  return jsonObject(value) ? serializeAppearance(parseAppearance(value)) : null;
}

function dictionarySettings(value: string): string | null {
  const raw = jsonObject(value);
  if (!raw) return null;
  const manifestUrl = typeof raw.manifestUrl === 'string' ? raw.manifestUrl.trim() : '';
  if (manifestUrl) {
    try {
      const url = new URL(manifestUrl);
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
        return null;
      }
    } catch {
      return null;
    }
  }
  if (manifestUrl.length > 2048) return null;
  return JSON.stringify({ onlineLookup: raw.onlineLookup === true, manifestUrl });
}

function readingSpeed(value: string): string | null {
  return jsonObject(value) ? serializeReadingSpeed(parseReadingSpeed(value)) : null;
}

interface SettingDefinition {
  group: SettingsBackupGroup;
  normalize: Normalizer;
}

export const SETTINGS_BACKUP_KEYS: Readonly<Record<string, SettingDefinition>> = {
  uiTheme: { group: 'theme', normalize: (value) => (isSkeletonTheme(value) ? value : null) },
  uiMode: { group: 'theme', normalize: oneOf(['light', 'dark']) },
  uiLocale: {
    group: 'language',
    normalize: (value) => (value === 'system' || isLocaleCode(value) ? value : null),
  },
  appearance: { group: 'appearance', normalize: appearance },
  libraryView: { group: 'library', normalize: oneOf(['grid', 'list']) },
  librarySort: {
    group: 'library',
    normalize: oneOf(['title', 'author', 'recent', 'added', 'size', 'sequence']),
  },
  libraryDownloadedOnly: { group: 'library', normalize: booleanString },
  libraryReadingStatus: { group: 'library', normalize: oneOf(READING_STATUS_FILTER_OPTIONS) },
  libraryHideCompleted: { group: 'library', normalize: booleanString },
  libraryShelf: {
    group: 'libraryServer',
    normalize: (value) =>
      value === 'all' ||
      value === 'want-to-read' ||
      /^(library|reading-list|collection):[1-9]\d{0,9}$/u.test(value)
        ? value
        : null,
  },
  libraryAuthor: { group: 'libraryServer', normalize: filterText },
  librarySeries: { group: 'libraryServer', normalize: filterText },
  libraryGenre: { group: 'libraryServer', normalize: filterText },
  libraryTag: { group: 'libraryServer', normalize: filterText },
  syncFurthest: { group: 'sync', normalize: booleanString },
  reopenLastBook: { group: 'sync', normalize: booleanString },
  dictionarySettings: { group: 'dictionary', normalize: dictionarySettings },
  readingSpeed: { group: 'readingSpeed', normalize: readingSpeed },
};

export const SETTINGS_BACKUP_PREFERENCE_KEYS = Object.keys(SETTINGS_BACKUP_KEYS);

/** Groups that point at one server's catalog; restored only into the same server. */
export const SERVER_SCOPED_SETTINGS_GROUPS: ReadonlySet<SettingsBackupGroup> = new Set([
  'libraryServer',
]);

export const SETTINGS_BACKUP_GROUP_ORDER: readonly SettingsBackupGroup[] = [
  'theme',
  'language',
  'appearance',
  'library',
  'libraryServer',
  'sync',
  'dictionary',
  'readingSpeed',
];

export type SettingsBackup = Record<string, string>;

function normalizeEntry(key: string, value: unknown): string | null {
  if (!Object.hasOwn(SETTINGS_BACKUP_KEYS, key)) return null;
  if (typeof value !== 'string' || value.length > MAX_SETTING_LENGTH) return null;
  return SETTINGS_BACKUP_KEYS[key]!.normalize(value);
}

/** Picks the exportable settings from stored preferences. */
export function collectSettingsBackup(preferences: ReadonlyMap<string, string>): SettingsBackup {
  const settings: SettingsBackup = {};
  for (const key of SETTINGS_BACKUP_PREFERENCE_KEYS) {
    const value = preferences.get(key);
    if (value === undefined) continue;
    const normalized = normalizeEntry(key, value);
    if (normalized !== null) settings[key] = normalized;
  }
  return settings;
}

export interface ParsedSettingsBackup {
  settings: SettingsBackup;
  /** Keys present in the file that were unknown or invalid and will not be restored. */
  skipped: string[];
}

/** Strictly validates a backup's `settings` object: known keys with valid values only. */
export function parseSettingsBackup(value: unknown): ParsedSettingsBackup | null {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('invalid-settings');
  }
  const settings: SettingsBackup = {};
  const skipped: string[] = [];
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 200) throw new Error('invalid-settings');
  for (const [key, raw] of entries) {
    const normalized = normalizeEntry(key, raw);
    if (normalized === null) skipped.push(key.slice(0, 64));
    else settings[key] = normalized;
  }
  return { settings, skipped };
}

export function settingsBackupGroups(settings: SettingsBackup): SettingsBackupGroup[] {
  const present = new Set(
    Object.keys(settings)
      .map((key) => SETTINGS_BACKUP_KEYS[key]?.group)
      .filter((group): group is SettingsBackupGroup => group !== undefined),
  );
  return SETTINGS_BACKUP_GROUP_ORDER.filter((group) => present.has(group));
}

/** The settings to write, optionally leaving out server-scoped catalog filters. */
export function settingsToRestore(
  settings: SettingsBackup,
  options: { sameServer: boolean },
): Map<string, string> {
  const restore = new Map<string, string>();
  for (const [key, value] of Object.entries(settings)) {
    const definition = SETTINGS_BACKUP_KEYS[key];
    if (!definition) continue;
    if (!options.sameServer && SERVER_SCOPED_SETTINGS_GROUPS.has(definition.group)) continue;
    const normalized = definition.normalize(value);
    if (normalized !== null) restore.set(key, normalized);
  }
  return restore;
}
