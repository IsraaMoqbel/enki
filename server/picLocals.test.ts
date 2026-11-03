import { expect, test } from 'vitest';
import { parsePicFunctions, sdccType } from './picLocals.ts';

// SDCC's PIC14 notes for int add(int a, int b) { int sum = a + b; long big = sum * 3L; return sum + (int)big; } on
// lines 5 to 9, with an array of main's, and what gplink's map and listing say of them.
const DUMP = `
Basic Block _entry (df:1 bb:0 lvl:0:1): loopDepth=0
sketch.c(l5:s1:k0:d0:s0:b4)\t _entry($2) :
sketch.c(l5:s2:k1:d0:s0:b4)\t\tproc _add [k1 lr0:0 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int function ( int fixed, int fixed) fixed}
sketch.c(l5:s3:k2:d0:s0:b4)\tiTemp0 [k2 lr3:5 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_a_10000_3}[r0x1045 r0x1046 ] = recv _add [k1 lr0:0 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int function ( int fixed, int fixed) fixed}
sketch.c(l5:s4:k3:d0:s0:b4)\tiTemp1 [k4 lr4:5 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_b_10000_3}[r0x1047 r0x1048 ] = recv _add [k1 lr0:0 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int function ( int fixed, int fixed) fixed}
sketch.c(l6:s5:k4:d0:s0:b4)\t\tiTemp2 [k6 lr5:9 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_sum_10000_4}[r0x1045 r0x1046 ] = iTemp0 [k2 lr3:5 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_a_10000_3}[r0x1045 r0x1046 ] + iTemp1 [k4 lr4:5 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_b_10000_3}[r0x1047 r0x1048 ]
sketch.c(l7:s6:k15:d0:s0:b4)\t\tsend 0x3 {int literal}{argreg = 1}
sketch.c(l7:s7:k16:d0:s0:b4)\t\tsend iTemp2 [k6 lr5:9 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_sum_10000_4}[r0x1045 r0x1046 ]{argreg = 1}
sketch.c(l8:s8:k17:d0:s0:b4)\t\tiTemp6 [k12 lr8:9 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int fixed}[r0x1047 r0x1048 ] = call __mulint [k16 lr0:0 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int function ( int fixed, int fixed) fixed}
sketch.c(l8:s9:k10:d0:s0:b4)\t\tiTemp8 [k14 lr9:10 so:0]{ ia0 a2p0 re0 rm0 nos0 ru1 dp0}{int fixed}[r0x1045 r0x1046 ] = iTemp2 [k6 lr5:9 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{int fixed}{ sir@ _add_sum_10000_4}[r0x1045 r0x1046 ] + iTemp6 [k12 lr8:9 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int fixed}[r0x1047 r0x1048 ]
sketch.c(l8:s10:k11:d0:s0:b4)\t\tret iTemp8 [k14 lr9:10 so:0]{ ia0 a2p0 re0 rm0 nos0 ru1 dp0}{int fixed}[r0x1045 r0x1046 ]
sketch.c(l9:s12:k13:d0:s0:b4)\t\teproc _add [k1 lr0:0 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{int function ( int fixed, int fixed) fixed}
sketch.c(l11:s3:k2:d0:s0:b7)\t\tiTemp0 [k3 lr3:29 so:0]{ ia0 a2p0 re0 rm1 nos0 ru0 dp0}{unsigned-char near* fixed}[remat] = &[_main_notes_10000_7 [k2 lr0:0 so:0]{ ia0 a2p0 re0 rm0 nos0 ru0 dp0}{unsigned-char [3] fixed} , 0x0 {const-unsigned-char literal}]
`;

const ASSEMBLY = `
\tMOVWF\tr0x1002\t;id=1,key=001,inCond:0,outCond:1,flow seq=001,rIdx=r0x1046
\tMOVF\tSTK00,W\t;id=2,key=002,inCond:0,outCond:10,flow seq=001
\tMOVWF\tr0x1003\t;id=3,key=003,inCond:10,outCond:1,flow seq=001,rIdx=r0x1045
\tMOVWF\tr0x1004\t;id=4,key=004,inCond:10,outCond:1,flow seq=001,rIdx=r0x1048
\tADDWF\tr0x1005,F\t;id=5,key=005,inCond:10,outCond:1,flow seq=001,rIdx=r0x1047
`;

