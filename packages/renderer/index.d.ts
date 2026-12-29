export type Theme = 'classic' | 'editorial';
export interface ReaderHost {
    resolveImage?(source: string, context: { signal: AbortSignal }): string | Blob | null | Promise<string | Blob | null>;
    openLink?(href: string): void;
    onError?(error: unknown): void;
}
export interface ReaderOptions {
    markdown?: string;
    theme?: Theme;
    host?: ReaderHost;
}
export interface Reader {
    setMarkdown(markdown: string): void;
    setTheme(theme: Theme): void;
    destroy(): void;
}
export function parse(markdown: string): {
    body: string;
    raw: string;
    meta: Record<string, string>;
    tokens: Array<{ type: string; content: string; map: [number, number] | null }>;
};
export function mountReader(container: HTMLElement, options?: ReaderOptions): Reader;
