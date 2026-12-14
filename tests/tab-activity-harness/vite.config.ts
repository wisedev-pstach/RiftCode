import {defineConfig} from 'vite';
import {resolve} from 'node:path';
import base from '../context-harness/vite.config';
export default defineConfig({...base,build:{outDir:resolve(process.env.RIFT_TAB_ACTIVITY_EVIDENCE_DIR??'test-results/tab-activity','build'),emptyOutDir:true},server:{host:'127.0.0.1',port:4197,strictPort:true}});
