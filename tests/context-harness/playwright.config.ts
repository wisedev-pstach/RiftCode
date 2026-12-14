import {defineConfig} from '@playwright/test';
import {resolve} from 'node:path';
export default defineConfig({
 testDir:'../ui',testMatch:'context-workspace.spec.ts',timeout:90000,workers:1,
 outputDir:resolve(process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace','results'),
 use:{baseURL:'http://127.0.0.1:4177',viewport:{width:1440,height:900},launchOptions:{executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']}},
 webServer:{cwd:process.cwd(),command:'node_modules/.bin/vite preview --config tests/context-harness/vite.config.ts --host 127.0.0.1 --port 4177 --strictPort',url:'http://127.0.0.1:4177',reuseExistingServer:false}
});
