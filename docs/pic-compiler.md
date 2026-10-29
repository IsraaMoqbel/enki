# Which C compiler for PIC programs

Researched 2026-10-29 for roadmap week 13 (the PIC compile server). Most of it comes from web pages and documents. Later the same day the XC8 v4.00 Linux archive was downloaded **only to read its licence agreement** (section 1); nothing from it was installed or run, and the agreement was not accepted. Source links are in [Sources](#sources); `[S1]` etc. point to them.

## Decision (week 13)

Enki's compile server uses **SDCC** for PIC programs, without its non-free PIC files and without gputils' Microchip-marked header and linker script files; Enki writes its own register header, equates and linker script from the datasheet (`server/pic`, decision 14 in the roadmap). XC8 stays the better compiler if Microchip agrees to hosting; the questions for them are in section 1.

## Short answer

- **Use Microchip's MPLAB XC8 v4.00 or later**, as the roadmap planned. Since July 2026 it needs no licence key and has no licence checks [S1][S2][S3].
- **The licence agreement does not clearly allow a hosted compile server.** I read it (section 1). No clause allows or forbids compiling other people's code on a server; the permission it gives is written for compiling your own products for Microchip chips. Publishing an image that contains XC8 is not allowed (§6, §7). Whether output that only runs on a simulator counts is unclear.
- **Until Microchip says yes in writing:** do not open an XC8 compile server to the public, do not publish an image with XC8 in it, and keep XC8 timing and size numbers out of the repo (§8). A developer who builds locally downloads XC8 and accepts the agreement for themselves.
- **This is my reading of the agreement, not legal advice.** Emailing Microchip is still worthwhile for everything marked unclear (questions at the end of section 1).
- **XC8 has no ARM64 Linux build.** The PIC compile server must be a separate `linux/amd64` image. That is fine on an x86-64 host and needs emulation on Apple Silicon.
- **Fallback if Microchip says no: SDCC (PIC14 port) plus gputils.** It is free software and lists both chips, but it is immature, officially unmaintained, and its PIC headers have their own licence problem.

## 1. XC8 licence

### What changed (and why the roadmap risk is now different)

| Date | Change | Source |
|---|---|---|
| Feb 2025 | Microchip merged its PRO licences into one unified licence | [S4] revision history |
| May 2026 | Installation guide revision S: all licences and licence checks removed | [S4] |
| 8 Jul 2026 | Microchip: all XC compiler licences are "free of charge", including all optimizations and unlimited installs | [S1] |
| Jul 2026 | XC8 v4.00 released; it needs no key or licence for optimizations | [S2] |

Details (paraphrased; each source names the page or section to check):

- v4.00 removed the licence-validity checks and the licence prompts in the installer, so full optimization needs no purchase (release note XC8-3749) [S3].
- The XC8 page says v4.00 and later need no key or licence to get the advanced optimizations [S2].
- Before this, the compiler already ran without a licence; only optimization was reduced [S5, section 2.3 "Hosts and Licenses"].

### What the agreement says

**Removing the licence *check* is not the same as the licence *agreement* allowing hosting.** The agreement still ships with the compiler and is the document that decides. The installer shows it and stops if you decline [S4, section 1.1.3]. The archive carries it as a file. Its text is not on Microchip's site, so this section comes from the file itself.

The text I read (29 Oct 2026):

- **Archive:** `https://ww1.microchip.com/downloads/aemDocuments/documents/DEV/ProductDocuments/SoftwareTools/xc8-v4.00-full-install-linux-x64.tar.xz`, linked from the XC8 page [S2]. 97,795,808 bytes; the server dates it 7 Jul 2026.
- **Archive SHA-256:** `a24104a8f1fa3dcd2e18d8e42c08485a6c26d5789960ed8bcc7e6bdc2c6b46c6`
- **Agreement file:** `xc8-v4.00/docs/MPLAB_XC8_C_Compiler_License.rtf` (SHA-256 `58d6cb2e06df589506d42467f791ad0c044fd2a556a71d3fa05b734cd71521da`). `xc8-v4.00/docs/license.txt` holds the same text in plain form (SHA-256 `e7892c16af9706ee096676f724be052f3fff3ccc3446ac8089c97730db1f15fb`).
- **Title:** "Non-Exclusive Software License Agreement for MPLAB XC8 C Compiler". It has an unnumbered opening paragraph and sections 1–13.
- **Version or date:** none printed. The only date is "Copyright (c) 2026 Microchip Technology Inc." The files inside the archive are dated 15 Jun 2026, v4.00's build date [S16].
- **Not copied into this repo.** The text is copyrighted, so this page paraphrases it. `§` numbers below are the agreement's section numbers; "preamble" is the opening paragraph.
- **Not accepted.** The preamble says the agreement is accepted by clicking "I accept" and going on with the download or install, and that anyone who does not accept should not download or install. The archive link showed no prompt (see question 4). The files were read, nothing was installed or run, and the downloaded copies were deleted.

Answers to the five open questions:

| # | Question | Answer | Where | What it says |
|---|---|---|---|---|
| 1 | May XC8 run on a server that compiles other people's code? | **Silent / unclear.** Not shown to be allowed. | Preamble, §1, §2(a)(b), §6(a)(b) | Installing "on Licensee's server" is allowed (§2a), but the wording ties it to a purchased licence and activation key, which v4.00 no longer has. Use is allowed only "in connection with" the licensee's own products that use or contain Microchip 8-bit chips (§2b, §1). The grant is non-transferable, and §6(a) bans unauthorised use, disclosure and distribution. No clause mentions hosted use, online services or other people using the compiler through the licensee. |
| 2 | Is output that only runs on a simulator covered? | **Unclear; leans toward needing a Microchip chip as the target.** | §1(a)(b), §2(b), §6(b) | Use is limited to Microchip 8-bit microcontrollers ("Microchip Products") and to products that use or contain them. §6(b) bans use "except in conjunction with Microchip Products". Simulators and emulators are not mentioned. XC8 compiles for real Microchip chips and Enki simulates one, so it reads either way. |
| 3a | May XC8 be downloaded during our image build? | **Silent.** Lowest-risk option, since nothing is redistributed. | Preamble, §2(a) | Nothing says how the software must be obtained or forbids a script doing it. Installing on a server is allowed (§2a). Who accepts the agreement in an automated build is question 4. |
| 3b | May we publish a built image that contains XC8? | **No.** | §2, §6(a), §7 | The grant is non-transferable and has no right to copy or pass on the compiler. §6(a) bans distributing or disclosing it without permission. §7 makes it Microchip's confidential information. Only the open-source parts follow their own licences (§4). |
| 3c | May we point people to our Dockerfile, so each builds their own image? | **Silent, and the better fit.** | §2, §6(a) | We would distribute no copy; each builder downloads from Microchip. Each builder is then the licensee, with the same open questions. |
| 4 | May an unattended install accept the agreement? | **Silent.** | Preamble | Acceptance is described as a person clicking "I accept" and continuing. Scripts, automated builds and accepting for someone else are not mentioned. A build that downloads XC8 would leave the acceptance to whoever runs it, with no one clicking. Whether that binds them is a legal question I can't answer. |
| 5 | Will free use stay for future versions? | **No promise.** | Preamble, §2(a), §10, §13 | "Software" includes updates, so a new version comes with its own agreement. Nothing fixes the terms or promises that use stays free; the free-of-charge policy is in Microchip's notice [S1], not in this agreement. The text still talks about purchased licences, activation keys and demo versions (§2a, §10), so it does not look rewritten for the key-free v4.00 (my reading). A pinned version keeps its own text. |

Other clauses that matter for Enki:

| Topic | Where | What it means for Enki |
|---|---|---|
| Benchmark results are confidential | §8 | Internal benchmarking is allowed, but results about performance, efficacy, reliability or quality must be kept confidential and not shared with third parties without Microchip's written permission. Keep compile times, memory use, code sizes and XC8-vs-SDCC comparisons from the spikes out of the public repo, docs and posts. |
| Compiler output | §2, last paragraph | The licensee may not embed any part of the Software "or other output" in its own programs, apart from object-library code in its products. It is aimed at the compiler itself, but read literally it also touches XC8-built HEX files. Compiling for the user on demand fits better than committing XC8-built HEX files or shipping them as examples in the app. |
| No reverse engineering | §6(c) | Do not disassemble or decompile the compiler. Looking at the code XC8 *produces* (`pic-objdump` on our own output) is not that, in my reading. |
| Confidentiality | §7 | The Software and its documentation are Microchip's confidential information, and the licensee must bind its staff in writing. Matters for contributors and for any shared image or mirror. |
| Ends without notice | §10 | The agreement ends at once if any term is broken. Then all use stops and all copies are destroyed. Keep the server easy to switch off and the SDCC fallback ready. |
| Changes need a signature | §13 | The terms change only by a written agreement signed by an authorized Microchip representative. A casual email may not count, so ask for a signed letter or addendum. |
| Open-source parts | §4 | Parts under open-source licences follow those licences instead. The archive carries LLVM, musl and OpenSSL licence texts [S16], and the release notes say the Clang/LLVM parts are under the LLVM licence [S3]. No list says which files are open source. I assume the PIC code generator is Microchip's own and governed by the agreement (my reading). |
| Other terms | §6, §12, §13 | The licensee covers Microchip's costs for claims from its products or from breaking the agreement. Microchip's liability is capped at $1,000 or what was paid, whichever is more. Arizona law and courts. The licensee must follow US export rules; a compile service returns HEX files, not the compiler, so I expect little impact. |

Older Microchip pages said a network licence could not run on virtual machines and that workstation licences covered one user on up to three computers [S6][S7]. Those belong to the paid-licence model, and nothing like them appears in this agreement.

Microchip's older device headers carried a "genuine Microchip chips only" rule (SDCC's manual describes it) [S9]. XC8's headers now carry a BSD-style notice [S10], and Microchip's PIC16 device pack is Apache-2.0 [S8]. That helps the headers but not the compiler's own agreement.

