#!/usr/bin/env node
/**
 * MAVERO — bundles the resolver warm-up scheduler (Part 2b) into
 * netlify/functions/warm-scheduler.mjs.
 *
 * OWNER-GATED EMISSION: the function is emitted ONLY when `WARM_CRON` is
 * set in the BUILD environment. Without it, nothing is emitted and nothing
 * is scheduled. Invalid cron FAILS THE BUILD.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outFile = path.join(repoRoot, 'netlify', 'functions', 'warm-scheduler.mjs');

const cron = (process.env['WARM_CRON'] ?? '').trim();

if (cron.length === 0) {
        if (existsSync(outFile)) {
                writeFileSync(outFile + '.stale-removed', '// warm-scheduler: WARM_CRON no longer configured; the schedule was removed by this build.\n');
                console.log('[build_warm_function] WARM_CRON unset — schedule NOT emitted (stale artifact marked *.stale-removed)');
        } else {
                console.log('[build_warm_function] WARM_CRON unset — warm scheduler implemented but NOT scheduled');
        }
        process.exit(0);
}

const DESCRIPTORS = new Set(['@hourly', '@daily', '@weekly', '@monthly', '@annually', '@yearly']);
const FIVE_FIELD = /^(\S+\s+){4}\S+$/;
if (!DESCRIPTORS.has(cron) && !FIVE_FIELD.test(cron)) {
        console.error(`[build_warm_function] invalid WARM_CRON value "${cron.slice(0, 64)}" — use a 5-field cron expression or a Netlify @descriptor (${[...DESCRIPTORS].join(', ')}).`);
        process.exit(1);
}

const requireFromRepo = createRequire(import.meta.url);
const requireFromVite = createRequire(requireFromRepo.resolve('vite'));
const esbuild = requireFromVite('esbuild');

mkdirSync(path.dirname(outFile), { recursive: true });

await esbuild.build({
        entryPoints: [path.join(repoRoot, 'scripts', 'warm-scheduler-entry.ts')],
        outfile: outFile,
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node22',
        sourcemap: false,
        minify: false,
        legalComments: 'none',
        define: {
                'process.env.WARM_CRON': JSON.stringify(cron)
        },
        alias: {
                $lib: path.join(repoRoot, 'src', 'lib'),
                '$env/dynamic/private': path.join(repoRoot, 'scripts', 'executor-shims', 'env-dynamic-private.ts')
        },
        packages: 'bundle',
        banner: {
                js: [
                        '// MAVERO warm-scheduler — GENERATED FILE (scripts/build_warm_function.mjs).',
                        '// Do not edit; regenerate with `pnpm build` (emitted only when WARM_CRON is set).',
                        "import { createRequire as __createRequire } from 'node:module';",
                        'const require = __createRequire(import.meta.url);'
                ].join('\n')
        }
});

console.log(`[build_warm_function] wrote ${path.relative(repoRoot, outFile)} (schedule: ${cron})`);
