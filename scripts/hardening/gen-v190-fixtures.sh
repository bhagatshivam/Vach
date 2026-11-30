#!/bin/bash
# Regenerates src/hardening/fixtures/v1.9.0.json: what the REAL storage code of the v1.9.0 tag writes (needs the tag in the clone).
cd "$(dirname "$0")/../.." && GEN_V190=1 npx vitest run src/hardening/genV190Fixtures.test.ts
