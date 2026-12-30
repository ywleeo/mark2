import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageModal } from '../src/components/ImageModal.js';

function preview(naturalWidth, naturalHeight) {
    const modal = Object.assign(Object.create(ImageModal.prototype), {
        modal: { clientWidth: 1200, clientHeight: 800 },
        img: { naturalWidth, naturalHeight, style: {} },
        autoFit: true, offsetX: 0, offsetY: 0, zoomValue: {},
    });
    modal._resolveSize();
    modal._layoutImage();
    return modal;
}

function assertSize(modal, width, height) {
    assert.ok(Math.abs(parseFloat(modal.img.style.width) - width) < 0.01);
    assert.ok(Math.abs(parseFloat(modal.img.style.height) - height) < 0.01);
}

test('双击小横图按预览宽度放大，百分比相对原图，原始尺寸仍可恢复', () => {
    const modal = preview(300, 90);
    assertSize(modal, 1104, 331.2);
    assert.equal(modal.zoomValue.textContent, '368%');
    modal.autoFit = false;
    modal._layoutImage();
    assert.equal(modal.img.style.width, '300px');
    assert.equal(modal.zoomValue.textContent, '100%');
});

test('大竖图以高度为限，预览区变窄后以宽度为限', () => {
    const modal = preview(1000, 2000);
    assertSize(modal, 368, 736);
    assert.equal(modal.zoomValue.textContent, '37%');
    modal.modal.clientWidth = 300;
    modal._layoutImage();
    assertSize(modal, 276, 552);
});

test('极小图标和长图初始适屏不受手动缩放范围限制，缩放方向正确', () => {
    const icon = preview(32, 32);
    assert.equal(icon.zoomValue.textContent, '2300%');
    icon._zoomBy(1.25);
    assert.ok(icon.scale > 23);
    assert.equal(icon.autoFit, false);
    const scan = preview(1000, 16000);
    assert.equal(scan.zoomValue.textContent, '4.6%');
    scan._zoomBy(0.8);
    assert.equal(scan.zoomValue.textContent, '4.6%');
});

test('ImageModal 在初始适屏状态允许拖拽', () => {
    const modal = {
        scale: 1.6,
        autoFit: true,
        offsetX: 0,
        offsetY: 0,
        _dragPending: false,
        isDragging: false,
        img: {
            style: {},
            classList: { remove() {} },
        },
        _applyTransform() {},
    };

    ImageModal.prototype._startDrag.call(modal, { clientX: 120, clientY: 80 });
    ImageModal.prototype._onDrag.call(modal, {
        clientX: 140,
        clientY: 95,
        preventDefault() {},
    });

    assert.equal(modal.isDragging, true);
    assert.equal(modal.autoFit, false);
    assert.equal(modal.offsetX, 20);
    assert.equal(modal.offsetY, 15);
});

/** 可拖拽图片始终显示抓取光标，避免 100% 状态误导为点击放大。 */
test('ImageModal 初始状态显示可拖拽光标', () => {
    const modal = { img: { style: {} } };

    ImageModal.prototype._updateCursor.call(modal);

    assert.equal(modal.img.style.cursor, 'grab');
});
