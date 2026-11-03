import { expect, test } from 'vitest';
import { parseFunctions } from './dwarf.ts';

// Parts of avr-objdump's listings for a sketch with blink(int times) { for (int i …) } and a helper in the core.
const INFO = `
 <1><61d>: Abbrev Number: 2 (DW_TAG_base_type)
    <61e>   DW_AT_byte_size   : 4
    <61f>   DW_AT_encoding    : 4	(float)
    <620>   DW_AT_name        : (indirect string, offset: 0x27b): float
 <1><624>: Abbrev Number: 3 (DW_TAG_base_type)
    <625>   DW_AT_byte_size   : 2
    <626>   DW_AT_encoding    : 5	(signed)
    <627>   DW_AT_name        : int
 <1><62b>: Abbrev Number: 4 (DW_TAG_typedef)
    <62c>   DW_AT_name        : (indirect string, offset: 0x405): uint8_t
    <632>   DW_AT_type        : <0x636>
 <1><636>: Abbrev Number: 2 (DW_TAG_base_type)
    <637>   DW_AT_byte_size   : 1
    <638>   DW_AT_encoding    : 8	(unsigned char)
    <639>   DW_AT_name        : (indirect string, offset: 0x295): unsigned char
 <1><640>: Abbrev Number: 36 (DW_TAG_array_type)
    <641>   DW_AT_type        : <0x62b>
 <2><645>: Abbrev Number: 37 (DW_TAG_subrange_type)
    <646>   DW_AT_type        : <0x624>
    <64a>   DW_AT_upper_bound : 2
 <2><64b>: Abbrev Number: 0
 <1><650>: Abbrev Number: 22 (DW_TAG_subprogram)
    <651>   DW_AT_name        : (indirect string, offset: 0x1b0): turnOffPWM
    <655>   DW_AT_low_pc      : 0x100
    <659>   DW_AT_high_pc     : 0x140
 <2><65d>: Abbrev Number: 30 (DW_TAG_formal_parameter)
    <65e>   DW_AT_name        : timer
    <662>   DW_AT_type        : <0x636>
 <2><666>: Abbrev Number: 0
 <1><a60>: Abbrev Number: 22 (DW_TAG_subprogram)
    <a61>   DW_AT_name        : (indirect string, offset: 0x2d4): blink
    <a65>   DW_AT_decl_file   : 4
    <a66>   DW_AT_decl_line   : 5
    <a67>   DW_AT_low_pc      : 0x2fa
    <a6b>   DW_AT_high_pc     : 0x344
    <a6f>   DW_AT_frame_base  : 3 byte block: 92 20 2 	(DW_OP_bregx: 32 (r32) 2)
 <2><a78>: Abbrev Number: 30 (DW_TAG_formal_parameter)
    <a79>   DW_AT_name        : (indirect string, offset: 0x2ab): times
    <a7f>   DW_AT_type        : <0x624>
    <a83>   DW_AT_location    : 0x70a (location list)
 <2><a87>: Abbrev Number: 18 (DW_TAG_lexical_block)
    <a88>   DW_AT_low_pc      : 0x308
    <a8c>   DW_AT_high_pc     : 0x33a
 <3><a90>: Abbrev Number: 13 (DW_TAG_variable)
    <a91>   DW_AT_name        : i
    <a95>   DW_AT_type        : <0x624>
    <a99>   DW_AT_location    : 0x740 (location list)
 <3><a9d>: Abbrev Number: 31 (DW_TAG_GNU_call_site)
    <a9e>   DW_AT_low_pc      : 0x316
 <3><aa2>: Abbrev Number: 0
 <2><aa3>: Abbrev Number: 13 (DW_TAG_variable)
    <aa4>   DW_AT_name        : notes
    <aa8>   DW_AT_type        : <0x640>
    <aac>   DW_AT_location    : 2 byte block: 91 7d 	(DW_OP_fbreg: -3)
 <2><ab0>: Abbrev Number: 13 (DW_TAG_variable)
    <ab1>   DW_AT_name        : level
    <ab5>   DW_AT_type        : <0x61d>
 <2><ab9>: Abbrev Number: 0
`;

const LOC = `
Contents of the .debug_loc section:

    Offset   Begin    End      Expression
    0000070a 000002fa 00000306 (DW_OP_reg24 (r24); DW_OP_piece: 1; DW_OP_reg25 (r25); DW_OP_piece: 1)
    0000071a 00000306 00000344 (DW_OP_GNU_entry_value: (DW_OP_reg24 (r24)); DW_OP_stack_value)
    00000738 <End of list>
    00000740 00000304 00000308 (DW_OP_lit0; DW_OP_stack_value)
    0000074c 00000308 0000033e (DW_OP_reg28 (r28); DW_OP_piece: 1; DW_OP_reg29 (r29); DW_OP_piece: 1)
    0000075c <End of list>
`;

test('parseFunctions reads the sketch’s functions, their locals’ types and scopes, and where each is, in words', () => {
  // Only blink has the sketch's lines.
  const functions = parseFunctions(INFO, LOC, [{ address: 0x180, line: 6 }]);
  const int = { kind: 'int', size: 2, signed: true };
  const pieces = (low: number, high: number) => [
    { op: 'register', register: low },
    { op: 'piece', size: 1 },
    { op: 'register', register: high },
    { op: 'piece', size: 1 },
  ];
  expect(functions).toEqual([
    {
      name: 'blink',
      from: 0x17d,
      to: 0x1a2,
      frameBase: [{ from: 0x17d, to: 0x1a2, expression: [{ op: 'baseRegister', register: 32, offset: 2 }] }],
      locals: [
        // Where times is once its register is reused, only the value it had when blink started says: unknown here.
        { name: 'times', type: int, from: 0x17d, to: 0x1a2, locations: [{ from: 0x17d, to: 0x183, expression: pieces(24, 25) }] },
        {
          name: 'i',
          type: int,
          from: 0x184,
          to: 0x19d,
          locations: [
            { from: 0x182, to: 0x184, expression: [{ op: 'constant', value: 0 }, { op: 'stackValue' }] },
            { from: 0x184, to: 0x19f, expression: pieces(28, 29) },
          ],
        },
        {
          name: 'notes',
          type: { kind: 'array', of: { kind: 'int', size: 1, signed: false }, count: 3 },
          from: 0x17d,
          to: 0x1a2,
          locations: [{ from: 0x17d, to: 0x1a2, expression: [{ op: 'frameBase', offset: -3 }] }],
        },
        { name: 'level', type: { kind: 'float', size: 4 }, from: 0x17d, to: 0x1a2, locations: [] },
      ],
    },
  ]);
});
