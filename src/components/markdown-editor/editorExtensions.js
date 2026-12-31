import { createEditorExtensions as baseExtensions } from '@mark2/editor/editorExtensions';
import { Folio } from '@mark2/editor/folio';
import { MarginEditing } from './sectionFolds.js';
import { t } from '../../i18n/index.js';
import { copyButtonIcon } from '../../icons/uiIcons.js';
import { TableRowFit } from '../../extensions/TableRowFit.js';
import { SearchExtension } from '../../extensions/SearchExtension.js';
import { NavigationHighlightExtension } from '../../extensions/NavigationHighlightExtension.js';
import { TranslationBlock } from '../../features/aiWriting/TranslationBlock.js';
import { HtmlSpan, HtmlDiv, HtmlInline } from '../../extensions/HtmlSupport.js';
import { MarkdownImage } from '../../utils/markdownPlugins.js';
import { MermaidBlock } from '../../extensions/MermaidBlock.js';
import { VideoBlock } from '../../extensions/VideoBlock.js';
import { CsvTableNode } from '../../extensions/CsvTableNode.js';
import { AiEditHighlight } from '../../modules/ai-assistant/tools/highlightPlugin.js';

export function createEditorExtensions(lowlight, copyCode) {
    return baseExtensions({
        lowlight, copyCode, ui: { t, copyButtonIcon },
        image: MarkdownImage,
        extraBlocks: [MermaidBlock, VideoBlock, CsvTableNode],
        extensions: [
            MarginEditing.configure({ expandLabel: () => t('margin.expand') }),
            Folio, TableRowFit, SearchExtension, NavigationHighlightExtension, HtmlSpan, HtmlDiv,
            TranslationBlock, HtmlInline, AiEditHighlight,
        ],
        globalShortcuts: true,
        // Local file URLs are handled by the desktop LinkHandler.
        linkOptions: { isAllowedUri: () => true },
    });
}
