// The 20-blanket story as functions that act on real pages, through data-testid hooks only. The story checks and
// the demo film both use it, so the film can only show what the checks have proved.
import { storyStep } from '../src/story.mjs';

export const HOOKS = ['story-next', 'story-text', 'statement-total', 'tally', 'stamp', 'run-main', 'run-second', 'receive-count', 'receive-confirm'];

export const driveOf = (page) => new URL(page.url()).hash.match(/workspace=([^&]+)/)?.[1];
export const stepOf = (page) => page.locator('section.story').getAttribute('data-step').then(Number);
export const tilesOf = (page) => page.getByTestId('statement').locator('.tile').count();
export const totalOf = (page) => page.getByTestId('statement-total').textContent();

// What a person sees in each row once the blankets stop sliding: the row's number and how many drawn blankets sit
// inside the row's box. The tiles belong to their rows in the page from the start; only where they are drawn moves.
export async function rowTiles(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=statement] .tile')]
    .every((tile) => tile.getAnimations().every((a) => a.playState !== 'running')), null, { timeout: 5000 });
  return page.getByTestId('statement').evaluate((statement) => {
    const tiles = [...statement.querySelectorAll('.tile')].map((tile) => {
      const b = tile.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    return [...statement.querySelectorAll('.st-row')].map((row) => {
      const box = row.getBoundingClientRect();
      const inside = tiles.filter(({ x, y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom).length;
      return { who: row.querySelector('.st-who')?.firstChild?.textContent ?? '', shown: Number(row.querySelector('.st-n').textContent.replace(/\D/g, '')), inside };
    });
  });
}
export const storyText = (page) => page.getByTestId('story-text').textContent();

// Opens an address from a blank page. A change of hash alone makes the app reload itself, which would race the next wait.
export async function visit(page, url) {
  await page.goto('about:blank');
  await page.goto(url);
}

export async function readDrive(site, id) {
  const response = await fetch(`${site}/api/workspaces/${id}`);
  if (!response.ok) throw new Error(`read ${id}: ${response.status}`);
  return (await response.json()).workspace;
}

export async function readPassbook(site, id) {
  const response = await fetch(`${site}/api/workspaces/${id}/ledger`);
  if (!response.ok) throw new Error(`passbook ${id}: ${response.status}`);
  return (await response.json()).ledger;
}

// Opens a fresh story drive on Tonight and returns its id.
export async function openStory(page, site) {
  await page.goto(`${site}/?new=story`);
  await page.getByTestId('statement').waitFor();
  await page.waitForFunction(() => /workspace=/.test(location.hash));
  return driveOf(page);
}

// Waits until the story bar shows a step other than `from`, or a step error. Returns the new step.
export async function waitStep(page, from, timeout = 15000) {
  await page.waitForFunction((before) => {
    const bar = document.querySelector('section.story');
    return (bar && Number(bar.dataset.step) !== before) || bar?.querySelector('[role=alert]');
  }, from, { timeout });
  const failed = await page.locator('section.story [role=alert]').count();
  if (failed) throw new Error('story step failed: ' + await page.locator('section.story [role=alert]').first().textContent());
  return stepOf(page);
}

// Presses the story button once, by mouse or by keyboard, and waits for the next step.
export async function next(page, { keyboard = false } = {}) {
  const from = await stepOf(page);
  if (keyboard) {
    await page.waitForSelector('[data-testid="story-next"]:not([disabled])');
    await focusByTab(page, '[data-testid="story-next"]');
    await page.keyboard.press('Enter');
  } else await page.getByTestId('story-next').click();
  return waitStep(page, from);
}

// Tabs forward until the element matching `selector` has focus. Fails if it never gets there.
export async function focusByTab(page, selector, limit = 80) {
  for (let i = 0; i < limit; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s), selector)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${selector}`);
}

// Plays from wherever the drive is to the end. `after(step)` runs once each new step is on screen.
export async function playStory(page, { after, keyboard = false, say } = {}) {
  let step = await stepOf(page);
  while (step < 7) {
    await say?.(step);
    step = await next(page, { keyboard });
    await after?.(step);
  }
  await page.getByTestId('stamp').waitFor();
  return step;
}

// What the story text must say at each step, worked out from the server's copy of the drive.
export function expectedFacts(drive) {
  const step = storyStep(drive);
  const runs = drive.pickups.filter((p) => p.stockId === 'lot-blankets' && p.status !== 'released');
  const seva = drive.requests.find((r) => r.id === 'need-seva');
  const asha = drive.requests.find((r) => r.id === 'need-asha');
  const delivered = (id) => runs.filter((p) => p.requestId === id && p.status === 'delivered').reduce((sum, p) => sum + (p.received ?? p.quantity), 0);
  const winner = runs[0]?.volunteer;
  const facts = { 1: ['20 blankets', seva.name, `all ${seva.quantity}`], 2: [winner, 'jackets'], 3: [winner, `all ${runs[0]?.quantity}`],
    4: [winner], 5: ['two stops'], 6: [`confirmed ${delivered('need-seva')}`, `confirmed ${delivered('need-asha')}`],
    7: [`${delivered('need-seva')} + ${delivered('need-asha')} + 1`, `still needs ${asha.outstanding}`] }[step];
  return { step, facts, winner };
}

// "Start my own drive", stock and a need typed in by hand, then one load from claim to tally across two windows:
// `laptop` is the coordinator, `phone` is first the volunteer and then the people at the two shelters' doors.
export async function ownDrive({ laptop, phone, site, say }) {
  await laptop.getByTestId('story-own').click();
  await laptop.getByText('Nothing on the shelf yet.').waitFor();
  const id = driveOf(laptop);
  const entry = async (menu, fields) => {
    await laptop.getByRole('button', { name: 'New entry' }).click();
    await laptop.getByRole('button', { name: menu }).click();
    const dialog = laptop.locator('dialog');
    for (const [label, value] of fields) {
      const field = dialog.getByLabel(label, { exact: true });
      if (await field.evaluate((e) => e.tagName === 'SELECT')) await field.selectOption(value);
      else await field.fill(value);
    }
    if (menu === 'Log donation stock') await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: menu === 'Log donation stock' ? 'Add stock' : 'Add request' }).click();
    await dialog.waitFor({ state: 'hidden' });
  };
  await say?.('A drive of your own: type what came in');
  await entry('Log donation stock', [['Collection point', 'Gurdwara hall'], ['Locality', 'Karol Bagh'], ['Item', 'Blankets'], ['Quantity', '15']]);
  await entry('Add shelter request', [['Shelter', 'Night shelter A'], ['Locality', 'Paharganj'], ['Item', 'Blankets'], ['Quantity', '15'], ['Priority', 'High']]);
  await laptop.getByTestId('statement-total').filter({ hasText: '15 of 15' }).waitFor();

  await say?.('Someone takes the load');
  await laptop.locator('.ready li').filter({ hasText: 'Night shelter A' }).getByRole('button', { name: 'Take' }).click();
  const claim = laptop.locator('dialog');
  await claim.getByLabel('Volunteer name').fill('Meera');
  // Half an hour from now, in the browser's own time zone.
  await claim.getByLabel('Pick up by').fill(await laptop.evaluate(() => new Date(Date.now() + 1800000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)));
  await claim.getByRole('button', { name: 'Confirm claim' }).click();
  await claim.waitFor({ state: 'hidden' });
  const run = (await readDrive(site, id)).pickups.find((p) => p.volunteer === 'Meera');

  await visit(phone, `${site}/#workspace=${id}&run=${run.id}`);
  await phone.getByTestId('run-card').waitFor();
  await phone.getByTestId('run-main').click();
  await phone.locator('[data-testid=run-card][data-state=road]').waitFor();

  await say?.('Shelter A needs 10 now; a second shelter needs 5');
  await entry('Add shelter request', [['Shelter', 'Night shelter B'], ['Locality', 'Paharganj'], ['Item', 'Blankets'], ['Quantity', '5'], ['Priority', 'Normal']]);
  await laptop.getByRole('button', { name: 'Runs', exact: true }).first().click();
  await laptop.getByRole('button', { name: 'Change delivery' }).click();
  const change = laptop.locator('dialog');
  await change.getByRole('spinbutton').fill('10');
  await change.getByLabel(/Night shelter B/).check();
  await change.getByRole('checkbox').check();
  await change.getByRole('button', { name: 'Confirm change' }).click();
  // The app then shows what each leg carries; close it.
  await change.getByRole('heading', { name: 'Delivery changed' }).waitFor();
  await laptop.keyboard.press('Escape');
  await change.waitFor({ state: 'hidden' });
  // The volunteer's phone picks the change up by itself.
  await phone.getByText('Same bag, two stops').waitFor({ timeout: 5000 });

  await say?.('Each shelter counts what arrived');
  const drive = await readDrive(site, id);
  for (const name of ['Night shelter A', 'Night shelter B']) {
    const request = drive.requests.find((r) => r.name === name);
    await visit(phone, `${site}/#workspace=${id}&receive=${request.id}`);
    await phone.getByTestId('receive-card').waitFor();
    await phone.getByTestId('receive-confirm').click();
    await phone.getByRole('heading', { name: 'Nothing is on the way right now.' }).waitFor();
  }

  await say?.('Tally: every blanket accounted for');
  await laptop.getByRole('button', { name: 'Tonight', exact: true }).first().click();
  await laptop.getByTestId('tally').click();
  await laptop.getByTestId('stamp').waitFor();
  return id;
}
