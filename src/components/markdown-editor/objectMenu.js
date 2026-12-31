import { editFormula as edit, renderObjectMenu as render } from '@mark2/editor/objectMenu';
import { t } from '../../i18n/index.js';
import { isMac } from '../../utils/platform.js';
import { lineIcon, actionIcon } from '../../icons/uiIcons.js';

const dialogs = () => import('../markdown-toolbar/InsertDialogs.js');
const ui = {
    t, isMac, lineIcon,
    objectIcon: id => actionIcon(({
        remove: 'trash', clear: 'close', left: 'alignLeft', center: 'alignCenter', right: 'alignRight',
    })[id] ?? id),
    showMathBlockDialog: async options => (await dialogs()).showMathBlockDialog(options),
    showCaptionDialog: async (...args) => (await dialogs()).showCaptionDialog(...args),
    writeClipboard: text => navigator.clipboard.writeText(text),
};

export const editFormula = (editor, pos, valid) => edit(editor, pos, valid, ui);
export const renderObjectMenu = options => render(options, ui);