const MAP = `
           S_sketch__main       code   0x000080    program   0x000020
            S_sketch__add       code   0x000100    program   0x000040
                    _count   0x00006e       data     extern sketch.asm
       _main_notes_10000_7   0x000032       data     static sketch.asm
                  r0x1002   0x0000b2       data     static sketch.asm
                  r0x1002   0x000044       data     static delay_ms.asm
                  r0x1003   0x0000b1       data     static sketch.asm
                  r0x1004   0x0000b4       data     static sketch.asm
                  r0x1005   0x0000b3       data     static sketch.asm
`;

const LINES = [
  { address: 0x82, line: 11 },
  { address: 0x100, line: 5 },
  { address: 0x108, line: 6 },
  { address: 0x110, line: 8 },
  { address: 0x11f, line: 9 },
];

test('parsePicFunctions reads where locals are, by the registers SDCC kept them in at each line, in words', () => {
  const int = { kind: 'int', size: 2, signed: true };
  const inRegisters = (low: number, high: number) => [
    { op: 'address', address: low },
    { op: 'piece', size: 1 },
    { op: 'address', address: high },
    { op: 'piece', size: 1 },
  ];
  const at = (address: number, expression: object[]) => ({ from: address, to: address + 1, expression });
  expect(parsePicFunctions(DUMP, ASSEMBLY, MAP, LINES, false)).toEqual([
    {
      name: 'main',
      from: 0x80,
      to: 0x90,
      frameBase: [],
      locals: [
        {
          name: 'notes',
          type: { kind: 'array', of: { kind: 'int', size: 1, signed: false }, count: 3 },
          from: 0x80,
          to: 0x90,
          locations: [{ from: 0x80, to: 0x90, expression: [{ op: 'address', address: 0x32 }] }],
        },
      ],
    },
    {
      name: 'add',
      from: 0x100,
      to: 0x120,
      frameBase: [],
      locals: [
        // The opening line receives a and b; line 6 uses them up, and sets sum in a's registers for line 8.
        { name: 'a', type: int, from: 0x100, to: 0x120, locations: [at(0x108, inRegisters(0xb1, 0xb2))] },
        { name: 'b', type: int, from: 0x100, to: 0x120, locations: [at(0x108, inRegisters(0xb3, 0xb4))] },
        { name: 'sum', type: int, from: 0x100, to: 0x120, locations: [at(0x110, inRegisters(0xb1, 0xb2))] },
      ],
    },
  ]);
});

test('a PIC18’s registers have the names SDCC’s notes give them', () => {
  const c = 'iTemp0 [k2 lr3:18 so:0]{ ia0 a2p0 re1 rm0 nos0 ru0 dp0}{char fixed}{ sir@ _main_c_10000_4}[r0x00 ]';
  const dump = `sketch.c(l4:s3:k2:d0:s0:b4)\t\t${c} := 0x61\nsketch.c(l5:s4:k3:d0:s0:b4)\t\t${c} = ${c} + 0x1`;
  const map = `           S_sketch__main       code   0x0006cc    program   0x00024a
                    r0x00   0x000000       data     static sketch.asm`;
  const lines = [
    { address: 0x6d0, line: 4 },
    { address: 0x6d4, line: 5 },
  ];
  const [main] = parsePicFunctions(dump, '', map, lines, true);
  expect(main.locals).toEqual([
    {
      name: 'c',
      type: { kind: 'char' },
      from: 0x6cc,
      to: 0x916,
      locations: [{ from: 0x6d4, to: 0x6d5, expression: [{ op: 'address', address: 0 }, { op: 'piece', size: 1 }] }],
    },
  ]);
});

test('SDCC’s types', () => {
  expect(sdccType('signed-char fixed')).toEqual({ kind: 'int', size: 1, signed: true });
  expect(sdccType('unsigned-long-int fixed')).toEqual({ kind: 'int', size: 4, signed: false });
  expect(sdccType('_Bool fixed')).toEqual({ kind: 'bool' });
  expect(sdccType('float fixed')).toEqual({ kind: 'float', size: 4 });
  expect(sdccType('int [2] [3] fixed')).toEqual({
    kind: 'array',
    of: { kind: 'array', of: { kind: 'int', size: 2, signed: true }, count: 3 },
    count: 2,
  });
  expect(sdccType('char [4] fixed')).toEqual({ kind: 'array', of: { kind: 'char' }, count: 4 });
  expect(sdccType('int generic* fixed')).toEqual({ kind: 'other', name: 'pointer' });
  expect(sdccType('struct pt fixed')).toEqual({ kind: 'other', name: 'struct pt' });
});
