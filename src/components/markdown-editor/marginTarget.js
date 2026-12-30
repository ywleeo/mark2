import { tableTarget } from './objectEditing.js';

// Resolve from the live selection, never from the last pointer coordinates.
export function marginTarget(state) {
    const { selection } = state;
    const { $cursor, node, from } = selection;
    if (node && ['image', 'mathBlock', 'codeBlock'].includes(node.type.name)) {
        return { kind: node.type.name, node, pos: from };
    }
    if (!$cursor) return null;
    const table = tableTarget(state);
    if (table) return { kind: 'table', ...table };

    const block = $cursor.parent;
    const kind = block.type.name;
    if (kind === 'heading' || kind === 'codeBlock') {
        return { kind, node: block, pos: $cursor.before(), caret: from };
    }
    if (kind !== 'paragraph') return null;
    if ($cursor.depth > 1 && $cursor.node(-1).type.name === 'blockquote') {
        return { kind: 'quote', node: $cursor.node(-1), pos: $cursor.before(-1), caret: from };
    }
    if ($cursor.depth === 1 && !block.content.size) {
        return { kind: 'blank', node: block, pos: $cursor.before(), caret: from };
    }
    return null;
}
