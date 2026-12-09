import base from '../context-harness/vite.config';
import {mergeConfig} from 'vite';
import {resolve} from 'node:path';
export default mergeConfig(base,{build:{outDir:resolve(process.env.RIFT_GIT_BUILD_DIR??'test-results/git-build')},server:{port:4193,strictPort:true}});
