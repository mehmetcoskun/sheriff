import { join } from 'node:path';

// Profiles and prettier settings ship at the package root, two folders above this file.
export const SHERIFF_ROOT = join(import.meta.dirname, '..', '..');
