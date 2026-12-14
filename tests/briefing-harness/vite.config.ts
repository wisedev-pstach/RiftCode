import {defineConfig} from 'vite';
import base from '../context-harness/vite.config';
import {resolve} from 'node:path';
export default defineConfig({...base,build:{outDir:process.env.RIFT_BRIEFING_BUILD_DIR??resolve(process.env.TMPDIR??'test-results','rift-briefing-redesign-ui'),emptyOutDir:true},server:{host:'127.0.0.1',port:4185,strictPort:true}});
