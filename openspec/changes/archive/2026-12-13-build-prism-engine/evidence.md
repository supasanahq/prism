# Engine verification ledger

## Fork baseline and bootstrap (tasks 1.1–1.5)

Tested locally on macOS arm64 with Node 24.19.0 and workspace Bun 1.4.4. These results belong to the commit introducing this ledger. The public fork base and upstream merge base were `a913c607838a90da648a1f3051438d48c3d5a9bd`. Read AGENTS.md, CLAUDE.md and Studio guidance before modifications. The only previous fork change was the planning commit.

- **1.1** With tracking and browser download disabled, `bun install --frozen-lockfile --ignore-scripts --linker=hoisted` and `bun run build` passed. With a temporary home and cached Chrome headless shell 158.0.8127.36, the unmodified workspace's `bun run test` failed. Five package lanes passed. SDK, player and lint passed separate serial reruns with explicit browser paths (11, 43 and 32 checks). Parser timing assertions still failed (3 of 114). Lambda tests used a GNU checksum option unsupported here. Core, engine, producer and Studio server showed timeouts, LFS pointers or local socket failures. Studio aborted. The CLI had 52 failures across 19 files, including snapshot, preflight, upload, flag handling and help. The full inherited suite remains red. No baseline assertions were relaxed.
- For the HDR failures, materializing only the SHA-256 verified LFS fixture `hdr-photo-pq.png` (`ba30a9ccd79bd7f283c9d3d7ec273513e95dc45bf3b9660c0a4f8463d6b523fa`) made all 143 engine ffprobe checks and both producer probe-stack checks pass. Restored the pointer. See [Git LFS smudge](https://github.com/git-lfs/git-lfs/blob/main/docs/man/git-lfs-smudge.adoc). Rerun affected lanes on a provisioned release runner before depending on them.
- **1.2** Moved 27 inherited workflows and the Renovate config outside active locations. The sole active workflow has read-only contents access, no private inputs or publication steps, and no retained checkout credential. Checked the fork before publication, with zero listed workflows or runs. The 16 updated upstream test readers gave 269 passes, 10 skips and four failures. Serial reruns resolved three. An archived publication fixture still disagrees between npm and tar listings on macOS. This job is inactive. The skill list check and four unit tests passed.
- **1.3** Review [maintenance](../../../../docs/prism-maintenance.md), [changes](../../../../runtime/CHANGES.md) and [inventory](../../../../runtime/THIRD-PARTY.md). `node runtime/tools/check-package.mjs --stage NEW_DIRECTORY` verified the 12-file npm archive (45,544 component payload bytes), exact license, notices, allowed files, target and lifecycle exclusions. SHA-256 of archive `cbca6b8bcbe729d3d3736f19d72295a86aeb886313cecf492ec2d77575b181a2`, manifest `3d7517b530bde3940f66a623f064f06e2942d13ebf126961147a48e866528f56`. Local candidate only, no upload.
- **1.4–1.5** `node --test runtime/tests/*.test.mjs` passed 11 tests. These cover the shared protocol fixtures, stable errors and progress, bounded input, fresh home, failed update, interrupted staging, forged signature, rollback and removal. The package check also ran the packed CLI in an isolated home, checked host pins and installed, queried and removed the staged runtime. Runtime lint passed. See [Node signature verification](https://nodejs.org/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback).

## Renderer isolation (task 1.6)

The browser adapter builds on `c176eaa50b9c7fb6b3685f44814798fedfde410b`. [Run the five offline checks](../../../../docs/prism-renderer.md) after the workspace build. Local Chrome headless shell 158.0.8127.36 arm64 SHA-256 `aadfb5b2866e701a4c7ca79077250c8bc8276f8e28a64bce5f91d1bf899511b7`, Puppeteer Core 25.13.0 and Sharp 0.35.5. All five passed with the producer's network guard. First decoded pixel RGBA (40, 121, 202, 255), PNG 256 × 256, external page requests, navigations, secondary targets and log errors all zero. Negative fixtures triggered rejection for an external URL and file URL. The latter was initially refused by Chrome but unreported by the monitor, which now catches JavaScript-category errors as well. Bad pins, SVG scripts, linked files, archives and over-limit counts were refused. Abort disconnected the browser. The staging tests additionally cover the exact child environment, digest and source preservation. No claim of system-wide packet capture or full campaign acceptance.

## Project operations (tasks 2.1–2.3)

Based on `ec0b9add9e587df42c0a352948263a3309a01de5`. On the same browser and machine, ran `node --import ./packages/producer/scripts/no-network.mjs --test renderer/*.test.mjs runtime/tests/*.test.mjs` with the documented browser pins. All 28 checks passed. Runtime and renderer lint passed.

- The public [v1 example and schema](../../../../runtime/contracts/projects.md) passed independent Ajv 8.20 validation. Round trip, variant geometry, poster bounds, ordered keyframes, cuts, 30-frame overlap, wrong types, path errors, references, duplicate IDs and invalid schema versions were checked.
- The moved package resolved the same content and IDs. Refused missing and modified source bytes and local-only redistribution. Verified the pinned Geist Latin font from the upstream caret-swap OFL fixture (`19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1`) with [FontFace.load](https://developer.mozilla.org/en-US/docs/Web/API/FontFace/load) and rejected a corrupt font. This font is a checkout-only test fixture.
- Exercised init, inspect, edit, validate and restore directly in the CLI and through protocol 1. Verified the original digest after restoring a prior revision. Busy writer, stale digest, altered snapshot, locked layer and symbolic link cases all refused mutation.
- Packed and exercised the 17-file standalone development candidate `0.1.0-dev.1` with the package checker. 87,927 bytes excluding manifest, archive SHA-256 `568ba8c3752c0b02d1ef4d7eac4289c184ca5f1c0494890651b37fbbd982a702`, component manifest SHA-256 `2cff0de17d689c2a1d9802e869776f0b9f4fc18c2c72d768beeada9273ca7561`. No upload. The optional renderer remains outside this archive.

## Shared capture (tasks 2.4–2.5)

Source adapter based on `f9819befa32355e71a7b5d6d4bbf837cdf7f2488`. Ran the [renderer checks](../../../../docs/prism-renderer.md) with the producer network guard and tsx. The trusted SHA-256 values were core `5c1d6ca1e1712352363e9a70d4561b5cf83a4d69d4c0b7a16fca30bf45edb052`, FFmpeg `8d97d0745b0d1d8f6296c026c426c263f509306b8f81c9ffe4e93e95890ca8be`, FFprobe `94da026e33f8c684ab2a449d25611bb808222f7f08a7d3a6233665a63fbab47a` and the previously recorded browser.

The HTML linter detected a missing root dimension. The browser rejected overflow and reproduced frame 360 after seeking through frames 0 and 23. The 320 × 180 geometry fixture matched all 57,600 authored RGB pixels. Its lossless PNG and frame 12 before encoding shared SHA-256 `9f564435027fa0f7a80cab7e0f347359305c776bec50e8340fce1dc76cda442d`. FFprobe decoded all 18 H.264 frames at 30/1 fps. The first local MP4 SHA-256 was `64b627f2b1e38ba534c7e0ab00a79b0e94693b64efecf953b4d1ef27bd4d81cb`. Mid-render cancellation left the render directory empty. These fixtures exercise frame parity and exclude the later campaign requirements.

## Packaged frame adapter

Built the paired local components from the changes after `55f6d5822d192c81954a55eed759606e23e385de`. The 0.1.0-dev.2 runtime manifest is `e325bb0cfb3cbc65282e63c79183f15e88e3f65f1bb219cd6a9df9e1611556e8` (88,440 payload bytes). The separately staged macOS arm64 renderer manifest is `5125945f868aa7fcf9502930034090b431f15751120ac6848464943a8ea29373` (5,143,776 payload bytes). Rebuilding gave identical manifest bytes. Reviewed the 48-entry JavaScript inventory for missing license text and confirmed no external non-builtin imports. Core and native dependency review remain release gates. Both candidates are unpublished.

The combined runtime and renderer suite passed 34 checks with the staged worker enabled. The installed-layout test negotiated the contract, rejected stale revisions and unapproved parameters, checked a mismatched executable, decoded six frames and matched the lossless still. A permissions trace after pinning the encoder version showed no denied filesystem lookups. Each launch used a fresh environment. The browser's page context references window.document explicitly to survive bundling.

## Separately approved source preservation (2.6)

After `e03620836c28ffeca7d0e0ae871bdabc0ca53e5a`, ran `node --import ./packages/producer/scripts/no-network.mjs --test authoring/*.test.mjs` and linted authoring. Both tests passed. The CLI recovered byte-identical UTF-8 input after a French slot edit. Invalid types, undeclared bindings, duplicate slots, unapproved or altered sources, oversized input and unsafe references were refused. Unsupported script execution returns isolation_unavailable. This is a separate checkout tool, outside automatic project import, export and rendering. See [the trust levels](../../../../docs/prism-authoring.md).

## Oriented images, adjustments and export (3.1, 3.2 and 3.5)

After `6068f992e3207c056d4f8401850bd238dba8a14b`, ran the [image verification commands](../../../../docs/prism-image.md) with Node 24.19.0 on macOS arm64. Seven tests passed with the network guard and installed-layout test enabled. EXIF 6 mapped 3 × 2 to 2 × 3. The invalid crop returned oriented bounds. Verified the premultiplied edge, transformed trapezoid, linear exposure, temperature, saturation, contrast, blur, sharpening, vignette and repeatable seeded grain. Decoded PNG and both WebP modes retained 0, 128 and 255 alpha samples. JPEG matte was within two channel levels. No EXIF or ICC survived. The worker refused stale, duplicate, locked and altered inputs and left the original bytes intact.

Development image component manifest `0b425be2164b1e9208d046d07117fba71ce06dfdecdb552ef2b5658388cecadc` covered 18,810,500 bytes. Bundle audit excluded development scripts. Native distribution review remains open. No publication.

## Protected layers and optional masks (3.3 and 3.4)

Based on `260a3c6eabc7aee9634c5225d6cfaa74ebca1d24`. Five renderer tests passed for layers, scenes and public JSON Schema using the pinned browser. After a background and text edit, all 3,800 eroded interior pixels in each lossless capture matched the source. Verified SVG, gradient, blend, shadow and reflection samples, zero observed external page requests, refusal of mismatched mask dimensions and protected opacity or blend changes.

All eight [image tests](../../../../docs/prism-image.md) passed with optional workers enabled. Verified public evaluation weights against the two recorded SHA-256 pins in temporary storage. The synthetic product and public-domain photographic portrait returned center alpha 255 and both corner samples 0. The photographic face sample was above 220. The output mask digests were `99c4cda4353faf617dfcd0bd31d9d4cc368a4767a85e5d20bf4af3ee3a437596` and `eddd58dc1b205741368f0df34f52a2b8c1229ac76ba0f3b3305a93df055a399f`. An earlier illustrated avatar missed the 220 threshold and remains an unsupported input. No blanket accuracy claim. Missing weights, unsupported subjects and a product request on a portrait worker produced no artifacts.

Initial development manifests for the standalone image, product and portrait workers were `02c9b5f02b56fffd0a99dce86b38b0f42f0e4a12e3b1081f48cd19790afc030d`, `84082e9055477cd522bdfe107f08533d8fbfe1cd179f355920a6cb391c73048d` and `2337b46c4cd38dd9a1bb25781e1e4656e47b96cd86ff93db434ad8050a957637`. No distribution or end-user installation.

## Responsive design and integration candidates (3.6)

Based on `788c1d5a79dfebb3a93bff98df3cbb03725e71b1`. Rebuilt runtime, renderer and image components. With all candidate paths, test photo and tool pins set, ran `node --import tsx --import ./packages/producer/scripts/no-network.mjs --test renderer/*.test.mjs runtime/tests/*.test.mjs authoring/*.test.mjs image/*.test.mjs`. All 46 tests passed, zero skipped. oxlint passed on changed code. The [responsive brief](../../../../runtime/contracts/projects.md) rendered six distinct PNG files across five formats. Checked French translation, focal crop, named pages, bounds and expected rejection for duplicate exports, overlapping IDs, unsafe margins and excessive copy. Inspected the synthetic banner and carousel. Removed the default reflection that appeared detached with padded subjects and checked the revised banner.

The local archive dry run had 18 files, runtime payload 99,956 bytes and archive digest `ce0ae7e8ad2f0eba80c8dbebc003085172813d043ed7b310042c9df2701ccbe0`. Component manifest SHA-256 values for the tested macOS arm64 development set follow.

- runtime `3b2081ed1e24d7082738787df3dcbab6c0e8de5ed1806081c45e4b9d29515b68`
- renderer `8213d276434f633da375b0d42c0ec8e6dcfc897cfecbd11cda70e14d6a7ebbc3`
- image `0c5658a78aae1ec545d39d06ddecb66546583b8da23e5a8d346be65d0287ee34`
- product `c448520b321a4c1cd59ada145b1b409c33157fed2075788bc1c38844a71671ec`
- portrait `8054ab45d2bda2d1907a7356abc34d4e4ce96d7487df020250e205c9eb964710`

All five are private staging builds. No model or binary was committed or published.

## Timeline and camera (4.1 and 4.2)

After `7563c94e26b31f9519916d92173e5799897f6f1e`, ran the network-guarded Node tests for runtime and renderer motion, scene, layers and schema with the pinned tools. All 30 passed. The fixture used the same realpath resolution as the host after the safety check refused the Homebrew symlink. Verified cuts at 149/150 and 299/300 and the last frame at 449. A 30-frame overlap between two 150-frame scenes at 30 fps reported 9 seconds. The midpoint matched red and blue within one channel level, with no green bleed from the covered layer.

The lossless eight-frame MOV fixture decoded expected RGB values in nonmonotonic seek order after a half-speed split at source frame 3.5. Source digest unchanged. Invalid span, stale split, duplicate IDs and invalid keys failed. Compared title opacity, SVG position and width, camera pan and zoom, grayscale output and square layout. These are CPU fixtures. Other footage formats, full-length production exports and the harness acceptance remain separate checks. See [motion conventions](../../../../docs/prism-renderer.md#motion-editing).

## Sound and timed captions (4.3–4.4)

Base `5940b030ff844df96ef3d66838f3d1b77ee39193`. The network-guarded Node suite for audio, captions, export and schema passed all eight tests. Synthetic 200 Hz music and 800 Hz speech signals verified a −12 dB duck and a separate −6 dB revision within 0.02 dB, sample markers at 14,400 and 33,600, a 4,800 sample trim, both fades, unchanged audio hashes and an alternate 600 Hz recording normalized to −3 dBFS. These are signal tests, not recorded dialogue. Decoded 30 H.264 frames and stereo AAC at 48 kHz. Both streams began at zero with one second duration.

The French cue from frames 9 through 18 matched its burned poster and its WebVTT timings of 0.300 to 0.633 seconds. Sidecar-only output left frame pixels unchanged. The longer narration failed by exactly 4,800 samples (0.100 seconds or three frames). Rejected clipping, a short narration relative to its cue, missing voice selection, invalid synchronization, overlaps and overflow without publishing partial media. See [audio settings](../../../../docs/prism-renderer.md#audio-languages-and-captions).

## Motion exports (4.5)

Base `3ef6597926f2c917c4b8bc01ef33d89519a5049d`. Rebuilt all five development components. Runtime 0.1.0-dev.4 dry pack SHA-256 `ad59cac8a089e37ef76fe9f782c16173221ef516cc5e123d2f28e7c1214792a0` with 19 files, motion component `8e716d62eb94760c450cb67cd1b73bfc7cb3730128520dd803789cd349f88436`. Linted 41 files and ran `node --import tsx --import ./packages/producer/scripts/no-network.mjs --test renderer/*.test.mjs runtime/tests/*.test.mjs authoring/*.test.mjs image/*.test.mjs` with local candidates, model evaluation fixtures and pinned binaries. All 57 passed without skips. No publication or distribution approval.

The format suite decoded transparent and opaque VP9 pixels and confirmed Opus stereo. GIF produced 30 frames spanning one second without sound. MP4 audio coverage above. Cancelling during an actual encode left the previous digest intact, no encoder process and no partial publication. A stale digest and an intervening target edit failed. Verified a subsequent authorized replacement. See [format and concurrency limits](../../../../docs/prism-renderer.md#motion-exports).

### Poster parity regression during 4.6

From `2a6ab8e3835d3f9fffeac0559e19f7b93ad90224`, a 1080 × 1920 test captured frame 360 directly and through frames 300–360. The animated title differed across 3,942 channel samples, limited to x=247–836 and y=278–390. Whole-tile and software compositor settings were insufficient and reverted. The renderer now starts a fresh capture session at each named frame. Rebuilt only the renderer, digest `f0f5b34a283982169131f9ef79bad94485a246a25d74b2c81f8ae9c667f8d5dc`. All 57 offline component tests passed including capture parity, cancellation and format checks. Full poster and reel checks recorded separately.

### Scaled foreground protection during 4.6

From `24954547c2f70e1ba23f5eb9d247b151c7d0bfc4`, the full-size reference comparison detected 33,556 differing interior pixels across 20 samples. The standalone vertical still differed at 3,308 coordinates by up to 12 levels. Removing only the drop-shadow filter reduced that count to zero. A separate cropped alpha silhouette behind the protected subject preserved zero differences with the shadow present. Added a 64 × 80 to 44 × 55 scaling test to renderer/layers.test.mjs. Verified shadow visibility outside the subject and equality across the protected area. The renderer digest is `b2b7b793c24afb2e32510aba4a5e18a320a8e1baa389eca1bd775e7d6675abf5`. Linted 28 files and reran all 57 network-guarded component tests. All passed.

### 4.6 • local campaign, pending independent host monitoring

Ran the [Orée recipe](../../../../examples/prism-perfume/README.md) with the renderer at `2d97a148cad31d2f1ae6c31ed207eae3e2d052a5` and 12 reviewed inputs including an original synthetic packshot. Both 1080 × 1350 posters and 1080 × 1920 frame-360 captures passed. Both 15-second H.264 outputs decoded 450 frames at 30 fps plus 48 kHz stereo. The still digests matched their pre-encode motion frames. Replaying a smaller mark, a French closing title and a -6 dB music change reproduced the revised project digest. Restoring reproduced the original. The decoded music difference was -5.997 dB before speech.

The compare script found zero changes across 15,505,868 interior pixels in 20 samples. Inspected both contact sheets from the sheet script and both 4:5 posters. No visible vendor marks. Original reel SHA-256 `edac6fd545f61d75ad8c219b38b9b1f7fce07543f3abe88eb65f1bae6a542f07`. Revised reel SHA-256 `c4054c54c59a6941e6933ff156a43ad1c9acc488c98675493b1cf1a46f30059b`. Keep the original media and host receipts with the fixture owner. No media redistribution in this change.

No connection attempts to the monitored endpoints or browser requests. Setup used local directories in an empty home on macOS arm64 with Node 24.19.0. An independent disconnected host run that captures every process remains outstanding. The macOS project sandbox cannot wrap Chromium's own sandbox on this host. Do not disable browser isolation to work around that limitation.

### 5.1 and 5.2 • technical review and frame evidence

The [local protocol](../../../../docs/prism-review.md) now measures declared media, audits actual sampled layout and compares protected areas. Local darwin-arm64 renderer digest `56607cea98bb16fe26ed7082285ca85a2f06d2911403c2976cdaf8285d2e27cd`, 5,218,893 bytes, 48 inventoried dependencies. Node 24.19.0 with the network guard, pinned Chromium and media tools. All 61 tests passed across renderer, authoring, image and runtime, including packaged protocol, zero skips. Renderer lint clean.

A seeded WAV passed stream presence but reported 200–700 ms silent and full scale at 15 ms. A flattened image, mismatched fps, subtitle beyond supplied audio, unreadable font, text overflow, low contrast and unsafe placement were detected. A 10 fps damaged-label clip reported 180 of 2,000 protected pixels at 4,200 ms only, exactly (44,32) with extent 18 × 10. Neighboring frames and out-of-mask changes passed. The 1,072 × 312 PNG sheet decoded correctly. Browser counters were zero and all source hashes unchanged.

### Local proof review

The renderer candidate `c8dc1a8c33b3ca5605d2eadbc3404272fa676546c6957fd0c74d6230ebf96306` passed 61 offline checks and 4 separate loopback tests on macOS ARM64. The first run exposed a guard that refuses even numeric loopback listener setup and a linked macOS temp path in the test grant. Run the listener suite separately and canonicalize read permissions. No changes to the offline guard.

The packed entry point served a short WebM and two revisions each of a real 450-frame MP4 and matching PNG. A keyboard step to frame 360 produced 12,000 ms on the closing title. A real downloaded JSON file matched the final event, including source revision and media hash. Source hashes were unchanged. The page made no outside requests. Tested explicit finish, stop, expiry, server refusal after closure, cross-session credentials, wrong origin, wrong host, bad digest and symlink rejection. Desktop dark and narrow light checks included reduced motion, a 3 px keyboard focus ring, computed 4.5:1 text contrast on sampled controls and labels and no horizontal overflow. Inspected both captures. See [review protocol](../../../../docs/prism-review.md). This is local candidate evidence only.

### 4.6 and 5.5 · verified preview

On 13 December 2026 a disposable Apple silicon guest running macOS 26.7.3 and Node 24.19.0 completed the [perfume example](../../../../examples/prism-perfume/README.md). A fresh test account used the pinned runtime and renderer, local inputs and no credentials. Firewall rules blocked non-loopback TCP and UDP for the test account. The calibrated filesystem and network trace showed no outbound connections, no packets on those rules and no lost events. A separate control connection operated the guest. The application home and source media were unchanged after setup and rendering. Chromium used temporary files. OS initialization metadata went to a separate system home.

The 1080 × 1350 poster and 450-frame 1080 × 1920 MP4 passed. For both revisions the vertical still matched the lossless frame at 360. The revised headline fit, the smaller logo stayed visible, the measured music change was −5.997 dB and no protected sample changed across 15,505,868 comparisons. Reviewed the start, cut boundaries, end, captions and both poster variants. Reopened the original, replayed the revision and restored the original digest. Local processing cost $0. Across two machines all 18 sampled pre-encode frames matched, with small differences in final lossy encodes.

[Release 0.1.0-dev.4](https://github.com/supasanahq/prism/releases/tag/v0.1.0-dev.4) targets 9a7a61c2fd718802e9883b7d24e534d2de2971f1. The [signed record](https://github.com/supasanahq/prism/blob/9ea7d95a53d57036e78605c5589f8f79e26bdd26/docs/releases/prism-0.1.0-dev.4.json) matched anonymous downloads of the ZIP and TGZ. Checked packaging, notices, modified files, malformed signatures, interrupted updates, rollback and restoration with a matching CLI. Reassembled all five manifest digests. Native libraries, model weights, media tools and browser binaries remain separate prerequisites. Only the Apple silicon target is verified for local rendering.
