import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-09T02:20:00Z'));
});

test('browsing the small calendar is independent until selecting a date or returning to today', async ({ page }) => {
  await page.goto('/');
  const mini = page.getByRole('navigation', { name: '날짜 이동', exact: true });
  const next = mini.getByRole('button', { name: '작은 달력 다음 달' });
  await next.click();
  await expect(mini).toContainText('2026년 10월');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('2026년 9월');
  await page.getByRole('button', { name: '오늘', exact: true }).click();
  await expect(mini).toContainText('2026년 9월');
  await next.click();
  const day = mini.getByRole('button').filter({ hasText: /^14$/ });
  await day.click();
  await expect(day).toBeFocused();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '첫 일정 만들기' }).click();
  await expect(page.getByLabel('날짜', { exact: true })).toHaveValue('2026-10-14');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '사이드바 접기' }).click();
  await expect(mini).not.toBeVisible();
  await page.getByRole('button', { name: '사이드바 펼치기' }).click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
});

test('a blank slot opens a quarter-hour draft and type shortcuts filter the saved event', async ({ page }) => {
  await page.goto('/');
  const column = page.locator('[data-calendar-date="2026-09-10"]');
  const hour = page.locator('.time-rail').getByText('10:00', { exact: true });
  const box = await column.boundingBox();
  const mark = await hour.boundingBox();
  if (!box || !mark) throw new Error('Calendar hour or day not rendered');
  await page.mouse.dblclick(box.x + box.width / 2, mark.y + mark.height / 2 + 21);
  await expect(page.getByLabel('날짜', { exact: true })).toHaveValue('2026-09-10');
  await expect(page.getByLabel('시작', { exact: true })).toHaveValue('10:15');
  await expect(page.getByLabel('종료', { exact: true })).toHaveValue('11:15');
  await page.getByLabel('일정 제목').fill('알고리즘');
  await page.getByRole('button', { name: '일정 만들기', exact: true }).click();
  await expect(column.getByRole('button', { name: /알고리즘/ })).toBeInViewport();
  await page.getByRole('button', { name: /병원 0/ }).click();
  await expect(page.getByLabel('유형 필터')).toHaveValue('hospital');
  await page.getByRole('button', { name: '+ 새 일정' }).click();
  await expect(page.getByLabel('일정 유형')).toHaveValue('hospital');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '검색과 필터 지우기' }).click();
  await expect(column.getByRole('button', { name: /알고리즘/ })).toBeVisible();
});

test('mobile day navigation and storage help work without hover', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const strip = page.getByRole('navigation', { name: '주간 날짜 이동' });
  await strip.getByRole('button').nth(4).click();
  await expect(page.locator('[data-calendar-date]')).toHaveAttribute('data-calendar-date', '2026-09-11');
  await page.getByRole('button', { name: '브라우저에 저장됨' }).click();
  await expect(page.getByText('이 브라우저에 저장되는 정보')).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '+ 새 일정' }).click();
  await expect(page.getByLabel('날짜', { exact: true })).toHaveValue('2026-09-11');
  await page.getByLabel('일정 제목').fill('치과');
  await page.getByLabel('일정 유형').selectOption('hospital');
  await expect(page.getByText('총 소요 시간 3시간 10분')).toBeInViewport();
});

for (const width of [1440, 390]) {
  test(`calendar zoom switches day, week and month around the selected date at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const view = page.getByLabel('보기', { exact: true });
    const zoomOut = page.getByRole('button', { name: '캘린더 축소' });
    const zoomIn = page.getByRole('button', { name: '캘린더 확대' });
    const days = page.locator('[data-calendar-date]');
    await expect(view).toHaveValue(width < 900 ? 'day' : 'week');
    if (width < 900) await zoomOut.click();
    await expect(days).toHaveCount(7);
    await expect(days.last()).toBeInViewport();
    await page.locator('.day-header').nth(4).click();
    await expect(view).toHaveValue('day');
    await expect(zoomIn).toBeDisabled();
    await expect(days).toHaveAttribute('data-calendar-date', '2026-09-11');
    await zoomOut.click();
    await expect(view).toHaveValue('week');
    await page.getByRole('button', { name: '다음 주', exact: true }).click();
    await expect(days.first()).toHaveAttribute('data-calendar-date', '2026-09-14');
    await zoomOut.click();
    await expect(view).toHaveValue('month');
    await expect(zoomOut).toBeDisabled();
    await expect(page.locator('.month-day [data-selected="true"]')).toHaveText('18');
    await expect(page.getByLabel('시간표 간격')).toHaveCount(0);
    await zoomIn.click();
    await expect(view).toHaveValue('week');
    await zoomIn.click();
    await expect(days).toHaveAttribute('data-calendar-date', '2026-09-18');
    await view.selectOption('week');
    await expect(days).toHaveCount(7);
    await expect.poll(() => page.locator('.calendar-card').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });
}

test('time scale preserves the center, quarter-hour placement, drag and shadow geometry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const scale = page.getByLabel('시간표 간격');
  const center = () => page.locator('.calendar-scroll').evaluate((element) =>
    (element.scrollTop + element.clientHeight / 2) / element.scrollHeight * 1440);
  const initialCenter = await center();
  await scale.selectOption('200');
  expect(Math.abs(await center() - initialCenter)).toBeLessThan(1);
  const column = page.locator('[data-calendar-date="2026-09-10"]');
  const mark = await page.locator('.time-rail').getByText('12:00', { exact: true }).boundingBox();
  const box = await column.boundingBox();
  if (!box || !mark) throw new Error('Time grid not rendered');
  await page.mouse.dblclick(box.x + box.width / 2, mark.y + mark.height / 2 + 40);
  await expect(page.getByLabel('시작', { exact: true })).toHaveValue('12:15');
  await page.getByLabel('일정 제목').fill('치과 검진');
  await page.getByLabel('일정 유형').selectOption('hospital');
  await page.getByRole('button', { name: '일정 만들기', exact: true }).click();
  const event = column.getByRole('button', { name: /치과 검진/ });
  await expect(event).toHaveCSS('height', '136px');
  const rect = await event.boundingBox();
  if (!rect) throw new Error('Missing event');
  await page.mouse.move(rect.x + 15, rect.y + 10);
  await page.mouse.down();
  await page.mouse.move(rect.x + 15, rect.y + 44, { steps: 3 });
  await page.mouse.up();
  await expect(event).toContainText('12:30 — 13:30');
  await scale.selectOption('50');
  await expect(event).toHaveCSS('height', '34px');
  await expect(column.locator('.shadow-segment')).toHaveCount(4);
  const start = await event.boundingBox();
  const preparation = await column.locator('.shadow-segment').first().boundingBox();
  expect(start!.y - preparation!.y).toBeCloseTo(34, 0);
  await page.getByRole('button', { name: '캘린더 축소' }).click();
  await page.getByRole('button', { name: '캘린더 확대' }).click();
  await expect(scale).toHaveValue('50');
  await expect(event).toHaveCSS('height', '34px');
});
