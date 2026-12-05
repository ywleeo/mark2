/**
 * 管理一次内联续写请求的编辑器快照，阻止旧结果回填到已变化的文档。
 */
export class CompletionSession {
    constructor() {
        this.sequence = 0;
        this.controller = null;
    }

    /** 判断是否还在等待本轮续写。 */
    get isRunning() { return this.controller !== null; }

    /**
     * 开始新请求并记录文档、选区快照。
     * @param {import('@tiptap/pm/view').EditorView} view - ProseMirror view
     * @returns {{id:number,doc:object,from:number,to:number,signal:AbortSignal}} 请求快照
     */
    begin(view) {
        const { state } = view;
        this.cancel();
        this.controller = new AbortController();
        return {
            id: this.sequence,
            doc: state.doc,
            from: state.selection.from,
            to: state.selection.to,
            signal: this.controller.signal,
        };
    }

    /** 中止当前请求，同时屏蔽晚到的结果。 */
    cancel() {
        this.sequence += 1;
        this.controller?.abort();
        this.controller = null;
    }

    /** 判断是否仍由本轮请求负责清理显示状态。 */
    isActive(snapshot, view) {
        return Boolean(snapshot && view && !view.isDestroyed && snapshot.id === this.sequence);
    }

    /** 仅释放本轮请求，以免覆盖之后开始的续写。 */
    finish(snapshot) {
        if (snapshot.id === this.sequence) this.controller = null;
    }

    /**
     * 判断请求返回时原始文稿是否仍可用于展示建议。光标可自由移动。
     * @param {object} snapshot - begin 返回的快照
     * @param {import('@tiptap/pm/view').EditorView} view - 当前 view
     * @returns {boolean} 是否仍可展示结果
     */
    isCurrent(snapshot, view) {
        return this.isActive(snapshot, view) && view.state.doc.eq(snapshot.doc);
    }
}
