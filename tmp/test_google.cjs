const { chromium } = require('playwright');
(async () => {
  const executablePath = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
  const context = await chromium.launchPersistentContext('/tmp/test_chrome_profile', {
    executablePath,
    headless: true,
    viewport: { width: 1280, height: 800 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
    locale: 'en-US',
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-gpu-compositing',
      '--disable-webgl',
      '--disable-webgl2',
      '--disable-3d-apis',
      '--disable-blink-features=AutomationControlled',
      '--renderer-process-limit=2',
      '--mute-audio',
      '--no-first-run',
      '--disable-background-networking',
      '--disable-extensions',
      '--window-size=1280,800',
      '--lang=en-US,en',
    ]
  });

  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://accounts.google.com/signin', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  console.log('URL after load:', page.url());
  const bodyText = await page.innerText('body');
  console.log('Contains "Couldn\'t sign you in"?', bodyText.includes("Couldn't sign you in"));
  console.log('Contains "Sign in"?', bodyText.includes('Sign in'));

  const input = await page.locator('input[type="email"]').first();
  if (await input.count() > 0) {
    console.log('Found email input, typing email...');
    await input.fill('testoperator.socialcity@gmail.com');
    await page.waitForTimeout(500);
    const nextBtn = page.locator('#identifierNext').first();
    if (await nextBtn.count() > 0) {
      console.log('Clicking Next...');
      await nextBtn.click();
      await page.waitForTimeout(4000);
      console.log('URL after Next:', page.url());
      const bodyAfter = await page.innerText('body');
      console.log('Contains rejected after Next?', bodyAfter.includes("Couldn't sign you in") || page.url().includes('rejected'));
      console.log('Snippet after Next:', bodyAfter.slice(0, 300).replace(/\s+/g, ' '));
    }
  }

  await context.close();
})();
