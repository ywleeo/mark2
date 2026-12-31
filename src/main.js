import { renderShellIcons } from './icons/shellIcons.js';
import { wireApp } from './app/wireApp.js';

document.addEventListener('DOMContentLoaded', () => {
    renderShellIcons(document);
    // Apply i18n to static HTML elements before components init
    import('./i18n/applyHtmlLocale.js').then(({ applyHtmlLocale }) => applyHtmlLocale());
    const bootstrap = wireApp();
    void bootstrap.initializeApplication();
});
