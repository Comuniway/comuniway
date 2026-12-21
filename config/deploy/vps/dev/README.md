# Dev deployment files

The dev VPS compares the files under `comuniway/config/` and
`comuniway/scripts/` with the installed units and scripts **before** stopping
the application. These copies are comparison inputs. The deployment does
not install or run scripts from the archive.

The dev units and scripts here match [Alex Syrnikov's dev revision](https://github.com/Comuniway/comuniway/commit/c6815ac33ba5b35b738acd252fe07d7cbdd0286f).
The shared `deploy.sh` and `functions.sh` come from `../bin/`. Keep the files
byte-identical to their installed counterparts, including line endings.
Update `SHA256SUMS` from the reviewed VPS files when those change.

Only the dev workflow sets `dev_archive: true`. The unmodified layout is
the default for all other builds. After building the backend, run
`bash config/dev/test_dev_archive.sh` from the repository root to verify both layouts.
