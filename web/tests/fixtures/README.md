# Test fixtures

Files used by the image upload quality tests (`tests/unit/media-quality.test.ts`, `tests/unit/ssimulacra2.test.ts`,
`tests/e2e/media-quality.spec.ts`). They are third-party files, kept unchanged.

| File | Source | Author | License |
|---|---|---|---|
| `phone-photo-menu.jpg` | Wikimedia Commons, [Menu of Bonsai Plant Kitchen 2024-07-30.jpg](https://commons.wikimedia.org/wiki/File:Menu_of_Bonsai_Plant_Kitchen_2024-07-30.jpg) (original upload, `https://upload.wikimedia.org/wikipedia/commons/c/c8/Menu_of_Bonsai_Plant_Kitchen_2024-07-30.jpg`) | Andy Li ([Onthewings](https://commons.wikimedia.org/wiki/User:Onthewings)) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `untagged.png`, `untagged_distorted.png` | [rust-av/ssimulacra2](https://github.com/rust-av/ssimulacra2), `ssimulacra2_bin/tests/fixtures/` | the rav1e contributors | BSD-2-Clause, notice in `SSIMULACRA2-LICENSE.txt` |
| `SSIMULACRA2-LICENSE.txt` | the same repository's `LICENSE` | | |

`phone-photo-menu.jpg`: an unedited 12 MP photo from a Samsung Galaxy S9+ (SM-G9650), 3,707,254 bytes, sha1
`c4d5dce2f7491ceeefc58f12f0ab355fcf3ce3a8`. Stored 4032 × 3024 with EXIF orientation 6, so it shows 3024 × 4032
(portrait). Its EXIF includes GPS coordinates, which the tests check are removed.

`untagged.png` / `untagged_distorted.png`: 64 × 64 sRGB; `ssimulacra2_rs image untagged.png untagged_distorted.png`
prints 95.30053, the value `tests/unit/ssimulacra2.test.ts` checks the TypeScript port against.

The SSIMULACRA 2.1 port in `tests/support/ssimulacra2.ts` is derived from the same repository (BSD-2-Clause).
