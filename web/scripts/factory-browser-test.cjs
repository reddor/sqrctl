const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), native = process.argv[2];
const port = native ? 5216 : 5215, url = `http://127.0.0.1:${port}`;
const library = JSON.parse(fs.readFileSync(path.join(root,'web/src/presets/library.json')));
(async () => {
  let browser, log = '';
  const server = native ? spawn(native,['--port',String(port),'--webroot',path.join(root,'build/midi/web')],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    : spawn(process.execPath,[path.join(root,'web/node_modules/vite/bin/vite.js'),'--port',String(port),'--strictPort'],{cwd:path.join(root,'web'),windowsHide:true,stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',chunk=>log+=chunk); server.stderr.on('data',chunk=>log+=chunk);
  try {
    let ready = false;
    for(let i=0;i<100;i++) {
      ready = await new Promise(resolve=>http.get(url,res=>{res.resume();resolve(res.statusCode===200);}).on('error',()=>resolve(false)));
      if(ready)break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    assert(ready,log);
    browser = await chromium.launch({headless:true,executablePath:process.env.SQRCTL_BROWSER || undefined});
    const page = await browser.newPage({viewport:{width:1600,height:1000}}), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(()=>window.__editor?.getState().connected,null,{timeout:60000});
    await page.getByRole('button',{name:'Presets',exact:true}).click();
    const instruments = page.locator('.library-group').filter({ has: page.getByRole('button', { name: /Instruments/, expanded: true }) });
    await instruments.getByRole('button', { name: /Instruments/ }).click();
    assert.equal(await page.getByRole('button', { name: 'Insert Starter synth', exact: true }).count(), 0);
    await page.getByLabel('Search presets').fill('Starter synth');
    await page.getByRole('button', { name: 'Starter synth', exact: true }).click();
    assert.ok((await page.locator('.preset-item').boundingBox()).height < 36);
    assert.equal(await page.locator('.preset-details').isVisible(), true);
    await page.getByRole('button', { name: 'Close preset details', exact: true }).click();
    await page.getByLabel('Search presets').fill('');
    await page.locator('.library-group').getByRole('button', { name: /Instruments/, expanded: false }).click();
    await page.screenshot({ path: path.join(root, 'build/preset-library-polished.png') });
    for(const preset of library) {
      await page.getByLabel('Search presets').fill(preset.title);
      const before = await page.evaluate(()=>window.__editor.getState().document.nodes.length);
      await page.getByRole('button',{name:`Insert ${preset.title}`,exact:true}).click();
      await page.waitForFunction(n=>window.__editor.getState().lastError || window.__editor.getState().document.nodes.length>n,before);
      assert.equal(await page.evaluate(()=>window.__editor.getState().lastError),null,preset.title);
      await page.waitForFunction(title => { const s = window.__editor.getState(); return s.document.nodes.find(n => n.id === s.selected)?.name === title; }, preset.title);
      const inserted = await page.evaluate(()=>{const s=window.__editor.getState();return s.document.nodes.find(n=>n.id===s.selected);});
      assert.equal(inserted.name,preset.title);
      assert.deepEqual(inserted.metadata['org.example.editor']?.sliders,preset.graph.nodes[0].metadata['org.example.editor']?.sliders);
      await page.evaluate(async()=>{await window.__editor.getState().undo();});
      assert.equal(await page.evaluate(()=>window.__editor.getState().document.nodes.length),before);
    }
    await page.getByLabel('Search presets').fill('Rubber echo');
    await page.getByRole('button',{name:'Insert Rubber echo',exact:true}).click();
    await page.waitForFunction(()=>window.__editor.getState().document.nodes.some(n=>n.name==='Rubber echo'));
    await page.locator('.react-flow__controls-fitview').click();
    await page.waitForTimeout(350);
    await page.screenshot({path:path.join(root,`build/factory-presets-${native?'native':'wasm'}.png`)});
    assert.deepEqual(errors,[]);
    console.log(`Factory browser (${native?'native WS':'WASM'}): ${library.length} presets inserted and undone, public slider ranges preserved.`);
  } finally { if(browser)await browser.close();server.kill(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
