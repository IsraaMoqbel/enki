# Which C compiler for PIC programs

Researched 2026-10-29 for roadmap week 13 (the PIC compile server). Everything here comes from web pages and documents; no installer or compiler was downloaded or run. Source links are in [Sources](#sources); `[S1]` etc. point to them.

## Short answer

- **Use Microchip's MPLAB XC8 v4.00 or later**, as the roadmap planned. Since July 2026 it needs no licence key and has no licence checks [S1][S2][S3].
- **One open question is left: the licence agreement text.** Microchip's public pages say nothing about hosting the compiler for other people, and I could not find the agreement outside the installer. Someone must read it and ask Microchip before week 13.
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

### What is NOT answered publicly

**Removing the licence *check* is not the same as the licence *agreement* allowing hosting.** The installer still shows an agreement you must accept; if you decline, the install stops. The guide says a copy is placed in the `docs` folder of the install [S4, section 1.1.3]. It names the XC32 file (`MPLAB_XC32_Compiler_License.txt`), so the XC8 file name is unconfirmed.

I found no copy of that agreement on Microchip's site, in its documentation, or on third-party sites. I did not install the compiler to read it. So I cannot quote its terms, and the answers below are **unknown**, not "yes".

| Question | Status |
|---|---|
| May a free XC8 run on a server that compiles other people's code (hosted/online compiler)? | **Unknown.** No public Microchip page allows or forbids it. |
| May XC8 be inside a Docker image we build and distribute? | **Unknown.** Treat as not allowed until Microchip says otherwise. |
| May XC8 be downloaded during our image build? | **Unknown, but the lowest-risk option.** It is what the Dockerfile already does for arduino-cli, and we would not redistribute anything. |
| Does the agreement limit the compiler to real Microchip chips? | **Unknown.** Enki only simulates the chip. See below. |

Clues that raise the question but do not answer it:

- Under the old licence model, Microchip said a network licence could not be used on virtual machines without a separate add-on licence [S7]. Workstation licences were for one user on up to three computers [S6]. These pages predate the free licence and may be out of date; they show only that Microchip once cared where the compiler ran.
- Microchip's older device headers carried a rule that they may be used only with genuine Microchip chips (SDCC's manual describes it) [S9]. A user in SDCC's tracker reports that XC8's headers now carry a BSD-style notice instead [S10]. Microchip's own PIC16 device pack is now Apache-2.0 [S8]. That helps the headers, but says nothing about the compiler's own agreement.
- The v4.00 release notes say the PIC compiler's Clang/LLVM parts are under the LLVM licence [S3]. They do not say the PIC code generator is open source, so I assume the proprietary agreement governs it (my reading, not a Microchip statement).

### Questions to send Microchip

Microchip lists `SW.Licensing@microchip.com` for questions about the unified licence [S1]. Ask:

1. Enki is a free web app where students build flowcharts. We run XC8 v4.00 on our own server to compile their code and return only the HEX file. Is that allowed under the XC8 licence agreement? Is it still allowed if we charge for Enki later?
2. We run the resulting HEX on a software simulator, not a real PIC. Does the agreement require the output to run on Microchip devices?
3. May the compiler be downloaded from Microchip's site while a Docker image is built (by us, or by anyone running our open-source build)? May we publish a built image that contains it? If not, may we point people to our Dockerfile?
4. The installer asks someone to accept the agreement. May an automated unattended install accept it on behalf of the person who runs the build?
5. Will free, licence-free use stay in place for future versions? (It changed twice in 17 months.)

Ask for the answer in writing and keep it in the repo's docs.

## 2. XC8 practicalities

