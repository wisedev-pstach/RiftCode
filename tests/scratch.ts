import {tmpdir} from 'node:os';
import {join} from 'node:path';

/** A path (or mkdtemp prefix) under the platform temporary directory, so suites run on any machine. */
export const scratch=(prefix='')=>join(tmpdir(),prefix);
