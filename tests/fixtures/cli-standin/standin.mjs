// A stand-in for a vendor CLI in the provider tests (no real CLI is ever run). It is started as
//   node standin.mjs <mode> <record.json> <the provider's own arguments...>
// reads all of stdin, writes what it saw (its arguments after the mode and record path, stdin, working folder) to the
// record file, then acts out the mode.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [mode, record, ...args] = process.argv.slice(2);

if (mode === 'sleep') {
  // a grandchild that would outlive its parent if only the parent were killed
  setTimeout(() => undefined, 120_000);
} else if (mode === 'linger') {
  setTimeout(() => undefined, 20_000);
} else if (mode === 'late') {
  setTimeout(() => process.stdout.write('```vue\n<template><p>late</p></template>\n```\n'), 4000);
} else {
  const chunks = [];
  process.stdin.on('data', (c) => chunks.push(c));
  process.stdin.on('end', () => {
    const stdin = Buffer.concat(chunks).toString('utf8');
    const seen = { args, stdin, cwd: process.cwd(), grandchild: null };
    if (mode === 'hang') {
      const g = spawn(process.execPath, [fileURLToPath(import.meta.url), 'sleep'], { stdio: 'ignore' });
      seen.grandchild = g.pid ?? null;
      writeFileSync(record, JSON.stringify(seen));
      setTimeout(() => undefined, 120_000);
      return;
    }
    writeFileSync(record, JSON.stringify(seen));
    if (mode === 'handover') {
      // the answer is left to a program that has the CLI's own output, and the CLI ends before it comes
      spawn(process.execPath, [fileURLToPath(import.meta.url), 'late'], { stdio: ['ignore', 'inherit', 'inherit'], detached: true }).unref();
    } else if (mode === 'leftover' || mode === 'leftover-quiet') {
      // a helper that takes over the CLI's own output and lives on after it, as an update check does
      const g = spawn(process.execPath, [fileURLToPath(import.meta.url), 'linger'], { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
      g.unref();
      seen.grandchild = g.pid ?? null;
      writeFileSync(record, JSON.stringify(seen));
      if (mode === 'leftover') process.stdout.write('```vue\n<template><p>ok</p></template>\n```\n');
      // (process.exit would not wait for the text above to be written)
      process.exitCode = 0;
    } else if (mode === 'answer') {
      process.stdout.write('Here is the file.\n\n```vue\n<template><p>ok</p></template>\n```\n');
    } else if (mode === 'fail') {
      process.stderr.write('auth failed for key sk-ant-api03-STANDINSECRET0123456789abcdef and AIzaSyStandInSecret0123456789abcdefgh\n');
      process.exit(7);
    } else if (mode === 'exit42') {
      process.stderr.write('bad input\n');
      process.exit(42);
    } else if (mode === 'flood') {
      const line = `${'x'.repeat(1023)}\n`;
      let n = 0;
      const write = () => {
        while (n < 8 * 1024) {
          n++;
          if (!process.stdout.write(line)) return process.stdout.once('drain', write);
        }
      };
      write();
    } else if (mode === 'silent') {
      process.exit(0);
    }
  });
}
