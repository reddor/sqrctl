module.exports = async function activateAudio(page) {
  await page.waitForFunction(() => window.__editor?.getState().connected, null, { timeout: 45000 });
  if (await page.evaluate(() => { const s = window.__editor.getState(); return s.localAudio && !s.audioActivated; })) {
    const dialog = page.getByRole('dialog', { name: 'Enable audio', exact: true });
    await dialog.getByRole('button', { name: 'Enable audio', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  }
};