### Questions to send Microchip

Microchip lists `SW.Licensing@microchip.com` for questions about the unified licence [S1]. Ask:

1. Enki is a free web app where students build flowcharts. We run XC8 v4.00 on our own server to compile their code and return only the HEX file. Is that allowed under the XC8 licence agreement (§2, §6)? Is it still allowed if we charge for Enki later?
2. We run the resulting HEX on a software simulator, not a real PIC. §1 and §6(b) tie use to Microchip 8-bit microcontrollers. Does the agreement require the output to run on real Microchip devices?
3. May the compiler be downloaded from Microchip's site while a Docker image is built (by us, or by anyone running our open-source build)? May we publish a built image that contains it? If not, may we point people to our Dockerfile?
4. The agreement is accepted by clicking "I accept", but the `.tar.xz` downloads with no prompt. How should an automated build, ours or one run from our open-source Dockerfile, accept it?
5. Will free, licence-free use stay in place for future versions? (It changed twice in 17 months.)
6. §8 makes benchmark results confidential. May we publish compile-time, memory and code-size numbers, including comparisons with other compilers?
7. §2 limits embedding the Software's output in our own programs. May we ship HEX files built by XC8 inside Enki (examples, test fixtures)?

Ask for the answer as a signed letter or addendum (§13), and keep it in the repo's docs.

