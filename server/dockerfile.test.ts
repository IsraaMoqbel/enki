import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { installed } from '../shared/libraries.ts';

// Roadmap week 49.
test('the compile server installs the libraries the app lists, at their versions', () => {
  const dockerfile = readFileSync(new URL('Dockerfile', import.meta.url), 'utf8');
  const listed = /^ARG LIBRARIES="([^"]*)"$/m.exec(dockerfile)?.[1].split('|');
  expect(listed).toEqual(installed());
});