| Topic | Finding |
|---|---|
| Current version | **4.00**, built 15 Jun 2026, download dated 8 Jul 2026 [S2][S3]. Clang/LLVM 19.1.7 based; driver is `xc8-cc` [S3]. |
| Linux x86-64 | Yes: `.run` installer (92.9 MB) and `.tar.xz` archive (97.8 MB), sizes from HTTP headers [S2]. Release notes list Ubuntu 20.04 and Fedora 34 as supported [S3]. |
| Linux ARM64 | **No.** The downloads page lists only Windows, macOS and Linux x64 [S2]; the release notes name no ARM64 host [S3]. |
| Apple Silicon | Build the PIC image as `linux/amd64`. Docker Desktop has a setting to use Rosetta for amd64 containers on Apple Silicon (off by default; needs Apple's Virtualization framework) [S13]. Speed and stability, with or without it, are untested; measure. |
| Unattended install | Not documented for Linux by Microchip. Third parties use `--mode unattended --unattendedmodeui none --installdir <dir>` on v2.32 (Linux Docker image) and v3.00 (Windows) [S14]. The v2.32 image also passed `--LicenseType FreeMode --netservername localhost`; v4.00 removed licence prompts [S3], so those two probably are gone. **Confirm by trying.** |
| Archive instead of installer | v4.00 ships `.tar.xz` images made for Microchip's IDEs; Microchip still recommends the installer for other uses [S3]. An archive has no dialog, so nobody would see the agreement unless they look for it in the `docs` folder (my inference; not tested). That makes the licence question more important, not less. |
| Licence acceptance | Interactive in the installer [S4]. See question 4 above. |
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
| Licence | Proprietary agreement, unread (section 1). No licence key [S1][S2] | Compiler GPLv2; generated code is unlicensed, so closed use is fine [S9] | GPL-2.0-or-later [S11] | Commercial; free editions are size-limited |
| Hosting on a server | **Unknown** | Allowed by the GPL | Allowed by the GPL | Not researched in depth |
| Linux x86-64 / ARM64 | x64 only | SourceForge has amd64 builds only; no arm64 folder [S9]. Debian packages 4.5.0 for arm64 and amd64 [S12]; or build from source | Source release; Debian packages it [S11] | n/a |
| Latest release | 4.00 (Jul 2026) | 4.6.0 (22 Jun 2026) [S9] | 1.5.2 (30 Jan 2022) [S11] | n/a |
| Maturity | Vendor product | Manual calls the port immature and incomplete, but usable for simple code; its regression suite fails; the manual says PIC support is not maintained [S9] | Stable, slow-moving (last release 2022) | n/a |
| PIC16F877A / F84A | Yes (pack) | Both in the PIC14 device list [S9] | Ships `.inc` headers for PIC devices [S10] | n/a |
| C support limits | Freestanding C99; `long long` is 32 bits on mid-range [S3] | No `printf`-style varargs, no 64-bit ints, no structs passed by value [S9] | Not a C compiler | n/a |
| Output | ELF + HEX + map + list | HEX and map via `gplink -m` [S9]; ELF/DWARF not checked | Not checked | n/a |
| Needs non-free parts? | Pack is Apache-2.0 | **Yes.** PIC device headers and libraries sit in a separate non-free folder, enabled by `--use-non-free`; the manual warns that code built with them is not GPL-compatible [S9] | `.inc` headers carry a Microchip all-rights-reserved copyright line; licence unclear, bug open [S11] | n/a |
| Fit for Enki | Best technically; one legal question | Workable only for a restricted C subset; needs a second code generator dialect | Good for assembling the simulator's hand-written test programs (weeks 9–10). Not a C compiler | Free editions are size-limited; poor fit |

Notes on the table:

- **SDCC's PIC headers.** Microchip once required its headers to say they may be used only with genuine Microchip chips; SDCC keeps them apart for that reason [S9]. Enki runs PIC programs on a *simulated* chip, so this could matter more here than for most users. A tracker thread argues the restriction is gone and proposes using XC8's headers instead; it is open and unconfirmed [S10]. Debian's `sdcc` package version ends in `+dfsg`; I could not confirm whether it includes the PIC headers, so test it before relying on it [S12].
- **gputils headers.** Bug #317, opened June 2021 about the unclear licence of the `.inc` header files, is still open [S11].
- **Other compilers**, from old forum and comparison pages that I did not check against vendor sites [S15]: CC5X's free edition is limited to 1024 instructions per C module; mikroC PRO's free demo is limited to 2K of flash; PICC Lite (the predecessor of XC8) was limited to 2K of code. Their hosting terms were not checked.
- I did not look for a GCC or LLVM back end for classic PIC16.

## 4. Recommendation

**Use XC8 v4.00+ with `Microchip.PIC16Fxxx_DFP`, after Microchip confirms hosted use in writing.** It is the only option that is mature, covers both chips, produces ELF/HEX/map files, and supports the full C the generated code will use. SDCC would force a restricted C subset and a second code generator dialect, and has no maintainer for the PIC port.

How to build it:

- **A separate image** for PIC (`linux/amd64`), next to the arduino-cli image. AVR keeps its native ARM64 build. The existing Dockerfile maps `TARGETARCH` and refuses other architectures; the PIC image would do the same, allowing only `amd64`.
- **Download at build time**, pinned by SHA-256 for both the compiler archive and the pack, like ATTinyCore in `server/Dockerfile`. The SHA-256 values are not recorded yet because that needs a download.
- **Never push the image to a public registry** until Microchip agrees. Anyone who wants it runs `npm run server` and downloads XC8 themselves.
- Same hardening as the AVR server (no secrets in the container, rate limiting, read-only file system). The compiler runs on code from users.

### Risks

| Risk | Likelihood | Effect | Mitigation |
|---|---|---|---|
| Agreement forbids hosting or simulator-only use | Unknown | No XC8 server | Ask now; keep the SDCC spike (below) as a fallback |
| Microchip changes the terms again | Medium (they changed twice in 17 months) | Pinned version still works; later ones might not | Pin version and SHA-256; keep the downloaded agreement text in the build notes |
| Old versions disappear from Microchip's servers | Low–medium | Build breaks | Microchip keeps a downloads archive page [S2]; record the URL; ask in question 3 whether we may keep a private copy |
| Emulated amd64 is slow or crashes on Apple Silicon | Medium | Slow local builds | Use Rosetta in Docker Desktop [S13]; the production host should be x86-64 |
| Map-file format changes between versions | Low | Watch breaks | Pin the version; add a test that checks a known variable's address |
| Unattended install flags differ from v2.32/v3.00 | Medium | Wasted time | Try in a spike (below) |

## 5. Confirm before week 13

In order, smallest first:

1. **Read the agreement.** Someone installs XC8 4.00 on a throwaway x86-64 Linux machine or container and reads the licence file in its `docs` folder. About 30 minutes. This may answer questions 1–4 before Microchip replies.
2. **Email Microchip** the questions in section 1. Send it this week; replies can take weeks.
3. **Spike the build** in a `linux/amd64` container, about half a day:
   - Unattended install works with the v4.00 flags, and installed size.
   - `xc8-cc -mcpu=16F877A -mdfp=<pack>/xc8 -O2 main.c -Wl,-Map=main.map` makes `.hex`, `.elf` and `.map`, and the map shows a volatile global's address.
   - Compile time and memory use, on Rosetta and on a native x86-64 host.
4. **Check the HEX against the simulator** (week 10's MPLAB X comparison also covers compiler output).
5. **Optional SDCC spike**, about half a day, only if Microchip's answer is slow or negative: compile a small blink for the 877A with `sdcc -mpic14 -p16f877a --use-non-free`, link with gputils, and run it in the simulator. This tells us what the fallback would cost before we need it.
6. **Record the SHA-256** of the compiler archive and the pack, and the agreement text and Microchip's reply, in the repo.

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
- HTTP headers only (no download) for installer and pack sizes.
- Not done: no installer, compiler or pack was downloaded or run, so install flags, installed size, build speed and the licence file are untested or unread.
- Microchip's pages block simple fetches; they were read in the browser pane.
