import assert from 'node:assert/strict';
import test from 'node:test';
import { fitTableRows } from '../src/extensions/TableRowFit.js';
import {
    decorateTableDomSpec,
    getTableColumnCount,
    resolveTableLayoutMode,
} from '../src/extensions/AdaptiveTable.js';

/**
 * 创建测试使用的最小 ProseMirror 表格节点替身。
 *
 * @param {number[][]} rows - 每行各单元格的 colspan。
 * @param {string} style - 表格内联样式。
 * @returns {object} 表格节点替身。
 */
function createTableNode(rows, style = '') {
    const rowNodes = rows.map(colspans => ({
        childCount: colspans.length,
        child(index) {
            return { attrs: { colspan: colspans[index] } };
        },
    }));
    return {
        attrs: { style },
        childCount: rowNodes.length,
        child(index) {
            return rowNodes[index];
        },
    };
}

test('普通 Markdown 表格优先适应正文宽度', () => {
    const table = createTableNode([[1, 1, 1, 1], [1, 1, 1, 1]]);

    assert.equal(getTableColumnCount(table), 4);
    assert.equal(resolveTableLayoutMode(table), 'responsive');
});

test('多列表格和显式宽度表格保留横向滚动布局', () => {
    assert.equal(resolveTableLayoutMode(createTableNode([[1, 1, 1, 1, 1, 1, 1]])), 'scrollable');
    assert.equal(resolveTableLayoutMode(createTableNode([[2, 2, 2, 1]])), 'scrollable');
    assert.equal(resolveTableLayoutMode(createTableNode([[1, 1]], 'width: 980px')), 'scrollable');
});

test('表格 DOM spec 携带布局 class 且保留 TipTap 原属性', () => {
    const tableSpec = ['div', { class: 'tableWrapper', role: 'group' }, ['table', {}, 0]];
    const decorated = decorateTableDomSpec(tableSpec, 'responsive');

    assert.equal(decorated[0], 'div');
    assert.equal(decorated[1].class, 'tableWrapper tableWrapper--responsive');
    assert.equal(decorated[1].role, 'group');
    assert.equal(decorated[1]['data-table-layout'], 'responsive');
    assert.deepEqual(decorated[2], ['table', {}, 0]);
});

function mockRow(normal, small, smallest) {
    const attrs = new Map();
    return {
        setAttribute: (k, v) => attrs.set(k, v),
        removeAttribute: k => attrs.delete(k),
        hasAttribute: k => attrs.has(k),
        get scale() { return Number(attrs.get('data-m2-row-fit') || 100); },
        lines: { 100: normal, 95: small, 90: smallest },
    };
}

test('表格只有三行以上且能少换行的行缩字，优先使用较大字号，变宽后恢复', () => {
    const rows = [mockRow(2, 1, 1), mockRow(3, 2, 2), mockRow(3, 3, 2), mockRow(4, 4, 4)];
    for (let i = 0; i < 2; i++) {
        fitTableRows({ rows }, row => row.lines[row.scale]);
        assert.deepEqual(rows.map(row => row.scale), [100, 95, 90, 100]);
    }
    fitTableRows({ rows }, () => 1);
    assert.ok(rows.every(row => row.scale === 100));
});

test('自动列宽令其它行多换行时回退，不把拥挤转移到相邻行', () => {
    const long = mockRow(4, 3, 3);
    const other = mockRow(2, 2, 2);
    fitTableRows({ rows: [long, other] }, row => {
        if (row === other && long.scale < 100) return 3;
        return row.lines[row.scale];
    });
    assert.equal(long.scale, 100);
    assert.equal(other.scale, 100);
});
