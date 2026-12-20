// Render an actual print layout and decode the pixels without writing edit links to disk.
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { openStory, visit } from './story-scenario.mjs';
import { setLanguage, t } from '../src/i18n.mjs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'chrome'});
const site = new URL(process.argv[2] ?? 'http://127.0.0.1:8787').origin;
try {
  for (const [width, language] of [[390,'hi'], [820,'bn'], [1280,'en']]) {
    setLanguage(language, { save:false });
    const page = await browser.newPage({viewport:{width, height:900}});
    page.setDefaultTimeout(7000);
    await page.addInitScript({path:createRequire(import.meta.url).resolve('jsqr')});
    await page.addInitScript({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
    await page.addInitScript(l => localStorage.setItem('warmroute-language', l), language);
    const id = await openStory(page,site);
    const click = name => page.getByRole('button',{name:t(name),exact:true}).first().click();
    await click('More…');
    await click('Print a poster');
    const code = page.locator('.poster img');
    const decode = async () => {
      await page.getByRole('button',{name:t('Print'), exact:true, disabled:false}).waitFor();
      const pixels = (await code.screenshot()).toString('base64');
      return page.evaluate(async png => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width=image.width;
        canvas.height=image.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image,0,0);
        return window.jsQR(ctx.getImageData(0,0,image.width,image.height).data,image.width,image.height)?.data;
      },pixels);
    };
    assert.equal(await decode(), site+'/?new=story');
    await page.locator('.poster-controls select').selectOption('need-seva');
    const url = await decode();
    assert.ok(url === site+'/#workspace='+id+'&receive=need-seva', 'QR opens the correct card without a key');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.evaluate(async () => (await axe.run()).violations.filter(v=>['critical','serious'].includes(v.impact)).map(v=>v.id)),[]);
    await page.emulateMedia({media:'print'});
    assert.ok(await code.evaluate(e=>e.getBoundingClientRect().width >= 6*96/2.54));
    const pdf=await page.pdf({format:'A4',preferCSSPageSize:true});
    assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,1);
    await page.emulateMedia({media:'screen'});
    await visit(page,url);
    await page.getByTestId('receive-card').waitFor();
    await page.getByText('Seva Community Home',{exact:true}).first().waitFor();
    console.log('PASS',language,width,'collection + shelter QR, axe, A4, receive card');
    await page.context().close();
  }
} finally { await browser.close(); }
