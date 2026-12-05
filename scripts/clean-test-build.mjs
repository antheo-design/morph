// Removes the compiled test folder before a test build, so a test file that was moved or deleted in the source
// cannot leave its old compiled copy behind to be run.
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.env.MORPH_TEST_BUILD ?? '.test-build';
rmSync(join(process.cwd(), folder), { recursive: true, force: true });
