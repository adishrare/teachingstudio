// The course side panel is a tree: a section's button is in the DOM only while its group is open.
// openSection opens the groups first when the section is not showing, then clicks it.
const NAV = { name: "Course sections" };

export async function openGroups(page) {
  const closed = page.getByRole("navigation", NAV).locator('button[aria-expanded="false"]:not([aria-controls="course-section-list"])'); // not the phone-only "Section" toggle
  for (let n = await closed.count(); n > 0; n--) await closed.first().click();
}

export async function sectionButton(page, name) {
  // The panel renders once the course has loaded; wait for it before looking for a section.
  await page.getByRole("navigation", NAV).waitFor();
  const item = page.getByRole("navigation", NAV).getByRole("button", typeof name === "string" ? { name, exact: true } : { name });
  if (!(await item.first().isVisible().catch(() => false))) await openGroups(page);
  return item.first();
}

export async function openSection(page, name) {
  await (await sectionButton(page, name)).click();
}
