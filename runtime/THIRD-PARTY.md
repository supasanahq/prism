# Distribution inventory

This protocol package includes its own JavaScript, the agent contract and notices. No upstream media is bundled. The following boundaries are checked during packaging.

| Component | Origin and license | Policy |
| --- | --- | --- |
| Fork and attribution | [HyperFrames](https://github.com/heygen-com/hyperframes), Apache-2.0 | Keep the exact license, relevant attribution and notices of changes |
| JavaScript runtime | [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) | Supplied by the operator. No executable bundled |
| Image processing | [Sharp](https://sharp.pixelplumbing.com/), Apache-2.0 plus native dependency terms | Excluded from this archive. Review native binaries and notices separately |
| Chrome and FFmpeg | External software with platform and build dependent terms | No executable, library or codec redistribution in this archive |
| Fonts, models, sounds, photos and examples | Individually licensed, including third-party content described in upstream CREDITS.md | Excluded. Require recorded source, digest, redistribution terms and notices before bundling any asset |

Any new dependency or media component changes the inventory. Reject unknown licenses, bundled secrets and undeclared assets before release. A validated protocol archive does not certify later media bundles.
