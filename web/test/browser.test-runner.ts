import {existsSync} from 'node:fs';
if(!process.env.CHROME_PATH)process.env.CHROME_PATH=[
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(p=>existsSync(p)) || '';
if(!existsSync(process.env.CHROME_PATH))throw new Error('Set CHROME_PATH to your Chrome or Chromium executable.');
Object.assign(process.env,{NODE_ENV:'production'});
await import('./session.smoke.ts');
export {};