## 2. XC8 practicalities

| Topic | Finding |
|---|---|
| Current version | **4.00**, built 15 Jun 2026, download dated 8 Jul 2026 [S2][S3]. Clang/LLVM 19.1.7 based; driver is `xc8-cc` [S3]. |
| Linux x86-64 | Yes: `.run` installer (92.9 MB) and `.tar.xz` archive (97.8 MB), sizes from HTTP headers [S2]. Release notes list Ubuntu 20.04 and Fedora 34 as supported [S3]. |
| Linux ARM64 | **No.** The downloads page lists only Windows, macOS and Linux x64 [S2]; the release notes name no ARM64 host [S3]. |
| Apple Silicon | Build the PIC image as `linux/amd64`. Docker Desktop has a setting to use Rosetta for amd64 containers on Apple Silicon (off by default; needs Apple's Virtualization framework) [S13]. Speed and stability, with or without it, are untested; measure. |
| Unattended install | Not documented for Linux by Microchip. Third parties use `--mode unattended --unattendedmodeui none --installdir <dir>` on v2.32 (Linux Docker image) and v3.00 (Windows) [S14]. The v2.32 image also passed `--LicenseType FreeMode --netservername localhost`; v4.00 removed licence prompts [S3], so those two probably are gone. **Confirm by trying.** |
| Archive instead of installer | v4.00 ships `.tar.xz` images made for Microchip's IDEs; Microchip still recommends the installer for other uses [S3]. An archive has no dialog: a plain `curl` download of it showed no agreement, and the agreement is only a file in `docs/` [S16]. The agreement itself says acceptance means clicking "I accept" and continuing, so who has accepted what is unclear (question 4). That makes the licence question more important, not less. |
| Licence acceptance | Interactive in the installer [S4]; the agreement's opening paragraph says the same. See question 4 above. |
| Needs device packs | **Yes, since v3.10.** Device headers are no longer in the compiler; pass a pack with `-mdfp=` [S3][S5 4.6.1.7]. Download from `packs.download.microchip.com` [S8]. |
| Pack for our chips | `Microchip.PIC16Fxxx_DFP` v1.9.176 (9 Sep 2026), 5.7 MB. Its index file lists **PIC16F877A and PIC16F84A** [S8]. Apache-2.0 since v1.8.167 [S8]. |
| Optimization | In v4.00 `-O2`, `-O3` and `-Os` are all available without a licence [S3]. (Microchip's guide still says `-O3`/`-Os` need a licence, but it describes the old model [S5].) Enough for teaching: flowchart programs are small. We run debug builds (volatile variables, block reports) anyway, so tight code is not the goal. The 877A has 8K words of flash, so measure real flowchart output. |
| Output files | By default an ELF (with DWARF) **and** an Intel HEX [S5 4.4.1]. `-Wl,-Map=file.map` adds a map file; `-Wa,-a=file.lst` adds a listing [S5 4.4.2]. |
| Variable addresses | The map file has a **Symbol Table** of global symbols with their values, without saying whether each is code or data [S5 7.3.2.6]. Only objects with static storage appear [S5]; flowchart variables are `volatile` globals, so they qualify. `pic-objdump` (based on llvm-objdump) is shipped; no `pic-nm` is listed [S3]. Plan to parse the map file in server code, as `avr-nm` is used for AVR. |
| PIC16F877A / F84A | Microchip says the compiler supports every 8-bit PIC available when it was released [S3]; both chips are in the pack above [S8]. Mid-range chips have no 64-bit integers [S3]. |
| Language | Freestanding C99 via Clang [S5]. Pragmas and config-bit syntax differ from Arduino C++; week 14's code generator targets this dialect. |

## 3. Alternatives

| | **XC8 4.00** | **SDCC 4.6.0 (PIC14 port)** | **gputils 1.5.2** | **Others** |
|---|---|---|---|---|
| What it is | Microchip's C compiler | Open-source C compiler with a PIC14 back end | Open-source assembler, linker, librarian | CC5X, mikroC PRO, HI-TECH PICC Lite |
| Licence | Proprietary agreement, read (section 1). No licence key [S1][S2] | Compiler GPLv2; generated code is unlicensed, so closed use is fine [S9] | GPL-2.0-or-later [S11] | Commercial; free editions are size-limited |
| Hosting on a server | **Unclear** (section 1) | Allowed by the GPL | Allowed by the GPL | Not researched in depth |
| Linux x86-64 / ARM64 | x64 only | SourceForge has amd64 builds only; no arm64 folder [S9]. Debian packages 4.5.0 for arm64 and amd64 [S12]; or build from source | Source release; Debian packages it [S11] | n/a |
| Latest release | 4.00 (Jul 2026) | 4.6.0 (22 Jun 2026) [S9] | 1.5.2 (30 Jan 2022) [S11] | n/a |
| Maturity | Vendor product | Manual calls the port immature and incomplete, but usable for simple code; its regression suite fails; the manual says PIC support is not maintained [S9] | Stable, slow-moving (last release 2022) | n/a |
| PIC16F877A / F84A | Yes (pack) | Both in the PIC14 device list [S9] | Ships `.inc` headers for PIC devices [S10] | n/a |
| C support limits | Freestanding C99; `long long` is 32 bits on mid-range [S3] | No `printf`-style varargs, no 64-bit ints, no structs passed by value [S9] | Not a C compiler | n/a |
| Output | ELF + HEX + map + list | HEX and map via `gplink -m` [S9]; ELF/DWARF not checked | Not checked | n/a |
| Needs non-free parts? | Pack is Apache-2.0 | **Yes.** PIC device headers and libraries sit in a separate non-free folder, enabled by `--use-non-free`; the manual warns that code built with them is not GPL-compatible [S9] | `.inc` headers carry a Microchip all-rights-reserved copyright line; licence unclear, bug open [S11] | n/a |
| Fit for Enki | Best technically; hosting needs Microchip's written OK | Workable only for a restricted C subset; needs a second code generator dialect | Good for assembling the simulator's hand-written test programs (weeks 9–10). Not a C compiler | Free editions are size-limited; poor fit |

Notes on the table:

- **SDCC's PIC headers.** Microchip once required its headers to say they may be used only with genuine Microchip chips; SDCC keeps them apart for that reason [S9]. Enki runs PIC programs on a *simulated* chip, so this could matter more here than for most users (XC8's own agreement has a similar Microchip-chips-only limit, §6(b); see section 1). A tracker thread argues the restriction is gone and proposes using XC8's headers instead; it is open and unconfirmed [S10]. Debian's `sdcc` package version ends in `+dfsg`; I could not confirm whether it includes the PIC headers, so test it before relying on it [S12].
- **gputils headers.** Bug #317, opened June 2021 about the unclear licence of the `.inc` header files, is still open [S11].
- **Other compilers**, from old forum and comparison pages that I did not check against vendor sites [S15]: CC5X's free edition is limited to 1024 instructions per C module; mikroC PRO's free demo is limited to 2K of flash; PICC Lite (the predecessor of XC8) was limited to 2K of code. Their hosting terms were not checked.
- I did not look for a GCC or LLVM back end for classic PIC16.

## 4. Recommendation

**Use XC8 v4.00+ with `Microchip.PIC16Fxxx_DFP`, after Microchip confirms hosted use in writing.** The agreement neither allows nor forbids hosting (section 1), and "unclear" is not a yes. XC8 is still the only option that is mature, covers both chips, produces ELF/HEX/map files, and supports the full C the generated code will use. SDCC would force a restricted C subset and a second code generator dialect, and has no maintainer for the PIC port.

How to build it:

- **A separate image** for PIC (`linux/amd64`), next to the arduino-cli image. AVR keeps its native ARM64 build. The existing Dockerfile maps `TARGETARCH` and refuses other architectures; the PIC image would do the same, allowing only `amd64`.
- **Download at build time**, pinned by SHA-256 for both the compiler archive and the pack, like ATTinyCore in `server/Dockerfile`. The archive's SHA-256 is recorded in section 1 (`a24104a8…`); the pack's is not yet, because that needs a download.
- **Make the build opt-in.** The agreement is accepted by a person clicking (preamble), and an unattended script has no one to click. Have the build stop unless the builder passes a flag saying they have read and accept Microchip's agreement, and link to where to find it. Then Enki never accepts on anyone's behalf (question 4).
- **Never publish an image that contains XC8** (§6, §7): no public registry and no shared copies. Anyone who wants it runs `npm run server` and downloads XC8 themselves.
- **Keep XC8 output and measurements out of the repo** until Microchip answers: no XC8-built HEX files as examples or fixtures (§2), no timing, memory or size numbers (§8). Simulator tests can use HEX from gputils or hand-written assembly.
- Same hardening as the AVR server (no secrets in the container, rate limiting, read-only file system). The compiler runs on code from users.

### Risks

| Risk | Likelihood | Effect | Mitigation |
|---|---|---|---|
| Microchip says hosting or simulator-only use is not covered | Open: the text neither allows nor forbids it | No XC8 server | Ask now, in writing (§13); do the SDCC spike (below) while waiting |
| Publishing an XC8 image or XC8-built files, or benchmark numbers, breaks §6, §7, §2 or §8 | Low if the rules in section 4 are followed | Agreement ends at once, all copies must go (§10) | Opt-in build, no public image, no XC8 numbers or HEX files in the repo |
| Microchip changes the terms again | Medium (they changed twice in 17 months) | Pinned version still works; later ones might not | Pin version and SHA-256; record the agreement file's name and SHA-256 (section 1) and keep a private copy of the file, not the text in the repo |
| Old versions disappear from Microchip's servers | Low–medium | Build breaks | Microchip keeps a downloads archive page [S2]; record the URL; the agreement says nothing about backups, so ask in question 3 whether we may keep a private copy |
| Emulated amd64 is slow or crashes on Apple Silicon | Medium | Slow local builds | Use Rosetta in Docker Desktop [S13]; the production host should be x86-64 |
| Map-file format changes between versions | Low | Watch breaks | Pin the version; add a test that checks a known variable's address |
| Unattended install flags differ from v2.32/v3.00 | Medium | Wasted time | Try in a spike (below) |

## 5. Confirm before week 13

In order, smallest first:

1. ✅ **Read the agreement.** Done 29 Oct 2026 from the v4.00 archive (section 1). Result: no clear yes. Hosting and simulator-only use are unclear, publishing an image is a no, and the rest is silent.
2. **Email Microchip** the seven questions in section 1 and ask for a signed answer (§13). Send it this week; replies can take weeks. Everything marked unclear stays unclear until they answer.
3. **Spike the build** in a `linux/amd64` container, about half a day. Whoever runs it must accept the agreement first (the installer asks; the archive has no prompt), so that is Israa's decision, not something to do silently. Keep the numbers private (§8):
   - Unattended install works with the v4.00 flags, and installed size.
   - `xc8-cc -mcpu=16F877A -mdfp=<pack>/xc8 -O2 main.c -Wl,-Map=main.map` makes `.hex`, `.elf` and `.map`, and the map shows a volatile global's address.
   - Compile time and memory use, on Rosetta and on a native x86-64 host.
4. **Check the HEX against the simulator** (week 10's MPLAB X comparison also covers compiler output).
5. **SDCC spike**, about half a day, while waiting for Microchip: compile a small blink for the 877A with `sdcc -mpic14 -p16f877a --use-non-free`, link with gputils, and run it in the simulator. The agreement gave no clear yes, so this shows what the fallback would cost before we need it.
6. **Record** Microchip's reply and the pack's SHA-256 in the repo. The archive's SHA-256 and the agreement file's name and SHA-256 are already in section 1; do not paste the agreement text, which is copyrighted.

## Sources

Microchip

- [S1] Unified License for MPLAB XC Compilers (8 Jul 2026 notice; licensing contact): https://www.microchip.com/en-us/tools-resources/develop/mplab-xc-compilers/licenses/pro-license-update
- [S2] MPLAB XC8 Compiler page (v4.00, downloads, no key or licence needed): https://www.microchip.com/en-us/tools-resources/develop/mplab-xc-compilers/xc8
- [S3] XC8 v4.00 release notes for PIC (licensing removal XC8-3749, tarballs XC8-3773, DFP offloading XC8-3631, components, system requirements): https://ww1.microchip.com/downloads/aemDocuments/documents/DEV/ProductDocuments/UserGuides/xc8-v4.00-full-install-release-notes-PIC.pdf
- [S4] Installing MPLAB XC C Compilers, DS50002059S (installer steps, licence agreement screen, revision history): https://ww1.microchip.com/downloads/aemDocuments/documents/DEV/ProductDocuments/SupportingCollateral/Installing-and-Licensing-MPLAB-XC-C-Compilers-DS50002059.pdf
- [S5] MPLAB XC8 C Compiler User's Guide for PIC MCU, DS50002737K (sections 2.3, 4.4, 4.6.1.7, 7.3): https://ww1.microchip.com/downloads/aemDocuments/documents/DEV/ProductDocuments/UserGuides/MPLAB-XC8-C-Compiler-Users-Guide-for-PIC-DS50002737.pdf
- [S6] XC licences page (old licence types): https://www.microchip.com/en-us/tools-resources/develop/mplab-xc-compilers/licenses
- [S7] Old network server licence page (virtual-machine restriction): https://www.microchip.com/en-us/development-tool/sw006021-2n
- [S8] Microchip packs repository and the PIC16Fxxx_DFP index file (devices, Apache-2.0): https://packs.download.microchip.com/ and https://packs.download.microchip.com/Microchip.PIC16Fxxx_DFP.pdsc
- [S16] MPLAB XC8 v4.00 Linux x64 archive (97,795,808 bytes, SHA-256 `a24104a8f1fa3dcd2e18d8e42c08485a6c26d5789960ed8bcc7e6bdc2c6b46c6`). Files read: `xc8-v4.00/docs/MPLAB_XC8_C_Compiler_License.rtf` and `docs/license.txt` (the agreement), `docs/Readme_XC8_for_PIC.htm` (component licences, tarball note), `manifest`: https://ww1.microchip.com/downloads/aemDocuments/documents/DEV/ProductDocuments/SoftwareTools/xc8-v4.00-full-install-linux-x64.tar.xz

Alternatives

- [S9] SDCC home page, user manual (section 1.2 licences, 4.9 PIC14 port), Linux download folders: https://sdcc.sourceforge.net/ , https://sdcc.sourceforge.net/doc/sdccman.pdf , https://sourceforge.net/projects/sdcc/files/sdcc-linux-amd64/
- [S10] SDCC bug 3518, status of Microchip header licences (also mentions gputils' legacy headers): https://sourceforge.net/p/sdcc/bugs/3518/
- [S11] gputils: https://gputils.sourceforge.io/ , releases https://sourceforge.net/projects/gputils/files/gputils/ , licence (Debian copyright) https://sources.debian.org/src/gputils/1.5.2-2/debian/copyright/ , header-licence bug https://sourceforge.net/p/gputils/bugs/317/
- [S12] Debian `sdcc` package: https://packages.debian.org/sid/sdcc
- [S15] Free-edition limits of CC5X and mikroC, old comparison page: https://www.mikrocontroller.net/articles/PIC_C-Compilervergleich

Other

- [S13] Docker Desktop settings (Rosetta for amd64 on Apple Silicon): https://docs.docker.com/desktop/settings-and-maintenance/settings/
- [S14] Third-party unattended install examples: https://hub.docker.com/r/ashokmazumder/mplabx (XC8 v2.32 Docker image), https://wingetly.io/apps/microchip/mplabxc8-ccompiler (XC8 v3.00, Windows)

## How this was researched

- Read: Microchip pages and PDFs, SDCC's manual, project pages, Debian pages.
- Downloaded (documents only): XC8 PIC user's guide, XC8 release notes, installation guide, the pack index file, the SDCC manual.
- HTTP headers only (no download) for the `.run` installer and pack sizes.
- Licence agreement (29 Oct 2026): downloaded the `.tar.xz` archive with `curl` from the link the browser pane showed on the XC8 page, took its SHA-256, listed it, and extracted only the two licence files, the readme and the manifest into an empty scratch folder. Nothing was run. The `.run` installer was not needed, no Docker container was used, and the agreement was not accepted. The downloaded files were deleted afterwards.
- Not done: no installer, compiler or pack was run, so install flags, installed size and build speed are still untested. The pack was not downloaded.
- This is a reading of the agreement, not legal advice. Microchip's reply (section 5, step 2) is the authority for anything marked unclear.
- Microchip's pages block simple fetches; they were read in the browser pane. The archive link itself worked with `curl`.
