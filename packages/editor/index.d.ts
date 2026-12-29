import type { Reader, ReaderHost, ReaderOptions } from '@mark2/renderer';

export interface ImageSource {
    src: string;
    alt?: string;
    title?: string;
}
export interface EditorHost extends ReaderHost {
    pickImage?(initial: ImageSource & { signal: AbortSignal }): ImageSource | null | Promise<ImageSource | null>;
    writeClipboard?(text: string): void | Promise<void>;
}
export interface EditorOptions extends ReaderOptions {
    locale?: 'en' | 'zh-CN' | 'zh-TW';
    host?: EditorHost;
    onChange?(event: { revision: number }): void;
}
export interface MarkdownEditor extends Reader {
    getMarkdown(): string;
    focus(): void;
    undo(): boolean;
    redo(): boolean;
}
export function mountEditor(container: HTMLElement, options?: EditorOptions): MarkdownEditor;
