import type { BoardId } from '../../shared/compileApi';
import type { ProgramLanguage } from '../../shared/programFiles';

/**
 * What a new file of the user's own starts with. A header is included once however many files include it. A C or C++
 * file includes what the program itself gets without asking (Arduino's functions, or the chip's registers), and its
 * own header if there is one: tunes.h for tunes.cpp. A Python module starts empty.
 */
export function newFileText(name: string, language: ProgramLanguage, board: BoardId, others: readonly string[]): string {
  if (language === 'python') return '';
  if (name.endsWith('.h')) return language === 'arduino' ? '#pragma once\n\n#include <Arduino.h>\n\n' : '#pragma once\n\n';
  const header = `${name.slice(0, name.lastIndexOf('.'))}.h`;
  const own = others.includes(header) ? `#include "${header}"\n` : '';
  const needs = language === 'arduino' ? '#include <Arduino.h>\n' : `#include <${board}.h>  // the chip's registers\n`;
  return `${needs}${own}\n`;
}
