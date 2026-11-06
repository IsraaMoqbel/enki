import { expect, test } from 'vitest';
import { LIBRARIES, librariesFor } from './libraries';

// Roadmap week 49. server/dockerfile.test.ts checks the compile server installs them.

test('each library has a name of its own and a header to include', () => {
  expect(new Set(LIBRARIES.map((library) => library.name)).size).toBe(LIBRARIES.length);
  for (const library of LIBRARIES) expect(library.includes.length, library.name).toBeGreaterThan(0);
});

test('Keyboard and Mouse are for the Leonardo, the one board here with USB of its own', () => {
  expect(librariesFor('uno').map((library) => library.name)).not.toContain('Keyboard');
  expect(librariesFor('leonardo').map((library) => library.name)).toEqual(expect.arrayContaining(['Keyboard', 'Mouse']));
});
