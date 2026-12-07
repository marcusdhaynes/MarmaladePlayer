// Use the visible accordion summaries, not hidden DOM shortcuts.
export async function openSettingsGroup(page,label){
 const summary=page.locator('#settingsPanel .settings-page:not([hidden]) .settings-group > summary').filter({hasText:label});
 await summary.waitFor({state:'visible'});
 if(!await summary.evaluate(node=>node.parentElement.open))await summary.click();
}
