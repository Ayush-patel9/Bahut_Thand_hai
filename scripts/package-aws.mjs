import { execFileSync } from 'node:child_process';
import { cp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';

const target = '.deploy/lambda';
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const lockfile = JSON.parse(await readFile('package-lock.json', 'utf8'));
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
await mkdir(target, { recursive: true });
// A second package must not ship stale assets or removed server modules.
await rm('.deploy/lambda/dist', { recursive: true, force: true });
await rm('.deploy/lambda/server', { recursive: true, force: true });
await cp('server', `${target}/server`, { recursive: true, filter: (name) => !name.endsWith('.test.mjs') });
await writeFile(`${target}/server/build-info.mjs`, `export const commit = '${commit}';\n`);
await cp('dist', `${target}/dist`, { recursive: true });
const runtimeDependencies = Object.fromEntries(
  ['@simplewebauthn/server','@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb', 'web-push'].map((name) => [
    name, lockfile.packages[`node_modules/${name}`].version,
  ]),
);
await writeFile(`${target}/package.json`, JSON.stringify({
  name: manifest.name, version: manifest.version, private: true, type: 'module', dependencies: runtimeDependencies,
}, null, 2));
